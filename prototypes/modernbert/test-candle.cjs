// Usage: node prototypes/modernbert/test-candle.cjs BUNDLE EXAMPLES [TORCH_VALIDATION TORCH_TRAIN]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual: equal } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { CandleClient, pack } = require('../../out/core/modernbert/candle-client');
const { applyEditResult, createEditRequest, createSourceSnapshot } = require('../../out/core/edit-contract');
const { openModernBert } = require('../../out/core/modernbert/runtime');
const rows = (file) =>
	fs
		.readFileSync(file, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line));
function memory(pid) {
	if (process.platform === 'win32') {
		const command = `$p = Get-Process -Id ${pid}; @{ VmRSS=$p.WorkingSet64; VmHWM=$p.PeakWorkingSet64 } | ConvertTo-Json -Compress`;
		return JSON.parse(require('node:child_process').execFileSync('powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', command], {encoding:'utf8', windowsHide:true}));
	}
	return Object.fromEntries(
		[...fs.readFileSync('/proc/' + pid + '/status', 'utf8').matchAll(/^(VmRSS|VmHWM):\s+(\d+) kB/gm)].map((m) => [
			m[1],
			Number(m[2]) * 1024
		])
	);
}
function restoreRequest(request) {
	const { source, jobId } = request;
	const offsets = new Map(source.boundaries.map(b => [b.id, b.offset]));
	const restored = createSourceSnapshot({
		id: source.id, revision: source.revision, text: source.text, allowedOffsets: [...offsets.values()],
		protectedLiterals: source.protectedLiterals.map(({ id, kind, range }) => ({
			id, kind, start: offsets.get(range.start), end: offsets.get(range.end)
		}))
	});
	assert.equal(restored.digest, source.digest);
	return createEditRequest(restored, jobId);
}
function score(row, prediction, counts) {
	const applied = applyEditResult(row.request, prediction);
	assert.ok(applied.ok, row.id + JSON.stringify(applied.error ?? ''));
	counts.kinds += Number(prediction.kind === row.result.kind);
	if (row.expectedText !== undefined) {
		counts.textCases++;
		counts.text += Number(applied.value.text === row.expectedText);
	}
	if (row.result.kind === 'needs-context') {
		const questions = result => (result.questions ?? []).map(q => JSON.stringify([
			q.question, q.evidence.map(r => [r.start, r.end]).sort()
		])).sort();
		counts.questionCases++;
		counts.questions += Number(prediction.kind === 'needs-context' && equal(questions(prediction), questions(row.result)));
	}
}
async function main() {
	const [bundleArg, examples, ...refs] = process.argv.slice(2);
	const bundle = path.resolve(bundleArg),
		storage = fs.mkdtempSync(path.join(os.tmpdir(), 'candle-windows-'));
	const clients = [new CandleClient(bundle, storage), new CandleClient(bundle, storage)];
	const signal = new AbortController().signal;
	const cases = new Map(rows(examples).map((r) => [r.id, { ...r, request: restoreRequest(r.request) }]));
	const endpoint = () => JSON.parse(fs.readFileSync(path.join(storage, fs.readdirSync(storage)[0], 'endpoint.json')));
	const id = () => endpoint().pid;
	const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));
	let pid;
	try {
		const models = await Promise.all(clients.map((c) => openModernBert(bundle, c)));
		const first = cases.values().next().value.request;
		const start = performance.now();
		const both = await Promise.all(models.map((m) => m.infer(first, false, signal)));
		assert.deepEqual(both[0], both[1]);
		pid = id();
		log('two-clients', { pid, ms: performance.now() - start, ...memory(pid) });
		const durations = [];
		if (!refs.length) {
			const gold = {kinds:0, textCases:0, text:0, questionCases:0, questions:0};
			const heldOut = [...cases.values()].filter(row => row.split === 'validation');
			assert.ok(heldOut.length, 'No validation examples');
			for (const row of heldOut) {
				const before = performance.now();
				const prediction = await models[1].infer(row.request, false, signal);
				durations.push(performance.now() - before);
				score(row, prediction, gold);
			}
			log('held-out-quality', {total:heldOut.length, gold});
		}
		for (const ref of refs) {
			const diff = [];
			const counters = () => ({ kinds: 0, textCases: 0, text: 0, questionCases: 0, questions: 0 });
			const native = counters(), fp32 = counters();
			const baseline = rows(ref);
			for (const row of baseline) {
				const example = cases.get(row.id);
				assert.ok(example);
				const request = example.request;
				const before = performance.now(),
					output = await models[1].infer(request, false, signal);
				durations.push(performance.now() - before);
				const mapping = await models[1].infer(request, true, signal);
				if (example.result) {
					score(example, output, native);
					score(example, row.rewrite, fp32);
				} else {
					assert.equal(output.kind, row.rewrite.kind, row.id);
					assert.equal(mapping.kind, row.mapping.kind, row.id);
				}
				const changes = {};
				for (const [key, actual] of [
					['rewrite', output],
					['mapping', mapping]
				]) {
					const expected = row[key];
					const fields = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].filter(
						(k) => !equal(actual[k], expected[k])
					);
					if (fields.length) changes[key] = fields;
				}
				if (Object.keys(changes).length) diff.push({ id: row.id, changes });
			}
			log('parity', {
				ref: path.basename(ref),
				total: baseline.length,
				exact: baseline.length - diff.length,
				gold: { native, fp32 },
				diff,
				...memory(pid)
			});
		}
		durations.sort((a, b) => a - b);
		log('warm-rewrite', {
			count: durations.length,
			p50: durations[Math.floor(durations.length * 0.5)],
			p95: durations[Math.floor(durations.length * 0.95)]
		});
		const n = 512,
			units = 2048,
			ids = Array(n).fill(42);
		const long = {
			op: 'plan',
			ids,
			parse: false,
			bytes: Array.from({ length: units }, () => [42]),
			coords: pack(new Float32Array(units * 12)),
			pool: pack(new Float32Array(units * n).fill(1 / n))
		};
		const ac = new AbortController();
		const running = clients[0].call(long, ac.signal);
		const cancelled = assert.rejects(running);
		await delay(100);
		const cancelAt = performance.now();
		ac.abort();
		await cancelled;
		const cancelMs = performance.now() - cancelAt;
		clients[0].dispose();
		assert.deepEqual(await models[1].infer(first, false, signal), both[1]);
		assert.equal(id(), pid);
		log('cancel-and-disconnect', { cancelMs, peerFinishedMs: performance.now() - cancelAt, ...memory(pid) });
		for (const [name, request] of [
			['512-tokens-2048-units', long],
			['64-spans', { op: 'spans', roles: Array(64).fill(0), means: pack(new Float32Array(64 * 768)) }],
			[
				'512-insertions',
				{ op: 'insert', ids, positions: ids.map((_, i) => i), context: pack(new Float32Array(n * 768)) }
			]
		]) {
			const before = performance.now();
			await clients[1].call(request, signal);
			log(name, { ms: performance.now() - before, ...memory(pid) });
		}
		assert.ok(memory(pid).VmHWM < 300_000_000, 'Worker exceeded 300 MB');
		clients[1].dispose();
		const closed = performance.now();
		let exited = false;
		for (let i = 0; i < 100; i++) {
			await delay(100);
			try {
				process.kill(pid, 0);
			} catch (e) {
				if (e.code === 'ESRCH') {
					exited = true;
					break;
				}
				throw e;
			}
		}
		assert.ok(exited, 'worker did not exit after last disconnect');
		log('shutdown', { ms: performance.now() - closed });
	} finally {
		clients.forEach((c) => c.dispose());
	}
}
main().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
