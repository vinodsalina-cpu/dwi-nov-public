import type { LogCapture } from './review-logs';
import { stepId } from './step-id';
import type { HistorySide } from './action-history';
import { hasPlausibleWording, isWordReplacement, meetsDraftMinimums, originalSpan, parseWordReplacement, projectText,
	repeatedReplacementWords, replacementCaseMismatch, textIssues, type TextIssue } from './text-review';
import { combinePreview } from './draft-preview';
import { createHarperReviewer, type HarperReview } from './harper-review';
import { QwenRewriteError, rewriteWithQwen } from './qwen-rewrite';
import { mapPrompt, type PromptMapping } from './prompt-mapping';
import { RequestReview, type DraftTimeline, type HarperHandoff, type TextChange } from './request-review';

export type ReviewServices = Readonly<{
	harper: (draft: HarperHandoff, signal: AbortSignal) => Promise<HarperReview>;
	rewrite: (text: string, signal: AbortSignal) => Promise<string>;
	mapPrompt?: typeof mapPrompt;
}>;

const localServices: ReviewServices = {
	async harper(draft, signal) {
		const reviewer = await createHarperReviewer(signal);
		try {
			signal.throwIfAborted();
			return await reviewer.check(draft, signal);
		} finally {
			await reviewer.dispose();
		}
	},
	rewrite: rewriteWithQwen,
};

type Checked = HarperReview & { groups: ReturnType<typeof combinePreview> };
type Ready = { phase: 'ready' } | { phase: 'harper-reviewed'; harper: Checked };
type Proposal = HarperHandoff & { id: number; proposed: string; checkedWording?: string };
type MappingResult = { status: 'checking' } | { status: 'mapped' | 'needs-revision'; frame: PromptMapping }
	| { status: 'failed'; message: string };
type MappingCheck = { id: string; proposal: Proposal; controller: AbortController; result: MappingResult };
type ActiveJob = { phase: 'checking-harper' } | { phase: 'rewriting'; controller: AbortController; base: Ready };
type Stage = Ready | ActiveJob
	| { phase: 'proposal'; base: Ready; rewrite: Proposal }
	| { phase: 'confirmed'; base: Ready; rewrite: Proposal & { confirmed: string } };
type ReviewBatch = { status: 'checking' | 'ready' | 'needs-text' | 'failed'; issues: TextIssue[] };
type SavedBranch = { timeline: DraftTimeline; stage: Exclude<Stage, ActiveJob>; title: string; copyKey?: string; input?: string; batch?: ReviewBatch };

export type WorkerInput = Readonly<{
	version: number; revision: number; proposalId: number; sourceText: string; wording: string;
}>;
export type ReviewCommand = { type: 'sync' } | (Readonly<{ version: number; revision: number }> & (
	| { type: 'edit'; text: string }
	| { type: 'next' | 'start-review' | 'rewrite-reviewed' | 'retry-text-review' }
	| { type: 'choose'; start: number; end: number; replacement: string; custom?: boolean }
	| { type: 'replacement-clipped'; start: number; end: number }
	| { type: 'check-mapping'; proposalId: number; wording: string }
	| { type: 'back-from-mapping'; proposalId: number }
	| { type: 'review' | 'undo' | 'redo' | 'restore' | 'harper' | 'rewrite' | 'cancel' }
	| { type: 'drop-action'; side: HistorySide; index: number }
	| { type: 'open-branch' | 'discard-branch'; id: number }
	| { type: 'open-copy'; key: string; base: string; text: string }
	| { type: 'correct'; start: number; text: string }
	| { type: 'keep'; start: number; scope: 'occurrence' | 'term'; reason?: string }
	| { type: 'validate'; start: number; end: number; scope: 'occurrence' | 'term'; reason?: string }
	| { type: 'revoke'; id: number }
	| { type: 'apply-harper'; finding: number; suggestion: number }
	| { type: 'confirm-rewrite'; proposalId: number; wording: string }
	| { type: 'keep-draft'; proposalId: number }
));
export type CommandResult = Readonly<{
	status: 'accepted' | 'stale' | 'blocked' | 'invalid'; notice?: string;
}>;
const accepted: CommandResult = Object.freeze({ status: 'accepted' });
const blocked: CommandResult = Object.freeze({ status: 'blocked', notice: 'That action is unavailable for the current draft.' });
const invalid: CommandResult = Object.freeze({ status: 'invalid', notice: 'The review action was invalid.' });

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function index(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

// Include every possible location of an ambiguous single edit in the affected span.
function changedSpan(before: string, after: string): TextChange {
	const shared = Math.min(before.length, after.length);
	let head = 0, tail = 0;
	while (head < shared && before[head] === after[head]) head++;
	while (tail < shared && before[before.length - tail - 1] === after[after.length - tail - 1]) tail++;
	const start = Math.min(head, shared - tail);
	const suffix = Math.min(tail, shared - head);
	return { rangeOffset: start, rangeLength: before.length - start - suffix, text: after.slice(start, after.length - suffix) };
}

function validHarper(draft: HarperHandoff, review: HarperReview): boolean {
	const span = (start: unknown, end: unknown) => index(start) && index(end) && start <= end && end <= draft.text.length;
	if (review?.revision !== draft.revision || review.text !== draft.text || !Array.isArray(review.findings)) return false;
	for (const finding of review.findings) {
		if (!finding || !span(finding.start, finding.end) || typeof finding.message !== 'string' ||
			typeof finding.kind !== 'string' || !Array.isArray(finding.suggestions)) return false;
		for (const edit of finding.suggestions) {
			if (!edit || !span(edit.start, edit.end) || typeof edit.replacement !== 'string') return false;
		}
	}
	return true;
}

/** One session owns the Markov gate, all foreground effects and the confirmed worker input. */
export class ReviewWorkflow {
	private readonly branches = new Map<number, SavedBranch>();
	private nextBranch = 0;
	private activeBranch = 0;
	private readonly traceIds = new Map<number, string[]>();
	get stepIds() {
		let ids = this.traceIds.get(this.activeBranch);
		if (!ids) { ids = [stepId(), stepId(), stepId()]; this.traceIds.set(this.activeBranch, ids); }
		return ids;
	}
	private activeCopyKey?: string;
	private readonly draft = new RequestReview('', {}, abandoned => {
		this.park(abandoned, { phase: 'ready' }, null);
		this.activeBranch = ++this.nextBranch;
		this.activeCopyKey = undefined;
	}, run => { const step = this.draft.inTextReview ? 2 : 1; this.capture?.(this.stepIds[step - 1], step, this.draft.revision, 'Draft', run); });
	private stage: Stage = { phase: 'ready' }; // Downstream state is visible only while Markov is clear.
	private version = 0;
	private notice?: string;
	private readonly listeners = new Set<() => void>();
	private lint?: { revision: number; controller: AbortController; result: Promise<HarperReview> };
	private lintTail = Promise.resolve();
	private entryStatus?: 'checking' | 'allowed' | 'noise' | 'failed';
	private batch?: ReviewBatch;
	private input?: string;
	private mapping?: MappingCheck;
	private readonly thingsToNotify: Array<{ kind: 'multiple-words' | 'casing-mismatch'; branch: number;
		revision: number; start: number; end: number }> = [];
	readReplacementAttempts() { return structuredClone(this.thingsToNotify); }

	private noteReplacement(kind: 'multiple-words' | 'casing-mismatch', start: number, end: number) {
		this.thingsToNotify.push({kind, branch: this.activeBranch, revision: this.draft.revision, start, end});
	}

	private parseReplacement(value: string, start: number, end: number) {
		const {word, multiple} = parseWordReplacement(value);
		if (multiple) this.noteReplacement('multiple-words', start, end);
		return word;
	}
	get submittedInput() { return this.input ?? (this.draft.inTextReview || this.draft.state === 'ready' ? this.draft.text : undefined); }
	actionList(side: HistorySide) { return this.draft.actionList(side); }
	get branchId() { return this.activeBranch; }
	private refreshTimer?: NodeJS.Timeout;
	private lastPreview?: { version: number; groups: Checked['groups'] };

	constructor(private readonly services: ReviewServices = localServices, private readonly capture?: LogCapture) {}

	get snapshot() {
		const { stage, draft } = this;
		const base = 'base' in stage ? stage.base : stage;
		return structuredClone({
			version: this.version, revision: draft.revision, text: draft.text, state: draft.state, stepIds: this.stepIds,
			canNext: this.canNext(), entryStatus: this.entryStatus, input: this.submittedInput, batch: this.batch && { ...this.batch, expanded: draft.inTextReview },
			phase: this.batch ? (stage.phase === 'ready' ? 'text-review' as const : stage.phase) : draft.state === 'editor' ? 'draft' as const : draft.state === 'review' ? 'review' as const : stage.phase,
			flags: draft.flags, approvals: draft.approvals, history: { ...draft.history, activeBranch: this.activeBranch, activeCopyKey: this.activeCopyKey,
				branches: Array.from(this.branches, ([id, {title, copyKey, stage}]) => ({ id, title, copyKey,
					proposalId: 'rewrite' in stage ? stage.rewrite.id : undefined })).reverse() }, notice: this.notice,
			harper: base.phase === 'harper-reviewed' ? base.harper : undefined,
			rewrite: 'rewrite' in stage ? stage.rewrite as Proposal & { confirmed?: string } : undefined,
			mapping: this.mapping?.result,
			workerInput: this.readWorkerInput(this.version),
		});
	}

	readWorkerInput(version: number): WorkerInput | undefined {
		if (version !== this.version || this.stage.phase !== 'confirmed') return;
		const { id, revision, text, confirmed } = this.stage.rewrite;
		return { version, revision, proposalId: id, sourceText: text, wording: confirmed };
	}

	subscribe(listener: () => void): () => void {
		const subscription = () => listener();
		this.listeners.add(subscription);
		return () => {
			if (this.listeners.delete(subscription) && !this.listeners.size) this.cancel();
		};
	}

	private commit(notice?: string): CommandResult {
		if (this.mapping && (this.stage.phase !== 'proposal' || this.stage.rewrite !== this.mapping.proposal)) this.clearMapping();
		this.notice = notice;
		this.version++;
		for (const listener of [...this.listeners]) {
			try { listener(); }
			catch { console.error('A review subscriber failed to process the update.'); }
		}
		return accepted;
	}

	private clearMapping() {
		this.mapping?.controller.abort();
		this.mapping = undefined;
	}

	private async runMapping(check: MappingCheck, wording: string) {
		try {
			const frame = await (this.services.mapPrompt ?? mapPrompt)(wording, check.controller.signal, check.id);
			if (this.mapping !== check) return;
			const needsRevision = !frame.task_intents.length || frame.needs_context || frame.unresolved.length > 0;
			check.result = {status: needsRevision ? 'needs-revision' : 'mapped', frame};
		} catch (error) {
			if (this.mapping !== check) return;
			check.result = {status: 'failed', message: error instanceof QwenRewriteError ? error.message :
				'The mapping check did not return a valid frame. Try again or revise the wording.'};
		}
		this.commit();
	}

	private clearLint(): void {
		this.lint?.controller.abort();
		this.lint = undefined;
	}

	private check(draft: HarperHandoff): Promise<HarperReview> {
		if (this.lint?.revision === draft.revision) return this.lint.result;
		this.clearLint();
		const controller = new AbortController();
		// WASM lint can finish after cancellation. Serialize across revisions and skip obsolete queued work.
		const result = this.lintTail.then(async () => {
			controller.signal.throwIfAborted();
			// A failed WASM setup or a hung adapter must eventually release the queue for a retry.
			let timer: NodeJS.Timeout | undefined;
			const deadline = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new Error('Harper timed out'));
				}, 30_000);
			});
			try {
				const review = await Promise.race([this.services.harper(draft, controller.signal), deadline]);
				controller.signal.throwIfAborted();
				if (!validHarper(draft, review)) throw new Error('Invalid Harper result');
				return review;
			} finally {
				clearTimeout(timer);
			}
		});
		this.lint = { revision: draft.revision, controller, result };
		this.lintTail = result.then(() => {}, () => {
			if (this.lint?.controller === controller) this.lint = undefined; // Explicit retry gets a new check.
		});
		return result;
	}

	private canNext(): boolean {
		if (!this.batch) return this.entryStatus === 'allowed';
		if (this.batch.status !== 'ready' || this.batch.issues.some(issue => issue.replacement === undefined)) return false;
		return Boolean(projectText(this.draft.text, this.batch.issues).text.trim());
	}

	private checkText(mode: 'entry' | 'review' = 'review', delay = 0): CommandResult {
		if (mode === 'review' && this.stage.phase !== 'ready') {
			this.stopEffect();
			this.stage = { phase: 'ready' };
		}
		clearTimeout(this.refreshTimer);
		const entry = mode === 'entry';
		this.entryStatus = entry ? 'checking' : undefined;
		this.batch = entry ? undefined : { status: 'checking', issues: [] };
		const draft = { text: this.draft.text, revision: this.draft.revision };
		const timer = this.refreshTimer = setTimeout(async () => {
			try {
				const step = entry ? 1 : 2;
				const flags = this.draft.previewFlags(run => this.capture?.(this.stepIds[step - 1], step, draft.revision, entry ? 'Input' : 'Review', run));
				const { findings } = await this.check(draft);
				if (this.refreshTimer !== timer) return;
				const plausible = hasPlausibleWording(draft.text, flags, this.draft.withoutValidated(findings));
				if (entry) {
					this.entryStatus = plausible ? 'allowed' : 'noise';
				} else if (plausible) {
					const issues = this.reviewIssues(findings, flags);
					if (!issues.length && !this.draft.inTextReview && this.input === undefined) {
						this.batch = undefined;
						this.draft.submit();
					} else {
						this.draft.inTextReview = true;
						this.batch = { status: 'ready', issues };
					}
				} else {
					this.batch = { status: 'needs-text', issues: [] };
				}
				this.commit(plausible ? undefined : 'Add a few words describing what you want to do.');
			} catch {
				if (this.refreshTimer !== timer) return;
				if (entry) this.entryStatus = 'failed';
				else this.batch = { status: 'failed', issues: [] };
				this.commit('The text check could not finish.');
			}
		}, delay);
		return this.commit();
	}

	private reviewIssues(findings: HarperReview['findings'], initialFlags: ReturnType<RequestReview['previewFlags']>) {
		const { draft } = this;
		const remaining = draft.withoutValidated(findings);
		const flags = [...new Map([...initialFlags, ...draft.replacementFlags()].map(flag => [flag.start, flag])).values()];
		// A changed neighbour can put an untouched word inside a new Markov window.
		// Each pass can only add previously unseen raw words.
		const known = new Set(flags.map(flag => flag.start));
		const suppressed = new Set<number>();
		while (true) {
			const issues = textIssues(draft.text, flags, remaining, draft.choices);
			for (const issue of issues) {
				if (suppressed.has(issue.start)) issue.replacement = undefined;
			}
			const output = projectText(draft.text, issues);
			if (!output.changes.length) return issues;
			const count = flags.length + suppressed.size;
			for (const flag of draft.projectedFlags(output.text, output.changes, run => this.capture?.(this.stepIds[1], 2, draft.revision, 'Projection', run))) {
				const original = originalSpan(flag, output.changes);
				if (original && !known.has(original.start)) {
					flags.push({ ...flag, ...original });
					known.add(original.start);
				}
				if (!original) {
					let shift = 0;
					for (const change of output.changes) {
						const start = change.rangeOffset + shift;
						const end = start + change.text.length;
						if (flag.start < end && flag.end > start) suppressed.add(change.rangeOffset);
						shift += change.text.length - change.rangeLength;
					}
				}
			}
			if (flags.length + suppressed.size === count) return issues;
		}
	}

	private finishText(): CommandResult {
		const { text, changes } = projectText(this.draft.text, this.batch!.issues);
		this.batch = undefined;
		this.draft.finalize(text, changes);
		if (this.draft.state === 'review') {
			this.draft.inTextReview = true;
			return this.checkText();
		}
		return this.draftChanged();
	}

	isDraftVersion(version: unknown, revision: unknown): boolean {
		return !this.batch && version === this.version && revision === this.draft.revision && this.draft.state === 'editor' && meetsDraftMinimums(this.draft.text);
	}

	async preview() {
		const { draft } = this;
		const stamp = { version: this.version, revision: draft.revision };
		if (!this.isDraftVersion(stamp.version, stamp.revision)) return { ...stamp, groups: [], harperUnavailable: false };
		const flags = draft.previewFlags();
		let review: HarperReview | undefined;
		try { review = await this.check({ revision: draft.revision, text: draft.text }); }
		catch { /* Markov remains available when advisory lint fails. */ }
		const groups = combinePreview(flags, draft.withoutValidated(review?.findings ?? []));
		if (this.isDraftVersion(stamp.version, stamp.revision)) this.lastPreview = { version: stamp.version, groups };
		return { ...stamp, groups, harperUnavailable: !review };
	}

	async replacementCandidates(version: unknown, revision: unknown, start: unknown) {
		const { draft } = this;
		if (version !== this.version || revision !== draft.revision || draft.state !== 'review') return;
		const flag = draft.flags.find(word => word.start === start);
		if (!flag) return;
		try {
			const review = await this.check({ revision: draft.revision, text: draft.text });
			const advice = review.findings.filter(item => item.start >= flag.start && item.end <= flag.end);
			return { version, revision, start, advice, unavailable: false };
		} catch {
			return { version, revision, start, advice: [], unavailable: true };
		}
	}

	private checked(review: HarperReview): Checked {
		const findings = this.draft.withoutValidated(review.findings);
		return { ...review, findings, groups: combinePreview([], findings) };
	}

	private stopEffect(): void {
		if ('controller' in this.stage) this.stage.controller.abort();
		if (this.stage.phase === 'checking-harper') this.clearLint();
	}

	cancel(): void {
		if (this.mapping?.result.status === 'checking') {
			this.clearMapping();
			this.commit();
		}
		clearTimeout(this.refreshTimer);
		this.refreshTimer = undefined;
		this.clearLint();
		if (this.entryStatus === 'checking') {
			this.entryStatus = 'failed';
			this.commit('The text check was interrupted.');
			return;
		}
		if (this.batch?.status === 'checking') {
			this.batch = { status: 'failed', issues: [] };
			this.commit('The text check was interrupted.');
			return;
		}
		if (this.stage.phase !== 'rewriting' && this.stage.phase !== 'checking-harper') return;
		if (this.stage.phase === 'rewriting') this.stage.controller.abort();
		this.stage = this.stage.phase === 'rewriting' ? this.stage.base : { phase: 'ready' };
		this.commit('Cancelled.');
	}

	private park(timeline = this.draft.timeline(), stage = this.stage, batch: ReviewBatch | null | undefined = this.batch): void {
		const resting = stage.phase === 'rewriting' ? stage.base : stage.phase === 'checking-harper' ? { phase: 'ready' as const } : stage;
		const tip = timeline.future[0] ?? timeline.current;
		const title = resting.phase === 'confirmed' ? resting.rewrite.confirmed :
			projectText(tip.text, [...tip.choices].sort((a, b) => a.start - b.start)).text;
		this.branches.set(this.activeBranch, { timeline, stage: resting, title, copyKey: this.activeCopyKey, input: this.input, batch: batch ?? undefined });
	}

	private openBranch(id: number, branch: SavedBranch): CommandResult {
		this.park();
		this.branches.delete(id);
		this.activeBranch = id;
		this.activeCopyKey = branch.copyKey;
		this.stopEffect();
		this.clearLint();
		clearTimeout(this.refreshTimer);
		this.refreshTimer = undefined;
		this.lastPreview = undefined;
		this.batch = undefined;
		this.entryStatus = undefined;
		this.draft.resume(branch.timeline);
		this.input = branch.input;
		this.batch = branch.batch;
		const revision = this.draft.revision;
		const stage = branch.stage;
		const base = 'base' in stage ? stage.base : stage;
		const ready: Ready = base.phase === 'harper-reviewed' ? { phase: base.phase, harper: { ...base.harper, revision } } : base;
		this.stage = 'rewrite' in stage ? { ...stage, base: ready, rewrite: { ...stage.rewrite, revision } } as Stage : ready;
		if (this.batch?.status === 'ready') return this.commit();
		return this.stage.phase === 'ready' ? this.draftChanged() : this.commit();
	}

	createInputPreview(base: string): ReviewWorkflow {
		const preview = new ReviewWorkflow(this.services, this.capture);
		preview.draft.edit(base);
		return preview;
	}

	archiveAndReview(preview: ReviewWorkflow, text: string, key: string, version: number, revision: number): CommandResult {
		if (typeof key !== 'string' || key.length === 0 || key.length > 64) return invalid;
		if (version !== this.version || revision !== this.draft.revision) return { status: 'stale' };
		if (this.submittedInput === undefined || text === this.submittedInput || preview.draft.text !== text || preview.entryStatus !== 'allowed') return blocked;
		this.park();
		this.activeBranch = ++this.nextBranch;
		this.activeCopyKey = key;
		this.traceIds.set(this.activeBranch, [...preview.stepIds]);
		this.stopEffect();
		this.clearLint();
		this.stage = { phase: 'ready' };
		this.lastPreview = undefined;
		this.draft.resume(preview.draft.timeline());
		this.input = text;
		// The preview ran the entry gate on this exact wording. Reuse its checked Harper findings.
		if (preview.lint) {
			const revision = this.draft.revision;
			this.lint = { revision, controller: new AbortController(), result: preview.lint.result.then(result => ({ ...result, revision })) };
		}
		return this.checkText();
	}

	private draftChanged(notice?: string): CommandResult {
		this.stopEffect();
		if (this.lint && this.lint.revision !== this.draft.revision) this.clearLint();
		this.stage = { phase: 'ready' };
		clearTimeout(this.refreshTimer);
		this.refreshTimer = undefined;
		this.entryStatus = undefined;
		this.batch = undefined;
		if (!this.draft.inTextReview) this.input = undefined;
		if (this.draft.state !== 'ready' || this.draft.inTextReview) {
			if (meetsDraftMinimums(this.draft.text)) return this.checkText(this.draft.inTextReview ? 'review' : 'entry', 200);
			if (this.draft.inTextReview) {
				this.batch = { status: 'needs-text', issues: [] };
				return this.commit('Use at least five words and 15 characters.');
			}
		}
		return this.commit(notice);
	}

	private async runEffect(job: ActiveJob, draft: HarperHandoff) {
		try {
			if (job.phase === 'checking-harper') {
				const review = await this.check(draft);
				if (this.stage !== job) return;
				this.stage = { phase: 'harper-reviewed', harper: this.checked(review) };
			} else {
				const proposed = await this.services.rewrite(draft.text, job.controller.signal);
				if (this.stage !== job) return; // A late result cannot complete a retry at the same revision.
				if (typeof proposed !== 'string' || !proposed.trim()) throw new Error('Empty proposal');
				this.stage = { phase: 'proposal', base: job.base, rewrite: { ...draft, id: this.version + 1, proposed } };
			}
			this.commit();
		} catch (error) {
			if (this.stage !== job) return;
			this.stage = job.phase === 'rewriting' ? job.base : { phase: 'ready' };
			this.commit(job.phase === 'checking-harper' ? 'Harper could not check the request. Try again.' :
				error instanceof QwenRewriteError ? error.message : 'Local Qwen could not finish the rewrite. Try again.');
		}
	}

	dispatch(message: unknown): CommandResult {
		if (!record(message) || typeof message.type !== 'string') return invalid;
		if (message.type === 'sync') return accepted;
		if (!index(message.version) || !index(message.revision)) return invalid;
		const { draft, stage } = this;
		// Text revision guards offsets. Version also guards approvals, history, proposals and job ownership.
		if (message.version !== this.version || message.revision !== draft.revision) {
			return { status: 'stale', notice: 'The review changed. Use the current version.' };
		}
		if (message.type === 'open-branch' || message.type === 'discard-branch') {
			if (!index(message.id)) return invalid;
			const branch = this.branches.get(message.id);
			if (!branch) return blocked;
			if (message.type === 'open-branch') return this.openBranch(message.id, branch);
			this.branches.delete(message.id);
			this.traceIds.delete(message.id);
			return this.commit(this.notice);
		}
		if (message.type === 'open-copy') {
			if (typeof message.text !== 'string' || typeof message.base !== 'string' ||
				typeof message.key !== 'string' || !message.key.length || message.key.length > 64) return invalid;
			if (this.activeCopyKey === message.key) return accepted;
			for (const [id, branch] of this.branches) {
				if (branch.copyKey === message.key) return this.openBranch(id, branch);
			}
			const copy = new RequestReview('');
			copy.edit(message.base);
			copy.edit(message.text);
			return this.openBranch(++this.nextBranch, { timeline: copy.timeline(), stage: { phase: 'ready' }, title: message.text, copyKey: message.key });
		}
		if (this.batch && !['edit', 'undo', 'redo', 'drop-action', 'restore', 'revoke', 'validate', 'next', 'choose', 'replacement-clipped', 'retry-text-review',
			'rewrite-reviewed', 'cancel', 'confirm-rewrite', 'keep-draft', 'check-mapping', 'back-from-mapping'].includes(message.type)) return blocked;
		switch (message.type) {
			case 'check-mapping': {
				if (!index(message.proposalId) || typeof message.wording !== 'string' || !message.wording.trim()) return invalid;
				if (stage.phase !== 'proposal' || stage.rewrite.id !== message.proposalId || this.mapping?.result.status === 'checking') return blocked;
				this.clearMapping();
				const proposal = { ...stage.rewrite, checkedWording: message.wording };
				this.stage = { ...stage, rewrite: proposal };
				const check: MappingCheck = {id: stepId(), proposal, controller: new AbortController(), result: {status: 'checking'}};
				this.mapping = check;
				this.commit();
				if (this.mapping === check) void this.runMapping(check, message.wording);
				return accepted;
			}
			case 'back-from-mapping':
				if (stage.phase !== 'proposal' || stage.rewrite.id !== message.proposalId || !this.mapping) return blocked;
				this.clearMapping();
				return this.commit();
			case 'start-review':
				if (this.batch || !this.canNext()) return blocked;
				this.input = draft.text;
				return this.checkText();
			case 'rewrite-reviewed': {
				if (!this.batch || !this.canNext() || stage.phase !== 'ready') return blocked;
				const { text } = projectText(draft.text, this.batch.issues);
				return this.startEffect({ phase: 'rewriting', controller: new AbortController(), base: stage }, { text, revision: draft.revision });
			}
			case 'next':
				if (!this.canNext()) return blocked;
				return this.batch ? this.finishText() : this.checkText();
			case 'retry-text-review':
				if (this.entryStatus === 'failed') return this.checkText('entry');
				return this.batch?.status === 'failed' ? this.checkText() : blocked;
			case 'replacement-clipped':
				if (!index(message.start) || !index(message.end)) return invalid;
				if (this.stage.phase !== 'ready' || this.batch?.status !== 'ready' ||
					!this.batch.issues.some(issue => issue.start === message.start && issue.end === message.end)) return blocked;
				this.noteReplacement('multiple-words', message.start, message.end);
				return accepted;
			case 'choose': {
				if (!index(message.start) || !index(message.end) || typeof message.replacement !== 'string' ||
					(message.custom !== undefined && typeof message.custom !== 'boolean')) return invalid;
				if (this.batch?.status !== 'ready') return blocked;
				const issue = this.batch.issues.find(item => item.start === message.start && item.end === message.end);
				if (!issue) return blocked;
				const original = draft.text.slice(issue.start, issue.end);
				const replacement = message.custom ? this.parseReplacement(message.replacement, issue.start, issue.end) : message.replacement;
				if (replacement === undefined || (!message.custom && !issue.candidates.includes(replacement)) || replacement === original) return blocked;
				if (replacementCaseMismatch(original, replacement)) this.noteReplacement('casing-mismatch', issue.start, issue.end);
				if (issue.replacement === replacement) return accepted;
				if (message.custom || issue.replacement === undefined) {
					this.replace(issue.start, issue.end, replacement, true);
					return this.draftChanged();
				}
				draft.choose({ start: issue.start, end: issue.end, replacement, custom: false });
				return this.checkText();
			}
			case 'edit': {
				if (typeof message.text !== 'string') return invalid;
				if (message.text === draft.text) return accepted;
				if (stage.phase === 'confirmed') {
					this.park();
					this.activeBranch = ++this.nextBranch;
					this.activeCopyKey = undefined;
				}
				draft.edit(message.text, [changedSpan(draft.text, message.text)]);
				return this.draftChanged();
			}
			case 'drop-action':
				if ((message.side !== 'undo' && message.side !== 'redo') || !index(message.index)) return invalid;
				if (!draft.discardAction(message.side, message.index)) return blocked;
				return message.side === 'redo' ? this.commit(this.notice) : this.draftChanged();
			case 'undo': case 'redo': case 'restore':
				return draft[message.type]() ? this.draftChanged() : blocked;
			case 'review':
				if (draft.state !== 'editor' || !draft.text.trim()) return blocked;
				draft.submit();
				return this.draftChanged();
			case 'correct': {
				if (!index(message.start) || typeof message.text !== 'string') return invalid;
				const flag = draft.flags.find(word => word.start === message.start);
				if (draft.state !== 'review' || !flag) return blocked;
				const replacement = this.parseReplacement(message.text, flag.start, flag.end);
				if (!replacement || flag.text === replacement) return blocked;
				if (replacementCaseMismatch(flag.text, replacement)) this.noteReplacement('casing-mismatch', flag.start, flag.end);
				this.replace(flag.start, flag.end, replacement);
				return this.draftChanged();
			}
			case 'keep':
				if (!index(message.start) || (message.scope !== 'occurrence' && message.scope !== 'term') ||
					(message.reason !== undefined && typeof message.reason !== 'string')) return invalid;
				return draft.keep(message.start, message.scope, draft.revision, message.reason) ? this.draftChanged() : blocked;
			case 'validate': {
				if (!index(message.start) || !index(message.end) || (message.scope !== 'occurrence' && message.scope !== 'term') ||
					(message.reason !== undefined && typeof message.reason !== 'string')) return invalid;
				if (this.batch && this.batch.status !== 'ready') return blocked;
				const issues = this.batch ? this.batch.issues : draft.state === 'review' ? draft.flags : stage.phase === 'harper-reviewed' ? stage.harper.groups :
					draft.state === 'editor' && this.lastPreview?.version === this.version ? this.lastPreview.groups : [];
				const issue = issues.find(item => item.start === message.start && item.end === message.end);
				if (!issue) return blocked;
				const text = draft.text.slice(issue.start, issue.end);
				if (message.scope === 'term' && !text.trim()) return blocked;
				const word = draft.flags.find(flag => flag.start === issue.start && flag.end === issue.end);
				draft.approve(word ?? { start: issue.start, end: issue.end, text }, message.scope, message.reason, true);
				if (this.batch) return this.checkText();
				if (stage.phase === 'harper-reviewed') this.stage = { ...stage, harper: this.checked(stage.harper) };
				return this.commit();
			}
			case 'revoke':
				if (!index(message.id)) return invalid;
				return draft.revoke(message.id) ? this.draftChanged() : blocked;
			case 'harper': case 'rewrite': {
				const handoff = draft.advance();
				if (!handoff || (stage.phase !== 'ready' && stage.phase !== 'harper-reviewed')) return blocked;
				if (message.type === 'harper' && stage.phase !== 'ready') return blocked;
				const job: ActiveJob = message.type === 'harper' ? { phase: 'checking-harper' } :
					{ phase: 'rewriting', controller: new AbortController(), base: stage };
				return this.startEffect(job, handoff);
			}
			case 'cancel':
				if (stage.phase !== 'rewriting' && stage.phase !== 'checking-harper') return blocked;
				this.cancel();
				return accepted;
			case 'apply-harper': {
				if (!index(message.finding) || !index(message.suggestion)) return invalid;
				if (stage.phase !== 'harper-reviewed') return blocked;
				const edit = stage.harper.findings[message.finding]?.suggestions[message.suggestion];
				if (!edit) return blocked;
				const original = draft.text.slice(edit.start, edit.end);
				if (original === edit.replacement || !isWordReplacement(original, edit.replacement)) return blocked;
				if (replacementCaseMismatch(original, edit.replacement)) this.noteReplacement('casing-mismatch', edit.start, edit.end);
				this.replace(edit.start, edit.end, edit.replacement);
				draft.submit();
				return this.draftChanged('Harper suggestion applied.');
			}
			case 'confirm-rewrite': case 'keep-draft': {
				if (!index(message.proposalId)) return invalid;
				if (stage.phase !== 'proposal' || stage.rewrite.id !== message.proposalId) return blocked;
				const wording = message.type === 'keep-draft' ? stage.rewrite.text : message.wording;
				if (typeof wording !== 'string' || !wording.trim()) return { status: 'invalid', notice: 'Enter wording before confirming.' };
				this.stage = { ...stage, phase: 'confirmed', rewrite: { ...stage.rewrite, confirmed: wording } };
				return this.commit('Wording confirmed.');
			}
			default: return invalid;
		}
	}

	private replace(start: number, end: number, text: string, checkRepetition = false) {
		const before = this.draft.text;
		const repeatedWords = checkRepetition ? repeatedReplacementWords(text).map(word => ({
			start: start + word.start, end: start + word.end,
		})) : [];
		this.draft.edit(before.slice(0, start) + text + before.slice(end),
			[{ rangeOffset: start, rangeLength: end - start, text }], repeatedWords);
	}

	private startEffect(job: ActiveJob, handoff: HarperHandoff): CommandResult {
		this.stage = job;
		this.commit();
		if (this.stage === job) void this.runEffect(job, handoff);
		return accepted;
	}
}
