import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { Socket } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

type Endpoint = { port: number; secret: string; pid: number };
export class CandleClient {
	private lease?: Socket;
	private opening?: Promise<void>;
	private readonly lifetime = new AbortController();
	private readonly state: string;
	constructor(
		private readonly bundle: string,
		storage = join(homedir(), '.dwi', 'inference')
	) {
		const identity = readFileSync(join(bundle, 'runtime-id'), 'utf8').trim();
		if (!/^[a-f0-9]{64}$/.test(identity)) throw new Error('Invalid Candle runtime identity');
		this.state = join(storage, 'candle-v13-' + identity);
	}
	private async exchange(request: object, signal: AbortSignal, lease = false): Promise<any> {
		signal.throwIfAborted();
		const endpoint: Endpoint = JSON.parse(await readFile(join(this.state, 'endpoint.json'), 'utf8'));
		const socket = new Socket();
		const nonce = randomBytes(32);
		return new Promise((resolve, reject) => {
			let stage = 0,
				size = 0;
			let chunks: Buffer[] = [];
			const abort = () => socket.destroy(new Error('Candle request cancelled.'));
			const cleanup = () => {
				signal.removeEventListener('abort', abort);
				socket.setTimeout(0);
			};
			socket.once('error', (error) => {
				cleanup();
				reject(error);
			});
			socket.once('close', () => {
				cleanup();
				reject(new Error('Candle connection closed.'));
			});
			socket.setTimeout(120_000, () => socket.destroy(new Error('Candle request timed out.')));
			signal.addEventListener('abort', abort, { once: true });
			if (signal.aborted) {
				abort();
				return;
			}
			socket.on('data', (chunk: Buffer) => {
				try {
					size += chunk.length;
					if (size > 32 * 1024 * 1024) throw new Error('Candle response exceeds protocol budget.');
					chunks.push(chunk);
					if (chunk.at(-1) !== 10) return;
					const line = Buffer.concat(chunks, size).toString('utf8').trimEnd();
					chunks = [];
					size = 0;
					if (stage++ === 0) {
						const [challenge, proof] = line.split(' ').map((s) => Buffer.from(s, 'base64'));
						const tag = (role: string) =>
							createHmac('sha256', Buffer.from(endpoint.secret, 'base64'))
								.update(role)
								.update(nonce)
								.update(challenge)
								.digest();
						if (challenge.length !== 32 || !timingSafeEqual(tag('server'), proof))
							throw new Error('Invalid Candle service identity.');
						socket.write(tag('client').toString('base64') + '\n' + JSON.stringify(request) + '\n');
					} else {
						const result = JSON.parse(line);
						cleanup();
						if (lease) {
							this.lease = socket;
							socket.once('close', () => {
								if (this.lease === socket) this.lease = undefined;
							});
						} else socket.destroy();
						resolve(result);
					}
				} catch (error) {
					socket.destroy(error as Error);
				}
			});
			socket.connect(endpoint.port, '127.0.0.1', () => socket.write(nonce.toString('base64') + '\n'));
		});
	}
	private async connect() {
		await mkdir(this.state, { recursive: true, mode: 0o700 });
		const signal = this.lifetime.signal;
		try {
			await this.exchange({ op: 'lease' }, signal, true);
			return;
		} catch {
			signal.throwIfAborted();
		}
		let failure: Error | undefined;
		const launch = () => {
			const child = spawn(
				join(this.bundle, process.platform === 'win32' ? 'dwi-candle.exe' : 'dwi-candle'),
				[this.bundle, this.state],
				{
					detached: true,
					stdio: 'ignore',
					windowsHide: true,
					env: { ...process.env, RAYON_NUM_THREADS: '2' }
				}
			);
			child.on('error', (e) => {
				failure = e;
			});
			child.once('exit', (code) => {
				if (code) failure = new Error('Candle model startup failed (' + code + ').');
			});
			child.unref();
			return child;
		};
		let child = launch();
		const deadline = Date.now() + 30_000;
		while (Date.now() < deadline) {
			await delay(50, undefined, { signal });
			if (failure) throw failure;
			try {
				await this.exchange({ op: 'lease' }, signal, true);
				return;
			} catch {
				signal.throwIfAborted();
				// A contender can exit while the previous owner is releasing its last lease.
				if (child.exitCode === 0) child = launch();
			}
		}
		throw new Error('Candle service unavailable.');
	}
	async call(request: object, signal: AbortSignal) {
		signal.throwIfAborted();
		this.lifetime.signal.throwIfAborted();
		if (!this.lease) {
			this.opening ??= this.connect().finally(() => {
				this.opening = undefined;
			});
			const pending = this.opening;
			await new Promise<void>((resolve, reject) => {
				const abort = () => reject(signal.reason);
				signal.addEventListener('abort', abort, { once: true });
				pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
			});
		}
		return this.exchange(request, AbortSignal.any([signal, this.lifetime.signal]));
	}
	dispose() {
		this.lifetime.abort();
		this.lease?.destroy();
	}
}
export function pack(x: Float32Array) {
	return Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('base64');
}
export function unpack(value: string) {
	const b = Buffer.from(value, 'base64');
	return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
}
