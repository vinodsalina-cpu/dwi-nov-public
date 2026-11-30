const assert = require('node:assert/strict');
const { test } = require('node:test');
const { includeContextSources } = require('../out/core/context-sources');
const { ReviewWorkflow } = require('../out/core/review-workflow');

const rule = { id: 'rules', label: 'AGENTS.md', category: 'rules', content: 'Keep generated files out of scope.' };
const note = { id: 'note', label: 'Developer note', category: 'working-memory', content: 'Use the active filters.' };
const connector = { id: 'connector', label: 'Team issue tracker', category: 'connectors' };
const mcp = { id: 'mcp', label: 'Project server', category: 'mcp' };

test('includes selected material after the exact prompt and leaves references in the menu', () => {
	const wording = 'Export invoices as a CSV.\n';
	assert.equal(includeContextSources(wording, [connector, mcp]), wording);
	assert.equal(includeContextSources(wording, [rule, connector, note, mcp]),
		wording + '\n\nRelevant Context\n\n[Rules] AGENTS.md\nKeep generated files out of scope.\n\n' +
		'[Working Memory] Developer note\nUse the active filters.');
});

test('scopes context to its draft branch and invalidates stale selections and copies', () => {
	const workflow = new ReviewWorkflow();
	const send = (type, details) => {
		const { version, revision } = workflow.snapshot;
		return workflow.dispatch({ type, version, revision, ...details }).status;
	};
	assert.equal(send('edit', { text: 'Export invoices.' }), 'accepted');
	const { branchId, contextSources: original } = workflow;
	const originalStep = workflow.stepIds[0];
	const { version, revision } = workflow.snapshot;
	assert.equal(workflow.setContextSources(originalStep, original, [rule]), true);
	assert.equal(workflow.snapshot.version, version + 1);
	assert.equal(workflow.snapshot.revision, revision);
	assert.equal(workflow.setContextSources(originalStep, original, [note]), false);
	assert.equal(send('open-copy', { key: 'another-draft', base: 'Export invoices.', text: 'Add tests.' }), 'accepted');
	assert.deepEqual(workflow.contextSources, []);
	assert.equal(workflow.setContextSources(originalStep, workflow.contextSources, [note]), false);
	assert.equal(workflow.setContextSources(workflow.stepIds[0], workflow.contextSources, [note]), true);
	const checkpoint = workflow.exportCheckpoint();
	const reopened = new ReviewWorkflow();
	assert.equal(reopened.restoreCheckpoint(checkpoint), true);
	assert.deepEqual(reopened.contextSources, [note]);
	assert.equal(reopened.dispatch({type: 'open-branch', id: branchId, version: reopened.snapshot.version,
		revision: reopened.snapshot.revision}).status, 'accepted');
	assert.deepEqual(reopened.contextSources, [rule]);
	const malformed = structuredClone(checkpoint);
	malformed.branches[0].contextSources = [null];
	assert.equal(reopened.restoreCheckpoint(malformed), false);
	assert.deepEqual(reopened.contextSources, [rule]);
	assert.equal(send('open-branch', { id: branchId }), 'accepted');
	assert.deepEqual(workflow.contextSources, [rule]);
	assert.equal(workflow.setContextSources(originalStep, workflow.contextSources, []), true);
	assert.deepEqual(workflow.contextSources, []);
});

test('a context picker cannot attach to a replacement draft that also has no sources', () => {
	const workflow = new ReviewWorkflow();
	const previous = workflow.contextSources;
	const step = workflow.stepIds[0];
	assert.equal(workflow.restoreCheckpoint(null), true);
	assert.equal(workflow.branchId, 0);
	assert.equal(workflow.contextSources, previous);
	assert.equal(workflow.setContextSources(step, previous, [note]), false);
	assert.deepEqual(workflow.contextSources, []);
});

test('reopening any active branch preserves each branch’s text, tags and attached sources', () => {
	const cases = [
		{text: 'Export invoices.', tags: {task: 'TEST', criticality: 'high'}, sources: [rule]},
		{text: 'Fix the export.', tags: {task: 'FIX'}, sources: [note]},
		{text: 'Document the format.', tags: undefined, sources: []},
	];
	const original = new ReviewWorkflow();
	function send(flow, type, fields) {
		const {version, revision} = flow.snapshot;
		assert.equal(flow.dispatch({type, version, revision, ...fields}).status, 'accepted');
	}
	const ids = cases.map(({text, tags, sources}, index) => {
		if (index === 0) send(original, 'edit', {text});
		else send(original, 'open-copy', {key: String(index), base: cases[0].text, text});
		send(original, 'set-draft-tags', {stepId: original.stepIds[0], previous: original.snapshot.tags ?? {}, tags: tags ?? {}});
		assert.equal(original.setContextSources(original.stepIds[0], original.contextSources, sources), true);
		return original.branchId;
	});
	function select(flow, index) {
		if (flow.branchId !== ids[index]) send(flow, 'open-branch', {id: ids[index]});
	}
	for (let active = 0; active < cases.length; active++) {
		select(original, active);
		const serialized = JSON.stringify(original.exportCheckpoint());
		for (let next = 0; next < cases.length; next++) {
			const restored = new ReviewWorkflow();
			assert.equal(restored.restoreCheckpoint(JSON.parse(serialized)), true);
			assert.equal(restored.branchId, ids[active]);
			select(restored, next);
			const {text, tags, sources} = cases[next];
			assert.equal(restored.snapshot.text, text);
			assert.deepEqual(restored.snapshot.tags, tags);
			assert.deepEqual(restored.contextSources, sources);
		}
	}
});

test('open project decisions use distinct candidate values and concrete cross-file evidence', () => {
	const {attachedContextGaps} = require('../out/core/context-sources');
	const wording = 'Fetch data from an API and save in PostgreSQL. Retry once if the connection fails.';
	const doc = (id, content) => ({id, label:id, content, category:'repository'});
	const api = doc('api.md', 'GET /v1/orders\nThe same ID may appear again.\nDestination: TBD');
	const sql = doc('schema.sql', 'CREATE TABLE orders (\n id text PRIMARY KEY\n);');
	const setting = doc('project.md', 'Destination: orders');
	const gaps = sources => attachedContextGaps(wording, sources);
	assert.deepEqual(gaps([api]).map(g => g.field), ['Destination']);
	assert.deepEqual(gaps([api, sql, setting]).map(g => g.field), ['Existing ID policy', 'Connection retry scope']);
	assert.deepEqual(gaps([api, setting, doc('other', 'Destination: orders')]), []);
	assert.deepEqual(gaps([api, setting, doc('other', 'Destination: archive')])[0].alternatives, ['archive', 'orders']);
	assert.deepEqual(gaps([api, sql, setting, doc('rules', 'Connection retry scope: both\nExisting ID policy: reject')]), []);
	assert.deepEqual(gaps([api, sql, setting, doc('rules', 'Skip duplicate IDs.\nRetry both connections.')]), []);
	assert.deepEqual(gaps([api, sql, setting, doc('rules', 'Should we upsert?\nRetry API or database?')]).length, 2);
	assert.deepEqual(gaps([doc('api','GET /orders\nThe same ID will never appear again.'), sql]).map(g => g.field), ['Connection retry scope']);
	assert.deepEqual(gaps([doc('api.md','GET /v1/orders'), sql]).map(g => g.field), ['Connection retry scope']);
	assert.deepEqual(gaps([api, doc('schema.sql', 'CREATE TABLE t (name text);'), setting]).map(g => g.field), ['Connection retry scope']);
});

test('a closing action follows approved required notes and reports unavailable sources', () => {
  const {resolveAttachedContext} = require('../out/core/context-sources');
  const wording = 'Write a short update. Use the approved launch notes. Conclude with the client’s next step. Ask me if the notes leave it open.';
  const chosen = {id:'notes', label:'launch-notes.md', category:'repository', approved:true, content:'Client next action: Review the revised schedule.'};
  const stale = {id:chosen.id, label:chosen.label, category:chosen.category, approved:true, unavailable:true};
  const glossary = {id:'glossary', label:'glossary.md', category:'repository', approved:true, unavailable:true};
  const result = resolveAttachedContext(wording,[chosen,glossary]);
  assert.equal(result.blocked,undefined);
  assert.equal(result.gaps.length,0);
  assert.deepEqual(result.resolved[0].candidate, {value:'Review the revised schedule.', sources:[
    {sourceId:'notes', label:chosen.label, excerpt:chosen.content},
  ]});
  assert.match(resolveAttachedContext(wording,[stale,glossary]).blocked,/launch-notes\.md/);
  assert.doesNotMatch(resolveAttachedContext(wording,[stale,glossary]).blocked,/glossary/);
  assert.match(resolveAttachedContext(wording,[{...chosen, approved:undefined}]).blocked,/launch notes/);
});
