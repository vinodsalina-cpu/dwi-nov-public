const assert = require('node:assert/strict');
const { RequestReview } = require('../out/core/request-review');
const { createHarperReviewer } = require('../out/core/harper-review');
const { hasPlausibleWording, textIssues } = require('../out/core/text-review');
const { QwenRewriteError, rewriteWithQwen } = require('../out/core/qwen-rewrite');
const { createRewriteRequest } = require('../out/core/rewrite-request');
const { applyEditResult } = require('../out/core/edit-contract');
const { envelope } = require('./helpers/model-result.cjs');

async function verifyAdapters() {
	for (const [source, replacement, minor] of [
		['today', 'today.', true], ['', '.', true], [',', '', true], ['!', '?', true],
		['dont', 'Don’t', true], ['dnt', 'dot', false], ['teh', 'the', false],
	]) {
		const range = { start: 0, end: source.length };
		const issue = textIssues(source, [], [{ ...range, suggestions: [{ ...range, replacement }] }], [])[0];
		assert.equal(issue.replacement, replacement);
		assert.equal(Boolean(issue.minor), minor);
	}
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
	const request = createRewriteRequest(handoff, 'adapter-source', 'adapter-job');
	const result = { ...envelope(request), kind: 'proposal', edits: [
		{ id: 'indent', kind: 'insert', at: request.source.boundaries[0].id, content: [{ kind: 'text', text: '    ' }] },
		{ id: 'newline', kind: 'insert', at: request.source.boundaries.at(-1).id, content: [{ kind: 'text', text: '\n' }] },
	] };
	const attempts = [
		() => { throw new Error('offline'); },
		() => new Response(null, { status: 404 }),
		() => new Response(null, { status: 400 }),
		() => new Response('{'),
		() => Response.json({ done: true, done_reason: 'length', message: { content: 'part' } }),
		signal => interruptedBody(signal, deadline),
		signal => interruptedBody(signal, caller),
		() => Response.json({ done: true, done_reason: 'stop', message: { content: 'not JSON' } }),
		() => Response.json({ done: true, done_reason: 'stop', message: { content: JSON.stringify(result) } }),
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
			assert.equal(body.format, 'json');
			assert.equal(body.keep_alive, 0);
			assert.deepEqual(JSON.parse(body.messages.at(-1).content), request);
			return attempts.shift()(options.signal);
		};
		const current = new AbortController().signal;
		await assert.rejects(rewriteWithQwen(request, cancelled), error => error === cancelled.reason);
		for (const reason of [/Could not reach/, /Install/, /rejected/, /unreadable/, /incomplete/]) {
			await assert.rejects(rewriteWithQwen(request, current), error =>
				error instanceof QwenRewriteError && reason.test(error.message));
		}
		transportTimeout = deadline.signal;
		await assert.rejects(rewriteWithQwen(request, current), error => error instanceof QwenRewriteError && /timed out/.test(error.message));
		transportTimeout = undefined;
		await assert.rejects(rewriteWithQwen(request, caller.signal), error => error === caller.signal.reason);
		await assert.rejects(rewriteWithQwen(request, current), error => error instanceof QwenRewriteError && /invalid edit result/.test(error.message));
		const received = await rewriteWithQwen(request, current);
		assert.deepEqual(received, result);
		assert.equal(applyEditResult(request, received).value.text, exact);
		assert.equal(attempts.length, 0);
	} finally {
		global.fetch = fetch;
		AbortSignal.timeout = timeout;
	}
	console.log('PASS approval rebasing, real Harper offsets and local Qwen transport retries through exact wording');
}

module.exports = { verifyAdapters };
