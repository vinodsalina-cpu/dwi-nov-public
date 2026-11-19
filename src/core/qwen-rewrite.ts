const model = 'qwen3.5:0.8b';
const instructions = [
	'Rewrite the developer request for clarity and concision.',
	'Preserve intent, scope, constraints, filenames, identifiers, and literal code.',
	'If the request is already clear, return it unchanged.',
	'Return only the request text. Do not answer it, implement it, or add commentary.',
].join(' ');

export class QwenRewriteError extends Error {}

export async function rewriteWithQwen(text: string, cancellation: AbortSignal): Promise<string> {
	let response: Response;
	try {
		response = await fetch('http://127.0.0.1:11434/api/chat', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			redirect: 'error',
			signal: AbortSignal.any([cancellation, AbortSignal.timeout(60_000)]),
			body: JSON.stringify({
				model,
				stream: false,
				think: false,
				keep_alive: 0,
				options: { temperature: 0, num_ctx: 4096, num_predict: 1024 },
				messages: [
					{ role: 'system', content: instructions },
					{ role: 'user', content: text },
				],
			}),
		});
	} catch {
		throw new QwenRewriteError('Could not reach local Qwen. Check that Ollama is running and try again.');
	}

	if (response.status === 404) throw new QwenRewriteError('Install qwen3.5:0.8b in local Ollama and try again.');
	if (!response.ok) throw new QwenRewriteError('Local Qwen could not rewrite the draft. Check Ollama and try again.');
	const result = await response.json() as { done?: boolean; done_reason?: string; message?: { content?: unknown } } | null;
	const content = result?.message?.content;
	if (result?.done !== true || result.done_reason === 'length' || typeof content !== 'string' || !content.trim()) {
		throw new QwenRewriteError('Local Qwen returned an incomplete rewrite. Try again.');
	}
	return content.trim();
}
