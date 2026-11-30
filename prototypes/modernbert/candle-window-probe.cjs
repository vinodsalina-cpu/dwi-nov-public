// Controller runs in the claimed Linux display. The two disposable development
// extensions exercise the installed DWI through its normal review workflow.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 45000) {
	const deadline = Date.now() + ms;
	while (Date.now() < deadline) {
		const value = check();
		if (value) return value;
		await delay(100);
	}
	throw new Error('Window test timed out');
}
function findChild(pid, script) {
	const ids = spawnSync('ps', ['--ppid', String(pid), '-o', 'pid='], {encoding:'utf8'}).stdout.trim().split(/\s+/);
	const child = ids.find(p => p && fs.readFileSync('/proc/' + p + '/cmdline', 'utf8').includes('/' + script));
	return child ? Number(child) : undefined;
}
function childPid(pid, script) {
	const child = findChild(pid, script);
	assert.ok(child, 'missing worker ' + script);
	return child;
}
function rss(pid) {
	try {
		const status = fs.readFileSync('/proc/' + pid + '/status','utf8');
		return Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0)*1024;
	} catch(error) { if (error.code === 'ENOENT') return 0; throw error; }
}
exports.rss = rss;
exports.childPid = childPid;
function harperProcess(bundle) {
	return fs.existsSync(path.join(bundle, 'dwi-harper')) ? 'dwi-harper' : 'harper-worker.js';
}
exports.harperProcess = harperProcess;
function cpuTicks(pid) {
	const fields = fs.readFileSync('/proc/' + pid + '/stat','utf8').split(') ')[1].split(' ');
	return Number(fields[11]) + Number(fields[12]);
}
exports.activate = function (context) {
	const vscode = require('vscode');
	const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!folder || !fs.existsSync(path.join(folder, '.dwi-candle-window'))) return;
	const root = path.dirname(folder),
		id = path.basename(folder);
	const file = (name) => path.join(root, id + '-' + name);
	const run = async () => {
		const ext = vscode.extensions.getExtension('dwi-nov.dwi-nov');
		const api = await ext.activate();
		const rssBefore = process.memoryUsage.rss();
		const bundle = path.join(ext.extensionPath, 'out', 'modernbert');
		const state = 'candle-v13-' + fs.readFileSync(path.join(bundle,'runtime-id'),'utf8').trim();
		const endpoint = () => JSON.parse(fs.readFileSync(path.join(os.homedir(), '.dwi', 'inference', state, 'endpoint.json')));
		const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(folder, '.dwi-candle-window')));
		await vscode.window.showTextDocument(doc);
		const assess = async (text) => {
			const send = (type, values = {}) => {
				const { version, revision } = api.getSnapshot();
				assert.equal(api.dispatch({ type, version, revision, ...values }).status, 'accepted');
			};
			await vscode.commands.executeCommand('dwiNov.scratch');
			// Give the first webview time to attach before asking VS Code to focus its input.
			await delay(600);
			await vscode.commands.executeCommand('dwiNov.home.focus');
			await delay(300);
			assert.ok(vscode.window.state.focused, 'review window lost OS focus');
			send('edit', { text });
			send('review');
			for (const f of api.getSnapshot().flags) send('keep', { start: f.start, scope: 'occurrence' });
			send('use-reviewed-wording');
			const step = await until(() => {
				const snapshot = api.getSnapshot();
				const s = snapshot.clarification;
				return s && !['checking', 'resume'].includes(s.status) && s;
			}, 15000).catch(error => { throw Error(error.message + ': ' + JSON.stringify(api.getSnapshot())); });
			assert.ok(step.mapping?.frame || step.status === 'questions', JSON.stringify(step));
			const coordinator = childPid(process.pid, 'coordinator.js');
			assert.equal(findChild(coordinator, harperProcess(bundle)), undefined, 'Harper remained after handoff');
			const pid = endpoint().pid;
			return {
				pid, coordinator, installed: ext.extensionPath, version: ext.packageJSON.version,
				rss: {candle:rss(pid), coordinator:rss(coordinator)},
				host: process.pid,
				status: step.status,
				hostRssBefore: rssBefore,
				hostRssAfter: process.memoryUsage.rss()
			};
		};
		fs.writeFileSync(file('ready'), '');
		if (id === 'window-b') {
			// Inject a pending peer job from a separate real extension host before the OS
			// transfers focus. Only the fixture overrides focus for this overlap.
			await until(() => fs.existsSync(file('peer')));
			const {RuntimeClient} = require(path.join(ext.extensionPath,'out/core/runtime/client'));
			const {createEditRequest, createSourceSnapshot} = require(path.join(ext.extensionPath,'out/core/edit-contract'));
			const client = new RuntimeClient(bundle);
			const req = text => createEditRequest(createSourceSnapshot({id:'peer',revision:1,text}), 'peer');
			const signal = new AbortController().signal;
			try {
				client.setFocused(true);
				await client.parse(req('Update the indexer.'),signal);
				const pid = endpoint().pid;
				const draft = {revision:1, text:'Please fix the eror.'};
				const lint = await client.harper(draft, signal);
				const coordinator = childPid(process.pid, 'coordinator.js');
				const harper = childPid(coordinator, harperProcess(bundle));
				// Window A still owns Candle while B lints. Count both coordinators and the shared worker once.
				const firstWindow = JSON.parse(fs.readFileSync(path.join(root,'window-a-first')));
				const overlap = [firstWindow.coordinator, coordinator, harper, pid].map(processId => {
					const rollup = fs.readFileSync('/proc/' + processId + '/smaps_rollup', 'utf8');
					return Number(/^Pss:\s+(\d+)/m.exec(rollup)[1]) * 1024;
				}).reduce((sum, value) => sum + value, 0);
				const pending = client.parse(req(Array(440).fill('x').join(' ')),signal);
				fs.writeFileSync(file('pending'), JSON.stringify({pid, harper, overlap, ticks:cpuTicks(pid)}));
				const completion = pending.then(result => {
					assert.equal(result.kind,'unchanged');
					fs.writeFileSync(file('done'), JSON.stringify({pid:endpoint().pid}));
				});
				await Promise.all([completion, (async () => {
					await until(() => fs.existsSync(file('recheck-lint')));
					assert.deepEqual(await client.harper(draft, signal), lint);
					assert.notEqual(childPid(coordinator, harperProcess(bundle)), harper);
					fs.writeFileSync(file('lint-done'), '');
				})()]);
				await until(() => fs.existsSync(file('release-peer')));
			} finally { await client.dispose(); }
		}
		await until(() => fs.existsSync(file('begin')));
		fs.writeFileSync(file('first'), JSON.stringify(await assess('Update the indexer.')));
		if (id === 'window-b') {
			await until(() => fs.existsSync(file('again')));
			const second = await assess('Update the reconciler.');
			fs.writeFileSync(file('second'), JSON.stringify({...second, blurStart: Date.now()}));
			await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
			assert.ok(vscode.window.state.focused, 'Editor focus should stay within VS Code');
			await until(() => fs.existsSync(file('external')));
			const third = await assess('Update the validator.');
			assert.ok(vscode.window.state.focused);
			context.subscriptions.push(vscode.window.onDidChangeWindowState(state => {
				if (!state.focused) fs.writeFileSync(file('unfocused'), '');
			}));
			fs.writeFileSync(file('third'), JSON.stringify(third));
		}
		await until(() => fs.existsSync(file('close')));
		await vscode.commands.executeCommand('workbench.action.closeWindow');
	};
	void run().catch((e) => fs.writeFileSync(file('error'), String(e.stack || e)));
};
async function controller() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dwi-window-test-'));
	console.log('Fixture', root);
	const ids = ['window-a', 'window-b'];
	let externalApp;
	const marker = (id, k) => path.join(root, id + '-' + k);
	const waitFile = (id, k) =>
		until(() => {
			for (const i of ids) {
				if (fs.existsSync(marker(i, 'error'))) throw Error(fs.readFileSync(marker(i, 'error'), 'utf8'));
			}
			return fs.existsSync(marker(id, k));
		});
	const touch = (id, k) => fs.writeFileSync(marker(id, k), '');
	const profile = [
		'--user-data-dir=/home/coder/.dwi-test-profile',
		'--extensions-dir=/home/coder/.dwi-test-extensions'
	];
	const cli = (...args) => {
		const r = spawnSync('/usr/share/code/bin/code', [...profile, ...args], { encoding: 'utf8', timeout: 30000 });
		assert.equal(r.status, 0, r.stderr || String(r.error));
	};
	const dev = path.join(root, 'driver');
	fs.mkdirSync(dev);
	fs.copyFileSync(__filename, path.join(dev, 'probe.cjs'));
	fs.writeFileSync(
		path.join(dev, 'package.json'),
		JSON.stringify({
			publisher: 'dwi-test',
			name: 'candle-windows',
			version: '0.0.1',
			engines: { vscode: '^1.90.0' },
			activationEvents: ['workspaceContains:.dwi-candle-window'],
			main: './probe.cjs'
		})
	);
	const vsix = path.join(root, 'driver.vsix');
	const build = spawnSync(
		path.resolve('node_modules/.bin/vsce'),
		['package', '--allow-missing-repository', '--skip-license', '--no-dependencies', '--out', vsix],
		{ cwd: dev, encoding: 'utf8' }
	);
	assert.equal(build.status, 0, build.stderr);
	cli('--install-extension', vsix, '--force');
	fs.unlinkSync(vsix);
	fs.rmSync(dev, {recursive:true});
	try {
		for (const id of ids) {
			const folder = path.join(root, id);
			fs.mkdirSync(folder);
			fs.writeFileSync(path.join(folder, '.dwi-candle-window'), '');
			cli(id === ids[0] ? '--reuse-window' : '--new-window', '--disable-gpu', '--disable-workspace-trust', folder);
			await waitFile(id, 'ready');
		}
		const read = (id, k) => JSON.parse(fs.readFileSync(marker(id, k)));
		const alive = (pid) => {
			try {
				return !/^State:\s+Z/m.test(fs.readFileSync('/proc/' + pid + '/status', 'utf8'));
			} catch (e) {
				if (e.code === 'ENOENT') return false;
				throw e;
			}
		};
		const resident = w => ({coordinator:rss(w.coordinator), candle:rss(w.pid), host:rss(w.host)});
		const focus = id => {
			const windows = spawnSync('xdotool', ['search', '--onlyvisible', '--name', id], {encoding:'utf8'});
			assert.equal(windows.status, 0);
			const target = windows.stdout.trim().split('\n').at(-1);
			assert.equal(spawnSync('xdotool', ['windowraise', target, 'windowfocus', '--sync', target]).status, 0);
		};
		focus(ids[0]); touch(ids[0], 'begin'); await waitFile(ids[0], 'first');
		const a = read(ids[0], 'first');
		touch(ids[1], 'peer'); await waitFile(ids[1], 'pending');
		const pending = read(ids[1], 'pending');
		assert.equal(pending.pid, a.pid);
		await until(() => cpuTicks(a.pid) >= pending.ticks + 5, 2000);
		assert.ok(!fs.existsSync(marker(ids[1],'done')));
		assert.ok(rss(a.coordinator), 'window A coordinator must be resident before blur');
		const blurStart = performance.now();
		focus(ids[1]);
		await until(() => !alive(a.coordinator), 1800);
		const windowBlurMs = Math.round(performance.now()-blurStart);
		const windowBlurRss = resident(a);
		assert.ok(alive(a.pid), 'the peer still owns Candle');
		assert.ok(!alive(pending.harper), 'peer released its own Harper at the start of inference');
		touch(ids[1], 'recheck-lint');
		await waitFile(ids[1], 'lint-done');
		await waitFile(ids[1], 'done');
		assert.equal(read(ids[1],'done').pid, a.pid);
		touch(ids[1], 'release-peer');
		await until(() => !alive(a.pid), 1500);
		touch(ids[1], 'begin'); await waitFile(ids[1], 'first');
		const b = read(ids[1], 'first');
		assert.notEqual(a.host, b.host);
		await until(() => !alive(b.pid), 6500);
		touch(ids[1], 'again'); await waitFile(ids[1], 'second');
		const restarted = read(ids[1], 'second');
		assert.notEqual(restarted.pid, b.pid);

		await until(() => !alive(restarted.pid) && !alive(restarted.coordinator), 1800);
		const editorBlurMs = Date.now() - restarted.blurStart;
		const editorBlurRss = resident(restarted);
		touch(ids[1], 'external'); await waitFile(ids[1], 'third');
		const third = read(ids[1], 'third');
		// Focus an independent X11 application and require VS Code's own blur event.
		externalApp = spawn('xkbwatch', [], {stdio:'ignore'});
		await until(() => spawnSync('xdotool', ['search','--onlyvisible','--name','^xkbwatch$']).status === 0, 1500);
		const externalStart = performance.now();
		focus('^xkbwatch$');
		await until(() => fs.existsSync(marker(ids[1],'unfocused')) && !alive(third.pid) &&
			!alive(third.coordinator), 1800);
		const externalBlurMs = Math.round(performance.now()-externalStart);
		const externalBlurRss = resident(third);
		for (const id of ids) touch(id, 'close');
		console.log(JSON.stringify({a, b, restarted, third, windowBlurMs, windowBlurRss, editorBlurMs, editorBlurRss, externalBlurMs, externalBlurRss, twoWindowOverlapPss:pending.overlap, peerCompleted:true, peerLintSucceeded:true, idleRestart:true}));
	} finally {
		externalApp?.kill();
		for (const id of ids) touch(id, 'close');
		cli('--uninstall-extension', 'dwi-test.candle-windows');
	}
}
if (require.main === module)
	controller().catch((e) => {
		console.error(e);
		process.exitCode = 1;
	});
