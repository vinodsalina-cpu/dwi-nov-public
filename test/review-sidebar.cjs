const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const { setTimeout: delay } = require('node:timers/promises');
const { parseHTML } = require('linkedom');
const { envelope, replaceAll } = require('./helpers/model-result.cjs');

function activateExtension(clarifications = false) {
	let provider, editorModule, contextMenuModule, tree, changed, clipboard;
	const commands = new Map(), contexts = new Map(), config = new Map();
	const search = {items: [], selection: undefined};
	const parse = {pause:false, release:undefined, signal:undefined};
	const storage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dwi-review-logs-'));
	const disposable = { dispose() {} };
	const vscode = {
		Uri: { joinPath: (...parts) => path.join(...parts.map(x=>x.fsPath ?? x)) }, ViewColumn: {Active: -1},
		window: { registerWebviewViewProvider(_id, value) { provider = value; return disposable; },
			registerTreeDataProvider(_id,value) { tree = value; return disposable; }, showWarningMessage(message) { throw Error(message); },
			async showQuickPick(items) {
				search.items = items;
				const label = Array.isArray(search.selection) ? search.selection.shift() : search.selection;
				return items.find(item => (item.label ?? item) === label);
			},
			async showInputBox() { return search.input; } },
		workspace: {getConfiguration: () => ({ get: (key, fallback) => config.get(key) ?? fallback,
			update: async (key,value) => { config.set(key,value); changed?.({affectsConfiguration:()=>true}); } }),
			onDidChangeConfiguration(fn) { changed=fn; return disposable; },
			registerTextDocumentContentProvider() { return disposable; } },
		env: {clipboard:{writeText: async text => { if (parse.clipboardError) throw Error('clipboard unavailable'); clipboard = text; }}}, ConfigurationTarget: {Global:1},
		TreeItem: class { constructor(label,collapsibleState) { Object.assign(this,{label,collapsibleState}); } },
		TreeItemCollapsibleState: {Expanded:2,Collapsed:1,None:0},
		QuickPickItemKind: {Separator:-1},
		commands: { registerCommand(id,fn) { commands.set(id,fn); return disposable; },
			async executeCommand(id,...args) { if (id==='setContext') contexts.set(...args); else return commands.get(id)?.(...args); } },
	};
	function loadExtensionModule(entry) {
		const filename = require.resolve(entry);
		const host = new Module(filename, module);
		host.filename = filename;
		host.paths = module.paths;
		const load = host.require.bind(host);
		host.require = name => {
			if (name === 'vscode') return vscode;
			if (name === './review-editor') return editorModule;
			if (name === './context-source-menu') return contextMenuModule;
			if (name === './clarification-resources') return loadExtensionModule('../out/clarification-resources');
			return load(name);
		};
		host._compile(fs.readFileSync(filename, 'utf8'), filename);
		return host.exports;
	}
	editorModule = loadExtensionModule('../out/review-editor');
	contextMenuModule = loadExtensionModule('../out/context-source-menu');
	const extension = loadExtensionModule('../out/extension');
	const subscriptions = [];
	const mapPrompt = async (wording, signal, id) => {
		if (parse.pause) { parse.signal = signal; await new Promise(resolve => {parse.release = resolve;}); }
		return require('../out/core/prompt-mapping').readPromptMapping({root_intent: 'OTHER', task_intents: ['OTHER'],
			actions: [wording], scope: [], constraints: [], evidence: [wording], unresolved: parse.questions ?? [], needs_context: !!parse.questions?.length}, wording, id, 'parser');
	};
	const {localServices} = require('../out/core/review-workflow');
	const worker = extension.activateReview({ extensionUri: {fsPath:path.resolve(__dirname, '..')}, globalStorageUri:{fsPath:storage}, subscriptions },
		{...localServices, harper: (draft, signal) => parse.harper ? parse.harper(draft, signal) : localServices.harper(draft, signal),
			rewrite: async request => parse.rewrite?.(request) ?? {...envelope(request), kind:'unchanged'}, mapPrompt, ...(clarifications && {stepThree:{map:mapPrompt}})});
	return { provider, worker, tree, parse, config, contexts, commands, storage, search, get clipboard() {return clipboard;},
		async dispose() { for (const item of subscriptions) item.dispose(); await extension.deactivate(); fs.rmSync(storage,{recursive:true,force:true}); } };
}

// The extension and webview run their actual message handlers. Only VS Code IPC and browser layout are substituted.
function mockView() {
	let receive, close;
	const incoming = [];
	const webview = {cspSource:'test-host',asWebviewUri:uri=>uri,
		onDidReceiveMessage(handler) {receive=handler;return {dispose(){receive=undefined;}};},
		postMessage(message) {incoming.push(structuredClone(message));return Promise.resolve(true);}};
	const view = {webview, reveal(){}, dispose(){close?.();}, onDidDispose(handler){close=handler;return {dispose(){}};}};
	return {view,incoming,hostReceive:message=>receive(message),dispose:()=>view.dispose()};
}
function sidebar(provider, savedState, existing) {
	let state=savedState, snapshot;
	const shell=existing ?? mockView(), {incoming,hostReceive,dispose}=shell;
	const outgoing=[],delivered=[], webview=shell.view.webview;
	if (!existing) provider.resolveWebviewView(shell.view);
	const { window, document } = parseHTML(webview.html);
	document.hasFocus = () => true;
	const listSpace = document.getElementById('recents-list-space');
	let recentsHeight = 268, fitRecents;
	Object.defineProperty(listSpace, 'clientHeight', {get: () => recentsHeight});
	window.getComputedStyle = () => ({paddingTop: '8px', paddingBottom: '8px', getPropertyValue: () => '42px'});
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
		ResizeObserver: class { constructor(callback) { this.callback = callback; } observe(target) { if (target === listSpace) fitRecents = this.callback; } },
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
		resizeRecents(height) { recentsHeight = height; fitRecents(); },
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

async function verifyRecentsTiming() {
	const extension = activateExtension();
	const host = extension.provider;
	const row = promptId => ({projectId: 'project', promptId, title: promptId, updatedAt: '2026-11-25T12:00:00Z'});
	const reads = [], actions = [];
	let notify;
	host.panels.onDidChangeListings = listener => { notify = listener; return {dispose() {}}; };
	host.panels.recentPrompts = () => new Promise((resolve, reject) => reads.push({
		finish: ids => resolve({rows: ids.map(row)}), reject
	}));
	host.panels.recentAction = (action, prompt) => new Promise((resolve, reject) => {
		actions.push({action, id: prompt.promptId, resolve, reject});
	});
	const panel = sidebar(host);
	const settle = async () => { await delay(0); panel.flush(); };
	const title = () => panel.el('recents-list').querySelector('.recents-title');
	const archive = () => {
		panel.el('recents-list').querySelector('.recents-more').click();
		panel.el('recents-menu').querySelector('[data-action="archive"]').click();
		panel.flush();
	};
	try {
		panel.flush(); panel.fire('focus-recents', 'click'); panel.flush();
		reads.at(-1).finish(['a','b','c']); await settle();
		for (const [first, second, backgroundFirst] of [['a','b',true], ['b','c',false]]) {
			archive();
			const action = actions.at(-1), count = actions.length;
			assert.deepEqual([action.action, action.id], ['archive', first]);
			notify(); reads.at(-1).reject(new Error('read failed')); await settle();
			assert.match(panel.el('recents-status').textContent, /Could not load/);
			void panel.hostReceive({type: 'recents-state'});
			reads.at(-1).finish([first,second,'d']); await settle();
			title().click(); panel.flush();
			assert.equal(actions.length, count, 'reading rows or failing to read them must not complete an action');
			action.resolve(); await settle();
			const foreground = reads.at(-1);
			notify();
			const background = reads.at(-1);
			assert.notEqual(foreground, background);
			if (backgroundFirst) { background.finish([second,'c']); await settle(); foreground.finish([first,second]); }
			else { foreground.finish([first,second]); await settle(); background.finish([second,'d']); }
			await settle();
			assert.equal(title().title, second, 'late foreground data cannot restore an archived row');
		}

		title().click(); panel.flush();
		assert.deepEqual([actions.at(-1).action,actions.at(-1).id], ['continue','c']);
		actions.at(-1).reject(new Error('Checkout unavailable')); await settle();
		assert.equal(panel.el('recents-status').textContent, 'Checkout unavailable');
		panel.el('recents-list').querySelector('.recents-more').click();
		panel.el('recents-menu').querySelector('[data-action="summarise"]').click(); panel.flush();
		const old = actions.at(-1);
		assert.equal(old.action, 'summarise');
		panel.fire('focus-draft','click'); panel.flush();
		panel.fire('focus-recents','click'); panel.flush();
		reads.at(-1).finish(['c']); await settle();
		title().click(); panel.flush();
		assert.match(panel.el('recents-status').textContent, /still running/);
		old.resolve({title:'Old visit', lines:[]}); await settle();
		assert.ok(!panel.el('recents-summary').open, 'an old summary cannot open on a later visit');
		title().click(); panel.flush();
		assert.equal(actions.at(-1).action,'continue','the later visit can retry');
		actions.at(-1).resolve(); await settle(); reads.at(-1).finish([]); await settle();
	} finally {
		panel.dispose();
		await extension.dispose();
	}
}

module.exports = async function verifySidebar() {
	await verifyRecentsTiming();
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
	let modelWording = 'Suggested wording.';
	const formalInputs = [];
	let rewriteNext = false, failFirstRewrite = true, rewrites = 0;
	extension.parse.rewrite = request => {
		formalInputs.push(request.source.text);
		if (failFirstRewrite) {
			failFirstRewrite = false;
			throw new Error('Could not reach local Qwen. Check that Ollama is running and try again.');
		}
		if (!rewriteNext) return {...envelope(request), kind:'unchanged'};
		rewriteNext = false;
		rewrites++;
		assert.equal(request.source.text, projected);
		return replaceAll(request, modelWording);
	};
	try {
		await ensure(() => panel.snapshot?.phase === 'draft', 'initial sync');
		click('focus-home');
		await ensure(() => !panel.el('home-page').hidden && !panel.el('home-new-prompt').disabled, 'Home loads without a saved prompt');
		assert.equal(panel.el('focus-home').getAttribute('aria-current'), 'page');
		assert.equal(panel.el('home-last').hidden, true);
		assert.equal(panel.el('home-recents').hidden, true);
		const saveWarning = 'The current draft could not be saved. Showing the last saved prompts.';
		panel.incoming.push({type: 'home-state', state: {hasRecentPrompts: false, canStartProjectPrompt: true, saveWarning,
			lastPrompt: {projectId: 'project', promptId: 'done', title: 'Completed', project: 'Project'}}});
		panel.flush();
		assert.equal(panel.el('home-status').textContent, saveWarning);
		assert.equal(panel.el('home-last').hidden, false);
		assert.equal(panel.el('home-recents').hidden, true);
		click('focus-recents');
		await ensure(() => panel.el('recents-status').textContent === 'No drafts to continue.', 'empty Recents');
		panel.incoming.push({type: 'recents-state', rows: [], saveWarning});
		panel.flush();
		assert.equal(panel.el('recents-status').textContent, saveWarning);
		assert.equal(panel.el('focus-recents').getAttribute('aria-current'), 'page');
		const rows = Array.from({length: 14}, (_, i) => ({
			projectId: 'project', promptId: 'draft-' + i, title: 'Draft ' + (i + 1),
			updatedAt: new Date(2026, 10, 25 - Math.floor(i / 7), 9, 14 - i).toISOString(),
		}));
		panel.incoming.push({type: 'recents-state', rows});
		panel.flush();
		const list = panel.el('recents-list');
		assert.equal(list.children.length, 5);
		const firstDay = list.querySelector('.recents-clock').dataset.day;
		click('recents-all');
		assert.equal(panel.el('recents-range').textContent, '1–6 of 14');
		click('recents-next');
		assert.equal(panel.el('recents-range').textContent, '7–12 of 14');
		assert.equal(list.querySelector('.recents-clock').dataset.day, firstDay);
		assert.notEqual(list.lastElementChild.querySelector('.recents-clock').dataset.day, firstDay);
		click('recents-next');
		assert.equal(panel.el('recents-range').textContent, '13–14 of 14');
		panel.resizeRecents(184);
		assert.equal(panel.el('recents-range').textContent, '13–14 of 14');
		click('recents-prev');
		assert.equal(panel.el('recents-range').textContent, '9–12 of 14');
		list.querySelector('.recents-more').click();
		assert.equal(list.querySelector('.recents-more').getAttribute('aria-expanded'), 'true');
		panel.el('recents-menu').querySelector('[data-action="summarise"]').click();
		assert.deepEqual(panel.outgoing.pop(), {type:'recents-action', action:'summarise', projectId:'project', promptId:'draft-8', token:1});
		panel.incoming.push({type:'recents-result', token:1, summary:{title:'Draft 9', lines:[{label:'Objective', text:'Review a draft.'}]}});
		panel.flush();
		assert.equal(panel.el('recents-summary').open, true);
		assert.equal(panel.el('recents-summary-body').querySelector('dd').textContent, 'Review a draft.');
		panel.el('recents-summary').close();
		list.querySelector('.recents-more').click();
		panel.el('recents-menu').querySelector('[data-action="archive"]').click();
		assert.deepEqual(panel.outgoing.pop(), {type:'recents-action', action:'archive', projectId:'project', promptId:'draft-8', token:2});
		panel.incoming.push({type:'recents-result', token:2}, {type:'recents-state', rows:rows.filter((_, index) => index !== 8)});
		panel.flush();
		assert.equal(list.firstElementChild.querySelector('.recents-title').title, 'Draft 10');
		list.querySelector('.recents-title').click();
		assert.deepEqual(panel.outgoing.pop(), {type:'recents-action', action:'continue', projectId:'project', promptId:'draft-9', token:3});
		click('focus-draft');
		await ensure(() => panel.el('home-page').hidden, 'draft remains available from the sidebar');
		assert.equal(panel.el('request').hidden, false);
		assert.equal(panel.el('request').ownerDocument.getElementById('result-pane'), null);
		assert.equal(panel.el('review').disabled, true);
		require('./draft-tags.cjs')(panel);
		const request = panel.el('request');
		request.value = 'Fetch #';
		request.selectionStart = request.selectionEnd = request.value.length;
		request.setRangeText = (value, start, end) => { request.value = request.value.slice(0, start) + value + request.value.slice(end); };
		const attach = new request.ownerDocument.defaultView.Event('beforeinput', {bubbles:true, cancelable:true});
		Object.assign(attach, {inputType:'insertText', data:'@'});
		request.dispatchEvent(attach);
		assert.ok(attach.defaultPrevented);
		assert.equal(request.value, 'Fetch ');
		assert.deepEqual(panel.outgoing.pop(), {type:'attach-repository-file', stepId:panel.snapshot.stepIds[0]});
		panel.flush();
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
		click('focus-home');
		await ensure(() => !panel.el('home-page').hidden, 'Home opens from an existing Scratch draft');
		click('home-scratch');
		await ensure(() => panel.el('home-page').hidden, 'Open Scratch returns to the existing draft');
		assert.equal(panel.el('request').value, 'aaa bbb ccc ddd eee');
		click('open-project-context');
		await ensure(() => extension.contexts.get('dwiNov.projectContextOpen'), 'Project Context rail navigation');
		await extension.commands.get('dwiNov.returnToDraft')();
		panel.flush();
		assert.equal(extension.contexts.get('dwiNov.projectContextOpen'), false);
		assert.equal(panel.el('request').value, 'aaa bbb ccc ddd eee');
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
		await ensure(() => panel.snapshot.notice?.includes('Could not reach local Qwen'), 'mandatory rewrite failure is visible');
		assert.equal(panel.el('step-2').getAttribute('aria-current'), 'step');
		assert.equal(panel.snapshot.rewrite, undefined);
		assert.equal(panel.el('copy-prompt').hidden, true);
		click('step-3');
		assert.equal(panel.el('step-2').getAttribute('aria-current'), 'step');
		click('review');
		await ensure(() => panel.snapshot.rewrite?.review.status === 'ready', 'retry opens Step 3 with the checked wording');
		assert.equal(panel.el('step-3').getAttribute('aria-current'), 'step');
		assert.equal(panel.snapshot.rewrite.proposed, 'I do it my way.');
		assert.deepEqual(formalInputs, ['I do it my way.', 'I do it my way.']);
		click('step-2');
		assert.equal(panel.el('step-2').getAttribute('aria-current'), 'step');
		assert.equal(panel.el('source').textContent, 'I do it my way.');
		assert.equal(panel.el('review').disabled, false);
		assert.deepEqual([...panel.el('review').parentElement.querySelectorAll('button')].filter(b => !b.hidden).map(b => b.textContent), ['Next']);
		click('review');
		assert.equal(panel.el('step-3').getAttribute('aria-current'), 'step');
		click('step-1');
		click('review');
		assert.equal(panel.el('step-3').getAttribute('aria-current'), 'step');
		extension.parse.pause = true;
		click('check-mapping');
		await ensure(() => panel.snapshot.mapping?.status === 'checking', 'pending model check');
		const checking = panel;
		await until([panel,checking], () => checking.el('message').textContent.includes('Checking'), 'loading view');
		checking.el('mapping-back').click();
		await until([panel,checking], () => !panel.snapshot.mapping, 'Back to revise during inference');
		assert.equal(extension.parse.signal.aborted, true);
		extension.parse.release(); extension.parse.pause = false;
		await delay(0); assert.equal(worker.getSnapshot().mapping, undefined);
		assert.equal(panel.el('rewrite-text').value, 'I do it my way.');
		click('check-mapping');
		await ensure(() => panel.snapshot.mapping?.status === 'mapped', 'editable mapping');
		const rule = panel;
		const ruleReady = (fn,label) => until([panel,rule],fn,label);
		await ruleReady(() => rule.el('summary').textContent.includes('I do it my way.'),'validated summary in editor');
		assert.equal(rule.el('original').textContent,'I do it my way.');
		assert.ok(!rule.el('details').open);
		assert.deepEqual([...rule.el('summary').querySelectorAll('h3')].map(h=>h.textContent),['Objective']);
		rule.el('details').open = true;
		const form = rule.el('fields');
		assert.equal(form.textContent.includes('Needs context'), false);
		const fields = title => [...form.querySelectorAll('fieldset')].find(field => field.querySelector('legend').textContent === title);
		for (const label of ['Targets','Scope','Conditions','Exceptions','Constraints','Quantities','Comparators','Literals','Unresolved points','Supporting quotes']) assert.ok(fields(label),label);
		function enter(input,value) { input.value=value;input.dispatchEvent(new input.ownerDocument.defaultView.Event('input',{bubbles:true})); }
		fields('Exceptions').querySelector('button').click();enter(fields('Exceptions').querySelector('textarea'),'except automated tests');
		fields('Scope').querySelector('button').click();
		enter(fields('Scope').querySelector('textarea'),'Only the developer-selected file');
		const quote=fields('Supporting quotes').querySelector('textarea');
		enter(quote,'invented quote'); rule.el('save').click();
		await ruleReady(()=>rule.el('message').textContent.includes('exact quote'),'unquoted evidence rejected');
		assert.equal(fields('Scope').querySelector('textarea').value,'Only the developer-selected file');
		enter(quote,'my way'); rule.el('save').click();
		await ruleReady(() => panel.snapshot.mapping?.editVersion === 1,'edited mapping saved');
		assert.deepEqual(panel.snapshot.mapping.frame.scope,['Only the developer-selected file']);
		assert.deepEqual(panel.snapshot.mapping.frame.exceptions,['except automated tests']);
		assert.deepEqual(panel.snapshot.mapping.parsed.scope,[]);
		assert.equal(worker.readWorkerInput(panel.snapshot.version),undefined);
		assert.ok(rule.el('summary').textContent.includes('except automated tests'));
		rule.el('mapping-back').click(); await ruleReady(() => !panel.snapshot.mapping, 'return to wording');
		click('check-mapping');
		await ensure(() => panel.snapshot.mapping?.editVersion === 1, 'saved mapping restored for same wording');
		click('mapping-back'); await ensure(() => !panel.snapshot.mapping, 'back from saved frame');
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore to input');
		const brief = 'Export invoices for the billing team.\nCompleted:\n- Invoice API\nDeferred:\n- PDF export\nQueued:\n- Test CSV quotes';
		panel.type(brief); await ensure(() => panel.snapshot.canNext, 'structured brief ready');
		click('review'); await ensure(() => panel.snapshot.batch?.status === 'ready', 'structured brief reviewed');
		click('review'); await ensure(() => panel.snapshot.rewrite?.review.status === 'ready', 'tree input ready');
		assert.ok(panel.el('tools').hidden && !panel.el('tree-input').hidden && panel.el('tree-mappings').hidden);
		const checkInputActions = hidden => {
			for (const id of ['rewrite-input','input-history']) assert.equal(panel.el(id).hidden, hidden, id);
		};
		checkInputActions(false);
		click('input-node'); checkInputActions(true);
		click('input-node'); checkInputActions(false);
		click('mappings-node');
		await ensure(() => panel.snapshot.mapping?.status === 'mapped', 'inline mapping complete');
		assert.ok(panel.el('tree-input').hidden && !panel.el('tree-mappings').hidden);
		checkInputActions(true);
		assert.equal(panel.el('step-3').getAttribute('aria-current'), 'step');
		click('node-completed');
		const mappingNodes = panel.el('mapping-nodes');
		assert.ok(mappingNodes.textContent.includes('PDF export'));
		const action = label => [...mappingNodes.querySelectorAll('button')].find(b => b.textContent === label);
		action('Edit').click();
		const queue = mappingNodes.querySelector('textarea[aria-label="Queued"]');
		enter(queue,'Test CSV quotes\nCheck filters'); action('Done').click();
		await ensure(() => panel.snapshot.mapping?.editVersion === 1, 'work state edits saved');
		assert.deepEqual(panel.snapshot.mapping.frame.reviewFields.queued,['Test CSV quotes','Check filters']);
		assert.equal(worker.readWorkerInput(panel.snapshot.version),undefined);
		click('node-objective'); assert.equal(panel.el('node-completed').getAttribute('aria-expanded'),'false');
		click('input-node'); checkInputActions(false);
		click('input-history'); assert.ok(!panel.el('input-versions').hidden);
		assert.ok(panel.el('input-versions').textContent.includes(brief)); click('input-history');

		click('check-mapping');
		await ensure(() => !panel.el('mapping-review').hidden, 'open preview of edited mapping');
		const preview = panel;
		await until([panel,preview], () => preview.el('summary').textContent.includes('Check filters'),'preview uses edited work state');
		preview.el('mapping-back').click(); await until([panel,preview], () => !panel.snapshot.mapping,'return from preview');
		click('restore'); await ensure(() => panel.snapshot.phase === 'draft','blank draft after mapping');
		extension.parse.questions = ['Which registry?', 'Which release channel?'];
		panel.type('Publish the package after approval.');
		await ensure(() => panel.snapshot.canNext, 'clarification flow source ready');
		click('review'); await ensure(() => panel.snapshot.batch?.status === 'ready','review clarifying request');
		click('review'); await ensure(() => panel.snapshot.rewrite?.review.status === 'ready','clarifying request reaches Step 3');
		click('check-mapping'); await ensure(() => panel.snapshot.mapping?.status === 'needs-revision','questions available');
		const qa = panel;
		const qaReady = (f, label) => until([panel,qa], f, label);
		await qaReady(() => !qa.el('clarify').hidden && qa.el('question').textContent === 'Which registry?', 'first question');
		assert.ok(qa.el('copy-prompt').hidden);
		const submit = text => {enter(qa.el('answer'),text); qa.fire('clarify','submit');};
		submit('Internal registry');
		await qaReady(() => qa.el('question').textContent === 'Which release channel?', 'second question');
		submit('Stable');
		await qaReady(() => !qa.el('final-view').hidden,'final prompt after both answers');
		assert.ok(qa.el('original').textContent.includes('Internal registry'));
		assert.ok(qa.el('original').textContent.includes('Stable'));
		qa.el('copy-prompt').click();
		await qaReady(() => extension.clipboard === qa.el('original').textContent,'copy exactly the preview');
		const reviewedWording = extension.clipboard;
		extension.search.selection = 'Working Memory';
		extension.search.input = 'Retain the existing support window.';
		await extension.commands.get('dwiNov.contextSources')();
		await qaReady(() => qa.el('original').textContent.includes('Retain the existing support window.'), 'local context in preview');
		extension.search.selection = 'MCP';
		extension.search.input = 'Release reference';
		await extension.commands.get('dwiNov.contextSources')();
		qa.flush();
		assert.equal(qa.el('original').textContent, reviewedWording +
			'\n\nRelevant Context\n\n[Working Memory] Developer note\nRetain the existing support window.');
		qa.el('copy-prompt').click();
		await qaReady(() => extension.clipboard === qa.el('original').textContent, 'copy the reviewed prompt with context');
		for (const name of ['Developer note', 'Release reference']) {
			extension.search.selection = [name, 'Remove source'];
			await extension.commands.get('dwiNov.contextSources')();
		}
		await qaReady(() => qa.el('original').textContent === reviewedWording, 'restore the preview after source removal');
		assert.equal(worker.readWorkerInput(panel.snapshot.version),undefined);
		qa.el('mapping-back').click(); await qaReady(() => !panel.snapshot.mapping,'back after answers');
		click('check-mapping'); await ensure(() => panel.snapshot.mapping?.answers?.length === 2,'same wording retains answers');
		const stamp = () => ({version: worker.getSnapshot().version, revision: worker.getSnapshot().revision});
		const proposalId = worker.getSnapshot().rewrite.id;
		assert.equal(worker.dispatch({...stamp(), type:'confirm-rewrite', proposalId, wording:'Publish the package after approval.'}).status, 'blocked');
		assert.equal(worker.dispatch({...stamp(), type:'confirm-rewrite', proposalId, wording:reviewedWording}).status, 'accepted');
		await ensure(() => worker.getSnapshot().rewrite.review.status === 'ready', 'composed prompt checked');
		assert.equal(worker.readWorkerInput(worker.getSnapshot().version), undefined, 'checking is not approval');
		assert.equal(worker.dispatch({...stamp(), type:'confirm-rewrite', proposalId, wording:reviewedWording}).status, 'accepted');
		assert.equal(worker.readWorkerInput(worker.getSnapshot().version).wording, reviewedWording, 'approved worker input equals the copied prompt');
		assert.equal(worker.dispatch({...stamp(), type:'restore'}).status, 'accepted');
		await ensure(() => panel.snapshot.phase === 'draft','new source clears answers');
		delete extension.parse.questions;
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
		const unresolved = () => [...panel.el('source').querySelectorAll('.unresolved')].map(mark => mark.textContent);
		panel.el('source').querySelector('[data-original="teh"]').click();
		click('custom');
		for (const value of ['', ' ', 'th3', 'é', 'the!']) {
			panel.el('replacement').value = value;
			panel.fire('replacement', 'input');
			assert(panel.el('replace').disabled, JSON.stringify(value));
		}
		const replacementField = panel.el('replacement');
		replacementField.value = '';
		replacementField.selectionStart = replacementField.selectionEnd = 0;
		const paste = new replacementField.ownerDocument.defaultView.Event('paste', {bubbles: true, cancelable: true});
		paste.clipboardData = {getData: () => 'mmmm\u00a0mm\nmore'};
		replacementField.dispatchEvent(paste);
		assert.equal(panel.el('replacement').value, 'mmmm');
		replacementField.selectionStart = replacementField.selectionEnd = 4;
		const extra = new replacementField.ownerDocument.defaultView.Event('beforeinput', {bubbles: true, cancelable: true});
		Object.assign(extra, {inputType: 'insertText', data: 'm'});
		replacementField.dispatchEvent(extra);
		assert(extra.defaultPrevented, 'typing after the clipped word is rejected');
		panel.fire('correction', 'submit');
		await ensure(() => unresolved().join(' ') === 'mmmm', 'clipped replacement retains one unresolved word');
		assert(panel.el('review').disabled);
		assert.equal(panel.snapshot.text, 'Please review mmmm existing changes today.');
		assert.equal(panel.el('source').querySelector('[data-display="mm mm"]'), null);
		const repeated = panel.snapshot;
		assert.equal(worker.dispatch({type: 'rewrite-reviewed', version: repeated.version, revision: repeated.revision}).status, 'blocked');
		assert.deepEqual(worker.readReplacementAttempts().map(item => item.kind), ['multiple-words']);
		replaceWord('mmmm', 'The');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('review').disabled, 'valid correction clears repetition gate');
		assert.equal(panel.snapshot.text, 'Please review The existing changes today.');
		assert.deepEqual(worker.readReplacementAttempts().map(item => item.kind), ['multiple-words', 'casing-mismatch']);
		click('undo');
		await ensure(() => unresolved().join(' ') === 'mmmm', 'undo restores repeated word');
		click('redo');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('review').disabled, 'redo restores valid replacement');
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore after one-word replacement review');
		const minorDraft = 'please dont run teh tests today.';
		const annotation = word => panel.el('source').querySelector(`[data-original="${word}"]`);
		panel.type(minorDraft);
		await ensure(() => panel.snapshot.canNext, 'minor correction draft');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready', 'minor correction review');
		assert.equal(panel.snapshot.input, minorDraft);
		for (const [original, correction] of [['please', 'Please'], ['dont', "don't"]]) {
			assert.ok(annotation(original).classList.contains('minor-correction'), original);
			assert.equal(annotation(original).querySelector('.candidate').dataset.display, correction);
		}
		assert.ok(!annotation('teh').classList.contains('minor-correction'));
		annotation('please').click();
		click('apply-candidate');
		await ensure(() => panel.snapshot.text.startsWith('Please') && panel.snapshot.batch?.status === 'ready', 'apply casing to the draft');
		assert.equal(panel.snapshot.input, minorDraft, 'keep the submitted Block 1 wording');
		annotation('dont').click();
		click('keep-once');
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !annotation('dont'), 'keep original contraction spelling');
		assert.equal(panel.snapshot.text, 'Please dont run teh tests today.');
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore after minor corrections');

		panel.type('We dnt need to change the test.');
		await ensure(() => panel.snapshot.canNext, 'abbreviated contraction input');
		click('review');
		await ensure(() => panel.snapshot.batch?.status === 'ready', 'abbreviated contraction review');
		annotation('dnt').click();
		const contraction = [...panel.el('suggestions').children].find(button => button.textContent === "don't");
		assert.ok(contraction);
		contraction.click();
		await ensure(() => annotation('dnt')?.classList.contains('minor-correction'), 'selected contraction switches to blue');
		click('apply-candidate');
		await ensure(() => panel.snapshot.text === "We don't need to change the test." && panel.snapshot.batch?.status === 'ready', 'apply selected contraction');
		click('restore');
		await ensure(() => panel.snapshot.phase === 'draft', 'restore after abbreviated contraction');
		for (const [sentence, suggestion, closeMatch] of [
			['We ate luch at noon.', 'lunch'],
			['Good luch with the exam.', 'luck'],
			['We had to count on luch.', 'lunch', 'luck'],
		]) {
			panel.type(sentence);
			await ensure(() => panel.snapshot.canNext, 'context spelling input');
			click('review');
			await ensure(() => panel.snapshot.batch?.status === 'ready', 'context spelling review');
			assert.equal(annotation('luch').querySelector('.candidate').dataset.display, suggestion);
			annotation('luch').click();
			const buttons = () => [...panel.el('suggestions').children];
			const candidate = word => buttons().find(button => button.textContent === word);
			const emphasis = word => Number.parseFloat(candidate(word).style.getPropertyValue('--candidate-emphasis'));
			assert.equal(emphasis(suggestion), 100);
			assert.ok(emphasis('lush') < 30);
			if (closeMatch) {
				assert.deepEqual(buttons().map(button => button.textContent), ['lunch', 'lush', closeMatch]);
				const closeEmphasis = emphasis(closeMatch);
				assert.ok(closeEmphasis > 65);
				candidate(closeMatch).click();
				await ensure(() => annotation('luch')?.querySelector('.candidate')?.dataset.display === closeMatch, 'choose another strong context match');
				assert.equal(candidate(closeMatch).getAttribute('aria-pressed'), 'true');
				assert.equal(emphasis(closeMatch), closeEmphasis);
				assert.equal(emphasis(suggestion), 100);
			}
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
		assert.equal(panel.el('review').disabled, true);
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
		await ensure(() => panel.snapshot.batch?.status === 'ready' && !panel.el('review').disabled, 'unblocked rewrite');
		projected = require('../out/core/text-review').projectText(source, panel.snapshot.batch.issues).text;
		assert.match(projected, /spelling/);
		click('review'); await ensure(() => panel.snapshot.rewrite?.review.status === 'ready', 'reviewed wording in Step 3');
		assert.equal(formalInputs.at(-1), projected);
		rewriteNext = true;
		panel.el('rewrite-input').click();
		panel.outgoing.push(structuredClone(panel.outgoing[0]));
		await ensure(() => panel.snapshot.phase === 'proposal' && panel.snapshot.rewrite.proposed === modelWording && panel.snapshot.rewrite.review.status === 'ready', 'checked inline rewrite');
		assert.equal(panel.el('input-read').textContent, 'Suggested wording.');
		assert.ok(panel.el('tools').hidden);
		panel.fire('input-read','dblclick');
		assert.equal(panel.el('rewrite-text').hidden, false);
		assert.equal(panel.el('rewrite-text').value, 'Suggested wording.');
		const stepActions = () => [...panel.el('check-mapping').parentElement.querySelectorAll('button')].filter(b => !b.hidden).map(b => b.textContent);
		assert.deepEqual(stepActions(), ['Next']);
		assert.equal(panel.el('request').ownerDocument.getElementById('rewrite-panel'), null);
		panel.el('rewrite-text').value = edited;
		panel.fire('rewrite-text','input');
		assert.deepEqual(stepActions(), ['Next']);
		click('undo'); assert.equal(panel.el('rewrite-text').value, 'Suggested wording.');
		click('redo'); assert.equal(panel.el('rewrite-text').value, edited);
		click('done-wording');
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
		await ensure(() => panel.snapshot.history.activeBranch !== parent && panel.snapshot.rewrite?.review.status === 'ready', 'clean fork reaches Step 3');
		const newBranch = panel.snapshot.history.activeBranch;
		assert(panel.snapshot.stepIds.every(id=>!parentIds.includes(id)));
		assert.equal(panel.snapshot.history.branches.length,previousRows+1);
		assert.equal(panel.snapshot.text,variant); assert.equal(panel.el('step-3').getAttribute('aria-current'),'step');
		branchRow(panel,panel.snapshot.history.branches.find(item=>item.id===parent).title).querySelector('.branch-title').click();
		await ensure(() => panel.snapshot.history.activeBranch === parent,'reopen archived steps');
		assert.equal(panel.el('input-read').textContent,edited); assert.equal(panel.el('tree-input').hidden,false);
		click('step-1'); assert.equal(panel.el('step-input').value,source,'old input is intact after losing the archive acknowledgement');
		click('step-3');
		assert.equal(rewrites,1);
		assert.deepEqual(panel.snapshot.stepIds,parentIds);
		click('check-mapping');
		await ensure(() => panel.snapshot.mapping?.status === 'mapped', 'map the restored edited wording');
		assert.equal(panel.snapshot.rewrite.checkedWording, edited);
		assert.equal(worker.readWorkerInput(panel.snapshot.version), undefined);
		click('mapping-back');
		await ensure(() => !panel.snapshot.mapping, 'back to the edited draft');
		assert.equal(panel.el('rewrite-text').value, edited);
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
		// Native textareas normalize CRLF. Mapping still uses the exact proposal, including after undo.
		modelWording = '  Suggested wording.\r\n';
		for (const undoEdit of [false, true]) {
			click('restore'); await ensure(() => panel.snapshot.phase === 'draft', 'fresh mapping flow');
			panel.type('Please check this clear request now.');
			await ensure(() => panel.snapshot.canNext, 'ready approval source');
			click('review'); await ensure(() => panel.snapshot.batch?.status === 'ready', 'reviewed approval source');
			projected = require('../out/core/text-review').projectText(panel.snapshot.text, panel.snapshot.batch.issues).text;
			click('review'); await ensure(() => panel.snapshot.rewrite?.review.status === 'ready', 'reviewed wording in Step 3');
			assert.equal(formalInputs.at(-1), projected);
			rewriteNext = true;
			panel.el('rewrite-input').click(); await ensure(() => panel.snapshot.rewrite?.proposed === modelWording && panel.snapshot.rewrite.review.status === 'ready', 'checked exact proposal');
			assert.equal(worker.readWorkerInput(panel.snapshot.version), undefined);
			if (undoEdit) {
				panel.el('rewrite-text').value = 'Temporary human wording.'; panel.fire('rewrite-text', 'input');
				click('undo');
				panel.el('rewrite-text').value = modelWording.replace(/\r\n/g, '\n'); // Browser normalization, not an edit.
			}
			click('check-mapping');
			await ensure(() => panel.snapshot.mapping?.status === 'mapped', 'map exact proposal');
			assert.equal(panel.snapshot.rewrite.checkedWording, modelWording);
			assert.equal(panel.el('original').textContent, modelWording);
			click('copy-prompt');
			await ensure(() => extension.clipboard === modelWording, 'copy preserves whitespace and CRLF');
			assert.equal(worker.readWorkerInput(panel.snapshot.version), undefined);
			click('mapping-back'); await ensure(() => !panel.snapshot.mapping, 'return to proposal');
		}
		assert.ok(observed.length > 0 && observed.every((value, i) => !i || value > observed[i - 1]));
		console.log('PASS sidebar settings tree, compressed step logs, single-editor steps, draft restoration, concurrent edits and undo/redo');
	} finally {
		panel.dispose();
		unsubscribe();
		await extension.dispose();
	}
	const ready = activateExtension(true);
	const clarificationPanel = sidebar(ready.provider);
	try {
		const text = 'Please review the parser documentation today.';
		const waitFor = (done, name) => until([clarificationPanel], done, name);
		await waitFor(() => clarificationPanel.snapshot, 'Step 3 test sync');
		clarificationPanel.type(text);
		await waitFor(() => clarificationPanel.snapshot.canNext, 'Step 3 test wording');
		clarificationPanel.fire('review', 'click');
		await waitFor(() => clarificationPanel.snapshot.clarification?.status === 'ready', 'reviewed wording is ready');
		clarificationPanel.fire('check-mapping', 'click');
		await waitFor(() => !clarificationPanel.el('mapping-review').hidden, 'final prompt preview');
		assert.equal(clarificationPanel.el('original').textContent, text);
		assert.equal(clarificationPanel.snapshot.mapping, undefined, 'ready Step 3 needs no second mapping');
		assert.equal(clarificationPanel.el('review-details').hasAttribute('open'), false);
		const click = id => { clarificationPanel.fire(id, 'click'); clarificationPanel.flush(); };
		const status = value => clarificationPanel.el('final-status').textContent.includes(value);
		click('copy-prompt');
		await waitFor(() => ready.clipboard === text && status('Copied.'), 'copy exact Scratch wording');
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);

		// Exercise the provider's real save/clipboard sequencing with injected side effects.
		let saved = 'saved sentinel', saves = 0, releaseSave, failSave = true;
		ready.provider.panels.saveAgentReadyCopy = async value => {
			saves++;
			if (failSave) throw Error('save unavailable');
			if (releaseSave === null) await new Promise(resolve => { releaseSave = resolve; });
			saved = value;
			return true;
		};
		click('copy-prompt');
		await waitFor(() => status('Could not save'), 'save failure is visible');
		assert.equal(saved, 'saved sentinel');
		failSave = false;
		ready.parse.clipboardError = true;
		click('copy-prompt');
		await waitFor(() => status('Saved. Clipboard copy failed.'), 'clipboard failure after a successful save');
		assert.equal(saved, text);
		ready.parse.clipboardError = false;

		releaseSave = null;
		click('copy-prompt'); click('copy-prompt');
		assert.equal(saves, 3, 'duplicate click only starts one save');
		const old = clarificationPanel.snapshot.finalPreview;
		const copy = {type:'copy-prompt', requestId:100, ...old};
		const approval = {type:'confirm-rewrite', requestId:101, ...old};
		releaseSave(); await waitFor(() => status('Saved and copied.'), 'copy completes without approval');
		assert.equal(ready.worker.readWorkerInput(old.version), undefined);
		const oldAcknowledgement = clarificationPanel.delivered.findLast(message =>
			message.type === 'copy-result' && message.ok && message.version === old.version);
		assert.ok(oldAcknowledgement);

		click('mapping-back');
		assert.equal(clarificationPanel.el('step-3').getAttribute('aria-current'), 'step');
		const tree = clarificationPanel.el('tree-mappings');
		if (tree.hidden) click('mappings-node');
		click('node-objective');
		[...tree.querySelectorAll('button')].find(button => button.textContent === 'Edit').click();
		clarificationPanel.flush();
		await clarificationPanel.hostReceive(copy);
		await clarificationPanel.hostReceive(approval);
		clarificationPanel.flush();
		assert.equal(saves, 3, 'dirty mapping blocks copy');
		assert.equal(ready.worker.readWorkerInput(old.version), undefined, 'dirty mapping blocks approval');
		const field = tree.querySelector('textarea[aria-label="Objective"]');
		field.value = text + ' Keep the examples.';
		field.dispatchEvent(new field.ownerDocument.defaultView.Event('input', {bubbles:true}));
		[...tree.querySelectorAll('button')].find(button => button.textContent === 'Done').click();
		await waitFor(() => clarificationPanel.snapshot.finalPreview?.text?.includes('Keep the examples.'), 'changed mapping ready');
		click('check-mapping');
		assert.ok(!status('Saved and copied.'), 'no previous revision copy feedback');
		const clipboard = ready.clipboard;
		await clarificationPanel.hostReceive(copy);
		await clarificationPanel.hostReceive(approval);
		clarificationPanel.flush();
		assert.equal(saves, 3, 'stale copy leaves the saved final alone');
		assert.equal(saved, text);
		assert.equal(ready.clipboard, clipboard);
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		clarificationPanel.incoming.push(oldAcknowledgement); clarificationPanel.flush();
		assert.ok(!status('Saved and copied.'), 'stale acknowledgement cannot mark the new result copied');

		const displayed = clarificationPanel.el('original').textContent;
		click('copy-prompt');
		await waitFor(() => saved === displayed && ready.clipboard === displayed, 'saved final and clipboard equal preview');
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		assert.equal(clarificationPanel.el('approve-for-worker').textContent, 'Approve for worker');
		let failCheck;
		ready.parse.harper = () => new Promise((_resolve,reject) => { failCheck = reject; });
		click('approve-for-worker');
		await waitFor(() => !!failCheck && status('Checking wording'), 'approval waits for validation');
		assert.ok(clarificationPanel.el('approve-for-worker').disabled);
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		failCheck(Error('wording check failed'));
		await waitFor(() => status('Wording check failed'), 'failed validation is visible');
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		delete ready.parse.harper;
		click('approve-for-worker');
		await waitFor(() => clarificationPanel.snapshot.finalPreview?.approval === 'ready', 'explicit check retry finishes');
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		click('approve-for-worker');
		await waitFor(() => ready.worker.readWorkerInput(clarificationPanel.snapshot.version)?.wording === displayed, 'explicit approval releases the visible text');
		click('mapping-back');
		assert.equal(clarificationPanel.el('step-3').getAttribute('aria-current'), 'step');
		assert.equal(ready.worker.readWorkerInput(clarificationPanel.snapshot.version), undefined);
		assert.equal(clarificationPanel.snapshot.finalPreview.text, displayed, 'returning to revise preserves the saved edit');
	} finally {
		clarificationPanel.dispose();
		await ready.dispose();
	}
	const scratch = activateExtension(true);
	const scratchPanel = sidebar(scratch.provider);
	try {
		const waitFor = (done, name) => until([scratchPanel], done, name);
		await waitFor(() => scratchPanel.snapshot, 'Scratch review sync');
		scratchPanel.type('Update the affected file for the billing export.');
		await waitFor(() => scratchPanel.snapshot.canNext, 'Scratch wording ready');
		scratchPanel.fire('review', 'click');
		await waitFor(() => scratchPanel.snapshot.clarification?.status === 'questions', 'Scratch file question');
		assert.equal(scratchPanel.el('mappings-node').disabled, false, 'partial mapping can be opened');
		scratchPanel.fire('mappings-node', 'click');
		assert.equal(scratchPanel.el('tree-mappings').hidden, false);
		assert.equal(scratchPanel.el('clarification-row').hidden, false, 'question remains reachable beside mapping');
		scratchPanel.fire('clarification-node', 'click');
		assert.equal(scratchPanel.el('tree-clarification').hidden, false);
		const question = scratchPanel.snapshot.clarification.question.id;
		const reference = scratchPanel.el('clarification-reference');
		assert.equal(reference.hidden, true);
		scratch.search.selection = 'Working Memory';
		scratch.search.input = 'The billing export is implemented in export.ts.';
		await scratch.commands.get('dwiNov.contextSources')();
		await waitFor(() => !reference.hidden && !reference.disabled, 'attachment reference available');
		assert.equal(reference.textContent, 'Developer note');
		assert.equal(scratchPanel.snapshot.clarification.question.id, question);
		scratch.search.selection = ['Developer note', 'Remove source'];
		await scratch.commands.get('dwiNov.contextSources')();
		await waitFor(() => scratchPanel.snapshot.clarification?.status === 'questions' && reference.hidden, 'removed attachment reference cleared');
	} finally {
		scratchPanel.dispose();
		await scratch.dispose();
	}
};
