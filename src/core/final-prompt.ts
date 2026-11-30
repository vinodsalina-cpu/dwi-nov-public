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

// Step 3 stores edited rows without offsets. A single changed requirement can
// be anchored to a complete source sentence after collapsing a verified echo.
function replaceProseRequirement(wording: string, original: string[], replacement: string[]) {
  if (original.length !== replacement.length ||
      /^\s*(?:[-*+] |#{1,6} |>|\d+[.)] )/m.test(wording) || /[\x60~<>]/.test(wording)) return;
  const changed = original.flatMap((value, index) => value === replacement[index] ? [] : [index]);
  if (changed.length !== 1) return;
  const index = changed[0];
  const before = original[index];
  const after = replacement[index];
  if (!before.trim() || !after.trim() || /[\r\n]/.test(before + after) ||
      original.includes(after) || original.lastIndexOf(before) !== original.indexOf(before)) return;
  const source = foldRepeatedRequest(wording);
  const start = source.indexOf(before);
  if (start < 0 || source.indexOf(before, start + 1) !== -1) return;
  const end = start + before.length;
  const prefix = source.slice(0, start);
  const suffix = source.slice(end);
  // Do not substitute a fragment inside a larger instruction or quotation.
  if (prefix.trim() && !/(?:[.!?]\s+|\n[ \t\r]*\n[ \t]*)$/u.test(prefix)) return;
  if (suffix.trim() && !/^\s*\n[ \t\r]*\n/u.test(suffix) &&
      !(/[.!?]$/u.test(before) && /^\s/u.test(suffix) && /[.!?]$/u.test(after))) return;
  return prefix + after + suffix;
}

export function render({wording, originalSections, userEdits}: {wording: string; originalSections: ReviewFields; userEdits: ReviewFields}):
  {status: 'ready'; prompt: string} | {status: 'review'; field: keyof ReviewFields} {
  const newline = wording.includes('\r\n') ? '\r\n' : '\n';
  const lines = wording.split(/\r?\n/);
  const changes = (Object.keys(userEdits) as (keyof ReviewFields)[]).filter(key =>
    !isDeepStrictEqual(userEdits[key], originalSections[key] ?? []));
  if (!changes.length) return {status: 'ready', prompt: foldRepeatedRequest(wording)};
  for (const field of changes) {
    const replacement = userEdits[field]!;
    const original = originalSections[field] ?? [];
    const heading = fieldHeadings[field];
    if (!heading || /^(?:\s*\x60{3}|\s*~{3})/m.test(wording)) return {status: 'review', field};
    const starts = lines.flatMap((line, index) => line === heading + ':' ? [index] : []);
    if (!starts.length && field === 'requirements') {
      // Mixes of authored field changes require explicit anchors for each.
      const prompt = changes.length === 1 ? replaceProseRequirement(wording, original, replacement) : undefined;
      return prompt === undefined ? {status: 'review', field} : {status: 'ready', prompt};
    }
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
