const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setImmediate: tick } = require('node:timers/promises');
const { ReviewWorkflow } = require('../out/core/review-workflow');
const { createHarperReviewer } = require('../out/core/harper-review');
const { sourceRange, sourceRef } = require('../out/core/edit-contract');
const { createRewriteRequest } = require('../out/core/rewrite-request');
const { envelope, replaceAll } = require('./helpers/model-result.cjs');

function deferred(input, signal) {
	let resolve, reject;
	const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
	return { input, signal, promise, resolve, reject };
}
function session(t, text = 'Please check the wording carefully.', harper) {
	const jobs = [], checks = [];
	const flow = new ReviewWorkflow({
		rewrite(input, signal) { const job = deferred(input, signal); jobs.push(job); return job.promise; },
		harper: harper ?? ((input, signal) => { const check = deferred(input, signal); checks.push(check); return check.promise; }),
	});
	t.after(() => { flow.cancel(); for (const check of checks) check.resolve({ ...check.input, findings: [] }); });
	const send = (type, payload = {}) => {
		const { version, revision } = flow.snapshot;
		return flow.dispatch({ type, version, revision, ...payload });
	};
	const act = (type, payload) => assert.equal(send(type, payload).status, 'accepted', type);
	act('edit', { text }); act('review');
	for (const word of flow.snapshot.flags) act('keep', { start: word.start, scope: 'occurrence' });
	const start = () => { act('rewrite'); return jobs.at(-1); };
	const confirm = wording => send('confirm-rewrite', { proposalId: flow.snapshot.rewrite.id, wording });
	async function checked(findings = []) {
		await tick();
		const check = checks.at(-1);
		assert.equal(check.input.text, flow.snapshot.rewrite.review.wording);
		check.resolve({ ...check.input, findings });
		await tick();
		assert.equal(flow.snapshot.rewrite.review.status, 'ready');
	}
	return { flow, jobs, checks, start, send, act, confirm, checked };
}

function replay(source, changes) {
	return [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset).reduce((text, edit) =>
		text.slice(0, edit.rangeOffset) + edit.text + text.slice(edit.rangeOffset + edit.rangeLength), source);
}

test('worker edits, copies, Unicode and obligation evidence reach approval with exact provenance', async t => {
	const source = '  😀 Please check foo.ts, then check foo.ts.\r\nKeep `x = 1` unchanged.\n';
	const s = session(t, source);
	const run = s.start(), request = run.input;
	assert.equal(Object.isFrozen(request.source), true);
	assert.equal(request.source.text, source);
	const second = source.lastIndexOf('check');
	const result = { ...envelope(request), kind: 'proposal', edits: [
		{ id: 'second', kind: 'replace', range: sourceRange(request.source, second, second + 5), content: [{ kind: 'text', text: 'inspect' }] },
		{ id: 'copy', kind: 'replace', range: sourceRange(request.source, source.indexOf('Please'), source.indexOf(', then')),
			content: [{ kind: 'text', text: 'Inspect ' }, { kind: 'copy', range: sourceRange(request.source, source.indexOf('foo.ts'), source.indexOf('foo.ts') + 6) }] },
	], obligations: { source: sourceRef(request.source), nodes: [{ id: 'keep', role: 'action', modality: 'required',
		evidence: [sourceRange(request.source, source.indexOf('Keep'), source.indexOf('Keep') + 4)] }], relations: [], unresolved: [] } };
	run.resolve(JSON.parse(JSON.stringify(result)));
	await tick();
	assert.equal(s.flow.snapshot.text, source, 'a proposal does not edit the source draft');
	assert.equal(s.flow.snapshot.workerInput, undefined);
	assert.equal(s.confirm(s.flow.snapshot.rewrite.proposed).status, 'blocked', 'checks are still pending');
	await s.checked();
	const before = s.flow.snapshot;
	assert.equal(before.rewrite.proposed, '  😀 Inspect foo.ts, then inspect foo.ts.\r\nKeep `x = 1` unchanged.\n');
	assert.deepEqual(before.rewrite.result.edits, result.edits, 'keep the original operations, including copy references');
	assert.deepEqual(before.rewrite.result.obligations, result.obligations);
	assert.equal(s.confirm(before.rewrite.proposed).status, 'accepted');
	const approved = s.flow.readWorkerInput(s.flow.snapshot.version);
	assert.equal(approved.approval.kind, 'proposal');
	assert.equal(approved.approval.jobId, request.jobId);
	assert.equal(replay(source, approved.changes), approved.wording);
	assert.deepEqual(approved.changes, before.rewrite.result.changes);
	assert.deepEqual(approved.provenance, before.rewrite.result.provenance);
	approved.changes[0].text = 'forged';
	assert.equal(s.flow.snapshot.workerInput.wording, before.rewrite.proposed);
	assert.deepEqual(s.flow.snapshot.workerInput.changes, before.rewrite.result.changes);
	s.act('edit', { text: source + 'Extra.' });
	assert.equal(s.flow.readWorkerInput(before.version), undefined);
	assert.equal(s.flow.snapshot.workerInput, undefined);
});

test('the reviewer can keep both export instructions when a proposed rewrite narrows the scope', async t => {
	const original = 'Test the export. Test the export on Windows too.';
	const s = session(t, original);
	const run = s.start();
	run.resolve(replaceAll(run.input, 'Test the export on Windows.'));
	await s.checked();
	const {rewrite, workerInput} = s.flow.snapshot;
	assert.equal(rewrite.text, original);
	assert.equal(rewrite.proposed, 'Test the export on Windows.');
	assert.equal(workerInput, undefined);
	s.act('keep-draft', {proposalId: rewrite.id});
	assert.equal(s.flow.readWorkerInput(s.flow.snapshot.version).wording, original);
});

test('raw text, forged authority, invalid ranges, changed literals and wrong bindings fail without a proposal', async t => {
	const s = session(t, 'Please inspect parser.ts and keep it.');
	const cases = [
		[() => 'A bare rewrite.', 'invalid-shape'],
		[r => ({ ...envelope(r), kind: 'unchanged', approved: true }), 'invalid-shape'],
		[r => ({ ...envelope(r), kind: 'unchanged', jobId: 'old-job' }), 'stale-job'],
		[r => ({ ...envelope(r), kind: 'unchanged', source: { ...envelope(r).source, digest: 'wrong' } }), 'stale-source'],
		[r => ({ ...replaceAll(r, 'Replaced.'), edits: [{ id: 'bad', kind: 'delete', range: { start: 'b99999', end: 'b0' } }] }), 'invalid-boundary'],
		[r => replaceAll(r, 'Delete the file.'), 'protected-literal'],
		[r => ({ ...envelope(r), kind: 'unchanged', obligations: { source: envelope(r).source, nodes: [],
			relations: [{ id: 'bad', kind: 'target', from: 'missing', to: 'missing' }], unresolved: [] } }), 'invalid-frame'],
	];
	for (const [make, code] of cases) {
		const run = s.start(); run.resolve(make(run.input)); await tick();
		assert.equal(s.flow.snapshot.phase, 'ready');
		assert.match(s.flow.snapshot.notice, new RegExp(code));
		assert.equal(s.flow.snapshot.rewrite, undefined);
		assert.equal(s.flow.snapshot.workerInput, undefined);
		assert.equal(s.flow.snapshot.text, 'Please inspect parser.ts and keep it.');
	}
});

test('retry IDs distinguish same-source jobs and cancellation rejects old completions', async t => {
	const s = session(t);
	const old = s.start(); s.act('cancel'); const current = s.start();
	assert(old.signal.aborted);
	assert.notEqual(old.input.jobId, current.input.jobId);
	assert.deepEqual(old.input.source, current.input.source);
	old.resolve(replaceAll(old.input, 'Old wording.')); await tick();
	assert.equal(s.flow.snapshot.phase, 'rewriting');
	current.resolve(replaceAll(old.input, 'Wrong job.')); await tick();
	assert.match(s.flow.snapshot.notice, /stale-job/);
	const fresh = s.start(); fresh.resolve(replaceAll(fresh.input, 'Current wording.')); await s.checked();
	assert.equal(s.flow.snapshot.rewrite.proposed, 'Current wording.');
	assert.equal(s.flow.snapshot.workerInput, undefined);
});

test('clarification, unsupported and failed outcomes keep their identity and never become unchanged', async t => {
	const s = session(t);
	for (const extra of [
		{ kind: 'needs-context', questions: [{ id: 'where', question: 'Which file?', evidence: [{ start: 'b0', end: 'b6' }] }] },
		{ kind: 'unsupported', reason: 'length', message: 'The complete request is too long.' },
		{ kind: 'unsupported', reason: 'coverage', message: 'This edit cannot be represented.' },
		{ kind: 'failed', message: 'Inference failed.' },
	]) {
		const run = s.start(); run.resolve({ ...envelope(run.input), ...extra }); await tick();
		assert.equal(s.flow.snapshot.rewriteOutcome.result.kind, extra.kind);
		assert.equal(s.flow.snapshot.rewrite, undefined);
		assert.equal(s.flow.snapshot.workerInput, undefined);
		assert.equal(s.send('keep-draft', { proposalId: 1 }).status, 'blocked');
	}
	const run = s.start(); run.resolve({ ...envelope(run.input), kind: 'unchanged' }); await s.checked();
	assert.equal(s.flow.snapshot.rewriteOutcome, undefined);
	assert.equal(s.flow.snapshot.rewrite.result.kind, 'unchanged');
	assert.equal(s.flow.snapshot.workerInput, undefined);
	s.act('keep-draft', { proposalId: s.flow.snapshot.rewrite.id });
	assert.equal(s.flow.snapshot.workerInput.wording, run.input.source.text);
	assert.equal(s.flow.snapshot.workerInput.approval.kind, 'source');
	assert.deepEqual(s.flow.snapshot.workerInput.changes, []);
});

test('human changes require checks and a subsequent explicit approval; failed checks can retry', async t => {
	const s = session(t);
	const run = s.start(); run.resolve(replaceAll(run.input, 'Model wording.')); await s.checked();
	const edited = '  Human wording.\r\n';
	assert.equal(s.confirm(edited).status, 'accepted');
	await tick();
	assert.equal(s.flow.snapshot.workerInput, undefined);
	s.checks.at(-1).reject(new Error('Harper unavailable')); await tick();
	assert.equal(s.flow.snapshot.rewrite.review.status, 'failed');
	assert.equal(s.confirm(edited).status, 'accepted'); await s.checked();
	assert.equal(s.flow.snapshot.phase, 'proposal');
	assert.equal(s.flow.snapshot.workerInput, undefined, 'a completed check cannot approve the waiting wording');
	assert.equal(s.confirm(edited).status, 'accepted');
	const released = s.flow.snapshot.workerInput;
	assert.equal(released.approval.kind, 'edited');
	assert.equal(released.wording, edited);
	assert.deepEqual(released.changes, [{ rangeOffset: 0, rangeLength: run.input.source.text.length, text: edited }]);
	assert.equal(released.provenance[0].source, null);
	assert.equal(released.editResult.text, 'Model wording.', 'manual wording must not be attributed to the model');
});

test('editing or keeping the source cancels proposal checks and ignores their late completion', async t => {
	const s = session(t);
	let run = s.start(); run.resolve(replaceAll(run.input, 'A proposal.')); await tick();
	const old = s.checks.at(-1);
	s.act('keep-draft', { proposalId: s.flow.snapshot.rewrite.id });
	const confirmed = s.flow.snapshot;
	assert(old.signal.aborted);
	old.resolve({ ...old.input, findings: [] }); await tick();
	assert.deepEqual(s.flow.snapshot, confirmed);
	s.act('edit', { text: 'Please review this new source.' }); s.act('review');
	run = s.start(); run.resolve(replaceAll(run.input, 'Another proposal.')); await tick();
	const outdated = s.checks.at(-1);
	s.act('edit', { text: 'An even newer source.' });
	outdated.resolve({ ...outdated.input, findings: [] }); await tick();
	assert(outdated.signal.aborted);
	assert.equal(s.flow.snapshot.rewrite, undefined);
	assert.equal(s.flow.snapshot.workerInput, undefined);
});

test('restoring a branch with an unfinished wording check restarts it without granting approval', async t => {
	const s = session(t);
	const parent = s.flow.branchId;
	const run = s.start(); run.resolve(replaceAll(run.input, 'Pending proposal.')); await tick();
	const old = s.checks.at(-1);
	s.act('open-copy', { key: 'other', base: 'Other source.', text: 'Other draft.' });
	assert(old.signal.aborted);
	s.act('open-branch', { id: parent });
	old.resolve({ ...old.input, findings: [] }); await tick();
	assert.equal(s.flow.snapshot.rewrite.review.status, 'checking');
	assert.equal(s.flow.snapshot.workerInput, undefined);
	await s.checked();
	assert.equal(s.confirm('Pending proposal.').status, 'accepted');
	assert.equal(s.flow.snapshot.workerInput.approval.source.revision, run.input.source.revision);
	assert.equal(s.flow.snapshot.workerInput.revision, s.flow.snapshot.revision);
});

test('fresh generated anomalies go through real Harper and Markov before explicit confirmation', async t => {
	const harper = await createHarperReviewer(); t.after(() => harper.dispose());
	const s = session(t, 'qxzv zqjx are my identifiers.', (input, signal) => harper.check(input, signal));
	const run = s.start(), source = run.input.source;
	const at = source.text.indexOf('zqjx');
	run.resolve({ ...envelope(run.input), kind: 'proposal', edits: [{ id: 'new-words', kind: 'replace',
		range: sourceRange(source, at, at + 4), content: [{ kind: 'text', text: 'vqzx blorfwzz' }] }] });
	for (let i = 0; s.flow.snapshot.rewrite?.review.status !== 'ready'; i++) {
		assert(i < 2000, 'proposal checks stalled'); await new Promise(resolve => setTimeout(resolve, 5));
	}
	const { review, proposed } = s.flow.snapshot.rewrite;
	const advice = review.groups.flatMap(group => group.advice);
	assert(advice.some(item => item.source === 'Markov' && proposed.slice(item.start, item.end) === 'vqzx'));
	assert(advice.some(item => item.source === 'Harper'));
	assert(!advice.some(item => item.source === 'Markov' && proposed.slice(item.start, item.end) === 'qxzv'), 'untouched source occurrence approval survives exact edits');
	assert.equal(s.flow.snapshot.workerInput, undefined);
	assert.match(s.flow.snapshot.notice, /flagged wording/);
	assert.equal(s.confirm(proposed).status, 'accepted', 'the human can explicitly approve the flagged exact wording');
	assert.equal(s.flow.snapshot.workerInput.wording, proposed);
});

test('technical protection rounds to graphemes and repeated literals remain separate occurrences', () => {
	const text = 'Keep API\u0301 and foo.ts then foo.ts unchanged.';
	const request = createRewriteRequest({ text, revision: 1 }, 'source', 'job');
	const boundaries = new Map(request.source.boundaries.map(item => [item.id, item.offset]));
	assert.deepEqual(request.source.protectedLiterals.map(item => text.slice(boundaries.get(item.range.start), boundaries.get(item.range.end))),
		['API\u0301', 'foo.ts', 'foo.ts']);
});

test('mapping summaries keep constraints, action order and only actual open questions', () => {
	const {summarizeMapping} = require('../out/core/mapping-summary');
	const frame = {id:'example', root_intent:'SEQUENCE', actions:['Back up data','Deploy'], targets:[], task_intents:['OTHER','DELIVER'],
		modalities:['required','required'], scope:['In staging'], conditions:['if checks pass'], exceptions:['except on weekends'],
		constraints:['if checks pass','except on weekends','Keep the previous release'], quantities:[], comparators:[], literals:[],
		needs_context:true, unresolved:[], evidence:['A question-looking quote?']};
	assert.deepEqual(summarizeMapping(frame), {objective:['Back up data → Deploy'],
		requirements:['In staging','if checks pass','except on weekends','Keep the previous release'], unresolved:[]});
	const graph = {nodes:[{id:'a',role:'action',quotes:['Back up data']},{id:'b',role:'action',quotes:['Deploy']},
		{id:'c',role:'condition',quotes:['if checks pass']}], relations:[
		{id:'order',kind:'before',from:'b',to:'a'}, {id:'condition',kind:'condition',from:'b',to:'c'}],questions:[]};
	const explicit = summarizeMapping({...frame,graph,unresolved:['Missing: target platform','Which file?','Which file?']});
	assert.ok(explicit.requirements.includes('Deploy before Back up data'));
	assert.ok(explicit.requirements.includes('Deploy — if checks pass'));
	assert.deepEqual(explicit.unresolved,['What is the target platform?','Which file?']);
	assert.deepEqual(summarizeMapping({...frame,root_intent:'DELIVER',actions:['remove expired sessions'],targets:['expired sessions','expired sessions'],
		modalities:['prohibited']}).objective,['Do not remove expired sessions']);
});

test('summary factors shared targets and preserves source punctuation without inventing decisions', () => {
	const {summarizeMapping} = require('../out/core/mapping-summary');
	const actions=['Rewrite','build'], targets=['prompt','React','based calculator'];
	const nodes=[...actions.map((q,i)=>({id:'a'+i,role:'action',quotes:[q]})),...targets.map((q,i)=>({id:'t'+i,role:'target',quotes:[q]}))];
	const graph={nodes,relations:actions.flatMap((_,i)=>targets.map((_,j)=>({id:i+'-'+j,from:'a'+i,to:'t'+j,kind:'target'}))),questions:[]};
	const frame={id:'sample',root_intent:'MULTI_INTENT',actions,targets,modalities:['required','required'],task_intents:['OTHER','DELIVER'],
		scope:[],constraints:[],comparators:[],conditions:[],exceptions:[],quantities:[],literals:['React'],unresolved:[],needs_context:true,evidence:['details'],graph};
	const summary=summarizeMapping(frame,frame,'Rewrite a prompt to build a React-based calculator');
	assert.deepEqual(summary,{objective:['Rewrite and build — prompt, React-based calculator'],requirements:[],unresolved:[]});
});

test('input preview highlights corrected spellings and only changed casing and punctuation', () => {
	const {inputHighlights} = require('../out/core/input-highlights');
	const before = 'Export inovices as cSV. Dont skip the curent filters';
	const after = 'Export invoices as CSV. Don’t skip the current filters.';
	const marks = inputHighlights(before, after).map(({start,end}) => after.slice(start,end));
	assert.deepEqual(marks, ['invoices','C','’','current','.']);
	assert.deepEqual(inputHighlights(after,after), []);
	assert.deepEqual(inputHighlights('Keep, this.', 'Keep this.'), []);
});

test('explicit work-state items in pasted briefs use their own sections and survive developer edits', () => {
	const {mappingSections} = require('../out/core/mapping-summary');
	const {readPromptMapping} = require('../out/core/prompt-mapping');
	const wording = 'Export invoices.\n## Work state\n**Completed**\n- Invoice API\n- Filters\nDeferred: PDF export\nQueued:\n1. Write CSV rows\n2. Test quotes\n\nRelevant files:\n- billing.ts';
	const base = {root_intent:'DELIVER',task_intents:['DELIVER'],actions:['Export'],scope:[],constraints:[],targets:['invoices'],unresolved:[],needs_context:false,evidence:['Export']};
	const raw = readPromptMapping(base,wording,'map','parser');
	const sections = mappingSections(raw,raw,wording);
	assert.deepEqual(sections.completed,['Invoice API','Filters']);
	assert.deepEqual(sections.queued,['Write CSV rows','Test quotes']);
	assert.deepEqual(sections.deferred,['PDF export']);
	assert.deepEqual(sections.files,['billing.ts']);
	const edited = readPromptMapping({...raw,reviewFields:{queued:['Test quotes'],deferred:[]}},wording,'map','developer');
	assert.deepEqual(mappingSections(edited,raw,wording).queued,['Test quotes']);
	assert.deepEqual(mappingSections(edited,raw,wording).deferred,[]);
	assert.throws(()=>readPromptMapping({...raw,reviewFields:{queued:[false]}},wording,'map','developer'));
});

test('rewriting the current input keeps the prior proposal on failure and records successful revisions', async t => {
	const s = session(t);
	const first = s.start(); first.resolve(replaceAll(first.input,'Check the formatter.'));
	await s.checked();
	const prior = s.flow.snapshot.rewrite;
	const wording = 'Check the invoice formatter.';
	s.act('rewrite-input',{proposalId:prior.id,wording});
	assert.equal(s.jobs.at(-1).input.source.text,wording);
	s.jobs.at(-1).reject(new Error('unavailable')); await tick();
	assert.equal(s.flow.snapshot.rewrite.id,prior.id);
	s.act('rewrite-input',{proposalId:prior.id,wording});
	const second = s.jobs.at(-1); second.resolve(replaceAll(second.input,'Inspect the invoice formatter.'));
	await s.checked();
	assert.deepEqual(s.flow.snapshot.rewrite.previousWordings,[prior.proposed,wording]);
	assert.equal(s.flow.snapshot.workerInput,undefined);
});

test('clarification tracks each evidence occurrence, preserves context, and skips answered questions', () => {
	const {promptPreview} = require('../out/core/clarification');
	const wording = 'Patch the affected component after approval.';
	const q = {id:'q0',question:'Which file or component is the target?',quotes:['affected component'],range:{start:10,end:28}};
	const other = {id:'q1',question:'Which condition must be satisfied?',quotes:['approval']};
	const frame = {unresolved:[q.question,other.question],graph:{questions:[q,other]}};
	const mapping = {frame,parsed:frame};
	assert.equal(promptPreview(mapping,wording).pending.id, 'q0');
	mapping.answers = [{questionId:'q0',text:'src/auth/session.ts'}];
	assert.equal(promptPreview(mapping,wording).pending.id, 'q1');
	mapping.answers.push({questionId:'q1',text:'Release owner approval.'});
	assert.equal(promptPreview(mapping,wording).text,'Patch src/auth/session.ts after approval.\n\nWhich condition must be satisfied? (approval)\nRelease owner approval.');
	frame.graph.questions = [q,{...q,id:'q2'}];
	assert.equal(promptPreview(mapping,wording).pending.id, 'q2');
});

test('source-clause check retains each authored clarification with its occurrence and type', () => {
	const { examples } = require('../prototypes/modernbert/export-examples.cjs');
	const { checkSourceClauses } = require('../out/core/source-clauses');
	for (const {id,request,result} of examples()) {
		if (!result.obligations.unresolved.length) continue;
		const {frame} = checkSourceClauses(request.source,result.obligations);
		assert.deepEqual(frame.unresolved,result.obligations.unresolved,id);
	}
});

test('source clauses retain scoped instructions and reject unsupported or already answered decisions', async () => {
	const {mapWithModernBert} = require('../out/core/prompt-mapping');
	const {sourceRef, sourceRange} = require('../out/core/edit-contract');
	const {mappingSections} = require('../out/core/mapping-summary');
	const {promptPreview} = require('../out/core/clarification');
	async function check(text, target, question) {
		const worker = {parse: async ({source,jobId}) => {
			const i = text.indexOf(target);
			const evidence = [sourceRange(source,i,i+target.length)];
			const ref = sourceRef(source);
			return {schemaVersion:1,jobId,source:ref,kind:'unchanged',obligations:{source:ref,nodes:[
				{id:'t',role:'target',evidence}],relations:[],unresolved:[{id:'q',question,evidence}]}};
		}};
		const f = await mapWithModernBert(worker,text,new AbortController().signal,'clause-test');
		return {f,summary:mappingSections(f,f,text),preview:promptPreview({frame:f,parsed:f},text)};
	}
	const target = 'Which file or component is the target?';
	const sentence = 'Run the formatter on changed files if tests pass, except for generated files.';
	const {f,summary,preview} = await check(sentence,'form',target);
	assert.deepEqual(summary,{objective:['Run the formatter on changed files'],requirements:['if tests pass','except for generated files'],unresolved:[]});
	assert.deepEqual(f.scope,['on changed files']);
	assert.deepEqual(f.conditions,['if tests pass']);
	assert.deepEqual(f.exceptions,['except for generated files']);
	assert.equal(preview.text,sentence);

	for (const [wording,phrase,q] of [
		['Patch the affected handler named queue.ts.','affected handler',target],
		['Patch the affected handler. The handler is queue.ts.','affected handler',target],
		['Log the literal `when ready`.','ready','Which condition must be satisfied?'],
		['Deploy when all replicas are ready.','ready','Which condition must be satisfied?'],
	]) assert.equal((await check(wording,phrase,q)).preview.text,wording);
	const actual = await check('Patch the affected handler after approval.','affected handler',target);
	assert.equal(actual.preview.pending.question,target);
	const wrapped = await check('Patch the affected\nhandler after approval.','affected\nhandler',target);
	assert.equal(wrapped.preview.pending.question,target);
	const stillMissing = await check('Patch the affected handler. The handler is broken.','affected handler',target);
	assert.equal(stillMissing.preview.pending.question,target);

	const brief = 'Move reports across projects.\nCompleted:\n- Provisioned the staging database\nDeferred: Cron support';
	const sections = (await check(brief,'repo',target)).summary;
	assert.deepEqual(sections.completed,['Provisioned the staging database']);
	assert.deepEqual(sections.deferred,['Cron support']);
	assert.deepEqual(sections.requirements,[]);
	assert.deepEqual(sections.objective,['Move reports across projects.']);

	const compound = 'If reviewed, deploy `app.v2`; otherwise leave it in staging.';
	assert.deepEqual((await check(compound,'review',target)).summary.objective,[compound]);
	const list = 'Deploy only if tests, lint, and type checks pass.';
	assert.deepEqual((await check(list,'lint',target)).f.conditions,['only if tests, lint, and type checks pass']);
});

test('protects whole quoted strings without mistaking contractions or code for prose quotes', () => {
	const technical = '`const name = "raw";`';
	const exact = ["'pasword required'", '"  pasword required  "', '‘API error’', '“Nested \'example\' text.”',
		"'It isn\'t ready'", '"It says \\"pasword\\"..."', technical];
	const text = "Don't change the users’ label from the '90s. " + exact.join(' and ') + '.';
	const request = createRewriteRequest({text, revision:1}, 'source', 'job');
	const boundaries = new Map(request.source.boundaries.map(item => [item.id, item.offset]));
	const protectedText = request.source.protectedLiterals.map(({range}) => text.slice(boundaries.get(range.start), boundaries.get(range.end)));
	assert.deepEqual(protectedText, exact);
});

test('Harper leaves intentional quoted misspellings alone and still checks nearby prose', async () => {
	const harper = await createHarperReviewer();
	try {
		const text = "The page shows 'pasword required'. Correct the pasword message.";
		const {findings} = await harper.check({text, revision:1});
		const inside = text.indexOf('pasword'), outside = text.lastIndexOf('pasword');
		assert.ok(!findings.some(f => f.start <= inside && inside < f.end));
		assert.ok(findings.some(f => f.kind === 'Spelling' && f.start === outside));
	} finally { await harper.dispose(); }
});


test('a saved rewrite retains its protected quote and exact copy provenance', async t => {
	const quoted = "'pasword required'";
	const original = 'Please fix the message that says ' + quoted + '.';
	const s = session(t, original);
	const run = s.start();
	const source = run.input.source;
	const first = source.text.indexOf(quoted);
	run.resolve({...envelope(run.input), kind:'proposal', edits:[{
		id:'formal', kind:'replace', range:sourceRange(source, 0, original.length),
		content:[{kind:'text', text:'Correct the message that says '},
			{kind:'copy', range:sourceRange(source, first, first + quoted.length)}, {kind:'text', text:'.'}],
	}]});
	await tick();
	await s.checked();
	const checkpoint = JSON.parse(JSON.stringify(s.flow.exportCheckpoint()));
	const reopened = new ReviewWorkflow({
		harper() { throw Error('Reload should reuse the saved wording review'); },
		rewrite() { throw Error('Reload should not rerun the model'); },
	});
	t.after(() => reopened.cancel());
	assert.equal(reopened.restoreCheckpoint(checkpoint), true);
	assert.equal(reopened.snapshot.rewrite.proposed, 'Correct the message that says ' + quoted + '.');
	assert.deepEqual(reopened.snapshot.rewrite.result.provenance, s.flow.snapshot.rewrite.result.provenance);
	checkpoint.proposal.source.protectedLiterals[0].start += 1;
	assert.equal(reopened.restoreCheckpoint(checkpoint), false);
});
