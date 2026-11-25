import { createEditRequest, createSourceSnapshot, sourceRange, sourceRef,
	type EditRequest, type EditSkillResult, type ObligationFrame, type SourceSnapshot } from '../../core/edit-contract';

/** These are authored contract examples, not measured model outputs or a held-out evaluation set. */
export type ContractExample = Readonly<{
	id: string; purpose: string; request: EditRequest; result: EditSkillResult; expectedText?: string;
}>;
function occurrence(text: string, quote: string, nth = 0) {
	let start = -1;
	for (let index = 0; index <= nth; index++) {
		start = text.indexOf(quote, start + 1);
		if (start < 0) throw new Error(`Missing example occurrence: ${quote}`);
	}
	return { start, end: start + quote.length };
}
function quoted(source: SourceSnapshot, quote: string, nth = 0) {
	const { start, end } = occurrence(source.text, quote, nth);
	return sourceRange(source, start, end);
}
function setup(id: string, text: string, literals: readonly string[] = []) {
	const counts = new Map<string, number>();
	const source = createSourceSnapshot({ id, revision: 0, text,
		protectedLiterals: literals.map((literal, index) => {
			const nth = counts.get(literal) ?? 0;
			counts.set(literal, nth + 1);
			return { id: `literal-${index}`, kind: 'literal', ...occurrence(text, literal, nth) };
		}) });
	const request = createEditRequest(source, `example-${id}`);
	return { source, request, envelope: { schemaVersion: 1 as const, jobId: request.jobId, source: sourceRef(source) } };
}

const permission = setup('permission', 'Please   inspect src/parser.ts.\r\nDo not modify it until I approve.', ['src/parser.ts']);
const permissionFrame: ObligationFrame = {
	source: sourceRef(permission.source),
	nodes: [
		{ id: 'inspect', role: 'action', modality: 'required', evidence: [quoted(permission.source, 'inspect')] },
		{ id: 'parser', role: 'target', evidence: [quoted(permission.source, 'src/parser.ts')] },
		{ id: 'modify', role: 'action', modality: 'prohibited', evidence: [quoted(permission.source, 'Do not modify')] },
		{ id: 'it', role: 'target', evidence: [quoted(permission.source, 'it')] },
		{ id: 'approval', role: 'condition', evidence: [quoted(permission.source, 'until I approve')] },
	],
	relations: [
		{ id: 'inspect-target', kind: 'target', from: 'inspect', to: 'parser' },
		{ id: 'modify-target', kind: 'target', from: 'modify', to: 'it' },
		{ id: 'reference', kind: 'reference', from: 'it', to: 'parser' },
		{ id: 'approval-condition', kind: 'condition', from: 'modify', to: 'approval' },
	], unresolved: [],
};
const repeated = setup('repeated', 'Check foo.ts, then chek foo.ts.', ['foo.ts', 'foo.ts']);
const multiple = setup('multiple-words', 'Please inspect parser.ts.', ['parser.ts']);
const copy = setup('source-copy', 'Please check src/parser.ts carefully.', ['src/parser.ts']);
const keep = setup('keep', 'Review parser.ts; do not modify it.', ['parser.ts']);
const context = setup('clarify', 'Change it after approval.');
const unicode = setup('unicode', '😀 Check cafe\u0301.ts.\r\nKeep `x = 1` unchanged.', ['cafe\u0301.ts', '`x = 1`']);

export const editContractExamples: readonly ContractExample[] = [
	{
		id: 'permission', purpose: 'Remove redundant wording while retaining a prohibition, its target, approval condition and CRLF.',
		request: permission.request, expectedText: 'inspect src/parser.ts.\r\nDo not modify it until I approve.',
		result: { ...permission.envelope, kind: 'proposal', obligations: permissionFrame,
			edits: [{ id: 'remove-preface', kind: 'delete', range: quoted(permission.source, 'Please   ') }] },
	},
	{
		id: 'repeated', purpose: 'Repeated literals have distinct source occurrences; repair only the second action.',
		request: repeated.request, expectedText: 'Check foo.ts, then check foo.ts.',
		result: { ...repeated.envelope, kind: 'proposal', edits: [
			{ id: 'typo', kind: 'replace', range: quoted(repeated.source, 'chek'), content: [{ kind: 'text', text: 'check' }] },
		] },
	},
	{
		id: 'multiple-words', purpose: 'A rewrite may insert multiple words without changing the one-word correction control.',
		request: multiple.request, expectedText: 'Please look at parser.ts.',
		result: { ...multiple.envelope, kind: 'proposal', edits: [
			{ id: 'wording', kind: 'replace', range: quoted(multiple.source, 'inspect'), content: [{ kind: 'text', text: 'look at' }] },
		] },
	},
	{
		id: 'source-copy', purpose: 'A larger replacement carries the exact protected occurrence through a copy piece.',
		request: copy.request, expectedText: 'Inspect src/parser.ts carefully.',
		result: { ...copy.envelope, kind: 'proposal', edits: [
			{ id: 'concise', kind: 'replace', range: quoted(copy.source, 'Please check src/parser.ts'),
				content: [{ kind: 'text', text: 'Inspect ' }, { kind: 'copy', range: quoted(copy.source, 'src/parser.ts') }] },
		] },
	},
	{
		id: 'keep', purpose: 'Intentional KEEP is a successful exact-source result, not a failed proposal.',
		request: keep.request, expectedText: keep.source.text, result: { ...keep.envelope, kind: 'unchanged' },
	},
	{
		id: 'clarify', purpose: 'An unresolved target produces a source-backed question without inventing a replacement.',
		request: context.request, result: { ...context.envelope, kind: 'needs-context', questions: [
			{ id: 'target', question: 'Which file or component does “it” refer to?', evidence: [quoted(context.source, 'it')] },
		] },
	},
	{
		id: 'unicode', purpose: 'Preserve surrogate pairs, combining marks, code and CRLF exactly.',
		request: unicode.request, expectedText: '😀 Inspect cafe\u0301.ts.\r\nKeep `x = 1` unchanged.',
		result: { ...unicode.envelope, kind: 'proposal', edits: [
			{ id: 'verb', kind: 'replace', range: quoted(unicode.source, 'Check'), content: [{ kind: 'text', text: 'Inspect' }] },
		] },
	},
];
