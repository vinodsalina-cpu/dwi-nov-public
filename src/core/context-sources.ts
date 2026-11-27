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

export function includeContextSources(prompt: string, sources: readonly ContextSource[]): string {
	const included = sources.flatMap(source => 'content' in source && source.content.trim()
		? [`[${contextCategories[source.category]}] ${source.label}\n${source.content}`]
		: []);
	return included.length ? `${prompt}\n\nRelevant Context\n\n${included.join('\n\n')}` : prompt;
}
