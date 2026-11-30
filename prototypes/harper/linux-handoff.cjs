// Run with VS Code's Electron in Node mode, passing the extension root and optionally --long.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const root = path.resolve(process.argv[2]);
const {RuntimeClient} = require(path.join(root, 'out/core/runtime/client'));
const {createEditRequest, createSourceSnapshot} = require(path.join(root, 'out/core/edit-contract'));

function proc(file) {
	try { return fs.readFileSync(file, 'utf8'); }
	catch (error) { if (['ENOENT','ESRCH'].includes(error.code)) return ''; throw error; }
}

// Only the harness spawns a coordinator. Its descendants include the native workers.
// Proportional set size apportions resident shared pages among all processes mapping them.
function workers() {
	const result = [];
	const children = new Map();
	for (const pid of fs.readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
		const stat = proc('/proc/' + pid + '/stat');
		const parent = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];
		if (!children.has(parent)) children.set(parent, []);
		children.get(parent).push(pid);
	}
	function visit(parent) {
		for (const pid of children.get(parent) ?? []) {
			const args = proc('/proc/' + pid + '/cmdline').split('\0');
			const role = ['coordinator.js','dwi-harper','dwi-candle'].find(name => args.some(arg => arg.endsWith('/' + name)));
			const mem = role && proc('/proc/' + pid + '/smaps_rollup');
			if (mem) result.push({pid, role, pss: Number(/^Pss:\s+(\d+)/m.exec(mem)[1]) * 1024});
			visit(pid);
		}
	}
	visit(String(process.pid));
	return result;
}

async function main() {
	const client = new RuntimeClient(path.join(root, 'out/modernbert'));
	client.setFocused(true);
	const signal = new AbortController().signal;
	const text = 'Please fix the eror in the configuration.';
	const draft = {revision:1, text};
	const prompt = process.argv.includes('--long') ? Array(440).fill('x').join(' ') : 'Update the indexer.';
	const request = createEditRequest(createSourceSnapshot({id:'handoff', revision:1, text:prompt}), 'handoff');
	const results = {};
	const digest = createHash('sha256');
	async function measure(phase, action) {
		let peak = 0, atPeak = [], samples = 0;
		const sample = () => {
			const current = workers();
			const sum = current.reduce((total,w) => total + w.pss, 0);
			if (sum > peak) { peak = sum; atPeak = current; }
			samples++;
		};
		sample();
		const timer = setInterval(sample, 5);
		try {
			const start = performance.now();
			const value = await action();
			const ms = performance.now() - start;
			sample();
			results[phase] = {ms, peak, atPeak, samples};
			digest.update(JSON.stringify(value));
			return value;
		} finally { clearInterval(timer); }
	}
	try {
		const first = await measure('firstLint', () => client.harper(draft,signal));
		assert.deepEqual(await measure('repeatLint', () => client.harper(draft,signal)),first);
		await measure('handoff', () => client.parse(request,signal));
		const edit = {revision:2, text:text + ' Please check it.'};
		const edited = await measure('returnToEdit', () => client.harper(edit,signal));
		assert.deepEqual(await measure('repeatEdit', () => client.harper(edit,signal)),edited);
		await measure('rewrite', () => client.rewrite(request,signal));
		const roles = new Set(Object.values(results).flatMap(phase => phase.atPeak.map(w => w.role)));
		assert.equal(roles.size, 3, 'Sampler missed a worker');
		console.log(JSON.stringify({root, digest:digest.digest('hex'), results}));
	} finally {
		await client.dispose();
		// Let the final lease close before starting the next process in a pair.
		await delay(200);
	}
}
main().catch(error => { console.error(error); process.exitCode = 1; });
