// Authored supervised seeds, not model-generated evidence or a release-quality evaluation corpus.
const fs = require('node:fs');
const path = require('node:path');
const { createSourceSnapshot, createEditRequest, sourceRef, sourceRange, applyEditResult } = require('../../out/core/edit-contract');

function occurrence(text, quote, nth = 0) {
  let start = -1;
  for (let i = 0; i <= nth; i++) {
    start = text.indexOf(quote, start + 1);
    if (start < 0) throw new Error(`Missing occurrence: ${quote}`);
  }
  return { start, end: start + quote.length };
}
function example(id, split, text, spec) {
  const counts = new Map();
  const source = createSourceSnapshot({ id: `modernbert-${id}`, revision: 0, text,
    protectedLiterals: (spec.protect ?? []).map((quote, i) => {
      const nth = counts.get(quote) ?? 0; counts.set(quote, nth + 1);
      return { id: `p${i}`, kind: 'literal', ...occurrence(text, quote, nth) };
    }) });
  const request = createEditRequest(source, `train-${id}`);
  const range = (quote, nth) => { const { start, end } = occurrence(text, quote, nth); return sourceRange(source, start, end); };
  const boundary = offset => source.boundaries.find(b => b.offset === offset).id;
  const questions = (spec.questions ?? []).map(([id, kind, quote]) => ({ id,
    question: { target: 'Which file or component is the target?', scope: 'What scope should this request cover?',
      condition: 'Which condition must be satisfied?', decision: 'What decision should be used here?', reference: 'What does this reference refer to?' }[kind],
    evidence: [range(quote)] }));
  const obligations = { source: sourceRef(source), nodes: (spec.nodes ?? []).map(([id, role, quotes, modality]) => ({ id, role,
    evidence: (Array.isArray(quotes) ? quotes : [quotes]).map(q => range(q)), ...(role === 'action' ? { modality: modality ?? 'required' } : {}) })),
    relations: (spec.relations ?? []).map(([kind, from, to], i) => ({ id: `r${i}`, kind, from, to })), unresolved: questions };
  const envelope = { schemaVersion: 1, jobId: request.jobId, source: sourceRef(source), obligations };
  const edits = (spec.edits ?? []).map((edit, i) => {
    const base = { id: `e${i}`, kind: edit.kind };
    if (edit.kind === 'insert') base.at = boundary(edit.at);
    else base.range = range(edit.quote, edit.nth);
    if (edit.kind !== 'delete') base.content = edit.pieces
      ? edit.pieces.map(p => typeof p === 'string' ? { kind: 'text', text: p } : { kind: 'copy', range: range(p.copy, p.nth) })
      : [{ kind: 'text', text: edit.text }];
    return base;
  });
  const result = questions.length ? { ...envelope, kind: 'needs-context', questions }
    : edits.length ? { ...envelope, kind: 'proposal', edits } : { ...envelope, kind: 'unchanged' };
  const applied = applyEditResult(request, result);
  if (!applied.ok) throw new Error(`${id}: ${JSON.stringify(applied.error)}`);
  if (spec.expected !== undefined && applied.value.text !== spec.expected) throw new Error(`Wrong expected output: ${id}`);
  return { id, split, group: spec.group ?? id, purpose: spec.purpose ?? id, request, result,
    questionKinds: Object.fromEntries((spec.questions ?? []).map(([id, kind]) => [id, kind])),
    ...(applied.value.text !== undefined ? { expectedText: applied.value.text } : {}) };
}

const seeds = [
  ['permission', 'train', 'Please   inspect src/parser.ts.\r\nDo not modify it until I approve.', {
    protect: ['src/parser.ts'], edits: [{ kind: 'delete', quote: 'Please   ' }],
    expected: 'inspect src/parser.ts.\r\nDo not modify it until I approve.',
    nodes: [['a', 'action', 'inspect'], ['t', 'target', 'src/parser.ts'], ['l', 'literal', 'src/parser.ts'],
      ['m', 'action', 'Do not modify', 'prohibited'], ['it', 'target', 'it'], ['c', 'condition', 'until I approve']],
    relations: [['target', 'a', 't'], ['target', 'm', 'it'], ['reference', 'it', 't'], ['condition', 'm', 'c']],
  }],
  ['copy', 'train', 'Please check src/parser.ts carefully.', {
    protect: ['src/parser.ts'], edits: [{ kind: 'replace', quote: 'Please check src/parser.ts', pieces: ['Inspect ', { copy: 'src/parser.ts' }] }],
    expected: 'Inspect src/parser.ts carefully.', nodes: [['a', 'action', 'check'], ['t', 'target', 'src/parser.ts'], ['l', 'literal', 'src/parser.ts']],
    relations: [['target', 'a', 't']],
  }],
  ['many-words', 'train', 'Please inspect parser.ts.', {
    protect: ['parser.ts'], edits: [{ kind: 'replace', quote: 'inspect', text: 'look at' }], expected: 'Please look at parser.ts.',
    nodes: [['a', 'action', 'inspect'], ['t', 'target', 'parser.ts'], ['l', 'literal', 'parser.ts']], relations: [['target', 'a', 't']],
  }],
  ['space', 'train', 'Inspectthe parser.', {
    edits: [{ kind: 'insert', at: 7, text: ' ' }], expected: 'Inspect the parser.',
    nodes: [['a', 'action', 'Inspect'], ['t', 'target', 'parser']], relations: [['target', 'a', 't']],
  }],
  ['redundancy', 'train', 'Please kindly inspect the logs.', {
    edits: [{ kind: 'delete', quote: 'kindly ' }], expected: 'Please inspect the logs.',
    nodes: [['a', 'action', 'inspect'], ['t', 'target', 'logs']], relations: [['target', 'a', 't']],
  }],
  ['condition', 'train', 'Update cache.ts if tests pass, except archived entries.', {
    protect: ['cache.ts'], nodes: [['a', 'action', 'Update'], ['t', 'target', 'cache.ts'], ['l', 'literal', 'cache.ts'],
      ['c', 'condition', 'if tests pass'], ['e', 'exception', 'except archived entries']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c'], ['exception', 'a', 'e']],
  }],
  ['quantity', 'train', 'Keep at least 3 retries.', {
    nodes: [['a', 'action', 'Keep'], ['t', 'target', 'retries'], ['q', 'quantity', '3'], ['c', 'comparator', 'at least']],
    relations: [['target', 'a', 't'], ['quantity', 't', 'q'], ['comparator', 'q', 'c']],
  }],
  ['scope', 'train', 'In tests, log errors.', {
    nodes: [['s', 'scope', 'In tests'], ['a', 'action', 'log'], ['t', 'target', 'errors']],
    relations: [['scope', 'a', 's'], ['target', 'a', 't']],
  }],
  ['permission-optional', 'train', 'You may inspect the queue.', {
    nodes: [['a', 'action', 'may inspect', 'permitted'], ['t', 'target', 'queue']], relations: [['target', 'a', 't']],
  }],
  ['order', 'train', 'Review the API before changing it.', {
    nodes: [['a', 'action', 'Review'], ['t', 'target', 'API'], ['b', 'action', 'changing', 'unspecified'], ['it', 'target', 'it']],
    relations: [['target', 'a', 't'], ['before', 'a', 'b'], ['target', 'b', 'it'], ['reference', 'it', 't']],
  }],
  ['discontinuous', 'train', 'Do not, even temporarily, delete cache.ts.', {
    protect: ['cache.ts'], nodes: [['a', 'action', ['Do not', 'delete'], 'prohibited'], ['t', 'target', 'cache.ts'],
      ['l', 'literal', 'cache.ts'], ['s', 'scope', 'even temporarily']], relations: [['target', 'a', 't'], ['scope', 'a', 's']],
  }],
  ['clarify-target', 'train', 'Update it.', { nodes: [['a', 'action', 'Update'], ['t', 'target', 'it']],
    relations: [['target', 'a', 't']], questions: [['q', 'target', 'it']] }],
  ['clarify-scope', 'train', 'Apply this everywhere appropriate.', { nodes: [['a', 'action', 'Apply'], ['t', 'target', 'this'], ['s', 'scope', 'everywhere appropriate']],
    relations: [['target', 'a', 't'], ['scope', 'a', 's']], questions: [['q', 'scope', 'everywhere appropriate']] }],
  ['clarify-condition', 'train', 'Deploy when ready.', { nodes: [['a', 'action', 'Deploy'], ['c', 'condition', 'when ready']],
    relations: [['condition', 'a', 'c']], questions: [['q', 'condition', 'ready']] }],
  ['clarify-decision', 'train', 'Use whichever policy is best.', { nodes: [['a', 'action', 'Use'], ['t', 'target', 'whichever policy is best']],
    relations: [['target', 'a', 't']], questions: [['q', 'decision', 'whichever policy is best']] }],
  ['clarify-reference', 'train', 'Repeat that.', { nodes: [['a', 'action', 'Repeat'], ['t', 'target', 'that']],
    relations: [['target', 'a', 't']], questions: [['q', 'reference', 'that']] }],
  ['unicode', 'train', '😀 Check cafe\u0301.ts.\r\nKeep `x = 1` unchanged.', {
    protect: ['cafe\u0301.ts', '`x = 1`'], edits: [{ kind: 'replace', quote: 'Check', text: 'Inspect' }],
    expected: '😀 Inspect cafe\u0301.ts.\r\nKeep `x = 1` unchanged.',
    nodes: [['a', 'action', 'Check'], ['t', 'target', 'cafe\u0301.ts'], ['l', 'literal', 'cafe\u0301.ts'], ['k', 'action', 'Keep'],
      ['c', 'target', '`x = 1`'], ['code', 'literal', '`x = 1`']], relations: [['target', 'a', 't'], ['target', 'k', 'c']],
  }],
  ['mask-literal', 'train', 'Check [MASK] as literal text.', {
    protect: ['[MASK]'], edits: [{ kind: 'replace', quote: 'Check', text: 'Inspect' }], expected: 'Inspect [MASK] as literal text.',
    nodes: [['a', 'action', 'Check'], ['t', 'target', '[MASK]'], ['l', 'literal', '[MASK]']], relations: [['target', 'a', 't']],
  }],
  ['validation-concise', 'validation', 'Please please review the warning.', {
    edits: [{ kind: 'delete', quote: 'please ' }], expected: 'Please review the warning.',
    nodes: [['a', 'action', 'review'], ['t', 'target', 'warning']], relations: [['target', 'a', 't']],
  }],
  ['validation-keep', 'validation', 'Never remove the audit trail.', {
    nodes: [['a', 'action', 'Never remove', 'prohibited'], ['t', 'target', 'audit trail']], relations: [['target', 'a', 't']],
  }],
  ['validation-target', 'validation', 'Patch the affected component.', {
    nodes: [['a', 'action', 'Patch'], ['t', 'target', 'affected component']], relations: [['target', 'a', 't']],
    questions: [['q', 'target', 'affected component']],
  }],
  ['validation-quantity', 'validation', 'Retain no more than 5 backups.', {
    nodes: [['a', 'action', 'Retain'], ['t', 'target', 'backups'], ['q', 'quantity', '5'], ['c', 'comparator', 'no more than']],
    relations: [['target', 'a', 't'], ['quantity', 't', 'q'], ['comparator', 'q', 'c']],
  }],
  ['validation-replace', 'validation', 'Chek worker.ts after approval.', {
    protect: ['worker.ts'], edits: [{ kind: 'replace', quote: 'Chek', text: 'Check' }], expected: 'Check worker.ts after approval.',
    nodes: [['a', 'action', 'Chek'], ['t', 'target', 'worker.ts'], ['l', 'literal', 'worker.ts'], ['c', 'condition', 'after approval']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']],
  }],
  ['validation-reference', 'validation', 'Use the previous approach.', {
    nodes: [['a', 'action', 'Use'], ['t', 'target', 'previous approach']], relations: [['target', 'a', 't']],
    questions: [['q', 'reference', 'previous approach']],
  }],
];
function examples({ legacy = false, previous = false, throughRewrites = false, throughGates = false } = {}) {
  return [...seeds, ...(legacy ? [] : [...require('./expanded-seeds.cjs'), ...(previous ? [] : [
    ...require('./rewrite-seeds.cjs'), ...(throughRewrites ? [] : [...require('./gate-seeds.cjs'),
      ...(throughGates ? [] : require('./task-head-seeds.cjs'))])])])].map(args => ({ ...example(...args),
    cohort: args[0].startsWith('v10-') ? 'task-heads' : args[0].startsWith('v5-') ? 'gate' : args[0].startsWith('v4-') ? 'rewrite' : args[0].startsWith('v2-') ? 'expanded' : 'legacy' }));
}
module.exports = { examples };
if (require.main === module) {
  const destination = process.argv[2];
  if (!destination) throw new Error('Usage: node prototypes/modernbert/export-examples.cjs <output.jsonl>');
  const rows = examples({ legacy: process.argv.includes('--legacy'), previous: process.argv.includes('--previous'), throughRewrites: process.argv.includes('--through-rewrites'), throughGates: process.argv.includes('--through-gates') });
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  console.log(`Exported ${rows.length} host-validated examples (${rows.filter(r => r.split === 'train').length} train / ${rows.filter(r => r.split === 'validation').length} validation).`);
}
