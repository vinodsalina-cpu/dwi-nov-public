import { createInterface } from 'node:readline';
import type { EditRequest } from '../edit-contract';
import { Unsupported } from './source';
import { envelope } from './decode';
import { openModernBert } from './runtime';

async function main() {
	const runtime = await openModernBert(process.argv[2]);
	try {
		for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
			const message = JSON.parse(line);
			if (message.operation === 'formal-probe' || message.operation === 'formal-verb') {
				let response;
				try { response = message.operation === 'formal-verb' ? await runtime.formalVerb(message.followingText) :
					await runtime.probe(message.sentences, message.kinds); }
				catch (err) {
					response = err instanceof Unsupported ? {unsupported: err.reason} : {error: 'Bundled formal analysis failed.'};
				}
				process.stdout.write(JSON.stringify(response) + '\n');
				continue;
			}
			const parseOnly = message.operation === 'parse';
			const request: EditRequest = parseOnly ? message.request : message;
			let result;
			try {
				result = await runtime.infer(request, parseOnly);
			} catch (error) {
				process.stderr.write(`ModernBERT inference failed: ${error instanceof Error ? error.name : 'unknown'}\n`);
				result = { ...envelope(request), kind: 'failed', message: 'ModernBERT inference failed; the source is unchanged.' };
			}
			process.stdout.write(JSON.stringify(result) + '\n');
		}
	} finally {
		await runtime.dispose();
	}
}

void main().catch(error => {
	process.stderr.write(`ModernBERT startup failed: ${error instanceof Error ? error.name : 'unknown'}\n`);
	process.exitCode = 1;
});
