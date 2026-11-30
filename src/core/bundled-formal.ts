import {applyEditResult, sourceRef, type EditRequest, type EditSkillResult, type SourceEdit} from './edit-contract';
import {createRewriteRequest} from './rewrite-request';
import type {ModernBertWorker} from './modernbert-rewrite';
import {kinds, type Probe, type Strategy} from './modernbert/formal-probes';
import {sentences, replaceSentences} from './formal-sentences';
import {copyeditSentence} from './formal-copyedit';
import {sameQuotedText} from './quotation-ranges';

const graphemes = new Intl.Segmenter('en', {granularity:'grapheme'});
type DiffPart = {value:string[]; added?:boolean; removed?:boolean};
const {diffArrays}: {diffArrays(a:string[], b:string[], options:{maxEditLength:number}):DiffPart[] | undefined} = require('diff');

// Bind the completed candidate back to the original edit contract. The host
// checks every edit against protected occurrences before offering the result.
function proposal(request: EditRequest, text: string): EditSkillResult {
	const {source} = request;
	const base = {schemaVersion:1 as const, jobId:request.jobId, source:sourceRef(source)};
	if (text === source.text) return {...base, kind:'unchanged'};
	const units = source.boundaries.slice(1).map((b, i) => source.text.slice(source.boundaries[i].offset, b.offset));
	const diff = diffArrays(units, Array.from(graphemes.segment(text), s => s.segment), {maxEditLength:units.length + text.length});
	if (!diff) return {...base, kind:'unsupported', reason:'coverage', message:'The edit cannot be aligned with the source.'};
	let start = 0, end = 0, inserted = '';
	const edits: SourceEdit[] = [];
	function flush() {
		const id = 'formal-' + edits.length;
		const at = source.boundaries[start].id;
		const range = {start:at, end:source.boundaries[end].id};
		const content = [{kind:'text' as const, text:inserted}];
		if (end > start) edits.push(inserted ? {id, kind:'replace', range, content} : {id, kind:'delete', range});
		else if (inserted) edits.push({id, kind:'insert', at, content});
		inserted = '';
	}
	for (const part of diff) {
		if (part.added) inserted += part.value.join('');
		else if (part.removed) end += part.value.length;
		else { flush(); end += part.value.length; start = end; }
	}
	flush();
	const candidate = {...base, kind:'proposal' as const, edits};
	const checked = applyEditResult(request, candidate);
	if (!checked.ok) return {...base, kind:'unsupported', reason:'coverage', message:checked.error.message};
	return candidate;
}

// Protect semantic operators and reject mid-word deletions, which can splice
// a valid word into nonsense even when the edit contract itself validates.
function usableNativeEdit(source: string, result: {text: string; changes: readonly {text: string; rangeOffset: number; rangeLength: number}[]}) {
	const operators = (text: string) => text.toLowerCase().match(
		/\b(?:do not|don't|dont|not|never|only|unless|before|after|until|if|possible|around|about|once|twice|\d+(?:[.,]\d+)*[km%]?)\b/gu) ?? [];
	if (operators(source).join('|') !== operators(result.text).join('|') || !sameQuotedText(source, result.text)) return false;
	return !result.changes.some(change => {
		if (change.text || !change.rangeLength) return false;
		const start = change.rangeOffset, end = start + change.rangeLength;
		const withinWord = (offset: number) => /[\p{L}\p{N}]$/u.test(source.slice(0, offset)) &&
			/^[\p{L}\p{N}]/u.test(source.slice(offset));
		return withinWord(start) || withinWord(end);
	});
}

export async function bundledFormal(worker: Pick<ModernBertWorker,'probe'|'rewrite'|'formalVerb'>, request: EditRequest,
	signal: AbortSignal, strategy: Strategy) {
	const original = request.source.text;
	const units = sentences(original);
	const rows = units.map(unit => unit.text);
	const findings = rows.map(() => new Set<Probe>());
	signal.throwIfAborted();
	if (!original.trim()) return {original, result:proposal(request, original), findings:[]};
	const passes = strategy === 'shared' ? [kinds] : kinds.map(kind => [kind]);
	for (const pass of passes) {
		const flags = await worker.probe(rows, pass, signal);
		if (!Array.isArray(flags)) {
			if (flags && typeof flags === 'object' && 'unsupported' in flags) {
				const result: EditSkillResult = {schemaVersion:1, jobId:request.jobId, source:sourceRef(request.source),
					kind:'unsupported', reason:'length', message:'Formal analysis exceeds the bundled model context.'};
				return {original, result, findings:[]};
			}
			throw new Error('Bundled formal analysis failed.');
		}
		if (flags.length !== rows.length * pass.length || flags.some(flag => typeof flag !== 'boolean'))
			throw new Error('Invalid bundled formal observations.');
		flags.forEach((flag, i) => { if (flag) findings[Math.floor(i / pass.length)].add(pass[i % pass.length]); });
	}

	async function edit(text: string, id: string, flags?: ReadonlySet<Probe>) {
		const input = createRewriteRequest({text, revision:request.source.revision}, request.source.id, request.jobId + '-' + id);
		const value = applyEditResult(input, await worker.rewrite(input, signal));
		if (!value.ok) throw new Error(value.error.message);
		if (value.value.kind === 'failed') throw new Error(value.value.message);
		if (value.value.kind === 'unsupported') return text;
		const variant = value.value.kind === 'proposal' && usableNativeEdit(text, value.value) ? value.value.text : text;
		// A meaning question can stay open while the style of the stated
		// requirements is edited. Step 3 assesses the resulting wording.
		if (!flags?.size) return variant;
		const copy = await copyeditSentence(variant, flags, rest => worker.formalVerb(rest, signal));
		return input.source.protectedLiterals.length && proposal(input, copy).kind === 'unsupported' ? text : copy;
	}

	const offsets = new Map(request.source.boundaries.map(b => [b.id, b.offset]));
	const literals = request.source.protectedLiterals.map(literal => ({
		start: offsets.get(literal.range.start)!, end: offsets.get(literal.range.end)!,
	}));
	const parts: string[] = [];
	for (const [i, row] of rows.entries()) {
		const unit = units[i];
		if (literals.some(l => l.start < unit.end && l.end > unit.start && (l.start < unit.start || l.end > unit.end))) {
			parts.push(row);
			continue;
		}
		const prior = units[i - 1];
		if (findings[i].has('repetition') && prior?.text === row &&
			/^[\p{L}][\p{L}\p{N} ,'-]*[.!?]$/u.test(row) &&
			!/[\r\n]/u.test(original.slice(prior.end, units[i].start))) {
			parts.push('');
		} else {
			parts.push(findings[i].size ? await edit(row, String(i), findings[i]) : row);
		}
	}
	const assembled = replaceSentences(original, units, parts);
	const completed = await edit(assembled, 'whole');
	signal.throwIfAborted();
	return {original, result:proposal(request, completed), findings:findings.map(row => [...row])};
}
