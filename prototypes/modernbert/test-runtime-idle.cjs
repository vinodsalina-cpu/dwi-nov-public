// Linux process measurements. Pass an installed DWI extension directory.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');
const root = path.resolve(process.argv[2]);
const bundle = path.join(root, 'out/modernbert');
const {RuntimeClient} = require(path.join(root, 'out/core/runtime/client'));
const {createEditRequest, createSourceSnapshot} = require(path.join(root, 'out/core/edit-contract'));
const signal = new AbortController().signal;
const request = createEditRequest(createSourceSnapshot({id:'idle', revision:1, text:'Updatethe formatter.'}), 'idle');
const draft = {revision:1, text:'Please fix the eror in the configuration.'};

const {rss, harperProcess, childPid: child} = require('./candle-window-probe.cjs');
async function released(pid, start, min, max) {
	while (rss(pid) && performance.now() - start < max) await delay(15);
	const ms = Math.round(performance.now() - start);
	assert.equal(rss(pid), 0, 'process still resident ' + pid);
	assert.ok(ms >= min && ms < max, 'unexpected release time ' + ms);
	return ms;
}
async function timed(call) {
	const t = performance.now();
	const value = await call();
	return {value, ms: Math.round(performance.now() - t), end:performance.now()};
}
async function abandonedStartup() {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dwi-idle-boot-'));
	const worker = spawn(path.join(bundle, 'dwi-candle'), [bundle,directory], {stdio:'ignore'});
	const exit = once(worker,'exit');
	try {
		const start = performance.now();
		while (!fs.existsSync(path.join(directory,'endpoint.json'))) {
			assert.ok(performance.now()-start < 2000 && worker.exitCode === null, 'endpoint did not open');
			await delay(10);
		}
		const resident = rss(worker.pid);
		assert.ok(resident > 0 && resident < fs.statSync(path.join(bundle,'dwi-backbone-q8.gguf')).size,
			'unclaimed worker loaded model-sized allocations');
		const ms = await released(worker.pid, start, 2900, 4500);
		assert.equal((await exit)[0], 0);
		console.log(JSON.stringify({name:'unclaimed startup', resident, after:rss(worker.pid), ms}));
	} finally {
		if (worker.exitCode === null) worker.kill();
		fs.rmSync(directory, {recursive:true, force:true});
	}
}
async function main() {
	await abandonedStartup();
	const c = new RuntimeClient(bundle);
	c.setFocused(true);
	const identity = fs.readFileSync(path.join(bundle,'runtime-id'),'utf8').trim();
	const endpoint = path.join(os.homedir(),'.dwi','inference','candle-v13-' + identity,'endpoint.json');
	const candlePid = () => JSON.parse(fs.readFileSync(endpoint)).pid;
	try {
		for (const name of ['harper','candle']) {
			const call = name === 'harper' ? () => c.harper(draft,signal) : () => c.rewrite(request,signal);
			let previous, expected;
			for (let i = 0; i < 3; i++) {
				const cold = await timed(call);
				if (!i) expected = cold.value;
				assert.deepEqual(cold.value, expected);
				const warm = await timed(call);
				assert.deepEqual(warm.value, expected);
				const coordinator = child(process.pid,'coordinator.js');
				const pid = name === 'harper' ? child(coordinator,harperProcess(bundle)) : candlePid();
				assert.notEqual(pid, previous); previous = pid;
				const before = {runtime:rss(pid), coordinator:rss(coordinator), client:rss(process.pid)};
				const threshold = name === 'harper' ? 3000 : 5000;
				const idleMs = await released(pid,warm.end,threshold-100,threshold+1000);
				await released(coordinator,warm.end,threshold-100,threshold+1500);
				if (name === 'harper') assert.ok(!fs.existsSync('/proc/' + pid), 'idle Harper child was not reaped');
				const after = {runtime:rss(pid), coordinator:rss(coordinator), client:rss(process.pid)};
				console.log(JSON.stringify({name,cycle:i, coldMs:cold.ms, warmMs:warm.ms, idleMs, before, after}));
			}
		}
		const accepted = c.parse(request, signal);
		c.setFocused(false);
		assert.equal((await accepted).kind, 'unchanged', 'blur interrupted an accepted mapping request');
		c.setFocused(true);
		const first = await c.harper(draft, signal);
		const parent = child(process.pid, 'coordinator.js');
		const old = child(parent, harperProcess(bundle));
		const abort = new AbortController();
		const pending = c.harper({revision: 2, text: draft.text.repeat(400)}, abort.signal);
		await delay(20);
		abort.abort();
		await assert.rejects(pending, /cancel/i);
		await released(old, performance.now(), 0, 1000);
		assert.deepEqual(await c.harper(draft, signal), first);
		assert.notEqual(child(parent, harperProcess(bundle)), old);
		console.log('Harper cancellation and retry passed');
		await c.harper(draft,signal);
		const coord = child(process.pid,'coordinator.js'), hp = child(coord,harperProcess(bundle));
		const rewrite = await timed(() => c.rewrite(request,signal));
		const cp = candlePid();
		assert.equal(rss(hp), 0, 'Harper remained resident after the rewrite handoff');
		assert.ok(rss(cp) && rss(coord));
		await released(cp,rewrite.end,4900,6000);
		console.log('Harper handoff and five-second Candle idle passed');
		await c.harper(draft, signal);
		const owner = child(process.pid, 'coordinator.js');
		const lintPid = child(owner, harperProcess(bundle));
		c.setFocused(false);
		const deadline = performance.now() + 1500;
		while (fs.existsSync('/proc/' + owner) && performance.now() < deadline) await delay(15);
		assert.ok(!fs.existsSync('/proc/' + owner) && !fs.existsSync('/proc/' + lintPid), 'unreaped process after blur');
		console.log('Focus release reaped coordinator and Harper');
		c.setFocused(true);
		const peer = new RuntimeClient(bundle);
		peer.setFocused(true);
		try {
			const expected = await peer.parse(request, signal);
			assert.deepEqual(await c.parse(request, signal), expected);
			const shared = candlePid();
			const busy = createEditRequest(createSourceSnapshot({id:'busy', revision:1,
				text:Array(440).fill('x').join(' ')}), 'busy');
			let peerDone = false;
			const pending = peer.parse(busy, signal).finally(() => { peerDone = true; });
			await delay(100);
			assert.deepEqual(await c.harper(draft, signal), first);
			assert.equal(peerDone, false, 'peer must be busy while this window returns to editing');
			assert.equal(candlePid(), shared);
			const queuedLint = c.harper(draft, signal);
			const handoff = c.parse(request, signal);
			assert.deepEqual(await queuedLint, first);
			assert.equal((await pending).kind, 'unchanged');
			assert.deepEqual(await handoff, expected);
			assert.equal(candlePid(), shared);
			c.setFocused(false);
			assert.deepEqual(await peer.parse(request, signal), expected);
			assert.equal(candlePid(), shared);
			console.log('Peer inference survived edit, queued lint, handoff and focus release on one Candle PID');
		} finally { await peer.dispose(); }

	} finally {await c.dispose();}
}
main().catch(error=>{console.error(error); process.exitCode=1;});
