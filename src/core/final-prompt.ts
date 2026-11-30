import {isDeepStrictEqual} from 'node:util';
import type {ReviewFields} from './prompt-mapping';

const fieldHeadings: Partial<Record<keyof ReviewFields, string>> = {requirements: 'Requirements', objective: 'Objective'};

function foldRepeatedRequest(wording: string) {
  const [first, ...echoes] = wording.split(/\r?\n/);
  // Only fold unformatted, request-shaped prose when the following lines repeat
  // the entire first line sentence-for-sentence. Treat an explicit order as meaningful.
  if (!echoes.length || !/\b(?:I (?:need|want|would like)|please)\b/i.test(first) ||
      /[\x60~<>]|\b(?:then|again|repeat|twice|in order|before|after)\b/i.test(wording)) return wording;
  const clean = (line: string) => line.trim().replace(/\.$/, '');
  const sentences = first.split(/(?<=\.)[ \t]+/).map(clean);
  if (sentences.length !== echoes.length || sentences.some(line => !line)) return wording;
  return isDeepStrictEqual(sentences.sort(), echoes.map(clean).sort()) ? first : wording;
}

type SourceEdit = {start: number; end: number; text: string};
type ReviewedEdit = SourceEdit & {heading: string; field: keyof ReviewFields; row: number; original: string; rowStart: number; rowEdits: SourceEdit[]};
type ConflictSide = {heading: string; excerpt: string; source: string; update: {field: keyof ReviewFields; row: number; value: string}};
type RenderResult = {status: 'ready'; prompt: string} |
  {status: 'review'; field: keyof ReviewFields; conflicts?: [ConflictSide, ConflictSide][]};

function overlaps(a: SourceEdit, b: SourceEdit) {
  return a.start === b.start || (a.start < b.end && b.start < a.end);
}

function applyEdits(source: string, edits: SourceEdit[], offset = 0) {
  let result = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start - offset) + edit.text + result.slice(edit.end - offset);
  }
  return result;
}

function describeOverlap(source: string, first: ReviewedEdit, second: ReviewedEdit): [ConflictSide, ConflictSide] {
  // Quote both alternatives over the same source span. Include the preceding word
  // and finish the last word so character-level patches read as “retry once”.
  const start = Math.min(first.start, second.start), end = Math.max(first.end, second.end);
  const prefix = source.slice(0, start).match(/[\p{L}\p{N}_-]+[ \t]*$/u)?.[0] ?? '';
  const tail = source.slice(end);
  const suffix = (/^\d/u.test(source.slice(start, end))
    ? tail.match(/^[\p{L}\p{N}_-]*(?:[ \t]+[\p{L}\p{M}]+)?/u)
    : tail.match(/^[\p{L}\p{N}_-]+/u))?.[0] ?? '';
  const side = (edit: ReviewedEdit, other: ReviewedEdit): ConflictSide => {
    const from = edit.start - other.rowStart, to = edit.end - other.rowStart;
    // Synchronize the other row when it contains the chosen edit. For a crossing
    // range, withdraw its conflicting change and let the winner edit its own row.
    const remaining = other.rowEdits.filter(piece => !overlaps(piece, edit));
    if (from >= 0 && to <= other.original.length) remaining.push(edit);
    const value = applyEdits(other.original, remaining, other.rowStart);
    return {heading: edit.field === other.field ? `${edit.heading} row ${edit.row + 1}` : edit.heading,
      source: (prefix + source.slice(start, end) + suffix).trim(),
      excerpt: (prefix + source.slice(start, edit.start) + edit.text + source.slice(edit.end, end) + suffix).trim(),
      update: {field: other.field, row: other.row, value: value.trim() ? value : other.original}};
  };
  return [side(first, second), side(second, first)];
}

// Match the whole reviewed row before aligning individual changes inside it.
function locateRow(source: string, before: string, after: string, folded: boolean) {
  if (!before.trim() || !after.trim()) return;
  // A trailing echo can have a full stop that its first occurrence at EOF omitted.
  if (folded && before.endsWith('.') && source.endsWith(before.slice(0, -1)) && !source.includes(before)) {
    before = before.slice(0, -1);
    if (after.endsWith('.')) after = after.slice(0, -1);
  }
  const start = source.indexOf(before);
  if (!before || start < 0 || source.indexOf(before, start + 1) !== -1) return;
  const prefix = source.slice(0, start);
  const suffix = source.slice(start + before.length);
  if (prefix.trim() && !/(?:[.!?]\s+|\n[ \t\r]*\n[ \t]*)$/u.test(prefix)) return;
  if (suffix.trim() && !/^\s*\n[ \t\r]*\n/u.test(suffix) &&
      !(/[.!?]$/u.test(before) && /^\s/u.test(suffix) && /[.!?]$/u.test(after))) return;

  return {start, before, after};
}

function narrowEdit(start: number, before: string, after: string): SourceEdit {
  let left = 0, right = 0;
  const limit = Math.min(before.length, after.length);
  while (left < limit && before[left] === after[left]) left++;
  while (right < limit - left && before[before.length - 1 - right] === after[after.length - 1 - right]) right++;
  return {start: start + left, end: start + before.length - right, text: after.slice(left, after.length - right)};
}

type DiffPart = {value: string[]; added?: boolean; removed?: boolean};
const {diffArrays}: {diffArrays(a: string[], b: string[], options: {maxEditLength: number}): DiffPart[] | undefined} = require('diff');

function rowChanges(start: number, before: string, after: string) {
  // Keep whitespace attached to words. A shared space alone cannot anchor two separate choices.
  const words = (line: string) => line.match(/\s*\S+|\s+$/gu) ?? [];
  const parts = diffArrays(words(before), words(after), {maxEditLength: 256});
  if (!parts) return [narrowEdit(start, before, after)];
  let offset = start, removed = '', added = '';
  const edits: SourceEdit[] = [];
  function flush() {
    if (added || removed) edits.push(narrowEdit(offset, removed, added));
    offset += removed.length;
    removed = added = '';
  }
  for (const part of parts) {
    const text = part.value.join('');
    if (part.removed) removed += text;
    else if (part.added) added += text;
    else { flush(); offset += text.length; }
  }
  flush();
  return edits;
}

function renderProse(wording: string, original: ReviewFields, reviewed: ReviewFields, fields: (keyof ReviewFields)[]): RenderResult {
  const source = foldRepeatedRequest(wording);
  const edits: ReviewedEdit[] = [];
  const conflicts: [ReviewedEdit, ReviewedEdit][] = [];
  for (const field of fields) {
    const review = {status: 'review' as const, field};
    const heading = fieldHeadings[field];
    if (!heading || /^\s*(?:[-*+] |#{1,6} |>|\d+[.)] )/m.test(wording) || /[\x60~<>]/.test(wording)) return review;
    // The mappings editor displays multiline values as individual textarea rows.
    const rows = (values: string[] = []) => values.flatMap(value => value.split(/\r?\n/));
    const before = rows(original[field]), after = rows(reviewed[field]);
    if (before.length !== after.length) return review;
    for (const [i, row] of before.entries()) {
      if (row === after[i]) continue;
      const anchor = locateRow(source, row, after[i], source !== wording);
      if (!anchor || before.includes(after[i]) || before.indexOf(row) !== before.lastIndexOf(row)) return review;
      const rowEdits = rowChanges(anchor.start, anchor.before, anchor.after);
      for (const edit of rowEdits) {
        const candidate = {...edit, heading, field, row: i, original: row, rowStart: anchor.start, rowEdits};
        const overlap = edits.find(other => overlaps(edit, other));
        if (!overlap) edits.push(candidate);
        else if (edit.start !== overlap.start || edit.end !== overlap.end || edit.text !== overlap.text) {
          conflicts.push([overlap, candidate]);
        }
      }
    }
  }
  if (conflicts.length) {
    conflicts.sort(([a], [b]) => a.start - b.start);
    return {status: 'review', field: conflicts[0][1].field,
      conflicts: conflicts.map(([a, b]) => describeOverlap(source, a, b))};
  }
  return {status: 'ready', prompt: applyEdits(source, edits)};
}

export function render({wording, originalSections, userEdits}: {wording: string; originalSections: ReviewFields; userEdits: ReviewFields}): RenderResult {
  const newline = wording.includes('\r\n') ? '\r\n' : '\n';
  const lines = wording.split(/\r?\n/);
  const changes = (Object.keys(userEdits) as (keyof ReviewFields)[]).filter(key =>
    !isDeepStrictEqual(userEdits[key], originalSections[key] ?? []));
  if (!changes.length) return {status: 'ready', prompt: foldRepeatedRequest(wording)};
  if (changes.every(field => !lines.includes(fieldHeadings[field] + ':'))) return renderProse(wording, originalSections, userEdits, changes);
  for (const field of changes) {
    const replacement = userEdits[field]!;
    const original = originalSections[field] ?? [];
    const heading = fieldHeadings[field];
    if (!heading || /^(?:\s*\x60{3}|\s*~{3})/m.test(wording)) return {status: 'review', field};
    const starts = lines.flatMap((line, index) => line === heading + ':' ? [index] : []);
    if (starts.length !== 1 || replacement.some(line => /[\r\n]/.test(line))) return {status: 'review', field};
    const start = starts[0] + 1;
    let end = start;
    while (end < lines.length && lines[end].startsWith('- ')) end++;
    const sourceItems = lines.slice(start, end).map(line => line.slice(2));
    const outside = [...lines.slice(0, start - 1), ...lines.slice(end)].join(newline);
    if (!isDeepStrictEqual(sourceItems, original) ||
        original.some(line => !replacement.includes(line) && outside.includes(line))) return {status: 'review', field};
    if (replacement.length) lines.splice(start, end - start, ...replacement.map(line => '- ' + line));
    else lines.splice(start - 1, end - start + 1);
  }
  return {status: 'ready', prompt: foldRepeatedRequest(lines.join(newline))};
}
