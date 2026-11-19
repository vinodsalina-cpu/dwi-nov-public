import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { createHarperReviewer, type HarperReview } from './core/harper-review';
import { QwenRewriteError, rewriteWithQwen } from './core/qwen-rewrite';
import { RequestReview, type HarperHandoff } from './core/request-review';

function icon(path: string): string {
	return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

type RewriteProposal = HarperHandoff & Readonly<{ id: number; proposed: string; confirmed?: string }>;

export class ReviewEditor implements vscode.WebviewViewProvider {
	private readonly request = new RequestReview('');
	private harper?: HarperReview;
	private rewrite?: RewriteProposal;
	private proposalId = 0;

	constructor(private readonly extensionUri: vscode.Uri) {}

	resolveWebviewView(view: vscode.WebviewView): void {
		const { webview } = view;
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		webview.options = { enableScripts: true, localResourceRoots: [media] };
		let activeMessage: AbortController | undefined;
		const subscription = webview.onDidReceiveMessage(async message => {
			activeMessage?.abort();
			const operation = new AbortController();
			activeMessage = operation;
			const snapshot = await this.dispatch(message, operation.signal);
			if (!operation.signal.aborted) await webview.postMessage(snapshot);
		});
		view.onDidDispose(() => {
			activeMessage?.abort();
			subscription.dispose();
		});
		const nonce = randomBytes(24).toString('base64');
		const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'review-editor.js'));
		const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(media, 'review-editor.css'));
		const arrow = icon('M3 8h9m-4-4 4 4-4 4');
		webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource};">
	<title>Review request</title>
	<link rel="stylesheet" href="${stylesheet}">
</head>
<body>
	<main class="workbench" data-mode="draft">
		<header class="view-heading">
			<h1 id="title" tabindex="-1">Input</h1>
			<button class="quiet" id="edit" type="button" aria-label="Edit request" hidden>${icon('M3 10.5 10.8 2.7a1 1 0 0 1 1.5 0l1 1a1 1 0 0 1 0 1.5L5.5 13 2.5 13.5zM9.5 4l2.5 2.5')} Edit</button>
		</header>
		<div class="paper">
			<div id="review-summary" hidden>
				<button class="quiet" id="warning" type="button" aria-expanded="false" aria-controls="flag-note">
					${icon('M8 2 15 14H1zM8 6v3.5m0 1.9v.1')}<span id="flag-count"></span>
				</button>
				<p id="flag-note" hidden>These words have unusual letter patterns. Replace a word or keep its exact spelling.</p>
			</div>
			<textarea id="request" rows="6" aria-label="Request" placeholder="Write or paste your request…" disabled></textarea>
			<div id="document" class="document-text" hidden></div>
			<div class="paper-footer" id="footer">
				<span id="ready-label" hidden>${icon('M2.8 8.1 6.4 11.7 13.2 4.8')} Ready</span>
				<button class="primary" id="review" type="button" disabled>Review ${arrow}</button>
				<button class="secondary" id="handoff" type="button" hidden>Check with Harper</button>
				<button class="primary" id="rewrite" type="button" hidden>Rewrite with local Qwen ${arrow}</button>
			</div>
		</div>
		<p id="notice" role="status"></p>
		<section id="inspector" hidden>
			<div class="inspector-heading">
				<label for="replacement">Replace <strong id="selected-word"></strong></label>
				<div id="position">
					<span id="flag-position"></span>
					<button class="icon" id="previous" type="button" aria-label="Previous flagged word" title="Previous flagged word">${icon('m9.5 4-4 4 4 4')}</button>
					<button class="icon" id="next" type="button" aria-label="Next flagged word" title="Next flagged word">${icon('m6.5 4 4 4-4 4')}</button>
				</div>
			</div>
			<form id="correction">
				<div class="replace-row">
					<input id="replacement" type="text" autocomplete="off" spellcheck="false">
					<button class="secondary" id="replace" type="submit">Replace</button>
				</div>
				<div class="keep-actions">
					<button class="quiet" id="keep-once" type="button">Keep once</button>
					<button class="quiet" id="keep-term" type="button" title="Keep every exact match in this request">Keep all matches</button>
				</div>
			</form>
		</section>
		<details id="approvals" hidden>
			<summary>Kept words <span id="approval-count"></span></summary>
			<ul id="approved"></ul>
		</details>
		<section id="release" aria-labelledby="harper-label" hidden>
			<h2 id="harper-label">Harper review</h2>
			<ul id="harper-findings"></ul>
		</section>
		<section id="rewrite-review" aria-labelledby="rewrite-label" hidden>
			<h2 id="rewrite-label">Review Qwen rewrite</h2>
			<form id="confirm-rewrite" aria-labelledby="rewrite-label">
				<label for="rewrite-text">Proposed wording</label>
				<textarea id="rewrite-text" rows="5" required></textarea>
				<button class="primary" type="submit">Confirm wording</button>
				<button class="quiet" id="keep-draft" type="button">Keep original draft</button>
			</form>
		</section>
	</main>
	<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
	}

	private async dispatch(message: unknown, signal: AbortSignal) {
		const request = this.request;
		let notice: string | undefined;
		if (message && typeof message === 'object' && 'type' in message && message.type !== 'sync') {
			if (!('revision' in message) || message.revision !== request.revision) {
				notice = 'The request changed. Review the current text.';
			} else {
				const { type } = message;
				if (type === 'edit' && 'text' in message && typeof message.text === 'string') {
					// Preserve occurrence approvals only when the edit can be attributed
					// to an unambiguous changed span.
					const before = request.text;
					const after = message.text;
					let start = 0;
					let tail = 0;
					const sharedLength = Math.min(before.length, after.length);
					while (start < sharedLength && before[start] === after[start]) start++;
					while (tail < sharedLength && before[before.length - tail - 1] === after[after.length - tail - 1]) tail++;
					const changes = start + tail <= sharedLength
						? [{ rangeOffset: start, rangeLength: before.length - start - tail, text: after.slice(start, after.length - tail) }]
						: [];
					request.edit(after, changes);
				} else if (type === 'review') {
					request.submit();
				} else if (type === 'correct' && 'start' in message && 'text' in message && typeof message.text === 'string') {
					const flag = request.flags.find(word => word.start === message.start);
					if (flag) {
						const text = request.text.slice(0, flag.start) + message.text + request.text.slice(flag.end);
						request.edit(text, [{ rangeOffset: flag.start, rangeLength: flag.end - flag.start, text: message.text }]);
					}
				} else if (type === 'keep' && 'start' in message && typeof message.start === 'number' &&
					'scope' in message && (message.scope === 'occurrence' || message.scope === 'term')) {
					request.keep(message.start, message.scope, request.revision);
				} else if (type === 'revoke' && 'id' in message && typeof message.id === 'number') {
					request.revoke(message.id);
				} else if (type === 'harper') {
					const handoff = request.advance();
					if (!handoff) {
						notice = 'Harper check blocked. Review the current text and resolve all flags.';
					} else {
						try {
							const reviewer = await createHarperReviewer();
							try {
								const result = await reviewer.check(handoff);
								if (!signal.aborted && request.advance()?.revision === handoff.revision) this.harper = result;
							} finally {
								await reviewer.dispose();
							}
						} catch {
							notice = 'Harper could not check the request. Try again.';
						}
					}
				} else if (type === 'apply-harper' && 'finding' in message && typeof message.finding === 'number' &&
					'suggestion' in message && typeof message.suggestion === 'number') {
					const current = this.harper;
					const edit = current?.findings[message.finding]?.suggestions[message.suggestion];
					if (current?.revision === request.advance()?.revision && edit) {
						const { start, end, replacement } = edit;
						request.edit(request.text.slice(0, start) + replacement + request.text.slice(end), [
							{ rangeOffset: start, rangeLength: end - start, text: replacement },
						]);
						request.submit();
						notice = 'Harper suggestion applied.';
					}
				} else if (type === 'rewrite') {
					const handoff = request.advance();
					if (!handoff) {
						notice = 'Review the current draft and resolve all flags before rewriting.';
					} else if (!this.rewrite) {
						try {
							const proposed = await rewriteWithQwen(handoff.text, signal);
							if (!signal.aborted && request.advance()?.revision === handoff.revision) {
								this.rewrite = { ...handoff, id: ++this.proposalId, proposed };
							}
						} catch (error) {
							notice = error instanceof QwenRewriteError
								? error.message : 'Local Qwen could not finish the rewrite. Try again.';
						}
					}
				} else if ((type === 'confirm-rewrite' || type === 'keep-draft') && 'proposalId' in message) {
					const proposal = this.rewrite;
					if (proposal && proposal.confirmed === undefined && proposal.id === message.proposalId &&
						request.advance()?.revision === proposal.revision) {
						const wording = type === 'keep-draft' ? proposal.text : 'wording' in message && message.wording;
						if (typeof wording === 'string' && wording.trim()) {
							this.rewrite = { ...proposal, confirmed: wording };
						} else {
							notice = 'Enter wording before confirming.';
						}
					}
				}
			}
		}
		const readyRevision = request.advance()?.revision;
		if (this.harper?.revision !== readyRevision) this.harper = undefined;
		if (this.rewrite?.revision !== readyRevision) this.rewrite = undefined;
		return {
			revision: request.revision,
			text: request.text,
			state: request.state,
			flags: request.flags,
			approvals: request.approvals,
			notice,
			harper: this.harper,
			rewrite: this.rewrite,
		};
	}
}
