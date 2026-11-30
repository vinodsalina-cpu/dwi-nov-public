import { createEditRequest, createSourceSnapshot } from './edit-contract';
import { technicalLiteralRanges } from './harper-review';
import { quotationRanges } from './quotation-ranges';
import type { HarperHandoff } from './request-review';

/** Bind technical literals and complete quotations to the original source. */
export function createRewriteRequest(draft: HarperHandoff, sourceId: string, jobId: string) {
	const input = { id: sourceId, revision: draft.revision, text: draft.text };
	const source = createSourceSnapshot(input);
	const offsets = source.boundaries.map(boundary => boundary.offset);
	const ranges = [...technicalLiteralRanges(draft.text), ...quotationRanges(draft.text)]
		.sort((a, b) => a.start - b.start || a.end - b.end);
	const literals: {start: number; end: number}[] = [];
	for (const range of ranges) {
		const start = offsets.filter(offset => offset <= range.start).at(-1)!;
		const end = offsets.find(offset => offset >= range.end)!;
		const previous = literals.at(-1);
		if (previous && start < previous.end) previous.end = Math.max(previous.end, end);
		else literals.push({start, end});
	}
	const protectedLiterals = literals.map((range, index) => ({...range, id:`literal${index}`, kind:'literal' as const}));
	return createEditRequest(protectedLiterals.length ? createSourceSnapshot({...input, protectedLiterals}) : source, jobId);
}
