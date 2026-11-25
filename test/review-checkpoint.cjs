const assert = require('node:assert/strict');
const { ReviewWorkflow } = require('../out/core/review-workflow');
const { replaceAll } = require('./helpers/model-result.cjs');

function provider() {
	const calls = {harper: 0, rewrite: 0, mapping: 0};
	return {calls, services: { harper: async draft => { calls.harper++; return { ...draft, findings: [] }; },
		rewrite: async request => { calls.rewrite++; return replaceAll(request, 'Update the documented request carefully.'); },
		mapPrompt: async (wording, _signal, id) => { calls.mapping++; return {id, root_intent:'FIX', task_intents:['FIX'], needs_context:false,
			evidence:[wording], actions:[wording], scope:[], constraints:[], unresolved:[], modalities:['unspecified'], targets:[], conditions:[],
			exceptions:[], quantities:[], comparators:[], literals:[]}; }} };
}

function send(flow, type, extra = {}) {
	const { version, revision } = flow.snapshot;
	return flow.dispatch({ type, version, revision, ...extra });
}

async function main() {
	const {services, calls} = provider();
	const flow = new ReviewWorkflow(services);
	assert.equal(send(flow, 'edit', { text: 'A draft with enough words to review.' }).status, 'accepted');
	assert.equal(send(flow, 'review').status, 'accepted');
	assert.equal(send(flow, 'edit', { text: 'A revised draft with enough words to review.' }).status, 'accepted');
	const saved = JSON.parse(JSON.stringify(flow.exportCheckpoint()));
	const restored = new ReviewWorkflow(services);
	assert.equal(restored.restoreCheckpoint(saved), true);
	assert.equal(restored.snapshot.text, flow.snapshot.text);
	assert.equal(restored.snapshot.history.undoCount, flow.snapshot.history.undoCount);
	assert.equal(send(restored, 'undo').status, 'accepted');
	assert.equal(restored.snapshot.text, 'A draft with enough words to review.');
	assert.equal(restored.snapshot.workerInput, undefined);

	// A nonzero active branch is serialized as current state, with only parked branches in branches.
	const branchFlow = new ReviewWorkflow(services);
	send(branchFlow, 'edit', {text:'A branch draft with enough words to review.'});
	send(branchFlow, 'review');
	assert.equal(send(branchFlow, 'open-copy', {key:'copy-fixture', base:'A branch source with enough words to review.', text:'A branch draft with enough words to review.'}).status, 'accepted');
	const branchSaved = JSON.parse(JSON.stringify(branchFlow.exportCheckpoint()));
	assert.notEqual(branchSaved.activeBranch, 0);
	assert.equal(branchSaved.branches.some(branch => branch.id === branchSaved.activeBranch), false);
	assert.equal(typeof branchSaved.copyKey, 'string');
	const branchRestored = new ReviewWorkflow(services);
	assert.equal(branchRestored.restoreCheckpoint(branchSaved), true);
	assert.equal(branchRestored.snapshot.history.activeBranch, branchSaved.activeBranch);
	assert.equal(branchRestored.snapshot.history.activeCopyKey, branchSaved.copyKey);

	const busy = new ReviewWorkflow(services);
	send(busy, 'edit', { text: 'A draft with enough words to review.' });
	send(busy, 'review');
	send(busy, 'rewrite');
	const interrupted = busy.exportCheckpoint();
	assert.equal(interrupted.interrupted, true);
	const resumed = new ReviewWorkflow(services);
	assert.equal(resumed.restoreCheckpoint(interrupted), true);
	assert.equal(resumed.snapshot.phase, 'draft');
	assert.equal(resumed.snapshot.workerInput, undefined);
	const proposal = new ReviewWorkflow(services);
	const issue = (type, extra = {}) => { const {version, revision} = proposal.snapshot; return proposal.dispatch({type, version, revision, ...extra}); };
	issue('edit', {text:'Please fix the request documentation.'});
	issue('review');
	await new Promise(resolve => setTimeout(resolve, 250));
	issue('rewrite');
	await new Promise(resolve => setTimeout(resolve, 250));
	assert.equal(proposal.snapshot.rewrite.proposed, 'Update the documented request carefully.');
	await new Promise(resolve => setTimeout(resolve, 250));
	let current = proposal.snapshot;
	if (current.rewrite.review.status !== 'ready') throw new Error('proposal wording review did not complete');
	assert.equal(issue('check-mapping', {proposalId:current.rewrite.id, wording:current.rewrite.proposed}).status, 'accepted');
	await new Promise(resolve => setTimeout(resolve, 250));
	current = proposal.snapshot;
	if (current.mapping.status === 'checking') throw new Error('prompt mapping did not complete');
	const approvedMapping = {id:'saved-frame', root_intent:'FIX', task_intents:['FIX'], needs_context:false,
		evidence:[current.rewrite.proposed], actions:[current.rewrite.proposed], scope:[], constraints:[], unresolved:[], modalities:['unspecified'],
		targets:[], conditions:[], exceptions:[], quantities:[], comparators:[], literals:[]};
	approvedMapping.id = current.mapping.frame.id;
	assert.equal(issue('save-mapping', {proposalId:current.rewrite.id, frameId:current.mappingId, editVersion:current.mapping.editVersion, frame:approvedMapping}).status, 'accepted');
	current = proposal.snapshot;
	assert.ok(current.mapping);
	assert.equal(issue('back-from-mapping', {proposalId:current.rewrite.id}).status, 'accepted');
	current = proposal.snapshot;
	assert.equal(issue('confirm-rewrite', {proposalId:current.rewrite.id, wording:current.rewrite.proposed}).status, 'accepted');
	current = proposal.snapshot;
	assert.ok(current.workerInput);
	assert.equal(current.workerInput.mapping.id, approvedMapping.id);
	const callsBeforeRestore = {...calls};
	const savedProposal = JSON.parse(JSON.stringify(proposal.exportCheckpoint()));
	const reloaded = new ReviewWorkflow(services);
	assert.equal(reloaded.restoreCheckpoint(savedProposal), true);
	assert.deepEqual(calls, callsBeforeRestore, 'restore performs no provider calls');
	assert.equal(reloaded.snapshot.phase, 'confirmed');
	assert.equal(reloaded.snapshot.workerInput.wording, 'Update the documented request carefully.');
	assert.equal(reloaded.snapshot.workerInput.mapping.id, approvedMapping.id);
	assert.equal(reloaded.snapshot.workerInput.revision, reloaded.snapshot.revision);
	const malformed = JSON.parse(JSON.stringify(savedProposal));
	malformed.current.current.approvals.push({id:0, word:{start:900,end:904,text:'x'}, scope:'occurrence'});
	assert.equal(reloaded.restoreCheckpoint(malformed), false);
	assert.equal(reloaded.snapshot.workerInput.wording, 'Update the documented request carefully.');

	const before = resumed.exportCheckpoint();
	assert.equal(resumed.restoreCheckpoint({ ...before, current: { current: null, past: [], future: [] } }), false);
	assert.deepEqual(resumed.exportCheckpoint(), before);
	assert.equal(resumed.restoreCheckpoint(null), true);
	assert.equal(resumed.snapshot.text, '');
	assert.equal(resumed.snapshot.workerInput, undefined);
	console.log('PASS review checkpoint roundtrip, active branch pointer, confirmed proposal, mapping, history, interruption, gating, corrupt input and reset');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
