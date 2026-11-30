import {applyEditResult, sourceRef, type EditRequest, type EditSkillResult, type SourceEdit} from './edit-contract';
import {createRewriteRequest} from './rewrite-request';
import type {ModernBertWorker} from './modernbert-rewrite';
import {kinds, type Probe, type Strategy} from './modernbert/formal-probes';

const sentences = new Intl.Segmenter('en', {granularity:'sentence'});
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

export async function bundledFormal(worker: Pick<ModernBertWorker,'probe'|'rewrite'>, request: EditRequest,
	signal: AbortSignal, strategy: Strategy) {
	const original = request.source.text;
	const rows = Array.from(sentences.segment(original), s => s.segment);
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

	async function edit(text: string, id: string) {
		const input = createRewriteRequest({text, revision:request.source.revision}, request.source.id, request.jobId + '-' + id);
		const value = applyEditResult(input, await worker.rewrite(input, signal));
		if (!value.ok) throw new Error(value.error.message);
		if (value.value.kind === 'failed') throw new Error(value.value.message);
		return 'text' in value.value ? value.value.text : text;
	}

	const parts: string[] = [];
	for (const [i, row] of rows.entries()) {
		const core = row.trim();
		const prior = rows[i - 1];
		// Only collapse an adjacent verbatim repeat in plain single-line prose.
		if (findings[i].has('repetition') && prior?.trim() === core && /^[\p{L}][\p{L}\p{N} ,'-]*[.!?]$/u.test(core) &&
			!/[\r\n]/u.test(prior + row)) {
			parts[parts.length - 1] = parts.at(-1)!.trimEnd() + row.slice(row.trimEnd().length);
			continue;
		}
		if (!core || !findings[i].size) { parts.push(row); continue; }
		const variant = await edit(core, String(i));
		const offset = row.indexOf(core);
		parts.push(row.slice(0, offset) + variant + row.slice(offset + core.length));
	}
	const assembled = parts.join('');
	const completed = await edit(assembled, 'whole');
	signal.throwIfAborted();
	return {original, result:proposal(request, completed), findings:findings.map(row => [...row])};
}
