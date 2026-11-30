const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const {performance} = require('node:perf_hooks');
const {setTimeout: delay} = require('node:timers/promises');
const {ReviewWorkflow, localServices} = require('../../out/core/review-workflow.js');
const {rewriteFormal} = require('../../out/core/formal-rewrite.js');
const {completeWithQwen} = require('../../out/core/qwen-rewrite.js');
const examples = require('./examples.json');
const [postgres] = require('../step-four/postgres-prose-edit.json');

const cases = [
	{id:'00-postgresql', original:postgres.wording,
		reviewFor:'Python script, API to PostgreSQL, handle failed connections and retry 3 times, optional async, around 50k rows, clean and fast implementation, complete code. Remove repeats.'},
	...examples,
];
const stageMatchers = [
	['grammar', /^Correct grammar/],
	['formality', /^Use formal, direct wording/],
	['concision', /^Remove only wording/],
	['coherence', /^Review these edited sentences/],
	['equivalence', /^Compare the original/],
];

const endpoint = 'http://127.0.0.1:11434';
const fetchOriginal = global.fetch;
let calls;
global.fetch = async (url, options) => {
	if (String(url) !== endpoint + '/api/chat') return fetchOriginal(url, options);
	const body = JSON.parse(options.body);
	const stage = stageMatchers.find(([, startsWith]) => startsWith.test(body.messages[0].content))?.[0];
	if (!stage) throw new Error('Unknown formal rewrite stage. Update the stage labels for this revision.');
	const call = {stage, model:body.model};
	calls.push(call);
	const start = performance.now();
	try {
		const response = await fetchOriginal(url, options);
		call.status = response.status;
		const metrics = await response.clone().json().catch(() => null);
		if (metrics) {
			call.loadMs = metrics.load_duration / 1e6;
			call.promptMs = metrics.prompt_eval_duration / 1e6;
			call.generationMs = metrics.eval_duration / 1e6;
			call.promptTokens = metrics.prompt_eval_count;
			call.generatedTokens = metrics.eval_count;
			call.stop = metrics.done_reason;
		}
		return response;
	} finally {
		call.wallMs = performance.now() - start;
	}
};

async function run(example) {
	calls = [];
	let modelInput, settled = false, start;
	const flow = new ReviewWorkflow({
		...localServices,
		rewrite(request, signal) {
			modelInput = request.source.text;
			assert.equal(modelInput, example.original);
			// Preserve the original Ollama lifecycle for historical comparisons.
			return rewriteFormal(request, signal, (input, system, cancellation, schema) =>
				completeWithQwen(input, system, cancellation, 'rewrite', schema,
					/^(Review these|Compare the original)/.test(system) ? 0 : '30s'));
		},
	});
	function send(type, fields = {}) {
		const {version, revision} = flow.snapshot;
		assert.equal(flow.dispatch({type, version, revision, ...fields}).status, 'accepted', type);
	}
	try {
		send('edit', {text:example.original});
		send('review');
		for (const issue of flow.snapshot.flags) send('keep', {start:issue.start, scope:'occurrence'});
		start = performance.now();
		send('use-reviewed-wording');
		const deadline = start + 240_000;
		while (performance.now() < deadline) {
			const {phase, rewrite, notice} = flow.snapshot;
			if (phase !== 'rewriting' && rewrite?.review.status !== 'checking') {
				settled = true;
				return {...example, modelInput, phase, outcome:rewrite?.review.status ?? 'blocked',
					output:rewrite?.proposed, notice, wallMs:performance.now() - start, calls};
			}
			await delay(10);
		}
		throw new Error('Workflow did not finish within 240 seconds.');
	} catch (error) {
		return {...example, modelInput, outcome:'error', notice:error.message,
			wallMs:start === undefined ? undefined : performance.now() - start, calls};
	} finally {
		if (!settled) flow.cancel();
	}
}

async function main() {
	const destination = process.argv[2];
	assert.ok(destination, 'Usage: pnpm exec node prototypes/formal-rewrite/profile.cjs RESULTS.json');
	const {version:ollama} = await fetchOriginal(endpoint + '/api/version').then(response => response.json());
	const {models} = await fetchOriginal(endpoint + '/api/tags').then(response => response.json());
	const {digest, name} = models.find(model => model.name === 'qwen3.5:0.8b');
	const report = {
		revision: process.env.DWI_BENCHMARK_REVISION ?? execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
		ollama, model:name, digest, platform:process.platform, arch:process.arch, node:process.version, results:[],
	};
	for (const example of cases) {
		const result = await run(example);
		report.results.push(result);
		fs.writeFileSync(destination, JSON.stringify(report, null, 2) + '\n');
		console.log(example.id, result.outcome, (result.wallMs / 1000).toFixed(2) + 's', result.calls.length + ' calls');
	}
	if (report.results.some(result => result.outcome === 'error')) process.exitCode = 1;
}
main().catch(error => {console.error(error);process.exitCode = 1;}).finally(() => {global.fetch = fetchOriginal;});
