import { asciiWords, detectMarkov, type MarkovOptions, type MarkovWord } from './markov';

type Approval = Readonly<{ id: number; word: MarkovWord; scope: 'term' | 'occurrence' }>;
export type TextChange = Readonly<{ rangeOffset: number; rangeLength: number; text: string }>;
export type ReviewState = 'editor' | 'check' | 'review' | 'ready';
export type HarperHandoff = Readonly<{ revision: number; text: string }>;

export class RequestReview {
	private currentState: ReviewState = 'editor';
	private currentRevision = 0;
	private currentText: string;
	private unresolved: readonly MarkovWord[] = [];
	private kept: readonly Approval[] = [];
	private nextApprovalId = 0;
	private checkedRevision = -1;

	constructor(text: string, private readonly options: MarkovOptions = {}) {
		this.currentText = text;
	}

	get state() { return this.currentState; }
	get revision() { return this.currentRevision; }
	get text() { return this.currentText; }
	get flags() { return this.unresolved; }
	get approvals() { return this.kept; }

	submit(): void {
		this.currentState = 'check';
		const terms = new Set(this.kept.filter(item => item.scope === 'term').map(item => item.word.text));
		const occurrences = new Set(this.kept.filter(item => item.scope === 'occurrence').map(item => item.word.start));
		const flags = new Map<number, MarkovWord>();
		for (const finding of detectMarkov(this.text, this.options)) {
			for (const word of finding.suspiciousWords) {
				if (!terms.has(word.text) && !occurrences.has(word.start)) flags.set(word.start, word);
			}
		}
		this.unresolved = [...flags.values()].sort((a, b) => a.start - b.start);
		this.checkedRevision = this.revision;
		this.currentState = !this.text.trim() ? 'editor' : this.flags.length ? 'review' : 'ready';
	}

	edit(text: string, changes: readonly TextChange[] = []): void {
		if (text === this.text) return;
		const recheck = this.state === 'review';
		const edits = [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset);
		const tokens = asciiWords(text);
		const terms = new Set(tokens.map(word => word.text));
		const at = new Map(tokens.map(word => [word.start, word]));
		const replay = edits.reduce((before, edit) =>
			before.slice(0, edit.rangeOffset) + edit.text + before.slice(edit.rangeOffset + edit.rangeLength),
		this.text);
		this.kept = this.kept.flatMap(approval => {
			if (approval.scope === 'term') return terms.has(approval.word.text) ? [approval] : [];
			if (replay !== text) return [];
			let { start, end } = approval.word;
			for (const { rangeOffset, rangeLength, text: replacement } of edits) {
				if (rangeOffset >= end) continue;
				if (rangeOffset + rangeLength > start) return [];
				const delta = replacement.length - rangeLength;
				start += delta;
				end += delta;
			}
			return at.get(start)?.text === approval.word.text
				? [{ ...approval, word: { ...approval.word, start, end } }]
				: [];
		});
		this.currentText = text;
		this.currentRevision++;
		this.unresolved = [];
		if (recheck) this.submit();
		else this.currentState = 'editor';
	}

	keep(start: number, scope: Approval['scope'], revision: number): boolean {
		const word = this.flags.find(flag => flag.start === start);
		if (this.state !== 'review' || revision !== this.revision || !word) return false;
		this.kept = [...this.kept, { id: this.nextApprovalId++, scope, word }];
		this.submit();
		return true;
	}

	revoke(id: number): boolean {
		if (!this.kept.some(approval => approval.id === id)) return false;
		this.kept = this.kept.filter(approval => approval.id !== id);
		this.submit();
		return true;
	}

	advance(): HarperHandoff | undefined {
		if (this.state === 'ready' && this.checkedRevision === this.revision) {
			return { revision: this.revision, text: this.text };
		}
		return undefined;
	}
}
