const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const { setTimeout: delay } = require('node:timers/promises');
const { parseHTML } = require('linkedom');

function activateExtension() {
	let provider, editorModule, tree, changed, clipboard;
	const commands = new Map(), contexts = new Map(), config = new Map();
	const search = {items: [], selection: undefined};
	const storage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dwi-review-logs-'));
	const disposable = { dispose() {} };
	const vscode = {
		Uri: { joinPath: path.join },
		window: { registerWebviewViewProvider(_id, value) { provider = value; return disposable; },
			registerTreeDataProvider(_id,value) { tree = value; return disposable; }, showWarningMessage(message) { throw Error(message); },
			async showQuickPick(items) { search.items = items; return items.find(item => item.label === search.selection); } },
		workspace: {getConfiguration: () => ({ get: (key, fallback) => config.get(key) ?? fallback,
			update: async (key,value) => { config.set(key,value); changed?.({affectsConfiguration:()=>true}); } }),
			onDidChangeConfiguration(fn) { changed=fn; return disposable; } },
		env: {clipboard:{writeText: async text => { clipboard = text; }}}, ConfigurationTarget: {Global:1},
		TreeItem: class { constructor(label,collapsibleState) { Object.assign(this,{label,collapsibleState}); } },
		TreeItemCollapsibleState: {Expanded:2,Collapsed:1,None:0},
		commands: { registerCommand(id,fn) { commands.set(id,fn); return disposable; },
			async executeCommand(id,...args) { if (id==='setContext') contexts.set(...args); else return commands.get(id)?.(...args); } },
	};
	function loadExtensionModule(entry) {
		const filename = require.resolve(entry);
		const host = new Module(filename, module);
		host.filename = filename;
		host.paths = module.paths;
		const load = host.require.bind(host);
		host.require = name => name === 'vscode' ? vscode : name === './review-editor' ? editorModule : load(name);
		host._compile(fs.readFileSync(filename, 'utf8'), filename);
		return host.exports;
	}
	editorModule = loadExtensionModule('../out/review-editor');
	const extension = loadExtensionModule('../out/extension');
	const subscriptions = [];
	const worker = extension.activate({ extensionUri: path.resolve(__dirname, '..'), globalStorageUri:{fsPath:storage}, subscriptions });
	return { provider, worker, tree, config, contexts, commands, storage, search, get clipboard() {return clipboard;},
		async dispose() { for (const item of subscriptions) item.dispose(); await extension.deactivate(); fs.rmSync(storage,{recursive:true,force:true}); } };
}

// The extension and webview run their actual message handlers. Only VS Code IPC and browser layout are substituted.
function sidebar(provider, savedState) {
	let hostReceive, dispose, state = savedState, snapshot;
	const incoming = [], outgoing = [], delivered = [];
	const webview = {
		cspSource: 'test-host',
		asWebviewUri: uri => uri,
		onDidReceiveMessage(handler) { hostReceive = handler; return { dispose() { hostReceive = undefined; } }; },
		postMessage(message) { incoming.push(structuredClone(message)); return Promise.resolve(true); },
	};
	provider.resolveWebviewView({
		webview,
		onDidDispose(handler) { dispose = handler; return { dispose() {} }; },
	});
	const { window, document } = parseHTML(webview.html);
	const proto = window.HTMLElement.prototype;
	const rect = { left: 0, right: 100, top: 0, bottom: 18, width: 100, height: 18 };
	if (!proto.showPopover) {
		const matches = proto.matches;
		proto.matches = function(selector) {
			return selector === ':popover-open' ? Boolean(this.popoverOpen) : matches.call(this, selector);
		};
		proto.showModal = function() { this.open = true; };
		proto.close = function() { this.open = false; this.dispatchEvent(new window.Event('close')); };
		proto.showPopover = function() { this.popoverOpen = true; };
		proto.hidePopover = function() { this.popoverOpen = false; };
		proto.getClientRects = () => [rect];
		proto.getBoundingClientRect = () => rect;
	}
	const scripts = vm.createContext({
		window, document, crypto: require('node:crypto').webcrypto, Event: window.Event, innerWidth: 420, innerHeight: 680,
		ResizeObserver: class { observe() {} },
		setTimeout, clearTimeout,
		acquireVsCodeApi: () => ({
			getState: () => state,
			setState: value => { state = value; },
			postMessage: value => outgoing.push(structuredClone(value)),
		}),
	});
	for (const script of document.querySelectorAll('script[src]')) {
		const filename = script.getAttribute('src'); vm.runInContext(fs.readFileSync(filename,'utf8'), scripts, {filename});
	}
	const el = id => { const node = document.getElementById(id); assert.ok(node, id); return node; };
	const fire = (id, type) => el(id).dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
	return {
		hostReceive, dispose, el, fire, outgoing, incoming, delivered,
		resume() {
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
			document.dispatchEvent(new window.Event('visibilitychange'));
		},
		get snapshot() { return snapshot; },
		get state() { return structuredClone(state); },
		type(text) { el('request').value = text; fire('request', 'input'); },
		flush() {
			// Bound the whole IPC handshake, including queued keystrokes, to catch an accidental feedback loop.
			let messages = 0;
			while (incoming.length || outgoing.length) {
				assert.ok(++messages < 100, 'nonterminating sidebar message loop');
				if (outgoing.length) hostReceive(outgoing.shift());
				else {
					const data = incoming.shift();
					delivered.push(data);
					if (data.type === 'snapshot') snapshot = data;
					const event = new window.Event('message');
					event.data = data;
					window.dispatchEvent(event);
				}
			}
		},
	};
}

async function until(sides, done, description) {
	const deadline = Date.now() + 15000;
	do {
		for (const side of sides) side.flush();
		if (done()) return;
		await delay(5);
	} while (Date.now() < deadline);
	assert.fail('Sidebar did not reach ' + description);
}

module.exports = async function verifySidebar() {
	const extension = activateExtension();
	const { provider: host, worker } = extension;
	const panel = sidebar(host);
	const observed = [];
	const unsubscribe = worker.subscribe(() => observed.push(worker.getSnapshot().version));
	const ensure = (fn, description) => until([panel], fn, description);
	const click = id => panel.fire(id, 'click');
	const branchRow = (side, title) => [...side.el('branches').children].find(row =>
		row.querySelector('.branch-title').title === title.trim());
	const source = '😀 She go to the store. Check the speling. Please keep blorfwzz qxwzzjkk here.';
	const edited = '  Human confirmed wording.\n';
	let projected;
	const originalFetch = global.fetch;
	let rewrites = 0;
	global.fetch = async (url, options) => {
		if (String(url) !== 'http://127.0.0.1:11434/api/chat') return originalFetch(url, options);
		rewrites++;
		assert.equal(JSON.parse(options.body).messages.at(-1).content, projected);
		return Response.json({ done: true, done_reason: 'stop', message: { content: 'Suggested wording.' } });
	};
	try {
		await ensure(() => panel.snapshot?.phase === 'draft', 'initial sync');
		assert.equal(panel.el('request').hidden, false);
		assert.equal(panel.el('request').ownerDocument.getElementById('result-pane'), null);
		assert.equal(panel.el('review').disabled, true);
		for (const text of ['...', 'The file is ready.', '  I do it my way  ', 'I do it my way\u0301']) {
			panel.type(text);
			await ensure(() => panel.snapshot.text === text, 'input below the review threshold');
			assert.equal(panel.el('review').disabled, true);
			assert.equal(worker.dispatch({type: 'next', version: panel.snapshot.version, revision: panel.snapshot.revision}).status, 'blocked');
			assert.equal(panel.snapshot.batch, undefined);
		}
		panel.type('aaa bbb ccc ddd eee');
		await ensure(() => panel.snapshot.entryStatus === 'noise', 'repetitive filler with enough words');
		assert.equal(panel.el('review').disabled, true);
		assert.equal(panel.el('request').ownerDocument.getElementById('result-pane'), null);
		// Real extension registration, settings navigation, detector, archive and webview messages share one session.
		const dbFile = path.join(extension.storage,'review-logs.sqlite');
		assert.equal(fs.existsSync(dbFile),false,'disabled logging leaves no archive');
		assert(panel.el('open-logs').hidden && panel.el('info-id').disabled);
		assert.equal(panel.el('copy-id').disabled,false);
		await panel.hostReceive({type:'panel-page',page:'logs'}); panel.flush();
		assert(panel.el('logs-page').hidden);
		click('open-settings');
		await ensure(()=>extension.contexts.get('dwiNov.settingsTree'),'settings tree');
		assert.deepEqual(extension.tree.getChildren(),['UI','Advanced']);
		assert.deepEqual(extension.tree.getChildren('UI'), ['Editor']);
		assert.deepEqual(extension.tree.getChildren('Advanced'), ['Logging']);
		for (const root of extension.tree.getChildren()) assert.equal(extension.tree.getTreeItem(root).collapsibleState,1);
		const searchSettings = extension.commands.get('dwiNov.searchSettings');
		await searchSettings();
		assert(extension.contexts.get('dwiNov.settingsTree'),'cancel leaves the tree open');
		assert.deepEqual(extension.search.items.map(item=>item.label), ['UI.Editor.fontSize','Advanced.Logging.enabled','Advanced.Logging.source']);
		for (const result of extension.search.items) {
			const control = panel.el('settings-page').querySelector('[data-setting="'+result.key+'"]');
			const target = control.disabled ? control.parentElement : control;
			let focused = false; target.addEventListener('focus',()=>{focused=true;},{once:true});
			extension.search.selection = result.label; await searchSettings(); panel.flush();
			assert(focused,'search focuses '+result.label);
			assert(panel.el('open-logs').hidden);
			click('settings-back'); await ensure(()=>extension.contexts.get('dwiNov.settingsTree'),'back to search');
		}
		const leaf = extension.tree.getTreeItem('Logging');
		await extension.commands.get(leaf.command.command)(...leaf.command.arguments);
		await ensure(()=>!panel.el('settings-page').hidden,'logging settings');
		assert(panel.el('logging-source').disabled);
		for (const [key,value] of [['logging.source','markov'],['logging.enabled','true'],['editor.fontSize',73]]) {
			await panel.hostReceive({type:'panel-setting',key,value});
		}
		panel.flush();
		assert.equal(extension.config.size,0,'invalid edits and disabled source updates leave settings intact');
		panel.el('logging-enabled').checked=true; panel.fire('logging-enabled','change');
		await ensure(()=>!panel.el('logging-source').disabled,'enable Markov logging');
		click('focus-draft'); await ensure(()=>panel.el('settings-page').hidden,'back to draft');
		assert.equal(panel.el('open-logs').hidden,false);
		panel.type('I do it my way.');
		await ensure(() => panel.snapshot.canNext, 'five words and fifteen characters');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('step-2').hidden, 'clean input reaches step 2');
		assert.equal(panel.el('rewrite').disabled, false);
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore to input');
		const replacementSource = 'Please review teh existing changes today.';
		const replaceWord = (word, value) => {
			panel.el('source').querySelector(`[data-original="${word}"]`).click();
			click('custom');
			panel.el('replacement').value = value;
			panel.fire('replacement', 'input');
			panel.fire('correction', 'submit');
		};
		panel.type(replacementSource);
		await ensure(() => panel.snapshot.canNext, 'replacement regression input');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready', 'replacement regression review');
		replaceWord('teh', 'qxzv zqjx');
		const unresolved = () => [...panel.el('source').querySelectorAll('.unresolved')].map(mark => mark.textContent);
		await ensure(() => unresolved().join(' ') === 'qxzv zqjx', 'two independent replacement flags');
		assert(panel.el('rewrite').disabled);
		const blockedRewrite = panel.snapshot;
		assert.equal(worker.dispatch({type: 'rewrite-reviewed', version: blockedRewrite.version, revision: blockedRewrite.revision}).status, 'blocked');
		panel.el('source').querySelector('[data-original="qxzv"]').click();
		click('keep-once');
		await ensure(() => unresolved().join(' ') === 'zqjx', 'approval covers one replacement word');
		assert(panel.el('rewrite').disabled);
		replaceWord('zqjx', 'the');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('rewrite').disabled, 'correct the second replacement word');
		assert.equal(panel.snapshot.text, 'Please review qxzv the existing changes today.');
		assert.equal(rewrites, 0);
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore after replacement regression');
		panel.type(replacementSource);
		await ensure(() => panel.snapshot.canNext, 'repeated replacement input');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready', 'repeated replacement review');
		replaceWord('teh', 'mmmm mm');
		await ensure(() => unresolved().join(' ') === 'mmmm mm', 'each repeated word needs a decision');
		assert(panel.el('rewrite').disabled);
		assert.equal(panel.el('source').querySelector('[data-display="mm mm"]'), null);
		const repeated = panel.snapshot;
		assert.equal(worker.dispatch({type: 'rewrite-reviewed', version: repeated.version, revision: repeated.revision}).status, 'blocked');
		replaceWord('mmmm', 'the');
		await ensure(() => unresolved().join(' ') === 'mm', 'short repetition stays flagged after correcting its neighbour');
		assert(panel.el('rewrite').disabled);
		click('undo');
		await ensure(() => unresolved().join(' ') === 'mmmm mm', 'undo restores both repeated words');
		click('redo');
		await ensure(() => unresolved().join(' ') === 'mm', 'redo preserves the remaining flag');
		panel.el('source').querySelector('[data-original="mm"]').click();
		click('keep-once');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('rewrite').disabled, 'explicit approval clears repetition gate');
		assert.equal(panel.snapshot.text, 'Please review the mm existing changes today.');
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore after repeated replacement review');
		for (const [sentence, suggestion] of [
			['We ate luch at noon.', 'lunch'],
			['Good luch with the exam.', 'luck'],
		]) {
			panel.type(sentence);
			await ensure(() => panel.snapshot.canNext, 'context spelling input');
			click('review');
			await ensure(() => panel.snapshot.batch?.status === 'ready', 'context spelling review');
			assert.equal(panel.el('source').querySelector('[data-original="luch"] .candidate')?.dataset.display, suggestion);
			click('restore');
			await ensure(() => panel.snapshot.phase === 'draft', 'restore after context spelling review');
		}
		panel.type(source.slice(0, 8));
		panel.type(source);
		await ensure(() => panel.snapshot?.text === source && panel.snapshot.canNext, 'type-ahead convergence');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready', 'suggested edits');
		assert.equal(panel.el('source').textContent, source);
		assert.equal(panel.el('step-2').getAttribute('aria-current'), 'step');
		assert.deepEqual(unresolved(), ['blorfwzz', 'qxwzzjkk']);
		assert.equal(panel.el('rewrite').disabled, true);
		const ids = panel.snapshot.stepIds;
		assert.equal(new Set(ids).size,3);
		assert.equal(panel.el('info-step').textContent,'2 · Suggested edits');
		assert.equal(panel.el('info-id').textContent,ids[1]);
		click('copy-id'); await ensure(()=>extension.clipboard===ids[1],'copy compact UUID');
		click('info-id'); await ensure(()=>panel.el('log-runs').children.length>0,'lookup step ID');
		const listing = panel.delivered.findLast(m=>m.type==='log-list' && m.id===ids[1]);
		assert(listing.rows.every(r=>r.step===2 && !('body' in r) && !('run' in r)));
		const db = new (require('node:sqlite').DatabaseSync)(dbFile);
		try {
			assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs WHERE hex(substr(body,1,2))!='1F8B'").get().n,0);
			// Unrelated broken payloads must not prevent listing, or reading a different run.
			db.prepare("UPDATE runs SET body=x'FF' WHERE step_id=?").run(ids[0]);
			const row = listing.rows.find(r=>r.pass==='Review' && r.flags>0);
			assert(row);
			await panel.hostReceive({type:'log-read',id:ids[1],seq:row.seq,token:listing.token});
			panel.flush();
			const read = panel.delivered.findLast(m=>m.type==='log-read');
			assert.equal(read.run.text,source); assert.ok(read.run.findings.length);
			assert.ok(read.run.flags.some(f=>f.text==='qxwzzjkk'));
			await panel.hostReceive({type:'log-read',id:ids[0],seq:row.seq,token:listing.token});
			panel.flush(); assert.equal(panel.delivered.findLast(m=>m.type==='log-read').run,undefined);
			// Reuse a recorded payload to exercise the explorer across a complete page boundary.
			const copyRun = db.prepare(`INSERT INTO runs(step_id,step,source,revision,pass,time,flags,body)
				SELECT step_id,step,source,revision,pass,time,flags,body FROM runs WHERE seq=?`);
			for (let i=0; i<50; i++) copyRun.run(row.seq);
			const expected = db.prepare('SELECT seq FROM runs WHERE step_id=? ORDER BY seq DESC').all(ids[1]).map(run=>run.seq);
			await panel.hostReceive({type:'panel-page',page:'logs',id:ids[1]});
			await ensure(()=>!panel.el('log-more').hidden,'first page of recorded runs');
			assert.equal(panel.el('log-runs').children.length,50);
			click('log-more');
			await ensure(()=>panel.el('log-more').hidden,'final page of runs');
			assert.deepEqual([...panel.el('log-runs').children].map(run=>Number(run.dataset.seq)),expected);
		} finally { db.close(); }
		const loads=panel.outgoing.length;
		panel.el('log-query').value=ids[0]; panel.fire('log-query','input');
		assert(panel.el('log-explorer').hidden); assert.equal(panel.outgoing.length,loads);
		await panel.hostReceive({type:'panel-page',page:'logs',id:ids[2]});
		await ensure(()=>panel.delivered.some(m=>m.type==='log-list' && m.id===ids[2] && !m.rows.length),'known step with no runs');
		assert(panel.el('log-explorer').hidden);
		assert.equal(panel.el('log-runs').children.length,0);
		await panel.hostReceive({type:'panel-page',page:'logs',id:ids[1]});
		await ensure(()=>!panel.el('log-explorer').hidden,'lookup after an empty result');
		await panel.hostReceive({type:'panel-setting',key:'logging.source',value:'none'}); panel.flush();
		assert(panel.el('log-explorer').hidden && !panel.el('open-logs').hidden);
		await panel.hostReceive({type:'panel-setting',key:'logging.source',value:'markov'});
		await ensure(()=>!panel.el('log-explorer').hidden,'show runs for the selected source again');
		await panel.hostReceive({type:'panel-setting',key:'logging.enabled',value:false}); panel.flush();
		assert(panel.el('logs-page').hidden && panel.el('open-logs').hidden && panel.el('info-id').disabled);
		assert.equal(panel.el('step-2').getAttribute('aria-current'),'step');
		panel.el('source').querySelector('[data-display="spelling"]').click();
		const other = [...panel.el('suggestions').children].find(button => button.textContent === 'spring');
		other.click();
		await ensure(() => panel.el('source').querySelector('[data-display="spring"]'), 'alternative inline');
		click('undo');
		await ensure(() => panel.el('source').querySelector('[data-display="spelling"]') && panel.snapshot.batch?.status === 'ready', 'undo choice');
		click('warning');
		click('keep-once');
		await ensure(() => unresolved().join(' ') === 'qxwzzjkk', 'first Markov approval');
		click('warning');
		click('keep-once');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('rewrite').disabled, 'unblocked rewrite');
		projected = require('../out/core/text-review').projectText(source, panel.snapshot.batch.issues).text;
		assert.match(projected, /spelling/);
		click('rewrite');
		panel.outgoing.push(structuredClone(panel.outgoing[0]));
		await ensure(() => panel.snapshot.phase === 'proposal', 'inline rewrite');
		assert.equal(panel.el('rewrite-text').hidden, false);
		assert.equal(panel.el('rewrite-text').value, 'Suggested wording.');
		assert.equal(panel.el('request').ownerDocument.getElementById('rewrite-panel'), null);
		panel.el('rewrite-text').value = edited;
		panel.fire('rewrite-text','input');
		click('undo'); assert.equal(panel.el('rewrite-text').value, 'Suggested wording.');
		click('redo'); assert.equal(panel.el('rewrite-text').value, edited);
		const parent = panel.snapshot.history.activeBranch;
		const parentIds = panel.snapshot.stepIds;
		const previousRows = panel.snapshot.history.branches.length;
		click('step-1'); assert.equal(panel.el('step-input').value, source);
		click('step-2'); assert.equal(panel.el('step-2').getAttribute('aria-current'), 'step');
		assert.ok(panel.el('source').querySelector('del'));
		click('step-3'); assert.equal(panel.el('rewrite-text').value, edited);
		click('step-1');
		panel.el('step-input').value = 'aaa bbb ccc ddd eee'; panel.fire('step-input','input');
		await ensure(() => panel.el('notice').textContent.includes('Add a few words'), 'revisited input gate');
		assert.equal(panel.el('review').disabled, true);
		const variant = 'Please change the spelling in this draft.';
		panel.el('step-input').value = variant; panel.fire('step-input','input');
		await ensure(() => !panel.el('review').disabled,'edited input passes gate');
		click('review'); assert.ok(panel.el('archive-dialog').open);
		click('cancel-archive'); assert.equal(panel.el('archive-dialog').open,false);
		assert.equal(panel.snapshot.history.branches.length,previousRows);
		click('step-3'); assert.equal(panel.el('rewrite-text').value, edited);
		click('step-1'); assert.equal(panel.el('step-input').value,variant);
		click('review'); click('archive-input');
		panel.hostReceive(panel.outgoing.shift());
		assert.equal(panel.incoming.shift().status, 'accepted');
		panel.resume();
		await ensure(() => panel.snapshot.history.activeBranch !== parent && panel.snapshot.batch?.status === 'ready', 'confirmed fork');
		const newBranch = panel.snapshot.history.activeBranch;
		assert(panel.snapshot.stepIds.every(id=>!parentIds.includes(id)));
		assert.equal(panel.snapshot.history.branches.length,previousRows+1);
		assert.equal(panel.snapshot.text,variant); assert.equal(panel.el('step-3').hidden,true);
		branchRow(panel,panel.snapshot.history.branches.find(item=>item.id===parent).title).querySelector('.branch-title').click();
		await ensure(() => panel.snapshot.history.activeBranch === parent,'reopen archived steps');
		assert.equal(panel.el('rewrite-text').value,edited); assert.equal(panel.el('rewrite-text').hidden,false);
		click('step-1'); assert.equal(panel.el('step-input').value,source,'old input is intact after losing the archive acknowledgement');
		click('step-3');
		assert.equal(rewrites,1);
		assert.deepEqual(panel.snapshot.stepIds,parentIds);
		const proposal = panel.snapshot;
		assert.equal(worker.readWorkerInput(proposal.version), undefined);
		assert.equal(worker.dispatch({type:'confirm-rewrite', version:proposal.version, revision:proposal.revision,
			proposalId:proposal.rewrite.id, wording:edited}).status,'accepted');
		await ensure(()=>panel.snapshot.phase==='confirmed','worker confirmation remains explicit');
		assert.equal(worker.readWorkerInput(panel.snapshot.version).wording,edited);
		// Discard the alternative, then exercise the shared input and conflict protocol from a fresh first step.
		branchRow(panel,panel.snapshot.history.branches.find(item=>item.id===newBranch).title).querySelector('.branch-menu button').click();
		await ensure(() => !panel.snapshot.history.branches.some(item=>item.id===newBranch),'discard variant');
		click('restore'); await ensure(()=>panel.snapshot.phase==='draft','blank input');
		panel.type('This is the previous author input.');
		await ensure(()=>panel.snapshot.canNext,'ready for shared edits');
		let peer=sidebar(host);
		await until([peer],()=>peer.snapshot?.canNext,'peer sync');
		const version=panel.snapshot.version;

		// A second consumer shares the state and receives broadcasts. Competing edits use the same base version.
		const committed = peer.snapshot.text;
		panel.type('This is the first author edit.');
		peer.type('Other author edit.');
		await until([panel, peer], () => panel.snapshot.text === 'This is the first author edit.' &&
			peer.snapshot.text === panel.snapshot.text && peer.snapshot.canNext && !peer.outgoing.length, 'conflict acknowledgement');
		assert.equal(peer.el('request').value, 'This is the first author edit.');
		assert.ok(branchRow(peer, 'Other author edit.'));
		assert.equal(peer.el('review').disabled, false);
		assert.equal(peer.el('notice').textContent, '');
		assert.equal(peer.snapshot.workerInput, undefined);
		assert.equal(worker.readWorkerInput(version), undefined);
		assert.equal(worker.dispatch({ type: 'edit', text: 'Stale worker change.',
			version, revision: panel.snapshot.revision }).status, 'stale');
		assert.equal(peer.el('request').ownerDocument.getElementById('conflict'), null);
		assert.equal(peer.el('notice').closest('.source-pane'), peer.el('request').closest('.source-pane'));
		const saved = peer.state;
		peer.dispose();
		const reopened = sidebar(host, saved);
		await until([reopened], () => reopened.snapshot?.text === 'This is the first author edit.', 'conflict recovery after reopen');
		assert.ok(branchRow(reopened, 'Other author edit.'));
		assert.equal(reopened.el('review').disabled, false);
		assert.equal(reopened.el('request').value, 'This is the first author edit.');
		// Open the recovered fork, retain its base and return to the other branch at its original cursor.
		branchRow(reopened, 'Other author edit.').querySelector('.branch-title').click();
		reopened.hostReceive(reopened.outgoing.shift());
		assert.ok(reopened.incoming.shift(), 'simulate losing the acknowledgement after opening a copy');
		reopened.resume();
		await until([panel, reopened], () => reopened.snapshot.text === 'Other author edit.', 'open recovered fork');
		const activeCopy = reopened.snapshot.history.activeBranch;
		assert.equal(reopened.state.recoveredEdits.length, 0);
		reopened.fire('undo', 'click');
		await until([panel, reopened], () => reopened.snapshot.text === committed, 'undo recovered fork to its base');
		branchRow(reopened, 'This is the first author edit.').querySelector('.branch-title').click();
		await until([panel, reopened], () => panel.snapshot.text === 'This is the first author edit.', 'switch back');
		const dormant = reopened.snapshot.history.branches.find(branch => branch.id === activeCopy);
		assert.ok(dormant);
		branchRow(reopened, dormant.title).querySelector('.branch-title').click();
		await until([panel, reopened], () => reopened.snapshot.history.activeBranch === activeCopy, 'resume at the saved cursor');
		assert.ok(reopened.snapshot.history.canRedo);
		reopened.fire('redo', 'click');
		await until([panel, reopened], () => panel.snapshot.text === 'Other author edit.', 'redo in recovered fork');
		branchRow(reopened, 'This is the first author edit.').querySelector('.branch-title').click();
		await until([panel, reopened], () => panel.snapshot.text === 'This is the first author edit.', 'return to author');
		reopened.dispose();
		click('undo');
		await ensure(() => panel.snapshot.text === committed, 'shared history');
		assert.equal(panel.snapshot.workerInput, undefined);
		click('restore');
		await ensure(() => !panel.snapshot.text, 'restore original');
		assert.ok(panel.snapshot.history.canUndo);
		click('undo');
		await ensure(() => panel.snapshot.text === committed, 'undo restore');
		// Deliver a newer worker broadcast ahead of an older accepted edit acknowledgement.
		panel.type('Acknowledged source.');
		panel.hostReceive(panel.outgoing.shift());
		const accepted = worker.getSnapshot();
		assert.equal(accepted.text, 'Acknowledged source.');
		const response = worker.dispatch({ type: 'edit', text: 'Latest worker source.',
			revision: accepted.revision, version: accepted.version });
		assert.equal(response.status, 'accepted');
		assert.equal(panel.incoming.length, 2);
		panel.incoming.reverse();
		panel.flush();
		assert.equal(panel.el('request').value, worker.getSnapshot().text);
		assert.equal(panel.state.recoveredEdits.length, 0, 'an acknowledged edit has no unsaved text to recover');
		// Keep the client alive while its host acknowledgement is lost during hide/resume.
		panel.type('Delivered while hidden.');
		panel.hostReceive(panel.outgoing.shift());
		assert.equal(panel.incoming.shift().status, 'accepted');
		const hiddenVersion = worker.getSnapshot().version;
		panel.resume();
		panel.flush();
		assert.equal(panel.el('request').value, 'Delivered while hidden.');
		assert.equal(panel.state.recoveredEdits.length, 0);
		assert.equal(worker.getSnapshot().version, hiddenVersion);
		assert.ok(observed.length > 0 && observed.every((value, i) => !i || value > observed[i - 1]));
		console.log('PASS sidebar settings tree, compressed step logs, single-editor steps, draft restoration, concurrent edits and undo/redo');
	} finally {
		global.fetch = originalFetch;
		panel.dispose();
		unsubscribe();
		await extension.dispose();
	}
};
