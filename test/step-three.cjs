const assert = require('node:assert/strict');
const {test} = require('node:test');
const {setTimeout: wait} = require('node:timers/promises');
const {validateAnswer} = require('../out/core/question-input');
const {activeDecisions, assessStepThree, commitAnswer, newHistory, restoreClarification} = require('../out/core/step-three');
const {readPromptMapping, mapWithModernBert} = require('../out/core/prompt-mapping');
const {sourceRef} = require('../out/core/edit-contract');
const {ReviewWorkflow} = require('../out/core/review-workflow');

const unchanged = async request => ({schemaVersion:1, jobId:request.jobId, source:sourceRef(request.source), kind:'unchanged'});

function parsed(wording, id, unresolved = [], actionable = true) {
	const action = wording.split(/\s+/u)[0];
	return readPromptMapping({root_intent: actionable ? 'OTHER' : 'UNKNOWN', task_intents: actionable ? ['OTHER'] : [],
		actions: actionable ? [action] : [], scope: [], constraints: [], evidence: [wording], unresolved,
		needs_context: !!unresolved.length || !actionable}, wording, id, 'parser');
}
const signal = new AbortController().signal;
const check = (history, map) => assessStepThree(history, {map}, 'test-frame', signal);
const answer = value => ({kind:'answered', value});

async function until(read, description) {
	for (let index = 0; index < 200; index++) {
		const value = read();
		if (value) return value;
		await wait(5);
	}
	assert.fail(description);
}

function harness(t, map, checkpoint, wording = 'Update the export settings for the current project.') {
	const flow = new ReviewWorkflow({harper: async source => ({...source, findings: []}),
		rewrite: unchanged, stepThree: {map}});
	t.after(() => flow.cancel());
	function send(type, fields = {}) {
		const {version, revision} = flow.snapshot;
		return flow.dispatch({type, version, revision, ...fields});
	}
	function accept(type, fields) { assert.equal(send(type, fields).status, 'accepted', type); }
	if (checkpoint) assert.equal(flow.restoreCheckpoint(checkpoint), true);
	else {
		accept('edit', {text: wording}); accept('review');
		for (const word of flow.snapshot.flags) accept('keep', {start: word.start, scope: 'occurrence'});
		accept('use-reviewed-wording');
	}
	return {flow, accept, send, state: () => flow.snapshot.clarification,
		move(position) { accept('navigate-clarification', {questionId: flow.snapshot.clarification.question.id, position}); },
		respond(input) { accept('submit-clarification', {questionId: flow.snapshot.clarification.question.id, input}); }};
}

test('question validation consumes the entire input and retains valid choices when Other is discarded', () => {
	const days = {kind:'value', format:'integer', unit:'days', min:1, max:30};
	for (const raw of ['NaNdays','Infinity','14 elephants','2.5 days','0','31','14 days more','14\ndays','0x10','12junk']) {
		assert.equal(validateAnswer(days, raw).ok, false, raw);
	}
	assert.deepEqual(validateAnswer(days, '14 days'), validateAnswer(days, '14'));
	const modes = {kind:'choice', multiple:true, other:true, options:[{id:'email', label:'Email'},{id:'sms',label:'Text message'}]};
	for (const other of ['  ', ' EMAIL ', 'x'.repeat(257), '\0bad']) {
		const checked = validateAnswer(modes, {selected:['sms','email'], other});
		assert.deepEqual(checked.value, {selected:['email','sms']});
		assert.match(checked.alert, /discarded/u);
		assert.equal(validateAnswer(modes, {selected:[], other}).ok, false);
	}
	assert.deepEqual(validateAnswer(modes, {selected:['sms'], other:'In-app'}).value, {selected:['sms'],other:'In-app'});
	assert.equal(validateAnswer({kind:'value',format:'date'}, '2025-02-30').ok, false);
	assert.equal(validateAnswer({kind:'value',format:'time'}, '24:00').ok, false);
	const file = {uri:'file:///test/schedule.txt',label:'schedule.txt'};
	assert.equal(validateAnswer({kind:'file'}, [file.uri]).ok, false);
	assert.deepEqual(validateAnswer({kind:'file'}, [file.uri], [file]).value, [file]);
});

test('Continue retains the Step 3 proposal from the clean Next shortcut', async t => {
	const text = 'Please review the parser documentation today.';
	const flow = new ReviewWorkflow({
		harper: async source => ({...source, findings: []}),
		rewrite: unchanged,
		stepThree: {map: async (wording, _, id) => parsed(wording, id)}
	});
	t.after(() => flow.cancel());
	function send(type, fields = {}) {
		const {version, revision} = flow.snapshot;
		return flow.dispatch({type, version, revision, ...fields});
	}
	assert.equal(send('edit', {text}).status, 'accepted');
	await until(() => flow.snapshot.entryStatus === 'allowed', 'entry is ready');
	assert.equal(send('start-review').status, 'accepted');
	await until(() => flow.snapshot.clarification?.status === 'ready', 'shortcut reaches Step 3');
	const saved = JSON.parse(JSON.stringify(flow.exportCheckpoint()));
	assert.equal(saved.current.current.reviewed, false, 'shortcut leaves the original input editable');
	const restored = harness(t, async (wording, _, id) => parsed(wording, id), saved);
	assert.equal(restored.flow.snapshot.phase, 'proposal');
	assert.equal(restored.flow.snapshot.rewrite.proposed, text);
	assert.equal(restored.state().status, 'resume');
	restored.accept('resume-clarification');
	await until(() => restored.state()?.status === 'ready', 'restored assessment is ready');
	assert.equal(restored.state().mapping.wording, text);
});

test('direct mapping and exact typed decisions use the same assessment interface', async () => {
	const source = 'Keep the shared link active for TBD days.';
	const history = newHistory(source);
	const map = async (wording, _, id) => parsed(wording,id);
	assert.equal((await check(newHistory('Verify the link works for reviewers.'), map)).status, 'ready');
	assert.equal((await check(history,map)).status, 'questions');
	assert.equal(history.path[0].question.control.unit, 'days');
	const result = validateAnswer(history.path[0].question.control, '14 days');
	assert.equal(commitAnswer(history, answer(result.value)), true);
	const ready = await check(history,map);
	assert.equal(ready.mapping.wording, 'Keep the shared link active for 14 days.');
	assert.deepEqual(activeDecisions(history), [{question:'How many days?',answer:'14 days'}]);
	assert.equal(history.wording, source);
	assert.deepEqual(restoreClarification(history), history);
	const revised = newHistory('Check the link.');
	revised.orphaned.push({steps:history.path, at:new Date().toISOString()});
	assert.deepEqual(restoreClarification(revised), revised);
	assert.deepEqual(activeDecisions(revised), []);
});

test('clarification answers and attached context are the exact approved worker input', async t => {
	const s = harness(t, async (wording, _, id) => parsed(wording, id), undefined, 'Keep the shared link active for TBD days.');
	await until(() => s.state()?.status === 'questions', 'duration question');
	s.respond('14');
	await until(() => s.state()?.status === 'ready', 'duration answer ready');
	const prior = s.flow.contextSources;
	assert.equal(s.flow.setContextSources(s.flow.stepIds[0], prior, [{id:'note', label:'Policy', category:'working-memory', content:'Preserve existing access.'}]), true);
	await until(() => s.state()?.status === 'ready', 'context reassessed');
	const composed = s.flow.composedPrompt('ready').text;
	assert.match(composed, /14 days/u);
	assert.match(composed, /Preserve existing access/u);
	const proposalId = s.flow.snapshot.rewrite.id;
	assert.equal(s.send('confirm-rewrite', {proposalId, wording:s.flow.snapshot.rewrite.proposed}).status, 'blocked');
	assert.equal(s.send('confirm-rewrite', {proposalId, wording:composed}).status, 'accepted');
	await until(() => s.flow.snapshot.rewrite.review.status === 'ready', 'composed wording checked');
	assert.equal(s.flow.readWorkerInput(s.flow.snapshot.version), undefined);
	assert.equal(s.send('confirm-rewrite', {proposalId, wording:composed}).status, 'accepted');
	assert.equal(s.flow.readWorkerInput(s.flow.snapshot.version).wording, composed);
});

test('explicit alternatives use one multi-select question with application-owned Other validation', async () => {
	const history = newHistory('Send status updates via one or more of: email, text messages, and in-app notifications.');
	const map = async (wording, _, id) => parsed(wording,id);
	assert.equal((await check(history,map)).status, 'questions');
	const {control} = history.path[0].question;
	assert.equal(control.kind, 'choice');
	assert.equal(control.multiple, true);
	const response = validateAnswer(control, {selected:['0','1'],other:'Email'});
	assert.match(response.alert, /discarded/u);
	commitAnswer(history, answer(response.value));
	assert.equal((await check(history,map)).mapping.wording, 'Send status updates via email, text messages.');
});

test('Other can replace an explicit conflict with the user’s instruction', async () => {
	const history = newHistory('Prepare the release notes. Include screenshots. Exclude screenshots. Publish the notes.');
	const map = async (wording, _, id) => parsed(wording, id);
	assert.equal((await check(history, map)).status, 'questions');
	const response = validateAnswer(history.path[0].question.control, {selected:[], other:'Include one diagram instead'});
	commitAnswer(history, answer(response.value));
	assert.equal((await check(history, map)).mapping.wording, 'Prepare the release notes. Include one diagram instead. Publish the notes.');
});

test('an explicit missing file gets a native selection even when the parser omits a question', async () => {
	const history = newHistory('Please update the affected file.');
	const map = async (wording, _, id) => parsed(wording, id);
	assert.equal((await check(history, map)).status, 'questions');
	const selected = {uri:'file:///workspace/review.txt', label:'review.txt'};
	const response = validateAnswer(history.path[0].question.control, [selected.uri], [selected]);
	assert.equal(response.ok, true);
	commitAnswer(history, answer(response.value));
	assert.equal((await check(history, map)).mapping.wording, 'Please update review.txt.');
});

test('Scratch clarification uses attached excerpts and drops removed references', async t => {
	const wording = 'Update the affected file for the billing export.';
	const scratch = harness(t, async (text, _, id) => parsed(text, id), undefined, wording);
	const {flow} = scratch;
	await until(() => scratch.state()?.status === 'questions', 'initial missing file question');
	const {id} = scratch.state().question;
	assert.equal(scratch.state().question.reference, undefined);
	const unrelated = {id: 'unrelated', category: 'documents', label: 'Unrelated', content: 'Release notes for the CLI.'};
	const attached = {id: 'billing', category: 'working-memory', label: 'Developer note', content: 'The billing export is implemented in export.ts.'};
	assert.equal(flow.setContextSources(flow.stepIds[0], flow.contextSources, [unrelated, attached]), true);
	await until(() => scratch.state()?.status === 'questions' && scratch.state().question.reference, 'matching reference');
	assert.equal(scratch.state().question.id, id);
	const version = flow.snapshot.version;
	assert.deepEqual(await flow.clarificationReference(version, id), {label: attached.label, excerpt: attached.content});
	assert.equal(flow.setContextSources(flow.stepIds[0], flow.contextSources, [unrelated]), true);
	await until(() => scratch.state()?.status === 'questions', 'refreshed missing file question');
	assert.equal(scratch.state().question.id, id);
	assert.equal(scratch.state().question.reference, undefined);
	assert.equal(await flow.clarificationReference(version, id), undefined);
});

test('go back five questions, preserve equivalent answers, and archive only a changed suffix after reopening', async t => {
	const seen = [];
	const map = async (wording, _, id) => {
		seen.push(wording);
		const answers = wording.split('\n\n').slice(1);
		return parsed(wording,id, answers.length < 5 ? [`Which detail applies to slot ${answers.length + 1}?`] : []);
	};
	const s = harness(t,map);
	await until(() => s.state()?.status === 'questions','initial question');
	for (let index = 0; index < 4; index++) {
		s.respond(`old-answer-${index + 1}`);
		await until(() => s.state()?.position === index + 1 && s.state().status === 'questions','next question');
	}
	const before = s.flow.exportCheckpoint();
	s.move(0);
	s.respond(' old-answer-1  ');
	assert.equal(s.state().position, 1);
	s.move(4);
	assert.deepEqual(s.flow.exportCheckpoint().clarifications, before.clarifications);
	s.move(0);
	const restored = harness(t,map,s.flow.exportCheckpoint());
	assert.equal(restored.state().position, 0);
	restored.accept('resume-clarification');
	await until(() => restored.state()?.status === 'questions','restore clarification');
	assert.equal(restored.state().position, 0);
	restored.respond('new-answer-1');
	await until(() => restored.state()?.status === 'questions' && restored.state().position === 1,'replacement question');
	assert.match(seen.at(-1), /new-answer-1/u);
	assert.doesNotMatch(seen.at(-1), /old-answer/u);
	assert.deepEqual(restored.state().decisions.map(entry => entry.answer), ['new-answer-1']);
	const stored = restored.flow.exportCheckpoint().clarifications[0].history;
	assert.equal(stored.path.length, 2);
	assert.deepEqual(stored.orphaned[0].steps.slice(0,3).map(step => step.response.value), ['old-answer-2','old-answer-3','old-answer-4']);
	assert.equal('orphaned' in restored.state(), false);
});

test('sensible requests can continue past seven questions and reopen their history', async () => {
	const history = newHistory('Update the export for the finance project.');
	const questions = Array.from({length:8},(_, i) => `Which condition applies to output ${i + 1}?`);
	const map = async (wording,_,id) => parsed(wording,id,questions);
	for (let index = 0; index < 8; index++) {
		const result = await check(history,map);
		assert.equal(result.status, 'questions');
		assert.equal(history.path.at(-1).question.prompt, questions[index]);
		commitAnswer(history, answer('Decision ' + (index + 1)));
	}
	assert.equal((await check(history,map)).status, 'ready');
	assert.equal(history.path.length, 8);
	assert.equal(history.terminal, undefined);
	assert.equal(activeDecisions(history).length, 8);
	assert.deepEqual(restoreClarification(history), history);
});

test('wording advice for dont and DONT still reaches editable mapping and clarification', async t => {
	for (const shorthand of ['dont', 'DONT']) {
		const source = `Please ${shorthand} change it until approval.`;
		const flow = new ReviewWorkflow({
			harper: async draft => ({...draft, findings: [{start: 7, end: 7 + shorthand.length,
				kind: 'Spelling', message: 'Check this word.', suggestions: []}]}),
			rewrite: unchanged,
			stepThree: {map: async (wording, _, id) => parsed(wording, id,
				wording.includes('\n\n') ? [] : ['What does this reference refer to?'])},
		});
		t.after(() => flow.cancel());
		const send = (type, fields = {}) => {
			const {version, revision} = flow.snapshot;
			assert.equal(flow.dispatch({type, version, revision, ...fields}).status, 'accepted', type);
		};
		send('edit', {text: source}); send('review');
		for (const flag of flow.snapshot.flags) send('keep', {start: flag.start, scope: 'occurrence'});
		send('use-reviewed-wording');
		await until(() => flow.snapshot.clarification?.status === 'questions', shorthand + ' clarification');
		assert.ok(flow.snapshot.rewrite.review.groups.length, 'wording advice is still present');
		assert.ok(flow.snapshot.clarification.mapping, 'partial mapping is available');
		assert.equal(flow.snapshot.clarification.wording, source);
		send('submit-clarification', {questionId: flow.snapshot.clarification.question.id, input: 'The billing export.'});
		await until(() => flow.snapshot.clarification?.status === 'ready', 'answer reassessed');
	}
});

test('editing Unresolved creates a question and an answer reassesses it', async t => {
	const s = harness(t, async (wording, _, id) => parsed(wording, id));
	await until(() => s.state()?.status === 'ready', 'mapping ready');
	const {frame, editVersion} = s.state().mapping;
	s.accept('save-step-three-mapping', {frameId: frame.id, editVersion,
		fields: {requirements: ['Preserve CSV quoting.'], unresolved: ['Which registry should receive the export?']}});
	await until(() => s.state()?.status === 'questions', 'question from mapping edit');
	assert.equal(s.state().question.prompt, 'Which registry should receive the export?');
	assert.ok(s.state().mapping);
	s.respond('Use the internal registry.');
	await until(() => s.state()?.status === 'ready', 'edited question answered');
	assert.deepEqual(s.state().decisions, [{question:'Which registry should receive the export?', answer:'Use the internal registry.'}]);
	assert.deepEqual(s.state().mapping.frame.reviewFields.requirements, ['Preserve CSV quoting.']);
	assert.deepEqual(s.state().mapping.frame.reviewFields.unresolved, []);
});

test('Step 4 uses the last Step 3 requirement edit when revisiting the same prose', async t => {
	const {promptPreview} = require('../out/core/clarification');
	const wording = 'Update the client. Retry failed connections 3 times.';
	const old = 'Retry failed connections 3 times.';
	const s = harness(t, async (wording, _, id) => {
		const frame = parsed(wording, id);
		return {...frame, constraints: [old]};
	}, undefined, wording);
	await until(() => s.state()?.status === 'ready', 'ready for mapping');
	const proposalId = s.flow.snapshot.rewrite.id;
	s.accept('check-mapping', {proposalId, wording});
	for (const times of ['once', 'twice']) {
		const {frame, editVersion} = s.state().mapping;
		const replacement = 'Retry failed connections ' + times + '.';
		s.accept('save-step-three-mapping', {frameId: frame.id, editVersion, fields: {requirements: [replacement]}});
		await until(() => s.state()?.status === 'ready', 'reviewed edit');
		s.accept('check-mapping', {proposalId, wording});
		const result = s.flow.snapshot.mapping;
		assert.equal(result.frame.id, s.state().mapping.frame.id);
		assert.equal(promptPreview(result, wording).text, wording.replace(old, replacement));
	}
});

test('Step 4 resolves either PostgreSQL retry choice and keeps Step 3 in sync', async t => {
	const {promptPreview} = require('../out/core/clarification');
	const [{wording, originalSections}] = require('../prototypes/step-four/results/inputs.json');
	for (const [choice, retries] of ['retry once', 'retry twice'].entries()) {
		const s = harness(t, async (text, _, id) => ({...parsed(text, id), reviewFields: originalSections}), undefined, wording);
		await until(() => s.state()?.status === 'ready', 'initial mapping');
		const mapping = s.state().mapping;
		const requirements = originalSections.requirements.map(row => row.replace('retry 3 times', 'retry once'));
		const objective = originalSections.objective[0].split('\n').map(row => row.replace('retry 3 times', 'retry twice'));
		s.accept('save-step-three-mapping', {frameId: mapping.frame.id, editVersion: mapping.editVersion, fields: {requirements, objective}});
		await until(() => s.state()?.status === 'ready', 'conflicting edits saved');
		const proposalId = s.flow.snapshot.rewrite.id;
		s.accept('check-mapping', {proposalId, wording});
		const current = s.flow.snapshot.mapping;
		const conflict = promptPreview(current, wording);
		assert.equal(conflict.text, undefined);
		assert.deepEqual(conflict.choices.map(option => [option.heading, option.excerpt]),
			[['Requirements', 'retry once'], ['Objective', 'retry twice']]);
		const stamp = {proposalId, frameId: current.frame.id, editVersion: current.editVersion};
		assert.equal(s.send('resolve-prompt-conflict', {...stamp, choice: 3}).status, 'blocked');
		s.accept('resolve-prompt-conflict', {...stamp, choice});
		const expected = wording.split('\n')[0].replace('retry 3 times', retries);
		assert.equal(promptPreview(s.flow.snapshot.mapping, wording).text, expected);
		assert.equal(promptPreview(s.state().mapping, wording).text, expected);
		assert.equal(s.send('resolve-prompt-conflict', {...stamp, choice: 1 - choice}).status, 'blocked');
		s.accept('back-from-mapping', {proposalId});
		s.accept('check-mapping', {proposalId, wording});
		assert.equal(promptPreview(s.flow.snapshot.mapping, wording).text, expected);
	}
});

test('two independent PostgreSQL conflicts keep copying blocked until both choices are saved', async t => {
	const {promptPreview} = require('../out/core/clarification');
	const [example] = require('../prototypes/step-four/results/inputs.json');
	const wording = example.wording.replaceAll('50k', '50,000');
	const original = {...example.originalSections, objective: example.originalSections.objective.map(row => row.replaceAll('50k', '50,000'))};
	for (const order of [['retry twice', 'around 10k rows'], ['around 10k rows', 'retry twice'],
		['around 50k rows', 'retry once']]) {
		const s = harness(t, async (text, _, id) => ({...parsed(text, id), reviewFields: original}), undefined, wording);
		await until(() => s.state()?.status === 'ready', 'initial mapping');
		const mapping = s.state().mapping;
		const objective = original.objective[0].split('\n').map((row, i) =>
			row.replace('retry 3 times', 'retry twice').replace('50,000', i ? '10k' : '50k'));
		const requirements = original.requirements.map(row => row.replace('retry 3 times', 'retry once'));
		s.accept('save-step-three-mapping', {frameId: mapping.frame.id, editVersion: mapping.editVersion, fields: {requirements, objective}});
		await until(() => s.state()?.status === 'ready', 'two conflicts saved');
		const proposalId = s.flow.snapshot.rewrite.id;
		s.accept('check-mapping', {proposalId, wording});
		for (const [step, excerpt] of order.entries()) {
			const current = s.flow.snapshot.mapping;
			const preview = promptPreview(current, wording);
			assert.equal(preview.text, undefined);
			assert.equal(promptPreview(s.state().mapping, wording).text, undefined);
			assert.equal(preview.choices.length, step === 0 ? 4 : 2);
			const choice = preview.choices.findIndex(option => option.excerpt === excerpt);
			assert.notEqual(choice, -1);
			s.accept('resolve-prompt-conflict', {proposalId, frameId: current.frame.id, editVersion: current.editVersion, choice});
		}
		const expected = wording.split('\n')[0].replace('retry 3 times', order.find(s => s.startsWith('retry')))
			.replace('around 50,000 rows', order.find(s => s.startsWith('around')));
		assert.equal(promptPreview(s.flow.snapshot.mapping, wording).text, expected);
		assert.equal(promptPreview(s.state().mapping, wording).text, expected);
	}
});

test('recovery keeps questions editable and revised wording can leave a blocked state', async t => {
	const s = harness(t, async (wording, _, id) => parsed(wording, id, [], wording.includes('formatter')));
	await until(() => s.state()?.status === 'questions', 'recovery question');
	for (let index = 0; index < 3; index++) {
		s.respond('Still unclear.');
		await until(() => s.state()?.status !== 'checking', 'recovery settled');
	}
	assert.equal(s.state().status, 'blocked');
	assert.ok(s.state().mapping, 'partial interpretation survives recovery');
	s.move(0);
	s.accept('review-step-three-wording', {proposalId: s.flow.snapshot.rewrite.id,
		wording: 'Update the formatter configuration today.'});
	await until(() => s.state()?.status === 'ready', 'revised wording recovered');
	assert.equal(s.state().mapping.wording, 'Update the formatter configuration today.');
});

test('a source-bound model coverage refusal becomes a question with an editable partial mapping', async () => {
	const source = 'Please DONT remove the export filters.';
	const worker = {parse: async request => ({schemaVersion: 1, jobId: request.jobId,
		source: sourceRef(request.source), kind: 'unsupported', reason: 'coverage', message: 'Unable to cover this wording.'})};
	const history = newHistory(source);
	const assessment = await check(history, (wording, signal, id) => mapWithModernBert(worker, wording, signal, id));
	assert.equal(assessment.status, 'questions');
	assert.ok(assessment.mapping);
	assert.equal(assessment.mapping.wording, source);
	assert.match(history.path[0].question.prompt, /must stay unchanged/u);
});

test('only incoherent recovery is capped at three, and the seventh answer can still map', async () => {
	const recovery = newHistory('Could you please fix that thing from before?');
	const unclear = async (wording,_,id) => ({...parsed(wording,id), targets:['that', 'thing', 'from', 'before', 'same']});
	for (let index = 0; index < 3; index++) {
		assert.equal((await check(recovery,unclear)).total,3);
		commitAnswer(recovery,answer(`Still unclear ${index}.`));
	}
	assert.equal((await check(recovery,unclear)).status, 'blocked');
	const history = newHistory('Apply the agreed changes to the billing project.');
	const map = async (wording,_,id) => {
		const i = wording.split('\n\n').length;
		return parsed(wording,id,i <= 7 ? [`Which target applies to action ${i}?`] : []);
	};
	for (let index = 0; index < 7; index++) {
		assert.equal((await check(history,map)).status,'questions');
		commitAnswer(history, answer(`Target number ${index + 1}`));
	}
	assert.equal((await check(history,map)).status,'ready');
	assert.equal(activeDecisions(history).length,7);
});

test('a concrete target can resolve vague recovery before the three-attempt cap', async () => {
	const history = newHistory('Could you please fix that thing from before?');
	const prompt = 'Which file or component is the target?';
	const parse = async (wording, _, id) => ({
		...parsed(wording, id, [prompt]),
		targets: wording.includes('settings.json') ? ['that', 'settings.json'] : ['that thing', 'from', 'before'],
		graph: {nodes:[], relations:[], questions:[{id:'q', question:prompt, quotes:['that thing'], range:{start:21,end:31}}]},
	});
	assert.equal((await check(history, parse)).total, 3);
	commitAnswer(history, answer('Update the export settings in settings.json.'));
	assert.equal((await check(history, parse)).status, 'ready');
});

const ordersWording = 'Fetch orders from an API and save them in PostgreSQL. Retry once if the connection fails.';
const destinationField = 'PostgreSQL destination table';
const ordersApi = {id:'api', label:'Orders API', category:'repository',
	content:'GET /orders\nThe same ID may appear again.\nPostgreSQL destination table: TBD'};
const ordersSchema = {id:'schema', label:'Schema', category:'repository',
	content:'CREATE TABLE app.inbox (\n id text PRIMARY KEY\n);\nCREATE TABLE app.archive (\n id text PRIMARY KEY\n);'};
const storageRule = (id, value) => ({id, label:id, category:'rules', content:`${destinationField}: ${value}`});
const setOrdersSources = (flow, rules) => flow.setContextSources(flow.stepIds[0], flow.contextSources, [ordersApi, ordersSchema, ...rules]);
const ordersTarget = step => step.mapping.frame.bindings.find(binding => binding.field === destinationField);

async function answerOrderDecisions(s) {
	const question = await until(() => s.state()?.status === 'questions' && s.state().question, 'existing ID question');
	assert.equal(question.quotes[0], 'Existing ID policy');
	s.respond('Update the existing row by id.');
	const retry = await until(() => s.state()?.status === 'questions' && s.state().question, 'retry question');
	assert.equal(retry.quotes[0], 'Connection retry scope');
	s.respond({selected:[retry.control.options.find(option => option.label === 'API connection only').id]});
	return until(() => s.state()?.status === 'ready' && s.state(), 'orders mapping ready');
}

test('an in-flight assessment for a replaced rule cannot publish its old save destination', async t => {
	let nextMap;
	const s = harness(t, async (wording, signal, id) => {
		if (nextMap) {
			const block = nextMap;
			nextMap = undefined;
			await block(signal);
		}
		return parsed(wording, id);
	}, undefined, ordersWording);
	await until(() => s.state()?.status === 'ready', 'base mapping ready');
	const initial = storageRule('storage', 'app.inbox');
	const revised = storageRule('storage', 'app.archive');
	assert.equal(setOrdersSources(s.flow, [initial]), true);
	const ready = await answerOrderDecisions(s);
	assert.equal(ordersTarget(ready).value, 'app.inbox');

	let releaseOlder;
	const olderStarted = new Promise(resolve => {
		nextMap = signal => new Promise(release => { releaseOlder = release; resolve(signal); });
	});
	const relevantNote = {id:'note', label:'Note', category:'documents', content:'Orders are imported every day.'};
	assert.equal(setOrdersSources(s.flow, [initial, relevantNote]), true);
	const staleSignal = await olderStarted;

	let releaseNewer;
	const newerStarted = new Promise(resolve => {
		nextMap = () => new Promise(release => { releaseNewer = release; resolve(); });
	});
	assert.equal(setOrdersSources(s.flow, [revised, relevantNote]), true);
	assert.equal(staleSignal.aborted, true);
	releaseOlder();
	await newerStarted;
	assert.equal(s.state().status, 'checking');
	assert.equal(s.state().mapping, undefined);
	assert.equal(s.flow.readWorkerInput(s.flow.snapshot.version), undefined);
	releaseNewer();
	const switched = await until(() => s.state()?.status === 'ready' && s.state(), 'current mapping ready');
	assert.deepEqual(switched.decisions, ready.decisions);
	assert.equal(ordersTarget(switched).value, 'app.archive');
});

test('conflicting rule order leaves the same question and both choices bind their own sources', async t => {
	const inbox = storageRule('Inbox rule', 'app.inbox');
	const archive = storageRule('Archive rule', 'app.archive');
	const questions = [];
	for (const [rules, selected] of [[[inbox, archive], inbox], [[archive, inbox], archive]]) {
		const s = harness(t, async (wording, _, id) => parsed(wording, id), undefined, ordersWording);
		const {flow} = s;
		await until(() => s.state()?.status === 'ready', 'base mapping ready');
		assert.equal(setOrdersSources(flow, [inbox]), true);
		const original = await answerOrderDecisions(s);
		const command = {proposalId:flow.snapshot.rewrite.id, wording:flow.composedPrompt('ready').text};
		s.accept('confirm-rewrite', command);
		await until(() => flow.snapshot.rewrite.review.wording === command.wording &&
			flow.snapshot.rewrite.review.status === 'ready', 'approval wording checked');
		s.accept('confirm-rewrite', command);
		assert.equal(flow.readWorkerInput(flow.snapshot.version).wording, command.wording);
		assert.equal(setOrdersSources(flow, rules), true);
		const conflict = await until(() => s.state()?.status === 'questions' && s.state(), 'destination conflict');
		questions.push(conflict.question);
		assert.equal(conflict.total, original.total + 1);
		assert.deepEqual(conflict.decisions, original.decisions);
		assert.equal(conflict.question.quotes[0], destinationField);
		assert.equal(conflict.question.reference.excerpt, `[${archive.label}] ${archive.content}\n[${inbox.label}] ${inbox.content}`);
		assert.equal(flow.readWorkerInput(flow.snapshot.version), undefined);
		const value = selected.content.slice(destinationField.length + 2);
		const option = conflict.question.control.options.find(entry => entry.label === value);
		s.respond({selected:[option.id]});
		const chosen = await until(() => s.state()?.status === 'ready' && s.state(), 'resolved conflict');
		const binding = ordersTarget(chosen);
		assert.equal(binding.value, value);
		assert.deepEqual(binding.sources, [{sourceId:selected.id, label:selected.label, excerpt:selected.content}]);
		assert.deepEqual(binding.decision, {questionId:conflict.question.id, answer:value});
		assert.equal(flow.readWorkerInput(flow.snapshot.version), undefined);

		const checkpoint = flow.exportCheckpoint();
		assert.equal(setOrdersSources(flow, [archive]), true);
		const settled = await until(() => s.state()?.status === 'ready' && s.state(), 'unique rule after conflict');
		assert.deepEqual(settled.decisions, original.decisions);
		assert.equal(ordersTarget(settled).value, 'app.archive');
		assert.equal(ordersTarget(settled).decision, undefined);
		assert.equal(flow.restoreCheckpoint(JSON.parse(JSON.stringify(checkpoint))), true);
		s.accept('resume-clarification');
		const restored = await until(() => s.state()?.status === 'ready' && s.state(), 'restored conflict resolution');
		assert.deepEqual(ordersTarget(restored), binding);
	}
	assert.deepEqual(questions[0], questions[1]);
});

test('one final preview retains both conflict choices and unrelated edits in either order', async t => {
	const [example] = require('../prototypes/step-four/results/inputs.json');
	const wording = example.wording.replaceAll('50k', '50,000');
	const original = {...example.originalSections, objective:example.originalSections.objective.map(row => row.replaceAll('50k', '50,000'))};
	const results = [];
	for (const order of [['around 50k rows', 'retry once'], ['retry once', 'around 50k rows']]) {
		let calls = 0;
		const s = harness(t, async (text, _, id) => {
			calls++;
			return {...parsed(text, id), reviewFields:original};
		}, undefined, wording);
		await until(() => s.state()?.status === 'ready', 'initial mapping');
		const {frame, editVersion} = s.state().mapping;
		const fields = {
			objective:original.objective[0].split('\n').map((row, i) =>
				row.replace('retry 3 times', 'retry twice').replace('50,000', i ? '10k' : '50k')),
			requirements:original.requirements.map(row => row.replace('retry 3 times', 'retry once')),
			decisions:['Preserve the existing API response format.'],
		};
		s.accept('save-step-three-mapping', {frameId:frame.id, editVersion, fields});
		await until(() => s.state()?.status === 'ready', 'reviewed edits');
		const checked = calls;
		for (const [i, choice] of order.entries()) {
			const {choices, text, proposalId, frameId, editVersion} = s.flow.snapshot.finalPreview;
			assert.equal(text, undefined);
			assert.equal(choices.length, 4 - i * 2);
			assert.equal(s.send('confirm-rewrite', {proposalId, frameId, editVersion}).status, 'blocked');
			s.accept('resolve-prompt-conflict', {proposalId, frameId, editVersion,
				choice:choices.findIndex(option => option.excerpt === choice)});
			assert.ok(s.state().mapping.frame.reviewFields.decisions.includes(fields.decisions[0]), 'unrelated edit survived');
		}
		results.push(s.flow.snapshot.finalPreview.text);
		assert.equal(calls, checked, 'preview and conflict resolution reuse the settled mapping');
	}
	assert.equal(results[0], results[1]);
	assert.match(results[0], /retry once.*around 50k rows/u);
	assert.match(results[0], /Preserve the existing API response format\./u);
});
