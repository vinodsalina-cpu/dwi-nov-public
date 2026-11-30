import type { Utf16Range } from './edit-contract';

const closingQuotes: Readonly<Record<string, string>> = {'"': '"', "'": "'", '“': '”', '‘': '’', '«': '»'};
const wordBefore = /[\p{L}\p{N}_]$/u;
const wordAfter = /^[\p{L}\p{N}_]/u;

/** Match complete prose quotations, including delimiters. Code has its own literal policy. */
export function quotationRanges(text: string): Utf16Range[] {
	const ranges: Utf16Range[] = [];
	let open: {start: number; mark: string; close: string} | undefined;
	for (const {0: mark, index} of text.matchAll(/```[\s\S]*?```|`[^`\r\n]*`|\\[\s\S]|['"“”‘’«»]/gu)) {
		if (mark.length !== 1) continue;
		const before = text.slice(Math.max(0, index - 2), index);
		const after = text.slice(index + 1, index + 3);
		const apostrophe = mark === "'" || mark === '’';
		if (open && mark === open.close && (!apostrophe || !wordAfter.test(after))) {
			ranges.push({start: open.start, end: index + mark.length});
			open = undefined;
			continue;
		}
		const close = closingQuotes[mark];
		const canOpen = close && after && (close !== mark || !wordBefore.test(before)) &&
			(mark !== "'" || !/^\s/u.test(after));
		if (canOpen && (!open || mark === open.mark)) open = {start:index, mark, close};
	}
	return ranges;
}

export function sameQuotedText(before: string, after: string): boolean {
	const quotes = (text: string) => quotationRanges(text).map(({start, end}) => text.slice(start, end));
	const original = quotes(before), edited = quotes(after);
	return original.length === edited.length && original.every((quote, index) => quote === edited[index]);
}
