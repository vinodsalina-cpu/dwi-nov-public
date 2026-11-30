import type { Reference } from './step-three';

// Source categories from the earlier DWI Project Context app.
export const contextCategories = {
	rules: 'Rules',
	repository: 'Repository',
	documents: 'Documents',
	connectors: 'Connectors',
	mcp: 'MCP',
	'working-memory': 'Working Memory',
} as const;

type ContextCategory = keyof typeof contextCategories;
export type ContextSource = Readonly<{ id: string; label: string }> & (
	| Readonly<{ category: Exclude<ContextCategory, 'connectors' | 'mcp'>; content: string }>
	| Readonly<{ category: 'connectors' | 'mcp' }>
);

export const contextCharacterLimit = 20_000;

const commonTerms = new Set(['about', 'after', 'and', 'are', 'before', 'change', 'component', 'could',
	'file', 'for', 'from', 'have', 'into', 'make', 'not', 'please', 'should', 'specific', 'that', 'the',
	'then', 'there', 'thing', 'this', 'update', 'using', 'was', 'what', 'when', 'which', 'will', 'with',
	'would', 'your']);
const contextTerms = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) ?? [];

export function mergeContextSources(current: readonly ContextSource[], added: readonly ContextSource[]) {
	const next = current.filter(item => !added.some(source => source.category === item.category && source.id === item.id)).concat(added);
	if (next.some(item => 'content' in item && !item.content.trim())) throw new Error('The selected source has no text.');
	const size = next.reduce((total, item) => total + ('content' in item ? item.content.length : 0), 0);
	if (size > contextCharacterLimit) throw new Error('The draft already has too much context. Use a smaller excerpt or remove a source.');
	return next;
}

export function attachedContextReferences(wording: string, sources: readonly ContextSource[]): Reference[] {
	const terms = new Set(contextTerms(wording).filter(term => !commonTerms.has(term)));
	if (!terms.size) return [];
	const matches = (text: string) => contextTerms(text).some(term => terms.has(term));
	const references: Reference[] = [];
	for (const source of sources) {
		if (!('content' in source) || !source.content.trim()) continue;
		const lines = source.content.split(/\r?\n/u);
		const line = lines.findIndex(matches);
		if (line < 0 && !matches(source.label)) continue;
		const start = Math.max(0, line - 2);
		references.push({
			label: source.label,
			excerpt: lines.slice(start, Math.max(3, line + 3)).join('\n').trim().slice(0, 2_000),
		});
		if (references.length === 3) break;
	}
	return references;
}

export type SourceCitation = Reference & { sourceId: string };
type ContextValue = { value: string; sources: SourceCitation[] };
type ContextDecision = {
	field: string;
	prompt?: string;
	reference: Reference;
	candidates: ContextValue[];
	choices?: string[];
};
export type ContextGap = ContextDecision & { alternatives: string[] };
export type ActionOccurrence = { quote: string; start: number; end: number };
const destinationField = 'postgresql destination table';
const destinationAction = /\b(?:save|write|store|insert|load)\b[^.!?\n]*?\bpostgres(?:ql)?(?:\s+database)?\b/giu;
const retryAction = /\bretry\b(?:\s+(once|twice|\d+\s+times?)\b)?/giu;

export function contextAction(field: string, wording: string): {
	kind: 'target' | 'condition' | 'scope'; action: ActionOccurrence; quantity?: number;
} | undefined {
	const name = field.toLowerCase();
	const kind = name === destinationField ? 'target' : name === 'existing id policy' ? 'condition' :
		name === 'connection retry scope' ? 'scope' : undefined;
	if (!kind) return;
	const [match, another] = wording.matchAll(kind === 'scope' ? retryAction : destinationAction);
	if (!match || another) return;
	const quote = match[0], start = match.index;
	const count = match[1]?.toLowerCase();
	const quantity = count === 'once' ? 1 : count === 'twice' ? 2 : Number.parseInt(count ?? '', 10);
	return {kind, action: {quote, start, end: start + quote.length}, ...(Number.isSafeInteger(quantity) && {quantity})};
}

// A declaration resolves an open field. An incidental mention, including a SQL
// table declaration, cannot pick its value.
export function resolveAttachedContext(wording: string, sources: readonly ContextSource[]) {
	type Field = { field: string; open?: Reference; prompt?: string; choices?: string[]; values: Map<string, SourceCitation[]> };
	const fields = new Map<string, Field>();
	const documents = sources.filter(source => 'content' in source);
	function group(field: string) {
		const key = field.toLowerCase();
		const existing = fields.get(key);
		if (existing) return existing;
		const next: Field = {field, values: new Map()};
		fields.set(key, next);
		return next;
	}
	function recordValue(field: Field, value: string, citation?: SourceCitation) {
		const citations = field.values.get(value) ?? [];
		if (citation && !citations.some(item => item.sourceId === citation.sourceId && item.excerpt === citation.excerpt)) citations.push(citation);
		field.values.set(value, citations);
	}
	function declare(field: string, reference: Reference, prompt: string, choices?: string[]) {
		const item = group(field);
		item.open ??= reference;
		item.prompt = prompt;
		item.choices = choices;
		return item;
	}
	function referenceFor(pattern: RegExp) {
		for (const doc of documents) {
			const line = doc.content.split(/\r?\n/u).find(line => pattern.test(line));
			if (line) return {label:doc.label, excerpt:line.trim()};
		}
		return undefined;
	}

	function read(content: string, doc?: (typeof documents)[number]) {
		for (const line of content.split(/\r?\n/u)) {
			const match = /^\s*(?:[-*]\s+)?([\p{L}][\p{L}\p{N} _/-]{1,79}):[ \t]+(\S.*?)\s*$/u.exec(line);
			if (!match) continue;
			const field = group(match[1].trim()), value = match[2];
			if (/^(?:TBD|unspecified|undecided|unknown|\?)[.]?$/iu.test(value)) {
				if (doc && !field.open) field.open = {label:doc.label, excerpt:line.trim()};
			} else recordValue(field, value, doc && {sourceId:doc.id, label:doc.label, excerpt:line});
		}
	}
	for (const doc of documents) read(doc.content, doc);
	// These decisions follow from two live connections or a replayable upstream
	// ID meeting a uniqueness constraint.
	const fetching = /\b(?:fetch|read|retrieve|pull)\b[^.!?\n]*\bAPI\b/iu.test(wording);
	const writing = /\b(?:save|write|store|insert|load)\b[^.!?\n]*\bpostgres(?:ql)?\b/iu.test(wording);
	const endpoint = referenceFor(/\bGET\s+\//u);
	const table = referenceFor(/\bCREATE\s+TABLE\b/iu);
	if (fetching && writing && endpoint && table) {
		const statements = [{content:wording}, ...documents].flatMap(doc =>
			doc.content.split(/\r?\n/u).flatMap(line => line.split(/[.!]\s+/u).map(sentence => ({
				text: sentence.trim().replace(/[.!]$/u, ''),
				citation: 'id' in doc ? {sourceId:doc.id, label:doc.label, excerpt:line} : undefined,
			}))));
		const key = referenceFor(/(?:^\s*"?id"?\s+[^,\n]*\bprimary key\b|\bprimary key\s*\(\s*"?id"?\s*\))/iu);
		const replay = referenceFor(/\b(?:the )?same (?:[\w-]+ )?(?:ID|identifier) (?:may|can|will|sometimes) (?:appear again|recur|reappear)\b/iu);
		if (key && replay) {
			const policy = declare('Existing ID policy', replay, 'When an incoming ID already exists in PostgreSQL, what should the import do?');
			for (const {text, citation} of statements) {
				if (/^upsert(?: (?:orders|records|rows) by ID)?$/iu.test(text) ||
					/^update (?:the )?existing (?:row|record)s? by ID$/iu.test(text)) recordValue(policy, 'Update the existing row by id', citation);
				if (/^skip duplicate (?:IDs?|rows?)$/iu.test(text)) recordValue(policy, 'Skip duplicate IDs', citation);
				if (/^reject duplicate (?:IDs?|rows?)$/iu.test(text)) recordValue(policy, 'Reject duplicate IDs', citation);
			}
		}
		const hasRetry = /\bretr(?:y|ies)\b/iu.test(wording) && /\bconnection\b/iu.test(wording);
		if (hasRetry) {
			const scope = declare('Connection retry scope', endpoint, 'Which connection should be retried if it fails: the API, PostgreSQL, or both?',
				['API connection only', 'PostgreSQL connection only', 'Both connections']);
			for (const {text, citation} of statements) {
				if (/^retry (?:only (?:the )?(?:API|HTTP) connection|(?:the )?(?:API|HTTP) connection only)$/iu.test(text)) recordValue(scope, 'API connection only', citation);
				if (/^retry (?:only (?:the )?(?:database|Postgres(?:QL)?) connection|(?:the )?(?:database|Postgres(?:QL)?) connection only)$/iu.test(text)) recordValue(scope, 'PostgreSQL connection only', citation);
				if (/^retry both connections$/iu.test(text)) recordValue(scope, 'Both connections', citation);
			}
		}
	}
	read(wording);
	const gaps: ContextGap[] = [];
	const resolved: {field: string; candidate: ContextValue}[] = [];
	for (const {field, open, prompt, choices, values} of fields.values()) {
		if (!open && (field.toLowerCase() !== destinationField || !contextAction(field, wording))) continue;
		const candidates = [...values.keys()].sort().map(value => ({value,
			sources: values.get(value)!.sort((a, b) => a.sourceId.localeCompare(b.sourceId) || a.excerpt.localeCompare(b.excerpt)),
		}));
		if (candidates.length === 1) {
			resolved.push({field, candidate:candidates[0]});
		} else if (open || candidates.length) {
			const reference = candidates.length > 1 && candidates.some(candidate => candidate.sources.length) ? {
				label: open?.label ?? field,
				excerpt: candidates.flatMap(candidate => candidate.sources.map(source => `[${source.label}] ${source.excerpt}`)).join('\n'),
			} : open ?? {label:field, excerpt:candidates.map(candidate => candidate.value).join('\n')};
			gaps.push({field, prompt, choices, reference, candidates, alternatives:candidates.map(candidate => candidate.value)});
		}
	}
	return {gaps, resolved};
}

export function attachedContextGaps(wording: string, sources: readonly ContextSource[]): ContextGap[] {
	return resolveAttachedContext(wording, sources).gaps;
}

export function includeContextSources(prompt: string, sources: readonly ContextSource[]): string {
	const included = sources.flatMap(source => 'content' in source && source.content.trim()
		? [`[${contextCategories[source.category]}] ${source.label}\n${source.content}`]
		: []);
	return included.length ? `${prompt}\n\nRelevant Context\n\n${included.join('\n\n')}` : prompt;
}
