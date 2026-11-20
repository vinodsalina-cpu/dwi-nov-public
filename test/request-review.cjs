const assert = require('node:assert/strict');
const { detectMarkov } = require('../out/core/markov');
const { RequestReview } = require('../out/core/request-review');

// One linked scenario exercises the submit, check, correction, approval and handoff paths.
const request = new RequestReview('');
const expect = (state, offsets = []) => {
	assert.equal(request.state, state);
	assert.deepEqual(request.flags.map(word => word.start), offsets);
};
const replace = (rangeOffset, rangeLength, text) => {
	const before = request.text;
	request.edit(before.slice(0, rangeOffset) + text + before.slice(rangeOffset + rangeLength),
		[{ rangeOffset, rangeLength, text }]);
};

replace(0, 0, ' \n ');
request.submit();
expect('editor');
assert.equal(request.advance(), undefined);

replace(0, request.text.length, '😀 qxzv qxzv. qxzv zqjx');
const previewRevision = request.revision;
assert.deepEqual(request.previewFlags().map(({ start, end }) => [start, end]), [[3, 7], [8, 12], [14, 18], [19, 23]]);
expect('editor');
assert.equal(request.revision, previewRevision);
assert.equal(request.advance(), undefined);
assert.equal(request.keep(3, 'occurrence', previewRevision, 'Draft preview'), false);
request.submit();
expect('review', [3, 8, 14, 19]);
assert.equal(request.advance(), undefined);

const initialRevision = request.revision;
assert.equal(request.keep(3, 'occurrence', initialRevision, '  Intentional identifier  '), true);
expect('review', [8, 14, 19]);
replace(0, 0, ' ');
expect('review', [9, 15, 20]);
assert.equal(request.approvals[0].word.start, 4);
assert.equal(request.approvals[0].reason, 'Intentional identifier');
assert.equal(request.keep(9, 'term', initialRevision), false);

assert.equal(request.keep(9, 'term', request.revision), true);
expect('review', [20]);
request.submit();
expect('review', [20]);
assert.equal(request.advance(), undefined);

const [occurrence, term] = request.approvals;
assert.equal(term.reason, undefined);
assert.deepEqual(request.previewFlags(), request.flags);
assert.equal(request.revoke(occurrence.id), true);
expect('review', [20]);
assert.equal(request.keep(20, 'occurrence', request.revision), true);
expect('ready');
assert.deepEqual(request.advance(), { revision: request.revision, text: ' 😀 qxzv qxzv. qxzv zqjx' });

request.submit();
expect('ready');
assert.equal(request.revoke(term.id), true);
expect('review', [4, 9, 15]);
assert.equal(request.keep(4, 'term', request.revision), true);
expect('ready');

replace(20, 4, 'vqzx');
expect('editor');
assert.deepEqual(request.previewFlags().map(word => word.start), [20]);
assert.equal(request.advance(), undefined);
assert.deepEqual(request.approvals.map(item => item.word.text), ['qxzv']);
request.submit();
expect('review', [20]);
replace(15, 9, 'hello world');
expect('ready');
assert.deepEqual(request.advance(), { revision: request.revision, text: ' 😀 qxzv qxzv. hello world' });

replace(0, request.text.length, 'qxzv zqjx');
expect('editor');
request.submit();
expect('review', [5]);
replace(0, request.text.length, '  ');
expect('editor');
assert.deepEqual(request.approvals, []);
assert.equal(request.advance(), undefined);
replace(0, 2, 'qxzv zqjx');
request.submit();
expect('review', [0, 5]);
assert.equal(request.keep(0, 'occurrence', request.revision), true);
replace(0, 4, 'vqzx');
expect('review', [0, 5]);
assert.deepEqual(request.approvals, []);
replace(0, 9, '  hello world\n');
expect('ready');
assert.deepEqual(request.advance(), { revision: request.revision, text: '  hello world\n' });
console.log('PASS request-review transition batch, including blocked and exact-text handoff');

// Detector contract checks exercise offsets, scores and configurable baseline behavior.
const samples = '😀 qxzv zqjx vqzx qxzv.\nhello world';
const windows = detectMarkov(samples);
assert.deepEqual(windows.map(({ start, end }) => samples.slice(start, end)), [
	'qxzv zqjx', 'qxzv zqjx vqzx', 'qxzv zqjx vqzx qxzv',
	'zqjx vqzx', 'zqjx vqzx qxzv', 'vqzx qxzv',
]);
assert.ok(windows.every(window => window.score > 0 && window.score <= 0.018782003473122023 * 0.35));
assert.deepEqual(detectMarkov('qxzv'), []);
assert.equal(detectMarkov('qxzv', { windowSizes: [1], minSuspiciousWords: 1 }).length, 1);
assert.deepEqual(detectMarkov(samples, { minWordLength: 5 }), []);
assert.deepEqual(detectMarkov(samples, { windowMultiplier: 0 }), []);
assert.deepEqual(detectMarkov(samples, { wordThreshold: 0.000001 }), []);
console.log('PASS detector contract batch (synthetic inputs)');

// Exercise the same draft through the real local linter, combined ranges and explicit gate.
async function verifyCombinedDraft() {
	const { createHarperReviewer } = require('../out/core/harper-review');
	const { combinePreview } = require('../out/core/draft-preview');
	const text = '😀 She go to the store. qxzv zqjx';
	const draft = new RequestReview(text);
	const revision = draft.revision;
	const reviewer = await createHarperReviewer();
	try {
		const harper = await reviewer.check({ text, revision });
		const groups = combinePreview(draft.previewFlags(), harper.findings);
		assert.deepEqual(groups.map(({ start, end, advice }) => [
			text.slice(start, end), advice.map(item => item.source),
		]), [
			['go', ['Harper']],
			['qxzv', ['Markov', 'Harper']],
			['zqjx', ['Markov', 'Harper']],
		]);
		assert.equal(draft.advance(), undefined);
		assert.deepEqual(draft.flags, []);
		draft.submit();
		assert.equal(draft.state, 'review');
		assert.deepEqual(draft.flags.map(word => word.text), ['qxzv', 'zqjx']);
		assert.equal(draft.keep(draft.flags[0].start, 'term', revision, 'Intentional identifier'), true);
		assert.equal(draft.advance(), undefined);
		assert.equal(draft.keep(draft.flags[0].start, 'occurrence', revision), true);
		assert.deepEqual(combinePreview(draft.previewFlags(), harper.findings).map(group =>
			group.advice.map(item => item.source)), [['Harper'], ['Harper'], ['Harper']]);
		assert.deepEqual(draft.advance(), { revision, text });
	} finally {
		await reviewer.dispose();
	}
}

// Replay a mixed timeline through deletion on both sides of the cursor and a saved draft.
function verifySelectiveHistory() {
	const draft = new RequestReview('Review typpo and speeling now.');
	const edit = (at, size, value) => draft.edit(draft.text.slice(0, at) + value + draft.text.slice(at + size),
		[{rangeOffset: at, rangeLength: size, text: value}]);
	const choose = (word, replacement) => {
		const start = draft.text.indexOf(word);
		draft.choose({start, end: start + word.length, replacement, custom: true});
	};
	const approve = word => {
		const start = draft.text.indexOf(word);
		draft.approve({text: word, start, end: start + word.length}, 'occurrence', undefined, true);
	};
	choose('typpo', 'typo'); edit(0, 0, 'First: '); approve('speeling'); choose('typpo', 'type');
	edit(draft.text.length, 0, ' Done.'); approve('now');
	const count = draft.history.undoCount;
	assert.equal(draft.discardAction('undo', count), false);
	assert.match(draft.actionList('undo')[4], /First/);
	assert(draft.discardAction('undo', 4));
	assert.equal(draft.text, 'Review typpo and speeling now. Done.');
	assert.equal(draft.choices[0].replacement, 'type');
	assert.deepEqual(draft.approvals.map(a => [a.word.text,a.word.start]), ['speeling','now'].map(w=>[w,draft.text.indexOf(w)]));
	assert(draft.discardAction('undo', 2)); // Remove 'type', keeping the earlier 'typo' choice.
	assert.equal(draft.choices[0].replacement, 'typo');
	assert(draft.undo()); assert(draft.undo()); assert(draft.undo());
	const base = draft.text;
	assert.match(draft.actionList('redo')[0], /speeling/);
	assert(draft.discardAction('redo', 1)); // Remove the appended sentence, leaving both unrelated approvals.
	const resumed = new RequestReview(''); resumed.resume(draft.timeline());
	assert(resumed.redo()); assert(resumed.redo());
	assert.equal(resumed.text, base); assert.equal(resumed.choices[0].replacement,'typo');
	assert.deepEqual(resumed.approvals.map(a=>a.word.text), ['speeling','now']);
	assert.equal(resumed.history.canRedo,false);
	const nested = new RequestReview('ac');
	for (const value of ['aXXc','aX1Xc','aX12Xc','aX12Xc!']) nested.edit(value);
	assert(nested.discardAction('undo', 3));
	assert.equal(nested.text, 'a12c!');
	assert(nested.undo()); assert.equal(nested.text, 'a12c');
	assert(nested.redo()); assert.equal(nested.text, 'a12c!');
}

async function verifyCombinedFlow() {
	verifySelectiveHistory();
	await verifyCombinedDraft();
	console.log('PASS real Harper and Markov combined preview through explicit review and handoff');
	await require('./review-workflow.cjs')();
	await require('./review-sidebar.cjs')();
	await require('./review-adapters.cjs').verifyAdapters();
}

verifyCombinedFlow().catch(error => {
	console.error(error);
	process.exitCode = 1;
});
