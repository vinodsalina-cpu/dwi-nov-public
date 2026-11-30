// The host owns focus events and pending promises. A child owns the runtime lifecycle.
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import type { EditRequest } from '../edit-contract';
import type { HarperReview } from '../harper-review';
import type { HarperHandoff } from '../request-review';

import type { Probe } from '../modernbert/formal-probes';
type Inputs = {
	harper: HarperHandoff;
	parse: EditRequest;
	rewrite: EditRequest;
	qwenRewrite: EditRequest;
	probe: {sentences: string[]; kinds: Probe[]};
	formalVerb: string;
};
export type Job = {[K in keyof Inputs]: {id: number; op: K; input: Inputs[K]}}[keyof Inputs];
type Reply = { id: number; result?: unknown; error?: string } | { idle: true };
export const forkOptions = () => ({ stdio: ['ignore','ignore','ignore','ipc'] as ['ignore','ignore','ignore','ipc'],
	execArgv: [], env: {...process.env, ELECTRON_RUN_AS_NODE: '1'}, windowsHide: true });

export class RuntimeClient {
	private child?: ChildProcess;
	private focused = false;
	private disposed = false;
	private releaseAfterJob = false;
	private sequence = 0;
	private pending = new Map<number, (result: unknown, error?: Error) => void>();
	constructor(private readonly bundle: string) {}
	setFocused(value: boolean) {
		if (this.focused === value) return;
		this.focused = value;
		this.releaseAfterJob = !value && this.pending.size > 0;
		if (!value && !this.pending.size) this.release(new Error('Review lost focus'));
	}
	private release(error: Error) {
		const child = this.child;
		this.child = undefined;
		this.releaseAfterJob = false;
		if (child?.connected) child.disconnect();
		for (const finish of [...this.pending.values()]) finish(undefined, error);
	}
	private start() {
		const child = fork(join(__dirname, 'coordinator.js'), [this.bundle], forkOptions());
		this.child = child;
		const failed = () => { if (this.child === child) this.release(new Error('Runtime coordinator stopped')); };
		child.once('error', failed);
		child.once('exit', failed);
		child.once('disconnect', failed);
		child.on('message', (reply: Reply) => {
			if (child !== this.child) return;
			if ('idle' in reply) {
				if (!this.pending.size) this.release(new Error('Runtime idle'));
			} else this.pending.get(reply.id)?.(reply.result, reply.error ? new Error(reply.error) : undefined);
		});
		return child;
	}
	private async call<K extends keyof Inputs>(op: K, input: Inputs[K], signal: AbortSignal) {
		signal.throwIfAborted();
		if (this.disposed) throw new Error('Runtime client is disposed');
		const child = this.child ?? this.start();
		const id = ++this.sequence;
		return new Promise<unknown>((resolve, reject) => {
			const abort = () => {
				child.send({cancel: id}, () => {});
				finish(undefined, new Error('Request cancelled'));
			};
			const finish = (result: unknown, error?: Error) => {
				this.pending.delete(id);
				signal.removeEventListener('abort', abort);
				if (error) reject(error); else resolve(result);
				if (!this.pending.size && this.releaseAfterJob) this.release(new Error('Review lost focus'));
			};
			this.pending.set(id, finish);
			signal.addEventListener('abort', abort, {once: true});
			child.send({id, op, input}, error => { if (error) finish(undefined, error); });
		});
	}
	harper = (draft: HarperHandoff, signal: AbortSignal) => this.call('harper', draft, signal) as Promise<HarperReview>;
	rewrite = (request: EditRequest, signal: AbortSignal) => this.call('rewrite', request, signal);
	qwenRewrite = (request: EditRequest, signal: AbortSignal) => this.call('qwenRewrite', request, signal);
	parse = (request: EditRequest, signal: AbortSignal) => this.call('parse', request, signal);
	probe = (sentences: string[], kinds: Probe[], signal: AbortSignal) => this.call('probe', {sentences, kinds}, signal);
	formalVerb = async (followingText: string, signal: AbortSignal) => {
		const result = await this.call('formalVerb', followingText, signal);
		if (result !== 'provide' && result !== 'supply') throw new Error('Invalid bundled formal verb.');
		return result;
	};
	async dispose() { this.disposed = true; this.release(new Error('Runtime disposed')); }
}
