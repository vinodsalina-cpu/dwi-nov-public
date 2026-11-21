import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { listActions, omitAction, TextReplay, textActionLabel } from './core/action-history';
import type { ReviewLogs } from './core/review-logs';
import { parseStepId } from './core/step-id';
import { ReviewWorkflow } from './core/review-workflow';
import { acceptsSetting, type PanelSettings, type SettingKey, type SettingsPage } from './review-settings';

function icon(name: string): string {
	return `<span class="codicon codicon-${name}" aria-hidden="true"></span>`;
}

export type PanelPage = 'draft' | 'logs' | SettingsPage;
type StagedInput = {flow: ReviewWorkflow; id: number; branch: number; base: string; dispose: () => void};
type PanelServices = {
	logs: ReviewLogs;
	settings(): PanelSettings;
	update(key: SettingKey, value: unknown): Promise<void>;
	openSettings(): Promise<void>;
};
type LogQuery = {type: 'log-list' | 'log-read'; id?: unknown; token?: unknown; before?: unknown; seq?: unknown};

function positiveInteger(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

async function respondToLogQuery(logs: ReviewLogs, query: LogQuery, post: (message: unknown) => void) {
	const id = parseStepId(query.id);
	const {type, token} = query;
	if (!id) {
		if (type === 'log-list') post({type: 'log-invalid', token});
		return;
	}
	if (!Number.isSafeInteger(token)) return;
	if (type === 'log-list') {
		const before = query.before ?? Number.MAX_SAFE_INTEGER;
		if (!positiveInteger(before)) return;
		const page = await logs.listPage(id, before);
		post({type, id, token, ...page});
	} else if (positiveInteger(query.seq)) {
		const run = await logs.read(id, query.seq);
		post({type, id, token, seq: query.seq, run});
	}
}

export class ReviewEditor implements vscode.WebviewViewProvider {
	constructor(private readonly extensionUri: vscode.Uri, private readonly workflow = new ReviewWorkflow(), private readonly panels?: PanelServices) {}
	private route: {page: PanelPage; id?: string; key?: SettingKey} = {page: 'draft'};
	private inTree = false;
	private treeLease?: () => void;
	private parkedInput?: StagedInput;
	dispose() { this.parkedInput?.dispose(); this.treeLease?.(); }
	resumePanel() {
		this.inTree = false;
		if (this.clients.size) { this.treeLease?.(); this.treeLease = undefined; }
	}
	private readonly clients = new Set<(message: unknown) => void>();
	showPage(page: PanelPage, target: {id?: string; key?: SettingKey} = {}) {
		if (page === 'logs' && !this.panels?.settings().enabled) return;
		this.route = {page, ...target};
		for (const post of this.clients) post({type: 'panel-page', ...this.route});
	}
	refreshSettings() {
		const settings = this.panels?.settings();
		if (this.route.page === 'logs' && !settings?.enabled) this.showPage('draft');
		for (const post of this.clients) post({type: 'panel-settings', settings});
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		const { webview } = view;
		const { workflow } = this;
		const media = vscode.Uri.joinPath(this.extensionUri, 'media');
		webview.options = { enableScripts: true, localResourceRoots: [media] };
		let disposed = false;
		let handling = false;
		let previewGeneration = 0;
		let staged = this.parkedInput;
		this.parkedInput = undefined;
		const postInput = () => {
			if (!staged) return;
			const { text, history, canNext, entryStatus, notice, version } = staged.flow.snapshot;
			post({ type: 'input-preview', id: staged.id, branch: staged.branch, base: staged.base, text, canNext, entryStatus, notice,
				version, stepId: staged.flow.stepIds[0], undoCount: history.undoCount, redoCount: history.redoCount, canUndo: history.canUndo, canRedo: history.canRedo });
		};
		const post = (message: unknown) => {
			// The webview may have been hidden after the transition committed. Sync restores it.
			if (!disposed) void Promise.resolve(webview.postMessage(message)).catch(() => {});
		};
		this.clients.add(post);
		const unsubscribe = workflow.subscribe(() => {
			if (!handling) post({ type: 'snapshot', ...workflow.snapshot });
		});
		if (staged) {
			const old = staged.dispose; staged.dispose = staged.flow.subscribe(postInput); old();
		}
		if (!this.inTree) this.resumePanel();
		const subscription = webview.onDidReceiveMessage(async message => {
			if (disposed || !message || typeof message !== 'object') return;
			const panels = this.panels;
			if (panels) {
				try {
					switch (message.type) {
						case 'open-settings':
							this.inTree = true;
							this.treeLease ??= workflow.subscribe(() => {});
							await panels.openSettings();
							return;
						case 'panel-page':
							if (message.page === 'draft' || message.page === 'logs') this.showPage(message.page, {id: parseStepId(message.id)});
							return;
						case 'panel-setting': {
							const {key, value} = message;
							if (acceptsSetting(key, value, panels.settings())) await panels.update(key, value);
							post({type: 'panel-settings', settings: panels.settings()});
							return;
						}
						case 'copy-step-id': {
							const id = parseStepId(message.id);
							if (!id) return;
							await vscode.env.clipboard.writeText(id);
							post({type: 'id-copied', id});
							return;
						}
						case 'log-list':
						case 'log-read':
							await respondToLogQuery(panels.logs, message, post);
							return;
					}
				} catch {
					if (message.type === 'open-settings') this.resumePanel();
					post({type: 'panel-error', action: message.type, token: message.token, settings: panels.settings()});
					return;
				}
			}
			if (message.type === 'action-list' || message.type === 'drop-wording-action') {
				const { side, token, wording } = message;
				if ((side !== 'undo' && side !== 'redo') || !Number.isSafeInteger(token)) return;
				if (wording) {
					if (typeof wording.current !== 'string' || ![wording.past, wording.future].every(stack =>
						Array.isArray(stack) && stack.every(item => typeof item === 'string'))) return;
					if (message.type === 'drop-wording-action') {
						const alignment = new TextReplay();
						const line = omitAction<string>(wording, side, message.index, (from, to, onto) => alignment.apply(from, to, onto));
						if (line) post({ type: 'wording-timeline', token, line });
					} else post({ type: 'action-list', token, entries: listActions<string>(wording, side, textActionLabel) });
				} else if (message.type === 'action-list') {
					const flow = message.previewId === undefined ? workflow : staged && staged.id === message.previewId ? staged.flow : undefined;
					if (flow && message.version === flow.snapshot.version) post({ type: 'action-list', token, entries: flow.actionList(side) });
				}
				return;
			}
			if (message.type === 'stage-input') {
				if (!Number.isSafeInteger(message.id) || message.branch !== workflow.branchId || typeof message.base !== 'string' ||
					message.base !== workflow.submittedInput || typeof message.text !== 'string') return;
				if (!staged || staged.branch !== message.branch || staged.base !== message.base) {
					staged?.dispose();
					const flow = workflow.createInputPreview(message.base);
					staged = { flow, branch: message.branch, base: message.base, id: message.id, dispose: flow.subscribe(postInput) };
				}
				staged.id = message.id;
				const flow = staged.flow;
				const { version, revision } = flow.snapshot;
				const type = ['undo','redo','retry-text-review','drop-action'].includes(message.action) ? message.action : 'edit';
				if (type !== 'drop-action' || message.historyVersion === version) {
					flow.dispatch({ type, version, revision, text: message.text, side: message.side, index: message.index });
				}
				if (flow.snapshot.version === version) postInput();
				return;
			}
			if (message.type === 'replacement-clipped') {
				workflow.dispatch(message);
				return;
			}
			if (message.type === 'replacement-candidates') {
				const result = await workflow.replacementCandidates(message.version, message.revision, message.start);
				if (result) post({ type: 'replacement-candidates', ...result });
				return;
			}
			if (message.type === 'preview-flags') {
				const { id, revision, version } = message;
				if (!Number.isSafeInteger(id) || id < 0 || !workflow.isDraftVersion(version, revision)) return;
				const generation = ++previewGeneration;
				const preview = await workflow.preview();
				if (generation === previewGeneration && workflow.isDraftVersion(version, revision)) {
					post({ type: 'preview-flags', id, ...preview });
				}
				return;
			}
			const { requestId } = message;
			if (!Number.isSafeInteger(requestId) || requestId <= 0) return;
			// Only this sender gets its correlated acknowledgement. Other observers receive the commit.
			handling = true;
			try {
				const result = message.type === 'archive-input' ?
					(staged && staged.branch === workflow.branchId && staged.base === workflow.submittedInput && staged.id === message.previewId ?
						workflow.archiveAndReview(staged.flow, message.text, message.key, message.version, message.revision) : { status: 'stale' }) :
					workflow.dispatch(message);
				post({ type: 'snapshot', ...workflow.snapshot, requestId, ...result, ...(message.type === 'sync' && this.panels && {panel: {...this.route, settings: this.panels.settings()}}) });
			} finally {
				handling = false;
			}
		});
		view.onDidDispose(() => {
			disposed = true;
			this.clients.delete(post);
			previewGeneration++;
			if (this.inTree && staged) { this.parkedInput?.dispose(); this.parkedInput = staged; }
			else staged?.dispose();
			subscription.dispose();
			unsubscribe();
		});
		const nonce = randomBytes(24).toString('base64');
		const script = webview.asWebviewUri(vscode.Uri.joinPath(media, 'review-editor.js'));
		const moduleScript = webview.asWebviewUri(vscode.Uri.joinPath(media, 'review-modules.js'));
		const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(media, 'review-editor.css'));
		const glyph = (path: string) => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
		const actionButton = (id: string, name: string, drawing: string) =>
			`<button id="${id}" type="button" aria-label="${name}" title="${name}">${drawing}</button>`;
		webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource}; font-src ${webview.cspSource};">
	<title>Review request</title>
	<link rel="stylesheet" href="${stylesheet}">
</head>
<body>
	<aside class="panel-rail" aria-label="Modules">
		<button id="focus-draft" type="button" aria-label="Focus draft" title="Focus draft" aria-current="page">${icon('edit')}</button>
		<div class="rail-bottom">
			${actionButton('open-settings', 'Settings', icon('settings-gear'))}
			<button id="open-logs" type="button" aria-label="Logs" title="Logs" hidden>${icon('output')}</button>
		</div>
	</aside>
	<main class="workbench">
		<div class="sheet">
			<nav class="steps" aria-label="Draft steps">
				<button id="step-1" type="button" aria-label="Step 1: Input" data-step-name="Input" aria-current="step">1</button>
				<button id="step-2" type="button" aria-label="Step 2: Suggested edits" data-step-name="Suggested edits" hidden>2</button>
				<button id="step-3" type="button" aria-label="Step 3: Rewrite" data-step-name="Rewrite" hidden>3</button>
				<button id="step-4" type="button" aria-label="Step 4: Mapping check" data-step-name="Mapping check" hidden>4</button>
			</nav>
			<div class="source-pane">
				<header class="editor-bar">
				<button id="draft-info" class="info-button" type="button" aria-label="Draft information" title="Draft information" popovertarget="info-panel">${icon('info')}</button>
				<div id="tools" class="history-controls" role="group" aria-label="Review controls">
					<div class="signal" id="signal" hidden>
						<button id="warning" type="button" aria-label="Review issues" aria-describedby="warning-tip" aria-controls="inspector">${icon('warning')}<span id="warning-count" aria-hidden="true"></span></button>
						<span id="warning-tip" role="tooltip"></span>
					</div>
					<button id="undo" type="button" aria-label="Undo" title="Undo · Hold or right-click for actions" aria-haspopup="dialog" aria-controls="action-panel" disabled>${icon('discard')}</button>
					<button id="redo" type="button" aria-label="Redo" title="Redo · Hold or right-click for actions" aria-haspopup="dialog" aria-controls="action-panel" disabled>${icon('redo')}</button>
					<button id="history" type="button" aria-label="Draft history" title="Draft history" popovertarget="history-panel" disabled>${icon('history')}</button>
				</div>
				</header>
				<div class="writing">
					<div id="source" role="textbox" aria-label="Edit original wording" aria-multiline="true" contenteditable="plaintext-only" spellcheck="false" hidden></div>
					<textarea id="request" aria-label="Request" spellcheck="false" disabled></textarea>
					<textarea id="step-input" aria-label="Original input" spellcheck="false" hidden></textarea>
					<textarea id="rewrite-text" aria-label="Rewritten draft" spellcheck="false" hidden></textarea>
					<section id="mapping-review" class="mapping-review" aria-labelledby="mapping-status" hidden>
						<h2 id="mapping-status" aria-live="polite"></h2>
						<div id="mapping-details"></div>
					</section>
				</div>
				<p id="notice" role="status"></p>
			</div>
			<footer>
				<div class="stage-actions">
					<button class="subtle" id="review" type="button" disabled>Next</button>
					<button class="subtle" id="retry" type="button" hidden>Retry check</button>
					<button id="cancel" type="button" hidden>Cancel</button>
					<button class="subtle" id="rewrite" type="button" hidden>Rewrite</button>
					<button class="subtle" id="check-mapping" type="button" hidden>Next</button>
					<button class="subtle" id="mapping-back" type="button" hidden>Back to rewrite</button>
					<button class="subtle" id="retry-mapping" type="button" hidden>Retry check</button>
				</div>
			</footer>
		</div>
		<section id="info-panel" class="popover" popover="auto" aria-label="Draft information">
			<dl><dt>Step</dt><dd id="info-step"></dd><dt>Variant</dt><dd id="info-variant"></dd>
			<dt>Undo</dt><dd id="info-undo"></dd><dt>Redo</dt><dd id="info-redo"></dd></dl>
			<div class="info-id"><span>ID</span><button type="button" id="info-id" aria-label="Open step logs" title="Open step logs"></button>
				${actionButton('copy-id', 'Copy step ID', icon('copy'))}</div>
		</section>
		<section id="settings-page" class="module-page" hidden>
			<header>${actionButton('settings-back', 'Back to settings', icon('arrow-left'))}<h2 id="settings-heading"></h2></header>
			<div id="logging-fields">
				<label class="setting-row">Enable logging<input id="logging-enabled" data-setting="logging.enabled" type="checkbox" role="switch"></label>
				<label class="setting-row">Values to log<select id="logging-source" data-setting="logging.source"><option value="none">None</option><option value="markov">Markov</option></select></label>
			</div>
			<label id="font-field" class="setting-row">Font size (px)<input type="number" id="editor-size" data-setting="editor.fontSize" min="1" max="72" placeholder="VS Code"></label>
			<p id="settings-status" role="status"></p>
		</section>
		<section id="logs-page" class="module-page" hidden aria-label="Log explorer">
			<input id="log-query" type="text" aria-label="Paste step ID" placeholder="Paste step ID" autocomplete="off" spellcheck="false">
			<div id="log-explorer" hidden>
				<h2 id="log-heading">Markov</h2><p id="log-status" role="status"></p>
				<div id="log-runs"></div><button id="log-more" type="button" hidden>More runs</button>
			</div>
		</section>
		<section id="inspector" class="popover" popover="manual" aria-label="Word actions">
			<div id="word-tools" role="toolbar" aria-label="Word actions" aria-controls="source">
				<div id="choices" role="group" aria-label="Replacement">
					${actionButton('previous', 'Previous candidate', icon('chevron-left'))}
					<div id="suggestions" role="group" aria-label="Candidates"></div>
					${actionButton('next', 'Next candidate', icon('chevron-right'))}
					${actionButton('custom', 'Custom replacement', glyph('M8 3v10M3 8h10'))}
				</div>
				<form id="correction" hidden>
					${actionButton('back', 'Back to candidates', icon('arrow-left'))}
					<input id="replacement" aria-label="Custom replacement" placeholder="Replacement" autocomplete="off">
					<button id="replace" type="submit" title="Apply replacement" aria-label="Apply replacement" disabled>${glyph('M13 3v6H3m4-4L3 9l4 4')}</button>
				</form>
				<div class="valid-actions" role="group" aria-label="Accept original">
					${actionButton('keep-once', 'Accept this occurrence', glyph('m2.5 8 3.5 3.5L13.5 4'))}
					${actionButton('keep-term', 'Accept all matches in this draft', glyph('m1 8 3.2 3.2 7-7M7.5 10l1.3 1.3 6-6.5'))}
				</div>
			</div>
		</section>
		<section id="action-panel" class="popover" popover="manual" role="dialog" aria-label="Edit actions"><ul id="action-items"></ul></section>
		<section id="history-panel" class="popover menu" popover="auto" aria-label="Draft history">
			<header class="overlay-bar history-header">
				<h2 id="history-heading">No other drafts</h2>
				<span class="restore-control">
					<button id="restore" type="button" aria-label="Restore original" disabled>${icon('debug-restart')}</button>
					<span id="restore-tip" role="tooltip">Restore original</span>
				</span>
			</header>
			<div class="history-body">
				<ul id="branches" aria-label="Other drafts"></ul>
				<details id="approvals" hidden><summary>Validated words</summary><ul id="approved"></ul></details>
			</div>
		</section>
		<dialog id="archive-dialog" aria-labelledby="archive-title">
			<h2 id="archive-title">Start a new draft?</h2>
			<p>Your current draft and its completed steps will move to History.</p>
			<div class="stage-actions">
				<button id="cancel-archive" type="button" autofocus>Keep editing</button>
				<button id="archive-input" type="button" class="action">Archive and continue</button>
			</div>
		</dialog>
	</main>
	<script nonce="${nonce}" src="${moduleScript}"></script>
	<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
	}
}
