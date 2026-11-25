// Development contrasts for exact evidence, question types and joined-word deletion.
// Prior examples and their gold annotations remain unchanged.
const rows = [];
const nodes = (action, target) => [['a', 'action', action], ['t', 'target', target]];
const relations = [['target', 'a', 't']];
function add(id, text, spec, split = 'train') {
  rows.push([`v10-${id}`, split, text, { group: `v10-${id}`, ...spec }]);
}
const targets = ['renderer', 'dispatcher', 'resolver', 'watcher', 'allocator', 'validator'];
const methods = ['plan', 'design', 'workflow', 'algorithm', 'procedure', 'policy'];
for (const [i, target] of targets.entries()) {
  // Preserve the older minimal-evidence convention without changing existing inclusive examples.
  add(`boundary-target-${i}`, `Patch the affected ${target}.`, {
    nodes: nodes('Patch', `affected ${target}`), relations,
    questions: [['q', 'target', `affected ${target}`]] });
  add(`boundary-reference-${i}`, `Use the previous ${methods[i]}.`, {
    nodes: nodes('Use', `previous ${methods[i]}`), relations,
    questions: [['q', 'reference', `previous ${methods[i]}`]] });
  add(`question-target-${i}`, `Review that ${target}.`, {
    nodes: nodes('Review', `that ${target}`), relations, questions: [['q', 'target', `that ${target}`]] });
  add(`question-reference-${i}`, `Follow that ${methods[i]}.`, {
    nodes: nodes('Follow', `that ${methods[i]}`), relations, questions: [['q', 'reference', `that ${methods[i]}`]] });
  const file = target + '.ts';
  add(`question-condition-${i}`, `Run ${file} when appropriate.`, { protect: [file],
    nodes: [...nodes('Run', file), ['l', 'literal', file], ['c', 'condition', 'when appropriate']],
    relations: [...relations, ['condition', 'a', 'c']], questions: [['q', 'condition', 'appropriate']] });
  add(`question-scope-${i}`, `Update ${file} where appropriate.`, { protect: [file],
    nodes: [...nodes('Update', file), ['l', 'literal', file], ['s', 'scope', 'where appropriate']],
    relations: [...relations, ['scope', 'a', 's']], questions: [['q', 'scope', 'where appropriate']] });
  add(`joined-${i}`, `Updatethe ${target}.`, { nodes: nodes('Update', target), relations,
    edits: [{ kind: 'insert', at: 6, text: ' ' }], expected: `Update the ${target}.` });
  add(`spaced-${i}`, `Update the ${target}.`, { nodes: nodes('Update', target), relations });
  add(`typo-${i}`, `Updat the ${target}.`, { nodes: nodes('Updat', target), relations,
    edits: [{ kind: 'replace', quote: 'Updat', text: 'Update' }], expected: `Update the ${target}.` });
  add(`duplicate-${i}`, `Please please update the ${target}.`, { nodes: nodes('update', target), relations,
    edits: [{ kind: 'delete', quote: 'please ' }], expected: `Please update the ${target}.` });
}
// Pair the same noun phrase across the existing minimal and inclusive conventions.
// They are learned examples, never a verb-specific inference rule or gold trimming.
for (const [i, target] of ['component', 'module', 'handler', 'subsystem', 'function', 'routine'].entries()) {
  add(`paired-minimal-${i}`, `Please patch the affected ${target}.`, { nodes: nodes('patch', `affected ${target}`), relations,
    questions: [['q', 'target', `affected ${target}`]] });
  add(`paired-inclusive-${i}`, `Please repair the affected ${target}.`, { nodes: nodes('repair', `the affected ${target}`), relations,
    questions: [['q', 'target', `the affected ${target}`]] });
  add(`paired-unspecified-${i}`, `Please inspect the unspecified ${target}.`, { nodes: nodes('inspect', `the unspecified ${target}`), relations,
    questions: [['q', 'target', `the unspecified ${target}`]] });
}
const validation = [
  ['boundary-target', 'Patch the affected preprocessor.', { nodes: nodes('Patch', 'affected preprocessor'), relations,
    questions: [['q', 'target', 'affected preprocessor']] }],
  ['boundary-reference', 'Use the previous strategy.', { nodes: nodes('Use', 'previous strategy'), relations,
    questions: [['q', 'reference', 'previous strategy']] }],
  ['question-target', 'Review that translator.', { nodes: nodes('Review', 'that translator'), relations,
    questions: [['q', 'target', 'that translator']] }],
  ['question-condition', 'Run reconciler.ts when appropriate.', { protect: ['reconciler.ts'],
    nodes: [...nodes('Run', 'reconciler.ts'), ['l', 'literal', 'reconciler.ts'], ['c', 'condition', 'when appropriate']],
    relations: [...relations, ['condition', 'a', 'c']], questions: [['q', 'condition', 'appropriate']] }],
  ['question-reference', 'Follow that strategy.', { nodes: nodes('Follow', 'that strategy'), relations,
    questions: [['q', 'reference', 'that strategy']] }],
  ['question-scope', 'Update reconciler.ts where appropriate.', { protect: ['reconciler.ts'],
    nodes: [...nodes('Update', 'reconciler.ts'), ['l', 'literal', 'reconciler.ts'], ['s', 'scope', 'where appropriate']],
    relations: [...relations, ['scope', 'a', 's']], questions: [['q', 'scope', 'where appropriate']] }],
  ['joined-indexer', 'Updatethe indexer.', { nodes: nodes('Update', 'indexer'), relations,
    edits: [{ kind: 'insert', at: 6, text: ' ' }], expected: 'Update the indexer.' }],
  ['joined-auditor', 'Updatethe auditor.', { nodes: nodes('Update', 'auditor'), relations,
    edits: [{ kind: 'insert', at: 6, text: ' ' }], expected: 'Update the auditor.' }],
  ['keep-indexer', 'Update the indexer.', { nodes: nodes('Update', 'indexer'), relations }],
  ['keep-condition', 'Run reconciler.ts when all tests pass.', { protect: ['reconciler.ts'],
    nodes: [...nodes('Run', 'reconciler.ts'), ['l', 'literal', 'reconciler.ts'], ['c', 'condition', 'when all tests pass']],
    relations: [...relations, ['condition', 'a', 'c']] }],
  ['typo-auditor', 'Updat the auditor.', { nodes: nodes('Updat', 'auditor'), relations,
    edits: [{ kind: 'replace', quote: 'Updat', text: 'Update' }], expected: 'Update the auditor.' }],
  ['duplicate-indexer', 'Please please update the indexer.', { nodes: nodes('update', 'indexer'), relations,
    edits: [{ kind: 'delete', quote: 'please ' }], expected: 'Please update the indexer.' }],
];
for (const [id, text, spec] of validation) add('heldout-' + id, text, spec, 'validation');
module.exports = rows;
