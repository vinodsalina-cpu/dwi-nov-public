// Prototype for a ready Step 3 mapping. An unanchored edit goes back to review.
const {isDeepStrictEqual} = require('node:util');

const fieldHeadings = {requirements: 'Requirements', objective: 'Objective'};

function foldRepeatedRequest(wording) {
  const [first, ...echoes] = wording.split(/\r?\n/);
  // Only fold unformatted, request-shaped prose when the following lines repeat
  // the entire first line sentence-for-sentence. Treat an explicit order as meaningful.
  if (!echoes.length || !/\b(?:I (?:need|want|would like)|please)\b/i.test(first) ||
      /[\x60~<>]|\b(?:then|again|repeat|twice|in order|before|after)\b/i.test(wording)) return wording;
  const clean = line => line.trim().replace(/\.$/, '');
  const sentences = first.split(/(?<=\.)[ \t]+/).map(clean);
  if (sentences.length !== echoes.length || sentences.some(line => !line)) return wording;
  return isDeepStrictEqual(sentences.sort(), echoes.map(clean).sort()) ? first : wording;
}

function render({wording, originalSections, userEdits}) {
  const newline = wording.includes('\r\n') ? '\r\n' : '\n';
  const lines = wording.split(/\r?\n/);
  for (const [field, replacement] of Object.entries(userEdits)) {
    const original = originalSections[field] ?? [];
    if (isDeepStrictEqual(replacement, original)) continue;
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

module.exports = {render};
