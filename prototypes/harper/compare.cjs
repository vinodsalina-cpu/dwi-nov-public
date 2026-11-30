// Run on the target Linux or Windows machine. Arguments are the baseline and candidate
// extension directories (each containing out/) and the pinned Harper source tree.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { childPid, harperProcess, rss } = require('../modernbert/candle-window-probe.cjs');

const short = 'Please fix the eror in the configuration.';
function corpus(source) {
	const inputs = new Set([short, '', '🙂 Please chek the spelling.', 'A lone \ud800 before a speling error.', 'Use the colour of the neighbour’s door.',
		'Set `eror` to 10ms in example.ts. Then fix the eror.', 'The the value is teh wrong one.',
		'\`\`\`js\nconst speling = true;\n\`\`\`\nCheck this speling.']);
	const rules = path.join(source, 'harper-core/src/linting/weir_rules');
	for (const file of fs.readdirSync(rules, {recursive:true}).sort()) {
		if (!file.endsWith('.weir')) continue;
		const text = fs.readFileSync(path.join(rules, file), 'utf8');
		for (const match of text.matchAll(/^test\s+("(?:[^"\\]|\\.)*")/gm)) inputs.add(match[1].slice(1,-1).replace(/\\(["“”\\])/g, '$1'));
	}
	const prose = path.join(source, 'harper-core/tests/text');
	for (const file of fs.readdirSync(prose).filter(f => f.endsWith('.md')).sort()) {
		for (const paragraph of fs.readFileSync(path.join(prose, file),'utf8').split(/\n\s*\n/)) {
			if (paragraph.trim() && paragraph.length <= 2048) inputs.add(paragraph);
		}
	}
	return [...inputs];
}
function usage(root) {
	const bundle = path.join(root, 'out/modernbert');
	if (process.platform === 'win32') return require('./windows-usage.cjs')(bundle);
	const worker = harperProcess(bundle);
	const coordinator = childPid(process.pid, 'coordinator.js');
	const pid = childPid(coordinator, worker);
	const status = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
	const peak = Number(status.match(/^VmHWM:\s+(\d+)/m)[1]) * 1024;
	// Proportional set size apportions shared mappings between resident processes.
	const pss = id => Number(fs.readFileSync('/proc/' + id + '/smaps_rollup', 'utf8')
		.match(/^Pss:\s+(\d+)/m)[1]) * 1024;
	return {worker, rss: rss(pid), peak, coordinator: rss(coordinator), pairPss: pss(pid) + pss(coordinator)};
}
async function sample(root) {
	const { RuntimeClient } = require(path.join(root,'out/core/runtime/client'));
	const client = new RuntimeClient(path.join(root,'out/modernbert'));
	client.setFocused(true);
	const check = () => client.harper({revision:1, text:short}, new AbortController().signal);
	try {
		const start = performance.now();
		const result = await check();
		const cold = performance.now() - start;
		const warmStart = performance.now();
		const repeat = await check();
		const warm = performance.now() - warmStart;
		assert.deepEqual(repeat,result);
		console.log(JSON.stringify({cold, warm, ...usage(root)}));
	} finally { await client.dispose(); }
}
async function quality(root, inputsFile, outputFile) {
	const { RuntimeClient } = require(path.join(root, 'out/core/runtime/client'));
	const client = new RuntimeClient(path.join(root, 'out/modernbert'));
	client.setFocused(true);
	const signal = new AbortController().signal;
	let memory;
	const output = [];
	let findings = 0, scored = 0;
	try {
		for (const [revision, text] of JSON.parse(fs.readFileSync(inputsFile)).entries()) {
			const result = await client.harper({revision, text}, signal);
			findings += result.findings.length;
			for (const finding of result.findings) scored += finding.suggestions.filter(s => s.contextScore !== undefined).length;
			output.push(createHash('sha256').update(JSON.stringify(result)).digest('hex'));
		}
		memory = usage(root);
	} finally { await client.dispose(); }
	fs.writeFileSync(outputFile, JSON.stringify(output));
	console.log(JSON.stringify({cases:output.length, findings, scored, ...memory}));
}
function run(...args) {
	const p = spawnSync(process.execPath, [__filename,...args], {encoding:'utf8'});
	assert.equal(p.status, 0, p.stderr || String(p.error));
	return JSON.parse(p.stdout);
}
function compare(baseline, candidate, source) {
	const roots = [baseline,candidate].map(p => path.resolve(p));
	const measurements = [[],[]];
	for (let i=0; i<6; i++) {
		for (const index of i%2 ? [1,0] : [0,1]) measurements[index].push(run('--sample',roots[index]));
	}
	console.log(JSON.stringify({measurements}));
	const dir = fs.mkdtempSync(path.join(os.tmpdir(),'dwi-harper-parity-'));
	try {
		const inputs = corpus(source);
		const inputsFile = path.join(dir,'inputs.json');
		fs.writeFileSync(inputsFile,JSON.stringify(inputs));
		const digests = roots.map((root,index) => {
			const output = path.join(dir,index+'.json');
			const counts = run('--quality',root,inputsFile,output);
			assert.ok(counts.findings && counts.scored);
			console.log(JSON.stringify(counts));
			return JSON.parse(fs.readFileSync(output));
		});
		const differences = inputs.filter((_,i) => digests[0][i] !== digests[1][i]);
		assert.equal(differences.length,0, JSON.stringify(differences.slice(0,8)));
		console.log('Exact Harper parity on '+ inputs.length +' inputs');
	} finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
async function main() {
	const [action,...args] = process.argv.slice(2);
	if (action === '--sample') await sample(args[0]);
	else if (action === '--quality') await quality(...args);
	else compare(action,...args);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
