const assert = require('node:assert/strict');
const {test} = require('node:test');
const {rewriteFormal} = require('../out/core/formal-rewrite');
const {createRewriteRequest} = require('../out/core/rewrite-request');
const {applyEditResult, restoreEditRequest} = require('../out/core/edit-contract');

const request = text => createRewriteRequest({text, revision:1}, 'source', 'job');
const signal = new AbortController().signal;
function scripted(replies, calls = [], explicitPasses = false) {
	return async (input, system, _, format) => {
		const payload = JSON.parse(input);
		if (!explicitPasses && /^(Use formal, direct|Remove only wording)/u.test(system)) {
			return JSON.stringify({text:payload.sentence});
		}
		calls.push({input:payload, system, format});
		assert.ok(replies.length, 'unexpected pass');
		return JSON.stringify(replies.shift());
	};
}

test('copyedits each sentence in isolation before deduplicating the edited prose', async () => {
	const source = request('Hey, fetch around 50k rows and retry once if PostgreSQL disconnects. retry once if PostgreSQL disconnects. Write to `export.sql`.');
	const calls = [];
	const expected = 'Fetch around 50k rows. Retry once if PostgreSQL disconnects. Write to `export.sql`.';
	const replies = [
		{text:'Fetch around 50k rows. Retry once if PostgreSQL disconnects.'},
		{text:'Retry once if PostgreSQL disconnects.'},
		{text:'Write to DWI_LITERAL_0_END.'},
		{duplicates:[]}, {equivalent:true},
	];
	const result = await rewriteFormal(source, signal, scripted(replies, calls));
	assert.deepEqual(calls.slice(0,3).map(c => c.input), [
		{sentence:'Hey, fetch around 50k rows and retry once if PostgreSQL disconnects.'},
		{sentence:'retry once if PostgreSQL disconnects.'},
		{sentence:'Write to DWI_LITERAL_0_END.'},
	]);
	assert.equal(calls[3].input.sentences.length, 4);
	assert.equal(calls[4].input.original, source.source.text.replace('`export.sql`','DWI_LITERAL_0_END'));
	assert.equal(applyEditResult(source,result).value.text, expected);
	assert.equal(replies.length,0);
});

test('runs isolated grammar, tone and concision passes before the whole-text checks', async () => {
	const source = request('Hey, i need the full report, dont skip anything. Test it on Windows.');
	const calls = [];
	const result = await rewriteFormal(source, signal, scripted([
		{text:'Hey, I need the full report without omitting anything.'}, {text:'Test it on Windows.'},
		{text:'Provide the full report without omitting anything.'}, {text:'Test it on Windows.'},
		{text:'Provide the full report.'}, {text:'Test it on macOS.'},
		{duplicates:[]}, {equivalent:true},
	], calls, true));
	assert.deepEqual(calls.slice(0,6).map(call => call.input), [
		{sentence:'Hey, i need the full report, dont skip anything.'}, {sentence:'Test it on Windows.'},
		{sentence:'Hey, I need the full report without omitting anything.'}, {sentence:'Test it on Windows.'},
		{sentence:'Provide the full report without omitting anything.'}, {sentence:'Test it on Windows.'},
	]);
	assert.match(calls[0].system, /^Correct grammar/);
	assert.match(calls[2].system, /^Use formal, direct wording/);
	assert.match(calls[4].system, /^Remove only wording/);
	assert.equal(calls[6].input.sentences.length, 2);
	assert.equal(applyEditResult(source,result).value.text, 'Provide the full report. Test it on Windows.');
});

test('removes standalone courtesies and asks for direct wording with the original constraints', async () => {
	const source = request('Hello!\nI need the report today if possible. Thank you.');
	const calls = [];
	const result = await rewriteFormal(source, signal, scripted([
		{text:'I need the report today if possible.'}, {text:'Provide the report today if possible.'},
		{text:'Provide the report today if possible.'}, {equivalent:true},
	], calls, true));
	assert.deepEqual(calls[0].input, {sentence:'I need the report today if possible.'});
	assert.match(calls[1].system, /formal, direct wording/);
	assert.equal(applyEditResult(source,result).value.text, 'Provide the report today if possible.');
});

test('reuses isolated copyediting for repeated sentences with missing punctuation', async () => {
	const source = request('write the report\nwrite the report.');
	const calls = [];
	const result = await rewriteFormal(source, signal, scripted([
		{text:'Write the report.'}, {duplicates:[]}, {equivalent:true},
	], calls));
	assert.deepEqual(calls[0].input, {sentence:'write the report.'});
	assert.equal(calls[1].input.sentences.length, 2);
	assert.equal(applyEditResult(source,result).value.text, 'Write the report.');
});

test('overlaps two isolated sentence edits and preserves source order across passes', {timeout: 1000}, async () => {
	const source = request('write the report. fix the spelling. fix the spelling.');
	const grammarStarted = [];
	const grammarFinished = [];
	let resolveFirst;
	const first = new Promise(resolve => { resolveFirst = resolve; });
	const complete = async (input, system) => {
		const payload = JSON.parse(input);
		if (system.startsWith('Correct grammar')) {
			assert.deepEqual(Object.keys(payload), ['sentence']);
			grammarStarted.push(payload.sentence);
			if (payload.sentence === 'write the report.') await first;
			else resolveFirst();
			grammarFinished.push(payload.sentence);
			return JSON.stringify({text:payload.sentence.replace(/^./, firstLetter => firstLetter.toUpperCase())});
		}
		assert.deepEqual(grammarFinished, ['fix the spelling.', 'write the report.']);
		if (system.startsWith('Review these')) return '{"duplicates":[]}';
		if (system.startsWith('Compare the original')) return '{"equivalent":true}';
		return JSON.stringify({text:payload.sentence});
	};
	const result = await rewriteFormal(source, AbortSignal.timeout(1000), complete, 2);
	assert.deepEqual(grammarStarted, ['write the report.', 'fix the spelling.']);
	assert.equal(applyEditResult(source,result).value.text, 'Write the report. Fix the spelling.');
});

test('restores the host source and literal ranges after coordinator IPC', async () => {
	const original = request("preserve 'pasword required' exactly");
	const wire = JSON.parse(JSON.stringify(original));
	const result = await rewriteFormal(restoreEditRequest(wire), signal, scripted([
		{text:'Preserve DWI_LITERAL_0_END exactly.'}, {equivalent:true},
	]));
	assert.equal(applyEditResult(original, result).value.text, "Preserve 'pasword required' exactly.");
	wire.source.protectedLiterals = [];
	assert.throws(() => restoreEditRequest(wire), /serialized source snapshot changed/);
});

test('keeps digit counts and removes repeated completeness wording', async () => {
	const source = request('I need full code, retry 3 times and do not skip anything.');
	const result = await rewriteFormal(source, signal, scripted([
		{text:'Provide the complete source code without omitting any lines or sections. Retry three times.'},
		{duplicates:[]}, {equivalent:true},
	]));
	assert.equal(applyEditResult(source,result).value.text, 'Provide the complete source code. Retry 3 times.');
});

test('keeps the earlier occurrence when duplicate IDs arrive in reverse order', async () => {
	const source = request('Write the report. Write a report.');
	const result = await rewriteFormal(source, signal, scripted([
		{text:'Write the report.'}, {text:'Write a report.'}, {duplicates:[{remove:0,keep:1}]}, {equivalent:true},
	]));
	assert.equal(applyEditResult(source,result).value.text, 'Write the report.');
});

test('keeps original spacing for unchanged copyediting', async () => {
	const source = request('Retry the PostgreSQL connection once.  \n');
	const result = await rewriteFormal(source,signal,scripted([{text:'Retry the PostgreSQL connection once.'}]));
	assert.equal(result.kind,'unchanged');
});

test('keeps local source wording if the model changes a quantity, literal or optional preference', async () => {
	const source = request('Read around 50k rows from `export.sql` if possible.');
	for (const text of [
		'Read 50k rows from DWI_LITERAL_0_END if possible.',
		'Read around 10k rows from DWI_LITERAL_0_END if possible.',
		'Read around 50k rows if possible.',
		'Read around 50k rows from DWI_LITERAL_0_END.',
	]) {
		const result = await rewriteFormal(source,signal,scripted([{text}]));
		assert.equal(result.kind,'unchanged');
	}
});

test('keeps differing retry, preference and scope clauses when a duplicate finding would collapse them', async () => {
	const units = [
		'Retry once if disconnected.', 'Retry twice if disconnected.', 'Use async if possible.', 'Use async.',
		'Test the export.', 'Test the export on Windows too.',
	];
	const source = request(units.join(' '));
	const result = await rewriteFormal(source, signal, scripted([
		...units.map(text => ({text})), {duplicates:[{remove:1,keep:0},{remove:3,keep:2},{remove:5,keep:4}]},
	]));
	assert.equal(result.kind,'unchanged');
});

test('rejects semantic changes flagged by the comparison', async () => {
	const source = request('Read around 50k rows after approval.');
	await assert.rejects(rewriteFormal(source,signal,scripted([
		{text:'Read around 50k rows before approval.'}, {equivalent:false},
	])), /meaning-preservation/);
});

test('cancellation between passes stops the run', async () => {
	const controller = new AbortController();
	let calls = 0;
	await assert.rejects(rewriteFormal(request('Write the report after approval.'),controller.signal, async () => {
		calls++; controller.abort(); return '{"text":"Write the report after approval."}';
	}),{name:'AbortError'});
	assert.equal(calls,1);
});

test('protects the quoted typo and rejects a model wrapping surrounding prose in new quotes', async () => {
	const original = "the signin page says 'pasword required', fix the spelling in the message but keep the existing sign-in flow";
	const source = request(original);
	const calls = [];
	const revised = 'The sign-in page says DWI_LITERAL_0_END, fix the spelling in the message but keep the existing DWI_LITERAL_1_END flow.';
	const result = await rewriteFormal(source, signal, scripted([
		{text:'"The sign-in page says DWI_LITERAL_0_END", fix the spelling in the message but keep the existing DWI_LITERAL_1_END flow.'},
		{text:revised},
		{text:'“' + revised + '”'},
		{equivalent:true},
	], calls, true));
	assert.equal(calls[0].input.sentence, original.replace("'pasword required'", 'DWI_LITERAL_0_END').replace('sign-in', 'DWI_LITERAL_1_END') + '.');
	assert.deepEqual(calls[1].input, calls[0].input, 'the new outer quotation was discarded');
	assert.ok(calls.every(call => !JSON.stringify(call).includes('pasword')));
	const applied = applyEditResult(source, result);
	assert.ok(applied.ok);
	assert.equal(applied.value.text, revised.replace('DWI_LITERAL_0_END', "'pasword required'").replace('DWI_LITERAL_1_END', 'sign-in'));
	assert.ok(applied.value.provenance.some(part => part.source &&
		original.slice(part.source.start, part.source.end) === "'pasword required'"));
});


test('drops a whole-response quotation wrapper without touching a source quotation', async () => {
	const original = "preserve 'pasword required' while correcting the page";
	const source = request(original);
	const result = await rewriteFormal(source, signal, scripted([
		{text:'"Preserve DWI_LITERAL_0_END while correcting the page."'}, {equivalent:true},
	]));
	assert.equal(applyEditResult(source,result).value.text, "Preserve 'pasword required' while correcting the page.");
});
