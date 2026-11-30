import { spawn, fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { protectedHarperRanges, type HarperReview } from '../harper-review';
import type { HarperHandoff } from '../request-review';
import { join } from 'node:path';
import { CandleClient } from '../modernbert/candle-client';
import { openModernBert } from '../modernbert/runtime';
import { Unsupported } from '../modernbert/source';
import { forkOptions, type Job } from './client';
import { rewriteWithCandleQwen } from './candle-qwen';
import { restoreEditRequest } from '../edit-contract';

const bundle = process.argv[2];
const nativeHarper = join(bundle, process.platform === 'win32' ? 'dwi-harper.exe' : 'dwi-harper');
type HarperReply = {result?: HarperReview; error?: string};
type Worker = {
	child: ChildProcess;
	request(draft: HarperHandoff, reply: (message: HarperReply) => void, fail: (error: Error) => void): () => void;
};
let harper: Worker | undefined;
let candle: CandleClient | undefined;
let model: ReturnType<typeof openModernBert> | undefined;
const jobs = new Map<number, AbortController>();

function stopHarper() { harper?.child.kill(); harper = undefined; }
function stopCandle() { candle?.dispose(); candle = undefined; model = undefined; }
function lane(idleMs: number, stop: () => void) {
	return {idleMs, stop, timer: undefined as NodeJS.Timeout | undefined, tail: Promise.resolve(), count: 0};
}
const lint = lane(3000, stopHarper), inference = lane(5000, stopCandle);
function send(value: object) { if (process.connected) process.send?.(value, () => {}); }

function startHarper(): Worker {
	if (!existsSync(nativeHarper)) {
		const child = fork(join(__dirname, 'harper-worker.js'), [], forkOptions());
		return {child, request(draft, reply, fail) {
			child.once('message', reply);
			child.send(draft, e => { if (e) fail(e); });
			return () => child.off('message', reply);
		}};
	}
	const child = spawn(nativeHarper, [], {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true});
	const replies = createInterface({input: child.stdout});
	child.stdin.on('error', () => child.kill());
	return {child, request(draft, reply, fail) {
		// Only one request runs on this lane. Killing its process cancels the read as well.
		const receive = (line: string) => {
			try {
				const ranges = protectedHarperRanges(draft.text);
				const parsed: HarperReview['findings'] = JSON.parse(line);
				const findings = parsed.filter(({start, end}) => !ranges.some(r => start < r.end && end > r.start));
				reply({result: {revision: draft.revision, text: draft.text, findings}});
			} catch (error) {
				fail(error as Error);
			}
		};
		replies.once('line', receive);
		// Match the WASM TextEncoder's treatment of unpaired UTF-16 surrogates.
		const text = draft.text.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
		child.stdin.write(JSON.stringify(text) + '\n', e => { if (e) fail(e); });
		return () => replies.off('line', receive);
	}};
}

function checkHarper(input: HarperHandoff, signal: AbortSignal) {
	if (!harper) {
		harper = startHarper();
		const started = harper;
		const clear = () => { if (harper === started) harper = undefined; };
		started.child.once('exit', clear).once('error', clear);
	}
	const { child, request } = harper;
	return new Promise<unknown>((resolve, reject) => {
		let unsubscribe: (() => void) | undefined;
		const finish = (result?: unknown, error?: Error) => {
			unsubscribe?.();
			signal.removeEventListener('abort', abort);
			child.off('exit', exited).off('error', failed);
			if (error) reject(error); else resolve(result);
		};
		const failed = (error: Error) => {
			if (harper?.child === child) stopHarper();
			finish(undefined, error);
		};
		const exited = () => failed(new Error('Harper exited'));
		const abort = () => failed(new Error('Harper cancelled'));
		const reply = (msg: HarperReply) => finish(msg.result, msg.error ? new Error(msg.error) : undefined);
		signal.addEventListener('abort', abort, {once: true});
		child.once('exit', exited).once('error', failed);
		unsubscribe = request(input, reply, failed);
	});
}
async function execute(job: Job, signal: AbortSignal) {
	signal.throwIfAborted();
	if (job.op === 'harper') {
		// An edit after inference relinquishes only this window's idle lease.
		if (candle && !inference.count) {
			clearTimeout(inference.timer);
			stopCandle();
		}
		return checkHarper(job.input, signal);
	}
	// Finish lint already in flight. A later edit owns its own Harper request.
	if (lint.count) await lint.tail;
	signal.throwIfAborted();
	if (harper && !lint.count) {
		clearTimeout(lint.timer);
		const { child } = harper;
		const stopped = new Promise<void>(resolve => child.once('close', () => resolve()));
		stopHarper();
		await stopped;
		signal.throwIfAborted();
	}
	if (job.op === 'qwenRewrite') {
		stopCandle();
		return rewriteWithCandleQwen(bundle, restoreEditRequest(job.input), signal);
	}
	candle ??= new CandleClient(bundle);
	model ??= openModernBert(bundle, candle).catch(error => { model = undefined; throw error; });
	const runtime = await model;
	if (job.op === 'formalVerb') return runtime.formalVerb(job.input, signal);
	if (job.op === 'probe') {
		try { return await runtime.probe(job.input.sentences, job.input.kinds, signal); }
		catch (error) {
			if (error instanceof Unsupported) return {unsupported: error.reason};
			throw error;
		}
	}
	return runtime.infer(job.input, job.op === 'parse', signal);
}
process.on('message', (job: Job | {cancel: number}) => {
	if ('cancel' in job) { jobs.get(job.cancel)?.abort(); return; }
	const slot = job.op === 'harper' ? lint : inference;
	const controller = new AbortController();
	jobs.set(job.id, controller);
	clearTimeout(slot.timer);
	slot.count++;
	slot.tail = slot.tail.then(async () => {
		try { send({id: job.id, result: await execute(job, controller.signal)}); }
		catch (error) { send({id: job.id, error: String(error)}); }
		finally {
			jobs.delete(job.id);
			if (--slot.count === 0 && process.connected) slot.timer = setTimeout(() => {
				slot.stop();
				if (!jobs.size && !harper && !candle) send({idle: true});
			}, slot.idleMs);
		}
	});
});
process.once('disconnect', () => {
	clearTimeout(lint.timer);
	clearTimeout(inference.timer);
	for (const controller of jobs.values()) controller.abort();
	// Let Node reap the Harper child and close its pipes before the coordinator exits.
	stopHarper(); stopCandle();
});
