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

export type ContextGap = { field: string; prompt?: string; reference: Reference; alternatives: string[]; choices?: string[] };

// Read explicitly declared open decisions in selected text. Identical concrete
// declarations corroborate each other. A topical word match is never a value.
export function attachedContextGaps(wording: string, sources: readonly ContextSource[]): ContextGap[] {
	const fields = new Map<string, {field: string; open?: Reference; prompt?: string; choices?: string[]; values: Set<string>}>();
	const documents = sources.flatMap(source => 'content' in source ? [{label:source.label, content:source.content}] : []);
	function declare(field: string, reference: Reference, prompt: string, choices?: string[]) {
		const key = field.toLowerCase(), group = fields.get(key) ?? {field, values:new Set<string>()};
		group.open ??= reference;
		group.prompt = prompt;
		group.choices = choices;
		fields.set(key, group);
	}
	function referenceFor(pattern: RegExp) {
		for (const doc of documents) {
			const line = doc.content.split(/\r?\n/u).find(line => pattern.test(line));
			if (line) return {label:doc.label, excerpt:line.trim()};
		}
		return undefined;
	}

	function read(content: string, label?: string) {
		for (const line of content.split(/\r?\n/u)) {
			const match = /^\s*(?:[-*]\s+)?([\p{L}][\p{L}\p{N} _/-]{1,79}):[ \t]+(\S.*?)\s*$/u.exec(line);
			if (!match) continue;
			const field = match[1].trim(), value = match[2];
			const key = field.toLowerCase();
			const group = fields.get(key) ?? {field, values: new Set<string>()};
			if (/^(?:TBD|unspecified|undecided|unknown|\?)[.]?$/iu.test(value)) {
				if (label && !group.open) group.open = {label, excerpt:line.trim()};
			} else group.values.add(value);
			fields.set(key, group);
		}
	}
	for (const doc of documents) read(doc.content, doc.label);
	// The ambiguity follows from two live connections or a replayable upstream
	// ID meeting a uniqueness constraint. A database keyword alone is insufficient.
	const fetching = /\b(?:fetch|read|retrieve|pull)\b[^.!?\n]*\bAPI\b/iu.test(wording);
	const writing = /\b(?:save|write|store|insert|load)\b[^.!?\n]*\bpostgres(?:ql)?\b/iu.test(wording);
	const endpoint = referenceFor(/\bGET\s+\//u);
	const table = referenceFor(/\bCREATE\s+TABLE\b/iu);
	if (fetching && writing && endpoint && table) {
		const statements = [wording, ...documents.map(doc => doc.content)].flatMap(content =>
			content.split(/(?:\r?\n|[.!]\s+)/u).map(s => s.trim().replace(/[.!]$/u, '')));
		const key = referenceFor(/(?:^\s*"?id"?\s+[^,\n]*\bprimary key\b|\bprimary key\s*\(\s*"?id"?\s*\))/iu);
		const replay = referenceFor(/\b(?:the )?same (?:[\w-]+ )?(?:ID|identifier) (?:may|can|will|sometimes) (?:appear again|recur|reappear)\b/iu);
		if (key && replay) {
			declare('Existing ID policy', replay, 'When an incoming ID already exists in PostgreSQL, what should the import do?');
			const policy = fields.get('existing id policy')!;
			for (const statement of statements) {
				if (/^upsert(?: (?:orders|records|rows) by ID)?$/iu.test(statement) ||
					/^update (?:the )?existing (?:row|record)s? by ID$/iu.test(statement)) policy.values.add('Update the existing row by id');
				if (/^skip duplicate (?:IDs?|rows?)$/iu.test(statement)) policy.values.add('Skip duplicate IDs');
				if (/^reject duplicate (?:IDs?|rows?)$/iu.test(statement)) policy.values.add('Reject duplicate IDs');
			}
		}
		const hasRetry = /\bretr(?:y|ies)\b/iu.test(wording) && /\bconnection\b/iu.test(wording);
		if (hasRetry) {
			declare('Connection retry scope', endpoint, 'Which connection should be retried if it fails: the API, PostgreSQL, or both?',
				['API connection only', 'PostgreSQL connection only', 'Both connections']);
			const scope = fields.get('connection retry scope')!;
			for (const statement of statements) {
				if (/^retry (?:only (?:the )?(?:API|HTTP) connection|(?:the )?(?:API|HTTP) connection only)$/iu.test(statement)) scope.values.add('API connection only');
				if (/^retry (?:only (?:the )?(?:database|Postgres(?:QL)?) connection|(?:the )?(?:database|Postgres(?:QL)?) connection only)$/iu.test(statement)) scope.values.add('PostgreSQL connection only');
				if (/^retry both connections$/iu.test(statement)) scope.values.add('Both connections');
			}
		}
	}
	read(wording);
	return [...fields.values()].flatMap(({field, open, prompt, choices, values}) => open && values.size !== 1
		? [{field, prompt, choices, reference:open, alternatives:[...values].sort()}] : []);
}

export function includeContextSources(prompt: string, sources: readonly ContextSource[]): string {
	const included = sources.flatMap(source => 'content' in source && source.content.trim()
		? [`[${contextCategories[source.category]}] ${source.label}\n${source.content}`]
		: []);
	return included.length ? `${prompt}\n\nRelevant Context\n\n${included.join('\n\n')}` : prompt;
}
