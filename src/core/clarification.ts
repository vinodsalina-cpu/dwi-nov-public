import {render} from './final-prompt';
import type { PromptMapping, ReviewFields } from './prompt-mapping';
import { mappingSections } from './mapping-summary';

export type Clarification = {id: string; question: string; quotes: string[]; range?: {start: number; end: number}};
export type Answer = {questionId: string; text: string};
export type ClarifiedMapping = {frame: PromptMapping; parsed: PromptMapping; answers?: Answer[]};

export function clarificationQuestions({frame, parsed}: ClarifiedMapping): Clarification[] {
	const questions = parsed.graph?.questions ?? [];
	const result: Clarification[] = [];
	for (const text of new Set(frame.reviewFields?.unresolved ?? frame.unresolved)) {
		const matches = questions.filter(q => q.question === text);
		if (matches.length) result.push(...matches);
		else result.push({id: 'review:' + text, question: text, quotes: []});
	}
	return result;
}

export function reviewedSections(mapping: ClarifiedMapping, wording: string) {
	const sections = mappingSections(mapping.frame, mapping.parsed, wording);
	if (mapping.answers?.length) {
		sections.unresolved = [...new Set(clarificationQuestions(mapping)
			.filter(q => !mapping.answers!.some(a => a.questionId === q.id)).map(q => q.question))];
	}
	return sections;
}

export function promptPreview(mapping: ClarifiedMapping, wording: string) {
	const questions = clarificationQuestions(mapping);
	const answers = mapping.answers ?? [];
	const pending = questions.find(q => !answers.some(a => a.questionId === q.id));
	if (pending) return {questions, pending, text: undefined};

	const notes: string[] = [];
	const edits: {start: number; end: number; text: string}[] = [];
	for (const q of questions) {
		const answer = answers.find(a => a.questionId === q.id)!.text;
		const span = q.range;
		// A path can replace a complete target phrase directly. Keep free-form decisions,
		// overlapping evidence and non-target answers explicit alongside their source.
		if (span && q.question === 'Which file or component is the target?' &&
			/^(?:[\w.@-]+[/\\])+[\w.@-]+$/.test(answer) &&
			wording.slice(span.start, span.end) === q.quotes[0] &&
			!/[\p{L}\p{N}_]/u.test(wording[span.start - 1] ?? '') &&
			!/[\p{L}\p{N}_]/u.test(wording[span.end] ?? '')) {
			const article = /\bthe $/i.test(wording.slice(0, span.start)) ? 4 : 0;
			const start = span.start - article;
			if (!edits.some(e => start < e.end && e.start < span.end)) {
				edits.push({start, end: span.end, text: answer});
				continue;
			}
		}
		const quote = q.quotes.length ? ' (' + q.quotes.join(' … ') + ')' : '';
		notes.push(q.question + quote + '\n' + answer);
	}
	let text = wording;
	for (const edit of edits.sort((a, b) => b.start - a.start))
		text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
	return {questions, pending: undefined, ...withReviewedMapping(text, mapping.frame, mapping.parsed, wording, notes)};
}

export function withReviewedMapping(text: string, frame: PromptMapping, parsed: PromptMapping, wording = text, notes: string[] = []) {
  const original: ReviewFields = frame === parsed ? {} : mappingSections(parsed, parsed, wording);
  const changes: ReviewFields = {};
  const current = frame === parsed ? original : mappingSections(frame, parsed, wording);
  for (const field of Object.keys(current) as (keyof ReviewFields)[]) {
    const values = current[field] ?? [];
    const previous = original[field] ?? [];
    if (field === 'unresolved' || JSON.stringify(values) === JSON.stringify(previous)) continue;
    if ((field === 'requirements' || field === 'objective') && frame.reviewFields?.[field] &&
        previous.some(line => !values.includes(line))) {
      changes[field] = values;
      continue;
    }
    // Supplemental fields and explicitly added rows stay alongside their source.
    const additions = previous.every(line => values.includes(line)) ? values.filter(line => !previous.includes(line)) : values;
    if (additions.length) {
      const title = field.replace(/([A-Z])/g, ' $1').toLowerCase();
      notes.push(title[0].toUpperCase() + title.slice(1) + ': ' + additions.join('\n'));
    }
  }
  const result = render({wording: text, originalSections: original, userEdits: changes});
  if (result.status === 'review' && result.conflict) {
    const [first, second] = result.conflict;
    const [a, b] = second.heading === 'Requirements' ? [second, first] : [first, second];
    const quote = (text: string) => text ? '“' + text + '”' : 'to remove the text';
    const details = a.heading === b.heading
      ? `${a.heading} has two edits here: ${quote(a.excerpt)} and ${quote(b.excerpt)}.`
      : `${a.heading} says ${quote(a.excerpt)} and ${b.heading} says ${quote(b.excerpt)}.`;
    return {text: undefined, message: details + ' Use Back to revise to make the edits agree before copying.'};
  }
  if (result.status === 'review') return {text: undefined,
    message: `The edited ${result.field} could not be matched to the prompt. Use Back to revise and edit the wording directly.`};
  return {text: notes.length ? [result.prompt, ...notes].join('\n\n') : result.prompt};
}
