const model = 'qwen3.5:0.8b';
const instructions = [
	'Rewrite the developer request for clarity and concision.',
	'Preserve intent, scope, constraints, filenames, identifiers, and literal code.',
	'If the request is already clear, return it unchanged.',
	'Return only the request text. Do not answer it, implement it, or add commentary.',
].join(' ');

type ChatResult = { done?: boolean; done_reason?: unknown; message?: { content?: unknown } };

export class QwenRewriteError extends Error {}

export async function rewriteWithQwen(text: string, cancellation: AbortSignal): Promise<string> {
	return completeWithQwen(text, instructions, cancellation, 'rewrite');
}

export async function completeWithQwen(text: string, system: string, cancellation: AbortSignal,
	operation: 'rewrite' | 'check'): Promise<string> {
	cancellation.throwIfAborted();
	const signal = AbortSignal.any([cancellation, AbortSignal.timeout(60_000)]);
	let response: Response | undefined;
	try {
		response = await fetch('http://127.0.0.1:11434/api/chat', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			redirect: 'error',
			signal,
			body: JSON.stringify({
				model,
				...(operation === 'check' ? {format: 'json'} : {}),
				stream: false,
				think: false,
				// An overlong request must fail before the model silently drops source constraints.
				truncate: false,
				shift: false,
				keep_alive: 0,
				options: { temperature: 0, num_ctx: 4096, num_predict: 1024 },
				messages: [
					{ role: 'system', content: system },
					{ role: 'user', content: text },
				],
			}),
		});

		if (!response.ok) {
			await response.body?.cancel();
			if (response.status === 404) throw new QwenRewriteError('Install qwen3.5:0.8b in local Ollama and try again.');
			if (response.status === 400) throw new QwenRewriteError('Ollama rejected the request. Check the draft length and model options.');
			throw new QwenRewriteError(`Local Qwen could not ${operation} the draft. Check Ollama and try again.`);
		}
		const result = await response.json() as ChatResult | null;
		const content = result?.message?.content;
		signal.throwIfAborted();
		if (result?.done !== true || (result.done_reason !== undefined && result.done_reason !== 'stop') ||
			typeof content !== 'string' || !content.trim()) {
			throw new QwenRewriteError(`Local Qwen returned an incomplete ${operation}. Try again.`);
		}
		// Leading indentation and trailing newlines can be meaningful in a developer request.
		return content;
	} catch (error) {
		cancellation.throwIfAborted();
		if (signal.aborted) throw new QwenRewriteError('Local Qwen timed out. Try again.');
		if (error instanceof QwenRewriteError) throw error;
		throw new QwenRewriteError(response
			? 'Local Qwen returned an unreadable response. Try again.'
			: 'Could not reach local Qwen. Check that Ollama is running and try again.');
	}
}
