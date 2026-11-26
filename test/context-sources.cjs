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
	const { version, revision } = workflow.snapshot;
	assert.equal(workflow.setContextSources(branchId, original, [rule]), true);
	assert.equal(workflow.snapshot.version, version + 1);
	assert.equal(workflow.snapshot.revision, revision);
	assert.equal(workflow.setContextSources(branchId, original, [note]), false);
	assert.equal(send('open-copy', { key: 'another-draft', base: 'Export invoices.', text: 'Add tests.' }), 'accepted');
	assert.deepEqual(workflow.contextSources, []);
	assert.equal(workflow.setContextSources(branchId, workflow.contextSources, [note]), false);
	const otherBranch = workflow.branchId;
	assert.equal(workflow.setContextSources(otherBranch, workflow.contextSources, [note]), true);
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
	assert.equal(workflow.setContextSources(branchId, workflow.contextSources, []), true);
	assert.deepEqual(workflow.contextSources, []);
});
