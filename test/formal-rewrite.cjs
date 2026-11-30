const assert = require('node:assert/strict');
const {test} = require('node:test');
const {rewriteFormal} = require('../out/core/formal-rewrite');
const {createRewriteRequest} = require('../out/core/rewrite-request');
const {applyEditResult} = require('../out/core/edit-contract');

const request = text => createRewriteRequest({text, revision:1}, 'source', 'job');
const signal = new AbortController().signal;
function scripted(replies, calls = []) {
	return async (input, system, _, operation, format) => {
		calls.push({input:JSON.parse(input), system, operation, format});
		assert.ok(replies.length, 'unexpected pass');
		return JSON.stringify(replies.shift());
	};
}

test('observations accumulate by occurrence before sentence rewriting and whole-prompt deduplication', async () => {
	const source = request('Hey, fetch around 50k rows and retry once if PostgreSQL disconnects. Retry once if PostgreSQL disconnects. Write to `export.sql`.');
	const calls = [];
	const expected = 'Fetch around 50k rows. Retry once if PostgreSQL disconnects. Write to `export.sql`.';
	const replies = [
		{findings:[{id:1,note:'informal greeting'}]}, {findings:[{id:1,note:'two actions'}]},
		{findings:[{id:1,note:'retry clause repeated in 2'},{id:2,note:'duplicates retry clause of 1'}]},
		{variants:[{id:1,wording:'Fetch around 50k rows. Retry once if PostgreSQL disconnects.'},
			{id:2,wording:'Retry once if PostgreSQL disconnects.'}]},
		{prompt:expected.replace('`export.sql`','DWI_LITERAL_0_END')}, {equivalent:true},
	];
	const result = await rewriteFormal(source, signal, scripted(replies, calls));
	assert.deepEqual(calls.slice(0,3).map(c => c.input), Array(3).fill(calls[0].input));
	assert.equal(calls[3].input.sentences[0].findings.length, 3);
	assert.equal(calls[4].input.variants.length, 2);
	assert.equal(applyEditResult(source,result).value.text, expected);
	assert.equal(replies.length,0);
});

test('clean input still receives three checks and whole-prompt review', async () => {
	const source = request('Retry the PostgreSQL connection once.');
	const result = await rewriteFormal(source, signal, scripted([{findings:[]},{findings:[]},{findings:[]},{prompt:source.source.text}]));
	assert.equal(result.kind,'unchanged');
});

test('incomplete findings, missing variants, changed values or meaning, and lost literals stop review', async () => {
	const source = request('Read around 50k rows from `export.sql` after approval.');
	const clean = [{findings:[]},{findings:[]},{findings:[]}];
	for (const replies of [
		[{findings:[{id:19,note:'unknown sentence'}]}],
		[{findings:[{id:1,note:'indirect wording'}]}, ...clean.slice(1), {variants:[]}],
		[...clean,{prompt:'Read 50k rows from DWI_LITERAL_0_END after approval.'}],
		[...clean,{prompt:'Read 10k rows from DWI_LITERAL_0_END after approval.'}],
		[...clean,{prompt:'Read around 50k rows after approval.'}],
		[...clean,{prompt:'Read around 50k rows from DWI_LITERAL_0_END before approval.'},{equivalent:false}],
	]) await assert.rejects(rewriteFormal(source,signal,scripted(replies)), /Formal rewrite stopped/);
});

test('lowercase sentence starts in plain prose receive separate occurrence IDs', async () => {
	const source = request('retry once. retry once. use async if possible.');
	const calls = [];
	await rewriteFormal(source,signal,scripted([{findings:[]},{findings:[]},{findings:[]},{prompt:source.source.text}], calls));
	assert.deepEqual(calls[0].input.sentences.map(s => s.text), ['retry once.', 'retry once.', 'use async if possible.']);
});

test('cancellation between passes stops the run', async () => {
	const controller = new AbortController();
	let calls = 0;
	await assert.rejects(rewriteFormal(request('Write the report after approval.'),controller.signal, async () => {
		calls++; controller.abort(); return '{"findings":[]}';
	}),{name:'AbortError'});
	assert.equal(calls,1);
});
