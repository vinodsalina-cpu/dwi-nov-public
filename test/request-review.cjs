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
request.submit();
expect('review', [3, 8, 14, 19]);
assert.equal(request.advance(), undefined);

const initialRevision = request.revision;
assert.equal(request.keep(3, 'occurrence', initialRevision), true);
expect('review', [8, 14, 19]);
replace(0, 0, ' ');
expect('review', [9, 15, 20]);
assert.equal(request.approvals[0].word.start, 4);
assert.equal(request.keep(9, 'term', initialRevision), false);

assert.equal(request.keep(9, 'term', request.revision), true);
expect('review', [20]);
request.submit();
expect('review', [20]);
assert.equal(request.advance(), undefined);

const [occurrence, term] = request.approvals;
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
