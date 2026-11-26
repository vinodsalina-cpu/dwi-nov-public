// Run with the sandboxed extension-host runner and a fresh, two-folder test workspace.
const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');

suite('Project prompt lifecycle', function () {
	this.timeout(20000);
	let api, views, a, b, Workflow;
	const command = (id, ...args) => vscode.commands.executeCommand(id, ...args);
	const open = prompt => command('dwi.projectContext.open', prompt);
	const read = prompt => views.readPrompt(prompt.projectId, prompt.promptId);
	function dispatch(target, type, fields) {
		const {version, revision} = target.getSnapshot();
		assert.equal(target.dispatch({type, ...fields, version, revision}).status, 'accepted');
	}
	function checkpoint(text) {
		const flow = new Workflow();
		const {version, revision} = flow.snapshot;
		flow.dispatch({type: 'edit', text, version, revision});
		return flow.exportCheckpoint();
	}
	const create = (projectId, title) => api.createProjectPrompt(projectId, title, checkpoint(title));
	const group = (projectId, name) => views.getChildren({projectId, contextValue: 'projectContext.' + name});
	const contains = (rows, p) => rows.some(r => r.projectId === p.projectId && r.promptId === p.promptId);
	const savedText = record => record.value.checkpoint.current.current.text;
	suiteSetup(async () => {
		const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
		api = await extension.activate();
		views = api.projectContext;
		Workflow = require(path.join(extension.extensionPath, 'out/core/review-workflow')).ReviewWorkflow;
		const folders = vscode.workspace.workspaceFolders;
		assert.equal(folders.length, 2, 'Use a fresh profile and two disposable workspace folders.');
		a = await views.initializeRoot(folders[0].uri, 'Lifecycle A');
		b = await views.initializeRoot(folders[1].uri, 'Lifecycle B');
		assert.ok(a && b && a !== b);
	});
	test('Home keeps the last saved card and independently tracks unfinished prompts', async () => {
		const p = await create(a, 'Only saved prompt');
		await command('dwi.projectContext.complete', p);
		let home = await views.homeState();
		assert.equal(home.lastPrompt.promptId, p.promptId);
		assert.equal(home.hasRecentPrompts, false);
		const other = await create(b, 'Unfinished prompt');
		home = await views.homeState();
		assert.equal(home.hasRecentPrompts, true);
		assert.ok(contains(await views.workingPrompts(), other));
	});
	test('selection from setup flushes the outgoing draft and detaches it', async () => {
		const p = await create(a, 'Project A draft');
		await open(p);
		dispatch(api, 'edit', {text: 'Last edit in A.'});
		await views.selectProject(b);
		await command('dwiNov.returnToDraft');
		assert.equal(await views.getActiveProjectId(), b);
		assert.equal(api.getSnapshot().text, '');
		dispatch(api, 'edit', {text: 'Scratch after switching to B.'});
		await command('dwiNov.scratch');
		assert.equal(api.getSnapshot().text, 'Scratch after switching to B.');
		assert.equal(savedText(await read(p)), 'Last edit in A.');
	});
	test('hiding and archiving affect the correct collections, including stale tree commands', async () => {
		const p = await create(a, 'Recent row');
		await open(p);
		const tree = () => group(undefined, 'recentPrompts');
		const row = (await tree()).find(item => item.promptId === p.promptId);
		const stale = views.getTreeItem(row).command;
		await command('dwi.projectContext.hideRecent', p);
		assert.ok(contains(await group(a, 'activeGroup'), p));
		assert.equal(contains(await tree(), p), false);
		assert.equal(contains(await views.workingPrompts(), p), false);
		await command('dwiNov.scratch');
		await command(stale.command, ...stale.arguments);
		assert.equal(api.getSnapshot().text, '');
		const visible = await create(a, 'Archive a visible recent');
		await open(visible);
		const oldRow = views.getTreeItem((await tree()).find(node => node.promptId === visible.promptId));
		await command('dwi.projectContext.archive', visible);
		assert.equal(contains(await tree(), visible), false);
		const archived = (await group(a, 'archivedGroup')).find(item => item.promptId === visible.promptId);
		assert.equal(views.getTreeItem(archived).command, undefined);
		await command(oldRow.command.command, ...oldRow.command.arguments);
		await open(visible);
		assert.equal(api.getSnapshot().text, '');
		const record = await read(visible);
		await assert.rejects(() => views.savePrompt(a, visible.promptId, checkpoint('Forbidden edit'), record.revision), /archived prompt/);
		await command('dwi.projectContext.restore', visible);
		await open(visible);
		assert.equal(api.getSnapshot().text, 'Archive a visible recent');
	});
	test('stale completion and restore cannot advance the live editor past a second writer', async () => {
		const p = await create(a, 'Two writers');
		await open(p);
		const opened = await read(p);
		const second = await views.savePrompt(a, p.promptId, checkpoint('Second writer requirement.'), opened.revision);
		for (const action of ['complete', 'restore']) {
			await command('dwi.projectContext.' + action, p);
			assert.equal((await read(p)).revision, second.revision);
			assert.equal(savedText(await read(p)), 'Second writer requirement.');
		}
		await open(p);
		assert.equal(api.getSnapshot().text, 'Second writer requirement.');
	});
	test('manual completion cannot put obsolete agent-ready wording on the clipboard', async () => {
		const p = await create(a, 'Copy audit');
		const initial = await read(p);
		await views.savePrompt(a, p.promptId, initial.value.checkpoint, initial.revision, 'Previous final text');
		await open(p);
		dispatch(api, 'edit', {text: 'Changed wording'});
		await command('dwi.projectContext.complete', p);
		assert.equal((await group(a, 'completedGroup')).find(row => row.promptId === p.promptId).contextValue, 'projectContext.completedWithoutCopy');
		await vscode.env.clipboard.writeText('Preserve the clipboard');
		await command('dwi.projectContext.copyFinal', p);
		assert.equal(await vscode.env.clipboard.readText(), 'Preserve the clipboard');
		const current = await read(p);
		await views.savePrompt(a, p.promptId, current.value.checkpoint, current.revision, 'New reviewed text');
		await command('dwi.projectContext.copyFinal', p);
		assert.equal(await vscode.env.clipboard.readText(), 'New reviewed text');
		await command('dwiNov.scratch');
		await command('dwi.projectContext.archive', p);
		const archived = (await group(a, 'archivedGroup')).find(row => row.promptId === p.promptId);
		assert.equal(archived.contextValue, 'projectContext.archivedWithCopy');
		assert.equal(views.getTreeItem(archived).command, undefined);
		await vscode.env.clipboard.writeText('');
		await command('dwi.projectContext.copyFinal', p);
		assert.equal(await vscode.env.clipboard.readText(), 'New reviewed text');
	});
	test('inactive history branches retain their own context after reopening', async () => {
		const saved = checkpoint('Branch with a rule');
		saved.contextSources = [{id: 'scope', label: 'Format rule', category: 'rules', content: 'Keep the file format.'}];
		const p = await api.createProjectPrompt(a, 'Branch test', saved);
		await open(p);
		dispatch(api, 'open-copy', {key: 'other', base: saved.current.current.text, text: 'Alternative branch'});
		await command('dwiNov.scratch');
		await open(p);
		dispatch(api, 'open-branch', {id: saved.activeBranch});
		await command('dwiNov.scratch');
		assert.deepEqual((await read(p)).value.checkpoint.contextSources, saved.contextSources);
	});

	// Hold one storage boundary until the test has delivered an actual host command or edit.
	async function whileWaiting(method, matches, start, interfere) {
		const original = views[method];
		let release, notify, timer;
		const entered = new Promise(resolve => { notify = resolve; });
		const gate = new Promise(resolve => { release = resolve; });
		views[method] = async function (...args) {
			if (matches(...args)) {
				views[method] = original;
				notify();
				await gate;
			}
			return original.apply(this, args);
		};
		const pending = start();
		try {
			await Promise.race([entered, new Promise((_, reject) => {
				timer = setTimeout(() => reject(new Error('Did not reach ' + method)), 5000);
			})]);
			await interfere();
		} finally {
			clearTimeout(timer);
			release();
			views[method] = original;
			await pending;
		}
	}

	test('open flushes late edits and tags into their outgoing owner', async () => {
		const from = await create(a, 'Original wording');
		const to = await create(b, 'Incoming wording');
		await open(from);
		await whileWaiting('touchPrompt', (_, id) => id === to.promptId, () => open(to), () => {
			dispatch(api, 'edit', {text: 'Last accepted wording'});
			dispatch(api, 'set-draft-tags', {tags: {task: 'TEST', criticality: 'high'}, previous: {}, stepId: api.getSnapshot().stepIds[0]});
		});
		assert.equal(api.getSnapshot().text, 'Incoming wording');
		assert.equal(api.getSnapshot().tags, undefined);
		const saved = await read(from);
		assert.equal(savedText(saved), 'Last accepted wording');
		assert.deepEqual(saved.value.checkpoint.tags, {task: 'TEST', criticality: 'high'});
	});

	test('edits during an in-flight save are drained before leaving for Scratch', async () => {
		const from = await create(a, 'Before a slow save');
		await open(from);
		dispatch(api, 'edit', {text: 'First accepted wording'});
		await whileWaiting('savePrompt', (_, id) => id === from.promptId, () => command('dwiNov.scratch'), () => {
			dispatch(api, 'edit', {text: 'Second accepted wording'});
			dispatch(api, 'edit', {text: 'Third accepted wording'});
		});
		assert.equal(api.getSnapshot().text, '');
		assert.equal(savedText(await read(from)), 'Third accepted wording');
	});

	test('a late Scratch edit cancels the pending open and a competing open wins', async () => {
		const first = await create(a, 'First destination'), next = await create(b, 'Newer destination');
		await command('dwiNov.scratch');
		await whileWaiting('touchPrompt', (_, id) => id === first.promptId, () => open(first), () => {
			dispatch(api, 'edit', {text: 'Scratch typed while opening'});
		});
		assert.equal(api.getSnapshot().text, 'Scratch typed while opening');
		assert.equal(savedText(await read(first)), 'First destination');
		await whileWaiting('touchPrompt', (_, id) => id === first.promptId, () => open(first), () => open(next));
		assert.equal(api.getSnapshot().text, 'Newer destination');
	});

	test('reopening the bound prompt preserves edits made during its own access-time write', async () => {
		const from = await create(a, 'Reopen me');
		await open(from);
		await whileWaiting('touchPrompt', (_, id) => id === from.promptId, () => open(from), () => {
			dispatch(api, 'edit', {text: 'Late edit on same prompt'});
		});
		assert.equal(api.getSnapshot().text, 'Late edit on same prompt');
		await command('dwiNov.scratch');
		assert.equal(savedText(await read(from)), 'Late edit on same prompt');
	});

	test('archiving keeps edits made during the write available in Scratch', async () => {
		const from = await create(a, 'Archive this wording');
		await open(from);
		await whileWaiting('archivePrompt', (_, id) => id === from.promptId,
			() => command('dwi.projectContext.archive', from), () => {
				dispatch(api, 'edit', {text: 'Keep this late change'});
			});
		assert.equal(api.getSnapshot().text, 'Keep this late change');
		await command('dwiNov.scratch');
		assert.equal(api.getSnapshot().text, 'Keep this late change');
		const saved = await read(from);
		assert.ok(saved.summary.archivedAt);
		assert.equal(savedText(saved), 'Archive this wording');
	});
});
