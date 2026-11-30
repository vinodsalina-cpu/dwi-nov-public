import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { EditRequest } from '../edit-contract';
import { rewriteFormal, type FormalCompletion } from '../formal-rewrite';

type Pending = {resolve: (text: string) => void; reject: (error: unknown) => void};

export async function rewriteWithCandleQwen(bundle: string, request: EditRequest, signal: AbortSignal, concurrency: 1 | 2 = 2) {
	signal.throwIfAborted();
	const assets = join(bundle, 'qwen');
	const binary = join(assets, process.platform === 'win32' ? 'dwi-candle-qwen.exe' : 'dwi-candle-qwen');
	if (!existsSync(binary)) throw new Error('This extension package does not include Candle Qwen assets.');
	const child = spawn(binary, [assets], {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true});
	const replies = createInterface({input: child.stdout});
	const pending = new Map<number, Pending>();
	let sequence = 0;
	let stopped: unknown;
	const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
	function stop(reason: unknown) {
		stopped ??= reason;
		for (const job of pending.values()) job.reject(stopped);
		pending.clear();
		child.kill();
	}
	const interrupted = () => stop(signal.reason);
	signal.addEventListener('abort', interrupted, {once: true});
	const failed = () => stop(new Error('The Candle Qwen worker stopped before finishing the rewrite.'));
	child.once('error', failed);
	child.once('exit', failed);
	child.stdin.once('error', failed);
	replies.on('line', line => {
		try {
			const reply = JSON.parse(line);
			const job = pending.get(reply.id);
			if (!job) return;
			pending.delete(reply.id);
			if (typeof reply.result === 'string') job.resolve(reply.result);
			else job.reject(new Error(typeof reply.error === 'string'
				? 'Candle Qwen could not finish the rewrite. ' + reply.error
				: 'Candle Qwen returned an invalid response.'));
		} catch {
			stop(new Error('Candle Qwen returned an unreadable response.'));
		}
	});
	const complete: FormalCompletion = async (input, system, cancellation, schema) => {
		cancellation.throwIfAborted();
		if (stopped) throw stopped;
		const id = ++sequence;
		const frame = JSON.stringify({id, system, input, schema}) + '\n';
		if (Buffer.byteLength(frame) > 64 * 1024) throw new Error('The rewrite input exceeds the Candle Qwen request limit.');
		const timeout = setTimeout(() => stop(new Error('Candle Qwen timed out. Try again.')), 60_000);
		try {
			return await new Promise<string>((resolve, reject) => {
				pending.set(id, {resolve, reject});
				child.stdin.write(frame, error => { if (error) failed(); });
			});
		} finally {
			clearTimeout(timeout);
		}
	};
	try {
		return await rewriteFormal(request, signal, complete, concurrency);
	} finally {
		signal.removeEventListener('abort', interrupted);
		stop(new Error('Candle Qwen rewrite finished.'));
		replies.close();
		await closed;
	}
}
