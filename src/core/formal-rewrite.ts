import { sourceRange, sourceRef, type EditPiece, type EditRequest, type EditSkillResult } from './edit-contract';
import { completeWithQwen, QwenRewriteError } from './qwen-rewrite';

const grammarEdit = [
	'Correct grammar, spelling, capitalization and punctuation in the supplied sentence.',
	'Split run-ons into short sentences. Preserve all requests and conditions, the original register, and the written form of numbers.',
	'Example: "make a backup and handle the error if writes fail, retry 2 times" becomes "Make a backup. If a write fails, handle the error and retry 2 times."',
	'Example: "run it if possible, make it easy to read, give all the steps" becomes "Run it if possible. Make it easy to read. Give all the steps."',
].join(' ');
const registerEdit = [
	'Use formal, direct wording for the supplied sentence. Remove greetings, pleasantries and first-person request framing.',
	'Begin requests with an imperative verb. Preserve whoever owns or performs an action and keep optional language optional.',
	'Example: "Hey, I need a report." becomes "Prepare a report."',
].join(' ');
const concisionEdit = [
	'Remove only wording that repeats an idea already expressed in the supplied sentence.',
	'Keep each distinct requirement and qualifier. Keep the existing words and order apart from deletions.',
	'If there is no repetition, copy the sentence unchanged.',
].join(' ');
const editLimits = 'Return JSON with the edited text field. Use only the supplied sentence. Preserve quantities and literal markers. Add no implementation details.';
const deduplicate = [
	'Review these edited sentences in their given order. Return pairs of IDs only for sentences with identical meaning.',
	'Each pair identifies a redundant sentence to remove and the earlier sentence whose meaning it repeats.',
	'Only remove a sentence if the prose will still read coherently and every condition, action, exception and qualifier remains.',
	'If none can be safely removed, return an empty duplicates array.',
].join(' ');
const string = {type: 'string'};
const integer = {type: 'integer'};
function object(properties: Record<string, object>) {
	return {type: 'object', properties, required: Object.keys(properties), additionalProperties: false};
}
const sentenceFormat = object({text: string});
const duplicatesFormat = object({duplicates: {type: 'array', items: object({remove: integer, keep: integer})}});
const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (reason: string) => new QwenRewriteError(`Formal rewrite stopped. ${reason} Review the wording and try again.`);

function protect({source}: EditRequest) {
	const offsets = new Map(source.boundaries.map(b => [b.id, b.offset]));
	let prefix = 'DWI_LITERAL_';
	while (source.text.includes(prefix)) prefix = '_' + prefix;
	const markerPattern = new RegExp(prefix + '[0-9]+_END', 'g');
	const markers = new Map<string, typeof source.protectedLiterals[number]>();
	let masked = '', cursor = 0;
	for (const literal of [...source.protectedLiterals].sort((a, b) => offsets.get(a.range.start)! - offsets.get(b.range.start)!)) {
		const marker = prefix + markers.size + '_END';
		markers.set(marker, literal);
		masked += source.text.slice(cursor, offsets.get(literal.range.start)) + marker;
		cursor = offsets.get(literal.range.end)!;
	}
	masked += source.text.slice(cursor);
	function pieces(candidate: string) {
		const content: EditPiece[] = [];
		const found = new Set<string>();
		let from = 0;
		for (const match of candidate.matchAll(markerPattern)) {
			const marker = match[0], literal = markers.get(marker);
			if (!literal || found.has(marker)) throw invalid('A protected literal changed.');
			found.add(marker);
			if (match.index! > from) content.push({kind: 'text', text: candidate.slice(from, match.index)});
			content.push({kind: 'copy', range: literal.range});
			from = match.index! + marker.length;
		}
		if (found.size !== markers.size) throw invalid('A protected literal is missing.');
		if (from < candidate.length) content.push({kind: 'text', text: candidate.slice(from)});
		return content;
	}
	return {masked, pieces, markersIn: (text: string) => (text.match(markerPattern) ?? []).sort().join('|')};
}

const segmenter = new Intl.Segmenter('en', {granularity: 'sentence'});
type Sentence = { text: string; start: number; end: number };
function sentences(text: string): Sentence[] {
	const units: Sentence[] = [];
	// Split at lines for lists and then at sentence boundaries within each line.
	for (const line of text.matchAll(/[^\r\n]+/gu)) {
		for (const {segment, index} of segmenter.segment(line[0])) {
			let offset = line.index + index;
			for (const part of segment.split(/((?<=[.!?])(?<!\b(?:e\.g|i\.e|etc|vs|mr|ms|dr|no)\.)\s+(?=\p{Ll}))/u)) {
				const trimmed = part.trim();
				if (trimmed) {
					const start = offset + part.indexOf(trimmed);
					units.push({text: trimmed, start, end: start + trimmed.length});
				}
				offset += part.length;
			}
		}
	}
	return units;
}

function replaceSentences(source: string, units: Sentence[], replacements: readonly string[]) {
	let output = '', end = 0;
	for (const [index, unit] of units.entries()) {
		const replacement = replacements[index];
		if (replacement) output += (output ? source.slice(end, unit.start) : source.slice(0, units[0].start)) + replacement;
		end = unit.end;
	}
	return output + source.slice(end);
}

function quantityFacts(text: string) {
	const facts = new Set<string>();
	const numbers = /(?:(around|about|approximately|roughly|at least|at most|up to|more than|less than|over|under|nearly)\s+|(~)\s*)?\b(\d+(?:,\d{3})*(?:\.\d+)?)([kmb]\b|%)?/giu;
	for (const match of text.matchAll(numbers)) {
		const unit = match[4]?.toLowerCase();
		const scale = unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : unit === 'b' ? 1e9 : 1;
		const qualifier = (match[1] ?? match[2] ?? '').toLowerCase();
		const comparable = /^(around|about|approximately|roughly|~)$/.test(qualifier) ? 'approximate' : qualifier;
		facts.add([comparable, Number(match[3].replaceAll(',', '')) * scale, unit === '%' ? '%' : ''].join('/'));
	}
	// A second, contradictory retry count must also survive when the author spells it out.
	for (const match of text.matchAll(/\bretr(?:y|ies|ying)\s+(?:it\s+)?(once|twice)\b/giu)) facts.add('retry/' + match[1].toLowerCase());
	return [...facts].sort().join('|');
}

function duplicateWords(text: string) {
	// Model IDs are suggestions. Keep wording that introduces a scope, condition or other distinct words.
	return text.replace(/^[A-Z](?=[a-z])/u, initial => initial.toLowerCase())
		.replace(/[,.;]$/u, '').replace(/\b(?:a|an|the|please)\s+/gu, '').replace(/\s+/gu, ' ').trim();
}

const countWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const spelledCount = new RegExp('\\b(' + countWords.join('|') + ') times?\\b', 'giu');

function restoreCountNotation(source: string, edited: string) {
	const counts = new Set(Array.from(source.matchAll(/\b(0|[1-9]\d*) times?\b/giu), match => match[1]));
	return edited.replace(spelledCount, (phrase, word: string) => {
		const numeral = String(countWords.indexOf(word.toLowerCase()));
		return counts.has(numeral) ? numeral + phrase.slice(word.length) : phrase;
	});
}

// An unqualified prohibition on omissions repeats a request for a complete deliverable.
const repeatedCompleteness = /(\b(?:Provide|Give|Include|Deliver) (?:the )?(?:complete|full)(?:, [a-z-]+)? (?:code|implementation|instructions|document|report)) without (?:skipping|omitting) (?:anything|any (?:parts|steps|sections|details))(?=[.!?]|$)/giu;

const courtesyOnly = /^(?:hi|hey|hello|thanks|thanks in advance|thank you|many thanks)[.!?,]*$/iu;

const optional = /\b(?:(?:if|when|where) (?:it is )?(?:possible|feasible|practical)|if you can|prefer(?:s|red|ably)?|optional(?:ly)?)\b/iu;

function onlyRemovesWords(before: string, after: string) {
	const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
	const edited = words(after);
	let index = 0;
	for (const word of words(before)) if (word === edited[index]) index++;
	return index === edited.length;
}

export async function rewriteFormal(request: EditRequest, signal: AbortSignal,
	complete = completeWithQwen): Promise<EditSkillResult> {
	const {masked, pieces, markersIn} = protect(request);
	const envelope = {schemaVersion: 1 as const, jobId: request.jobId, source: sourceRef(request.source)};
	async function ask(instruction: string, input: unknown, format: object, last = false) {
		signal.throwIfAborted();
		const raw = await complete(JSON.stringify(input), instruction, signal, 'rewrite', format, last ? 0 : '30s');
		signal.throwIfAborted();
		let result: unknown;
		try { result = JSON.parse(raw); } catch { throw invalid('The model returned invalid JSON.'); }
		if (!isObject(result)) throw invalid('The model returned an invalid response.');
		return result;
	}
	let edited = masked;
	for (const instruction of [grammarEdit, registerEdit, concisionEdit]) {
		const units = sentences(edited);
		const variants: string[] = [];
		const edits = new Map<string, string>();
		for (const {text: source} of units) {
			if (courtesyOnly.test(source)) {
				variants.push(instruction === registerEdit ? '' : source);
				continue;
			}
			// Normalize a missing final period so repeats receive the same edit.
			const sentence = /[\p{L}\p{N}]$/u.test(source) ? source + '.' : source;
			let text = edits.get(sentence);
			if (text === undefined) {
				const reply = await ask(instruction + ' ' + editLimits, {sentence}, sentenceFormat);
				if (typeof reply.text !== 'string' || !reply.text.trim()) throw invalid('A sentence edit is missing.');
				text = restoreCountNotation(source, reply.text).trim();
				if (instruction === concisionEdit) text = text.replace(repeatedCompleteness, '$1');
				edits.set(sentence, text);
			}
			const safe = quantityFacts(source) === quantityFacts(text) && markersIn(source) === markersIn(text) &&
				optional.test(source) === optional.test(text) && !/[\r\n]/u.test(text) &&
				(instruction === grammarEdit || sentences(text).length === 1) &&
				(instruction !== concisionEdit || onlyRemovesWords(source, text));
			variants.push(safe ? text : source);
		}
		edited = replaceSentences(edited, units, variants);
	}
	const clauses = sentences(edited);
	let candidate = edited;
	if (clauses.length > 1) {
		const {duplicates} = await ask(deduplicate, {sentences: clauses.map(({text}, id) => ({id, text}))}, duplicatesFormat, true);
		if (!Array.isArray(duplicates)) throw invalid('The duplicate review is missing.');
		const removed = new Set<number>();
		const seen = new Map<string, number>();
		for (const [id, {text}] of clauses.entries()) {
			const key = text.replace(/\.$/u, '');
			if (!markersIn(text) && seen.has(key)) removed.add(id);
			else seen.set(key, id);
		}
		for (const pair of duplicates) {
			if (!isObject(pair) || typeof pair.remove !== 'number' || typeof pair.keep !== 'number' ||
				!clauses[pair.remove] || !clauses[pair.keep]) {
				throw invalid('A duplicate finding did not identify two source sentences.');
			}
			const first = Math.min(pair.remove, pair.keep), last = Math.max(pair.remove, pair.keep);
			if (first === last) continue;
			const discard = clauses[last].text, keep = clauses[first].text;
			if (!markersIn(discard) && duplicateWords(discard) === duplicateWords(keep) &&
				quantityFacts(discard) === quantityFacts(keep) && optional.test(discard) === optional.test(keep)) {
				removed.add(last);
			}
		}
		candidate = replaceSentences(edited, clauses, clauses.map(({text}, id) => removed.has(id) ? '' : text));
	}
	if (!candidate.trim() || candidate === masked) return {...envelope, kind: 'unchanged'};
	const content = pieces(candidate);
	if (quantityFacts(masked) !== quantityFacts(candidate)) throw invalid('A quantity or its qualifier was added, removed or changed.');
	const {equivalent} = await ask(
		'Compare the original and the copyedited text. Return equivalent=true only if all meaning, optional language, conditions, distinct actions, quantities and scope survive and no new information appears. Direct formal wording, removal of greetings and filler, sentence splits and removal of genuinely identical statements are allowed.',
		{original: masked, edited: candidate}, object({equivalent: {type: 'boolean'}}), true);
	if (equivalent !== true) throw invalid('The meaning-preservation check did not pass.');
	return {...envelope, kind: 'proposal', edits: [{id: 'formal', kind: 'replace',
		range: sourceRange(request.source, 0, request.source.text.length), content}]};
}
