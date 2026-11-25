// Run in the staged container after compiling, with the previous installation as argv[2].
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const baseline = require('./sidebar-project-case-2026-11-24.json');
const root = path.resolve(__dirname, '../..');
const previous = path.resolve(process.argv[2]);
const bundle = path.join(previous, 'out/modernbert');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifest = path.join(bundle,'checkpoint/manifest.json');
assert.equal(sha(manifest),baseline.linuxVSIX.checkpointManifestSha256);
for (const [name,digest] of Object.entries(require(manifest).files)) assert.equal(sha(path.join(bundle,'checkpoint',name)),digest,name);
const media = dir => fs.readdirSync(path.join(dir,'media')).sort();
assert.deepEqual(media(previous),media(root));
for (const name of media(root)) assert.equal(sha(path.join(root,'media',name)),sha(path.join(previous,'media',name)),name);

const {ModernBertWorker} = require(path.join(previous,'out/core/modernbert-rewrite'));
const worker = new ModernBertWorker({python:path.join(bundle,'bin/python3.11'),workingDirectory:bundle,
	checkpoint:path.join(bundle,'checkpoint'),baseDirectory:path.join(bundle,'base')});

async function observe(dir, parse, text) {
	const {mapWithModernBert} = require(path.join(dir,'out/core/prompt-mapping'));
	const {mappingSections} = require(path.join(dir,'out/core/mapping-summary'));
	const {promptPreview} = require(path.join(dir,'out/core/clarification'));
	const frame = await mapWithModernBert({parse},text,new AbortController().signal,'clause-comparison');
	const preview = promptPreview({frame,parsed:frame},text);
	return {summary:mappingSections(frame,frame,text), scope:frame.scope, conditions:frame.conditions,
		exceptions:frame.exceptions, questions:preview.questions.map(q=>({text:q.question,evidence:q.quotes})),
		relations:frame.graph.relations.length, exactPreview:preview.text === text};
}

async function main() {
	const controls = [
		['Patch the affected component after approval.', 'Which file or component is the target?'],
		['Update index.ts where appropriate.', 'What scope should this request cover?'],
		['Run reconciler.ts when appropriate.', 'Which condition must be satisfied?'],
		['Follow the earlier procedure.', 'What does this reference refer to?'],
		['Choose the best policy.', 'What decision should be used here?'],
		['Patch the affected component named src/auth.ts.', undefined],
	];
	const results = [];
	for (const row of [...baseline.formatterControls,...baseline.installedTraces,...controls.map(([text,question])=>({text,question}))]) {
		// Both harnesses consume the same actual prediction. Check source identity on replay.
		let firstRequest, result;
		const parse = async (request,signal) => {
			if (firstRequest) assert.deepEqual(request,firstRequest);
			else { firstRequest = request; result = await worker.parse(request,signal); }
			return result;
		};
		const before = await observe(previous,parse,row.text);
		const after = await observe(root,parse,row.text);
		if (row.summary) assert.deepEqual(before.summary,row.summary);
		assert.deepEqual(after.questions.map(q=>q.text),row.question ? [row.question] : [],row.text);
		assert.equal(after.exactPreview,!row.question,row.text);
		results.push({text:row.text,before,after});
	}
	console.log(JSON.stringify({checkpoint:sha(manifest),results},null,2));
}
main().finally(()=>worker.dispose()).catch(error=>{console.error(error);process.exitCode=1;});
