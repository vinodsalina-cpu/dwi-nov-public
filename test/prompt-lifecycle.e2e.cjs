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
});
