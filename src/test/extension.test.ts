import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

suite('Dwi Nov extension', () => {
	test('activates, contributes the view, and opens it', async () => {
		const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
		assert.ok(extension, 'Dwi Nov extension should be discoverable');

		await extension.activate();
		assert.strictEqual(extension.isActive, true);

		assert.deepStrictEqual(
			extension.packageJSON.contributes.viewsContainers.activitybar.map(
				(container: { id: string }) => container.id,
			),
			['dwiNov'],
		);
		assert.ok(extension.packageJSON.contributes.views.dwiNov.some((view: {id: string}) => view.id === 'dwi.projectContext'));
		assert.equal(extension.packageJSON.contributes.views.dwiNov.find((view: {id: string}) => view.id === 'dwi.projectContext')?.type, 'webview');
		assert.ok(extension.packageJSON.contributes.views.dwiNov.some((view: {id: string}) => view.id === 'dwi.projectPrompts'));

		const commands = await vscode.commands.getCommands(true);
		assert.ok(commands.includes('dwiNov.open'), 'Open command should be registered');
		assert.ok(commands.includes('dwiNov.openHome'), 'Home command should be registered');
		assert.ok(commands.includes('dwiNov.openRecents'), 'Recents command should be registered');
		assert.ok(extension.packageJSON.activationEvents.includes('onStartupFinished'), 'Home activates at startup');
		assert.ok(commands.includes('dwiNov.contextSources'), 'Context Sources should be registered');
		for (const command of ['dwi.projectContext.initialize', 'dwi.projectContext.new', 'dwi.projectContext.open', 'dwi.projectContext.complete', 'dwi.projectContext.archive', 'dwi.projectContext.restore', 'dwi.projectContext.reviewContext']) {
			assert.ok(commands.includes(command), `${command} should be registered`);
		}

		await vscode.commands.executeCommand('dwiNov.open');
		await vscode.commands.executeCommand('workbench.view.extension.dwiNov');
	});

	test('reselecting Scratch preserves its wording and undo history', async () => {
		const api = await vscode.extensions.getExtension<ReturnType<typeof import('../extension').activate>>('dwi-nov.dwi-nov')!.activate();
		const {version, revision} = api.getSnapshot();
		api.dispatch({type: 'edit', text: 'Keep this scratch wording.', version, revision});
		const before = api.getSnapshot();
		await vscode.commands.executeCommand('dwiNov.scratch');
		assert.equal(api.getSnapshot().text, before.text);
		assert.deepEqual(api.getSnapshot().history, before.history);
	});

	for (const mode of ['bundled-shared', 'bundled-separate']) {
		test(`rewrites in ${mode} mode, maps with packaged ModernBERT and releases the selected wording`, async function () {
			this.timeout(120_000);
			type Api = ReturnType<typeof import('../extension').activate>;
			const api = await vscode.extensions.getExtension<Api>('dwi-nov.dwi-nov')!.activate();
			const source = 'Please update the formatter. Please update the formatter.';
			const stamp = () => { const {version, revision} = api.getSnapshot(); return {version, revision}; };
			const wait = async (done: () => boolean) => {
				const deadline = Date.now() + 100_000;
				while (!done()) {
					assert.ok(Date.now() < deadline, api.getSnapshot().notice ?? 'ModernBERT timed out');
					await new Promise(resolve => setTimeout(resolve, 25));
				}
			};
			const config = vscode.workspace.getConfiguration('dwiNov');
			const previous = config.inspect<string>('formalRewrite')?.globalValue;
			try {
				await config.update('formalRewrite', mode, vscode.ConfigurationTarget.Global);
				api.dispatch({...stamp(), type: 'edit', text: source});
				api.dispatch({...stamp(), type: 'review'});
				for (const flag of api.getSnapshot().flags) api.dispatch({...stamp(), type: 'keep', start: flag.start, scope: 'occurrence'});
				assert.equal(api.dispatch({...stamp(), type: 'rewrite'}).status, 'accepted');
				await wait(() => api.getSnapshot().rewrite?.review.status === 'ready' || !!api.getSnapshot().notice && !api.getSnapshot().rewrite && api.getSnapshot().phase !== 'rewriting');
				const proposal = api.getSnapshot().rewrite;
				assert.ok(proposal, api.getSnapshot().notice);
				const proposed = proposal.proposed;
				assert.equal(proposed.match(/formatter/gi)?.length, 1, proposed);
				const proposalId = proposal!.id;
				const wording = 'Test the formatter.';
				api.dispatch({...stamp(), type: 'check-mapping', proposalId, wording});
				await wait(() => api.getSnapshot().mapping?.status !== 'checking');
				const mapping = api.getSnapshot().mapping;
				assert.ok(mapping && 'frame' in mapping, JSON.stringify(mapping));
				assert.ok(mapping.frame.evidence.length && mapping.frame.evidence.every(quote => wording.includes(quote)));
				const frame = {...mapping.frame, scope: ['developer supplied scope']};
				assert.equal(api.dispatch({...stamp(), type: 'save-mapping', proposalId, frameId: frame.id, editVersion: 0, frame}).status, 'accepted');
				assert.equal(api.readWorkerInput(api.getSnapshot().version), undefined);
				api.dispatch({...stamp(), type: 'back-from-mapping', proposalId});
				const keepSource = mode === 'bundled-separate';
				const selection = keepSource ? source : proposed;
				const confirmation = keepSource ? {type: 'keep-draft' as const, proposalId} :
					{type: 'confirm-rewrite' as const, proposalId, wording: proposed};
				assert.equal(api.dispatch({...stamp(), ...confirmation}).status, 'accepted');
				const input = api.readWorkerInput(api.getSnapshot().version)!;
				assert.equal(input.sourceText, source);
				assert.equal(input.wording, selection);
				assert.equal(input.approval.kind, keepSource ? 'source' : 'proposal');
				const replayed = input.changes.slice().reverse().reduce((text, edit) =>
					text.slice(0, edit.rangeOffset) + edit.text + text.slice(edit.rangeOffset + edit.rangeLength), source);
				assert.equal(replayed, selection);
			} finally {
				api.dispatch({...stamp(), type: 'restore'});
				await config.update('formalRewrite', previous, vscode.ConfigurationTarget.Global);
			}
		});
	}

	test('routes real Step 3 assessments through a typed answer and three-attempt recovery', async function () {
		this.timeout(120_000);
		type Api = ReturnType<typeof import('../extension').activate>;
		const api = await vscode.extensions.getExtension<Api>('dwi-nov.dwi-nov')!.activate();
		type Payload<T> = T extends {version: number; revision: number} ? Omit<T, 'version' | 'revision'> : never;
		function send(command: Payload<Parameters<Api['dispatch']>[0]>) {
			const {version, revision} = api.getSnapshot();
			return api.dispatch({...command, version, revision});
		}
		async function settled() {
			const deadline = Date.now() + 30_000;
			while (Date.now() < deadline) {
				const result = api.getSnapshot().clarification;
				if (result && result.status !== 'checking' && result.status !== 'resume') return result;
				await new Promise(resolve => setTimeout(resolve, 25));
			}
			assert.fail(api.getSnapshot().notice ?? 'Step 3 did not finish.');
		}
		async function start(text: string) {
			assert.equal(send({type:'edit', text}).status, 'accepted');
			assert.equal(send({type:'review'}).status, 'accepted');
			for (const flag of api.getSnapshot().flags) send({type:'keep', start:flag.start, scope:'occurrence'});
			assert.equal(send({type:'use-reviewed-wording'}).status, 'accepted');
			return settled();
		}

		try {
			await vscode.commands.executeCommand('dwiNov.scratch');
			const duration = await start('Keep the shared link active for TBD days.');
			assert.equal(duration.status, 'questions');
			assert.ok(duration.mapping, 'partial mapping stays available during clarification');
			assert.ok(duration.question);
			assert.equal(send({type:'submit-clarification', questionId:duration.question.id, input:'NaNdays'}).status, 'invalid');
			assert.equal(send({type:'submit-clarification', questionId:duration.question.id, input:'14 days'}).status, 'accepted');
			const ready = await settled();
			assert.equal(ready.status, 'ready');
			assert.equal(ready.mapping?.wording, 'Keep the shared link active for 14 days.');
			assert.deepEqual(ready.decisions, [{question:'How many days?', answer:'14 days'}]);
			for (const shorthand of ['dont', 'DONT']) {
				const wording = `Please ${shorthand} update the affected file.`;
				const question = await start(wording);
				assert.equal(question.status, 'questions');
				assert.ok(question.mapping, 'wording advice leaves the partial mapping editable');
				assert.ok(question.question);
				assert.equal(question.wording, api.getSnapshot().rewrite!.proposed);
				assert.equal(send({type:'review-step-three-wording', proposalId:api.getSnapshot().rewrite!.id,
					wording:"Please don't update the affected file."}).status, 'accepted');
				const corrected = await settled();
				assert.equal(corrected.status, 'questions');
				assert.ok(corrected.question);
				assert.equal(corrected.wording, "Please don't update the affected file.");
			}
			await vscode.commands.executeCommand('dwiNov.scratch');
			let recovery = await start('Could you please fix that thing from before?');
			for (let i = 0; i < 3; i++) {
				assert.equal(recovery.status, 'questions');
				assert.equal(recovery.total, 3);
				assert.equal(recovery.position, i);
				assert.ok(recovery.question);
				assert.equal(send({type:'submit-clarification', questionId:recovery.question.id, input:'Same thing.'}).status, 'accepted');
				recovery = await settled();
			}
			assert.equal(recovery.status, 'blocked');
			assert.ok(recovery.mapping, 'recovery preserves the partial mapping');
		} finally { await vscode.commands.executeCommand('dwiNov.scratch'); }
	});

	test('persists, reopens, archives and restores a project prompt through the native host', async function () {
		type Api = ReturnType<typeof import('../extension').activate>;
		const extension = vscode.extensions.getExtension<Api>('dwi-nov.dwi-nov')!;
		const api = await extension.activate();
		const views = api.projectContext;
		assert.ok(views, 'production activation registers Project Context');
		const root = vscode.workspace.workspaceFolders![0];
		const projectId = await views.initializeRoot(root.uri, 'Extension host fixture');
		assert.ok(projectId);
		assert.deepEqual(await views.homeState(), {canStartProjectPrompt: true, hasRecentPrompts: false}, 'Home omits the card when there is no saved prompt');
		const children = await views.getChildren();
		assert.ok(children.some(node => node.label === 'Extension host fixture'), 'active project header is visible at the tree root');
		assert.ok(children.some(node => node.label === 'New prompt'), 'active project actions are visible at the tree root');
		const created = await api.createProjectPrompt(projectId, 'Durable checkpoint');
		assert.ok(created);
		const promptId = created.promptId;
		assert.equal((await views.homeState()).lastPrompt, undefined, 'creating a blank prompt does not fill Home');
		await vscode.commands.executeCommand('dwi.projectContext.open', {projectId, promptId});
		const text = 'A durable prompt checkpoint for the extension host.';
		let snapshot = api.getSnapshot();
		assert.equal(api.dispatch({type: 'edit', text, version: snapshot.version, revision: snapshot.revision}).status, 'accepted', 'edit dispatch is accepted');
		assert.equal(api.getSnapshot().text, text, 'live prompt contains the edit');
		const deadline = Date.now() + 5_000;
		let stored = await views.readPrompt(projectId, promptId);
		while (stored?.value && (stored.value as {checkpoint?: {current?: {current?: {text?: string}}}}).checkpoint?.current?.current?.text !== text && Date.now() < deadline) {
			await new Promise(resolve => setTimeout(resolve, 50));
			stored = await views.readPrompt(projectId, promptId);
		}
		assert.equal((stored?.value as {checkpoint?: {current?: {current?: {text?: string}}}} | undefined)?.checkpoint?.current?.current?.text, text, 'saved checkpoint contains the edited prompt');
		const lastPrompt = (await views.homeState()).lastPrompt;
		assert.equal(lastPrompt?.promptId, promptId, 'Home finds the saved prompt before it has been reopened');
		assert.equal(lastPrompt?.title, 'Durable checkpoint');
		await vscode.commands.executeCommand('dwiNov.scratch');
		assert.equal(api.getSnapshot().text, '');
		await vscode.commands.executeCommand('dwi.projectContext.archive', {projectId, promptId});
		assert.equal((await views.homeState()).lastPrompt, undefined, 'Home omits an archived prompt');
		await vscode.commands.executeCommand('dwi.projectContext.restore', {projectId, promptId});
		await vscode.commands.executeCommand('dwi.projectContext.open', {projectId, promptId});
		snapshot = api.getSnapshot();
		assert.equal(snapshot.text, text);
		stored = await views.readPrompt(projectId, promptId);
		assert.equal((stored?.value as {checkpoint?: {current?: {current?: {text?: string}}}} | undefined)?.checkpoint?.current?.current?.text, text, 'restored checkpoint retains the edited prompt');
		assert.ok(stored);
		const originalCheckpoint = (stored.value as {checkpoint: unknown}).checkpoint;
		const older = await views.workingPrompts();
		assert.equal(older.length, 1);
		for (let index = 0; index < 13; index++) {
			await views.createPrompt(projectId, 'Recent draft ' + (index + 1), originalCheckpoint);
		}
		const all = await views.workingPrompts();
		assert.equal(all.length, 14);
		await views.touchPrompt(projectId, promptId);
		assert.deepEqual(await views.workingPrompts(), all, 'reading a draft does not change saved order');
		const hidden = all.find(item => item.promptId !== promptId)!;
		await views.hideRecent(projectId, hidden.promptId);
		assert.equal((await views.workingPrompts()).length, 13);
		const scratch = await views.createPrompt(projectId, 'Empty');
		assert.ok(scratch);
		assert.equal((await views.workingPrompts()).length, 13);
		const exact = 'A durable prompt for the agent.\n\nInclude only the requested context.\n';
		const current = await views.readPrompt(projectId, promptId);
		assert.ok(current);
		await views.savePrompt(projectId, promptId, originalCheckpoint, current.revision, exact);
		assert.equal((await views.workingPrompts()).length, 12);
		await vscode.commands.executeCommand('dwi.projectContext.copyFinal', {projectId, promptId});
		assert.equal(await vscode.env.clipboard.readText(), exact);
	});
});
