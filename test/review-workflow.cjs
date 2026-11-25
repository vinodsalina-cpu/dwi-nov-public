const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { ReviewWorkflow } = require('../out/core/review-workflow');
const { replaceAll } = require('./helpers/model-result.cjs');

const flagged = 'qxzv zqjx are my identifiers.';
const revised = 'qxzv vqzx are my identifiers.';
const wording = '  Edited wording.\n';

function operation(input, signal) {
	let resolve, reject;
	const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
	return { input, signal, promise, resolve, reject };
}

function project() {
	const jobs = { harper: [], rewrite: [] };
	const engine = kind => (input, signal) => {
		const job = operation(input, signal);
		jobs[kind].push(job);
		return job.promise;
	};
	const flow = new ReviewWorkflow({ harper: engine('harper'), rewrite: engine('rewrite') });
	const send = (type, payload = {}) => {
		const { version, revision } = flow.snapshot;
		return flow.dispatch({ type, version, revision, ...payload }).status;
	};
	const act = (type, payload) => assert.equal(send(type, payload), 'accepted', type + ' from ' + flow.snapshot.phase);
	return { flow, jobs, send, act };
}

async function resolveRewrite(session, text) {
	const run = session.jobs.rewrite.at(-1);
	run.resolve(replaceAll(run.input, text));
	await finishWordingCheck(session);
}

async function finishWordingCheck({ flow, jobs }) {
	await tick();
	assert.equal(flow.snapshot.rewrite.review.status, 'checking');
	const check = jobs.harper.at(-1);
	assert.equal(check.input.text, flow.snapshot.rewrite.review.wording);
	check.resolve({ ...check.input, findings: [] });
	await tick();
	assert.equal(flow.snapshot.rewrite.review.status, 'ready');
}

function findings(input) {
	return { ...input, findings: [{ start: 0, end: 4, kind: 'Spelling', message: 'Check this term.',
		suggestions: [{ start: 0, end: 4, replacement: 'hello' }] }] };
}

// Through normal editing and approvals, put each phase on a real timeline with both undo and redo.
async function reach(session, phase) {
	const { flow, jobs, act } = session;
	act('edit', { text: flagged });
	act('review');
	act('keep', { start: 0, scope: 'term', reason: 'Identifier' });
	act('keep', { start: 5, scope: 'occurrence' });
	act('edit', { text: revised });
	if (!['draft', 'review'].includes(phase)) {
		act('review');
		act('keep', { start: 5, scope: 'occurrence' });
	}
	act('edit', { text: 'History branch.' });
	act('undo');
	if (phase === 'review') act('review');
	if (['checking-harper', 'harper-reviewed'].includes(phase)) {
		act('harper');
		await tick();
		if (phase === 'harper-reviewed') {
			const run = jobs.harper.at(-1);
			run.resolve(findings(run.input));
			await tick();
		}
	}
	if (['rewriting', 'proposal', 'confirmed'].includes(phase)) {
		act('rewrite');
		await tick();
		if (phase !== 'rewriting') {
			await resolveRewrite(session, 'A proposal.');
			if (phase === 'confirmed') act('keep-draft', { proposalId: flow.snapshot.rewrite.id });
		}
	}
	assert.equal(flow.snapshot.phase, phase, 'reach ' + phase);
}

const commands = ['edit', 'review', 'correct', 'keep', 'validate', 'revoke', 'undo', 'redo', 'restore',
	'harper', 'apply-harper', 'rewrite', 'confirm-rewrite', 'keep-draft', 'cancel'];
const base = ['edit', 'revoke', 'undo', 'redo', 'restore'];
const allowed = {
	draft: [...base, 'review', 'validate'],
	review: [...base, 'correct', 'keep', 'validate'],
	ready: [...base, 'harper', 'rewrite'],
	'checking-harper': [...base, 'cancel'],
	'harper-reviewed': [...base, 'apply-harper', 'validate', 'rewrite'],
	rewriting: [...base, 'cancel'],
	proposal: [...base, 'confirm-rewrite', 'keep-draft'],
	confirmed: base,
};
const destination = {
	review: 'review', correct: 'ready', keep: 'ready', redo: 'draft', restore: 'draft',
	harper: 'checking-harper', 'apply-harper': 'ready', rewrite: 'rewriting',
	'confirm-rewrite': 'confirmed', 'keep-draft': 'confirmed', cancel: 'ready',
};

async function transitionMatrix() {
	let transitions = 0, blocked = 0;
	for (const [phase, valid] of Object.entries(allowed)) {
		for (const command of commands) {
			const session = project();
			const { flow, jobs, send, act } = session;
			await reach(session, phase);
			// Edited wording is checked first; the later command is the explicit approval.
			if (phase === 'proposal' && command === 'confirm-rewrite') {
				act('confirm-rewrite', { proposalId: flow.snapshot.rewrite.id, wording });
				await finishWordingCheck(session);
			}
			const before = flow.snapshot;
			if (command === 'edit' || (command === 'validate' && phase === 'draft')) {
				// Sync and the advisory preview are observational commands in every phase.
				assert.equal(send('sync'), 'accepted');
				const pendingPreview = flow.preview();
				if (phase === 'draft') {
					await tick();
					const lint = jobs.harper.at(-1);
					lint.resolve(findings(lint.input));
				}
				const preview = await pendingPreview;
				assert.equal(preview.groups.length > 0, phase === 'draft');
				assert.equal(preview.version, before.version);
				assert.equal(preview.revision, before.revision);
				assert.deepEqual(flow.snapshot, before);
			}
			const payloads = {
				edit: { text: 'Hello worker.' }, correct: { start: 5, text: 'hello' },
				validate: { start: phase === 'review' ? 5 : 0, end: phase === 'review' ? 9 : 4, scope: 'occurrence' },
				keep: { start: 5, scope: 'occurrence' }, revoke: { id: before.approvals[0].id },
				'apply-harper': { finding: 0, suggestion: 0 },
				'confirm-rewrite': { proposalId: before.rewrite?.id ?? 1, wording },
				'keep-draft': { proposalId: before.rewrite?.id ?? 1 },
			};
			const outcome = send(command, payloads[command]);
			const after = flow.snapshot;
			const path = phase + ' + ' + command;
			if (!valid.includes(command)) {
				assert.equal(outcome, 'blocked', path);
				assert.deepEqual(after, before, path + ' changed the snapshot');
				blocked++;
			} else {
				assert.equal(outcome, 'accepted', path);
				assert.ok(after.version > before.version, path + ' did not issue a new state version');
				const target = command === 'undo' ? (['draft', 'review'].includes(phase) ? 'ready' : 'review') :
					command === 'edit' ? (phase === 'review' ? 'ready' : 'draft') :
					command === 'validate' ? (phase === 'review' ? 'ready' : phase) :
					command === 'revoke' ? (phase === 'draft' ? 'draft' : 'review') : destination[command];
				assert.equal(after.phase, target, path);
				if (['confirm-rewrite', 'keep-draft'].includes(command)) {
					assert.equal(after.workerInput.wording, command === 'keep-draft' ? revised : wording);
					assert.equal(after.workerInput.sourceText, revised);
					assert.equal(after.workerInput.revision, after.revision);
					assert.equal(after.workerInput.proposalId, before.rewrite.id);
				}
				transitions++;
			}
			if (after.phase !== 'confirmed') assert.equal(after.workerInput, undefined, path + ' released wording');
			// Simulate an uncooperative old adapter finishing during teardown.
			flow.cancel();
			for (const run of jobs.harper) run.resolve(findings(run.input));
			for (const run of jobs.rewrite) run.resolve('Late');
			await tick();
		}
	}
	console.log('PASS all ' + (transitions + blocked) + ' mutating phase/command pairs (' + transitions + ' accepted, ' + blocked + ' blocked), plus sync and preview across all eight phases');
}

// Use one session for partial preview failure, retries, competing clients, an edited proposal and stale effects.
async function asynchronousWorkflow() {
	const session = project();
	const { flow, jobs, act, send } = session;
	const versions = [];
	const unsubscribe = flow.subscribe(() => versions.push(flow.snapshot.version));
	assert.equal(send('review'), 'blocked');
	assert.equal(send('undo'), 'blocked');
	assert.equal(send('redo'), 'blocked');
	act('edit', { text: '  ' });
	assert.equal(send('review'), 'blocked');
	act('edit', { text: flagged });
	const draft = flow.snapshot;
	const preview = flow.preview();
	await tick();
	jobs.harper.at(-1).reject(new Error('Harper unavailable'));
	const partial = await preview;
	assert.equal(partial.harperUnavailable, true);
	assert.equal(partial.groups.length, 2);
	assert.deepEqual(flow.snapshot, draft);
	act('review');
	const concurrent = flow.snapshot;
	act('keep', { start: 0, scope: 'term' });
	assert.equal(flow.dispatch({ type: 'keep', version: concurrent.version, revision: concurrent.revision,
		start: 5, scope: 'occurrence' }).status, 'stale');
	assert.equal(flow.snapshot.revision, concurrent.revision);
	act('keep', { start: 5, scope: 'occurrence' });
	act('harper');
	await tick();
	const obsolete = jobs.harper.at(-1);
	const before = flow.snapshot;
	assert.equal(send('rewrite'), 'blocked');
	assert.equal(send('malformed'), 'invalid');
	assert.equal(flow.dispatch({ type: 'edit', version: before.version - 1, revision: before.revision, text: 'Stale' }).status, 'stale');
	assert.deepEqual(flow.snapshot, before);
	assert.equal(jobs.rewrite.length, 0);
	act('cancel');
	act('harper');
	await tick();
	assert.ok(obsolete.signal.aborted);
	obsolete.resolve({ ...obsolete.input, findings: [] });
	await tick();
	assert.equal(flow.snapshot.phase, 'checking-harper');
	const retry = jobs.harper.at(-1);
	assert.notEqual(retry, obsolete);
	retry.resolve(findings(retry.input));
	await tick();
	assert.equal(flow.snapshot.phase, 'harper-reviewed');
	const clientCopy = flow.snapshot;
	clientCopy.harper.findings.length = 0;
	clientCopy.approvals.length = 0;
	assert.equal(flow.snapshot.harper.findings.length, 1);
	assert.equal(flow.snapshot.approvals.length, 2);
	act('rewrite');
	await tick();
	jobs.rewrite.at(-1).reject(new Error('Model offline'));
	await tick();
	assert.equal(flow.snapshot.phase, 'harper-reviewed');
	act('rewrite');
	await tick();
	const abandoned = jobs.rewrite.at(-1);
	act('cancel');
	act('rewrite');
	await tick();
	await resolveRewrite(session, 'Current proposal.');
	abandoned.resolve(replaceAll(abandoned.input, 'Outdated proposal.'));
	await tick();
	assert.equal(flow.snapshot.rewrite.proposed, 'Current proposal.');
	const proposalId = flow.snapshot.rewrite.id;
	assert.equal(send('confirm-rewrite', { proposalId, wording: '  ' }), 'invalid');
	assert.equal(send('keep-draft', { proposalId: proposalId + 1 }), 'blocked');
	act('confirm-rewrite', { proposalId, wording });
	assert.equal(flow.snapshot.workerInput, undefined, 'new human wording needs a completed check and another explicit confirmation');
	await finishWordingCheck(session);
	act('confirm-rewrite', { proposalId, wording });
	const released = flow.snapshot;
	assert.equal(released.workerInput.wording, wording);
	assert.deepEqual(flow.readWorkerInput(released.version), released.workerInput);
	assert.equal(flow.readWorkerInput(released.version - 1), undefined);
	assert.equal(send('keep-draft', { proposalId }), 'blocked');
	act('edit', { text: 'The source changed.' });
	assert.equal(flow.readWorkerInput(released.version), undefined);
	assert.equal(flow.snapshot.workerInput, undefined);
	assert.equal(flow.snapshot.rewrite, undefined);
	act('restore');
	assert.equal(flow.snapshot.text, '');
	assert.equal(flow.snapshot.history.previous.excerpt, 'The source changed.');
	act('undo');
	assert.equal(flow.snapshot.history.next.excerpt, '');
	act('edit', { text: 'A new branch.' });
	assert.equal(flow.snapshot.history.canRedo, false);
	act('review');
	let expire;
	const timer = global.setTimeout;
	try {
		// Advance the adapter deadline without a wall-clock wait or changing the request lifecycle.
		global.setTimeout = (callback, ms, ...args) => {
			if (ms === 30_000) expire = () => callback(...args);
			return timer(callback, ms, ...args);
		};
		act('harper');
		await tick();
		assert.equal(flow.snapshot.phase, 'checking-harper');
		assert.equal(typeof expire, 'function', 'a stalled Harper check has a finite deadline');
		expire();
		await tick();
	} finally {
		global.setTimeout = timer;
	}
	const timedOut = jobs.harper.at(-1);
	assert.ok(timedOut.signal.aborted);
	assert.equal(flow.snapshot.phase, 'ready');
	assert.equal(flow.snapshot.workerInput, undefined);
	act('harper');
	await tick();
	const recovered = jobs.harper.at(-1);
	assert.notEqual(recovered, timedOut, 'an uncooperative adapter cannot starve retries');
	recovered.resolve(findings(recovered.input));
	await tick();
	assert.equal(flow.snapshot.phase, 'harper-reviewed');
	timedOut.resolve({ ...timedOut.input, findings: [] });
	await tick();
	assert.equal(flow.snapshot.harper.findings.length, 1);

	// Two draft viewers and the explicit stage all wait on the same in-flight lint.
	act('edit', { text: 'One shared check per draft.' });
	const beforePreview = flow.snapshot;
	const calls = jobs.harper.length;
	const observers = [flow.preview(), flow.preview()];
	act('review');
	act('harper');
	await tick();
	assert.equal(jobs.harper.length, calls + 1);
	const shared = jobs.harper.at(-1);
	shared.resolve(findings(shared.input));
	const previews = await Promise.all(observers);
	await tick();
	assert.ok(previews.every(result => result.version === beforePreview.version && result.groups.length === 1));
	assert.equal(flow.snapshot.phase, 'harper-reviewed');
	assert.equal(flow.isDraftVersion(beforePreview.version, beforePreview.revision), false);
	assert.ok(versions.every((version, i) => i === 0 || versions[i - 1] < version));
	unsubscribe();
	console.log('PASS linked partial failure, retries, cancellation, stale completions, competing clients and confirmed worker handoff');
}

// Exercise the full-text command path with a failed first check and a superseded older revision.
async function fullTextRecovery() {
	const { flow, jobs, act, send } = project();
	async function waitFor(predicate) {
		const deadline = Date.now() + 4000;
		while (!predicate()) {
			assert(Date.now() < deadline, 'full-text workflow stalled');
			await new Promise(resolve => setTimeout(resolve, 5));
		}
	}
	act('edit', {text: 'Four long words only.'});
	assert.deepEqual((await flow.preview()).groups, []);
	await new Promise(resolve => setTimeout(resolve, 300));
	assert.equal(jobs.harper.length, 0);
	act('edit', {text: 'Please correct this draft now.'});
	assert.equal(send('next'), 'blocked');
	await waitFor(() => jobs.harper.length === 1);
	assert.equal(flow.snapshot.batch, undefined);
	jobs.harper[0].reject(new Error('Lint unavailable'));
	await waitFor(() => flow.snapshot.entryStatus === 'failed');
	assert.equal(send('next'), 'blocked');
	act('retry-text-review');
	await waitFor(() => jobs.harper.length === 2);
	const old = jobs.harper[1];
	act('edit', {text: 'The revised sentence is ready.'});
	old.resolve(findings(old.input));
	await waitFor(() => jobs.harper.length === 3);
	assert.equal(flow.snapshot.canNext, false);
	const current = jobs.harper[2];
	current.resolve({...current.input, findings: []});
	await waitFor(() => flow.snapshot.canNext);
	assert.equal(flow.snapshot.phase, 'draft');
	assert.equal(flow.snapshot.batch, undefined);
	act('next');
	await waitFor(() => flow.snapshot.phase === 'ready');
	assert.equal(jobs.harper.length, 3, 'Next reuses the current check');
	assert.equal(flow.snapshot.text, 'The revised sentence is ready.');
	assert.equal(flow.snapshot.workerInput, undefined);
	console.log('PASS whole-text check failure, explicit retry, rejection of stale results and clean handoff');
}

module.exports = async function verifyWorkflow() {
	await transitionMatrix();
	await asynchronousWorkflow();
	await fullTextRecovery();
};
