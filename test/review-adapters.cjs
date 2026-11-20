const assert = require('node:assert/strict');
const { RequestReview } = require('../out/core/request-review');
const { createHarperReviewer } = require('../out/core/harper-review');
const { hasPlausibleWording } = require('../out/core/text-review');
const { QwenRewriteError, rewriteWithQwen } = require('../out/core/qwen-rewrite');

async function verifyAdapters() {
	const original = 'qxzv zqjx. qxzv zqjx. She go to the store. Use `zqjx`.';
	const draft = new RequestReview(original);
	draft.submit();
	assert.ok(draft.keep(0, 'term', draft.revision));
	assert.ok(draft.keep(5, 'occurrence', draft.revision));
	assert.ok(draft.keep(16, 'occurrence', draft.revision));
	draft.edit('😀 ' + original.replace('zqjx.', 'zqjx here.'), [
		{ rangeOffset: 9, rangeLength: 0, text: ' here' },
		{ rangeOffset: 0, rangeLength: 0, text: '😀 ' },
	]);
	assert.deepEqual(draft.approvals.map(item => [item.word.start, item.word.end]), [[3, 7], [8, 12], [24, 28]]);
	assert.ok(draft.revoke(draft.approvals[1].id));
	assert.equal(draft.state, 'editor');
	assert.equal(draft.advance(), undefined);

	// Invalid source coordinates cannot transfer the remaining occurrence to another revision.
	draft.edit(draft.text + '!', [{ rangeOffset: draft.text.length + 1, rangeLength: 0, text: '!' }]);
	assert.deepEqual(draft.approvals.map(item => item.scope), ['term']);
	assert.ok(draft.undo());
	draft.submit();
	for (const word of draft.flags) assert.ok(draft.keep(word.start, 'occurrence', draft.revision));
	const handoff = draft.advance();
	assert.ok(handoff);

	const cancelled = AbortSignal.abort();
	const reviewer = await createHarperReviewer();
	try {
		await assert.rejects(reviewer.check(handoff, cancelled), error => error === cancelled.reason);
		const { text, findings } = await reviewer.check(handoff);
		assert.ok(findings.some(finding => text.slice(finding.start, finding.end) === 'go'));
		const literalStart = text.indexOf('`zqjx`');
		assert.ok(findings.every(finding => finding.end <= literalStart || finding.start >= literalStart + 6));
		for (const [sample, allowed] of [
			['aaa bbb ccc ddd eee', false],
			['asd sdf dfg fgh ghj', false],
			['test test test test test', false],
			['please zzzz xxxx vvvv jjjj', false],
			['Rename zzzz xxxx vvvv jjjj here', true],
			['plese chek teh speling agin', true],
			['Fix OOM in grpc TLS', true],
			['इस बटन का रंग बदलो', true],
		]) {
			const input = new RequestReview(sample);
			const { findings } = await reviewer.check({text: sample, revision: input.revision});
			assert.equal(hasPlausibleWording(sample, input.previewFlags(), findings), allowed, sample);
		}
	} finally {
		await reviewer.dispose();
	}

	const fetch = global.fetch;
	const timeout = AbortSignal.timeout;
	const caller = new AbortController();
	const deadline = new AbortController();
	const exact = '    ' + handoff.text + '\n';
	const attempts = [
		() => { throw new Error('offline'); },
		() => new Response(null, { status: 404 }),
		() => new Response(null, { status: 400 }),
		() => new Response('{'),
		() => Response.json({ done: true, done_reason: 'length', message: { content: 'part' } }),
		signal => interruptedBody(signal, deadline),
		signal => interruptedBody(signal, caller),
		() => Response.json({ done: true, done_reason: 'stop', message: { content: exact } }),
	];
	function interruptedBody(signal, controller) {
		return new Response(new ReadableStream({
			pull(body) {
				controller.abort();
				body.error(signal.reason);
			},
		}));
	}
	try {
		let transportTimeout;
		AbortSignal.timeout = ms => {
			assert.equal(ms, 60_000);
			return transportTimeout ?? new AbortController().signal;
		};
		global.fetch = async (url, options) => {
			assert.equal(url, 'http://127.0.0.1:11434/api/chat');
			assert.equal(options.method, 'POST');
			assert.equal(options.redirect, 'error');
			const body = JSON.parse(options.body);
			assert.equal(body.model, 'qwen3.5:0.8b');
			assert.equal(body.truncate, false);
			assert.equal(body.shift, false);
			assert.equal(body.messages.at(-1).content, handoff.text);
			return attempts.shift()(options.signal);
		};
		const current = new AbortController().signal;
		await assert.rejects(rewriteWithQwen(handoff.text, cancelled), error => error === cancelled.reason);
		for (const reason of [/Could not reach/, /Install/, /rejected/, /unreadable/, /incomplete/]) {
			await assert.rejects(rewriteWithQwen(handoff.text, current), error =>
				error instanceof QwenRewriteError && reason.test(error.message));
		}
		transportTimeout = deadline.signal;
		await assert.rejects(rewriteWithQwen(handoff.text, current), error => error instanceof QwenRewriteError && /timed out/.test(error.message));
		transportTimeout = undefined;
		await assert.rejects(rewriteWithQwen(handoff.text, caller.signal), error => error === caller.signal.reason);
		assert.equal(await rewriteWithQwen(handoff.text, current), exact);
		assert.equal(attempts.length, 0);
	} finally {
		global.fetch = fetch;
		AbortSignal.timeout = timeout;
	}
	console.log('PASS approval rebasing, real Harper offsets and local Qwen transport retries through exact wording');
}

module.exports = { verifyAdapters };
