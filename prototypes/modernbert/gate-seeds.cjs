// Contrasting clear requests with genuine missing target, scope, condition or reference.
// Existing validation requests and their gold results are not changed.
const rows = [];
const nodes = (action, target) => [['a', 'action', action], ['t', 'target', target]];
const relations = [['target', 'a', 't']];
function add(id, text, spec, split = 'train') {
  rows.push([`v5-${id}`, split, text, { group: `v5-${id}`, ...spec }]);
}
const verbs = ['Inspect', 'Review', 'Check', 'Update', 'Verify', 'Repair'];
const nouns = ['tokenizer', 'scheduler', 'adapter', 'formatter', 'manifest', 'collector'];
const scopeClauses = ['where updates are required', 'where repairs are appropriate', 'where fixes are needed',
  'where improvements are necessary', 'where adjustments are requested', 'where modifications are applicable'];
for (const [i, noun] of nouns.entries()) {
  const verb = verbs[i], lower = verb.toLowerCase();
  add(`spacing-${i}`, `${verb}the ${noun}.`, { nodes: nodes(verb, noun), relations,
    edits: [{ kind: 'insert', at: verb.length, text: ' ' }], expected: `${verb} the ${noun}.` });
  add(`spaced-${i}`, `${verb} the ${noun}.`, { nodes: nodes(verb, noun), relations });
  add(`duplicate-${i}`, `Please please ${lower} the ${noun}.`, { nodes: nodes(lower, noun), relations,
    edits: [{ kind: 'delete', quote: 'please ' }], expected: `Please ${lower} the ${noun}.` });
  add(`polite-${i}`, `Please ${lower} the ${noun}.`, { nodes: nodes(lower, noun), relations });
  add(`prohibition-${i}`, `Never remove the ${noun} state.`, { nodes: [['a', 'action', 'Never remove', 'prohibited'], ['t', 'target', `${noun} state`]], relations });
  add(`target-${i}`, `${verb} that ${noun}.`, { nodes: nodes(verb, `that ${noun}`), relations,
    questions: [['q', 'target', `that ${noun}`]] });
  add(`scope-${i}`, `Update the ${noun} ${scopeClauses[i]}.`, { nodes: [...nodes('Update', noun), ['s', 'scope', scopeClauses[i]]],
    relations: [...relations, ['scope', 'a', 's']], questions: [['q', 'scope', scopeClauses[i]]] });
  add(`condition-${i}`, `Run the ${noun} when ready.`, { nodes: [...nodes('Run', noun), ['c', 'condition', 'when ready']],
    relations: [...relations, ['condition', 'a', 'c']], questions: [['q', 'condition', 'ready']] });
  add(`decision-${i}`, `Choose the best ${noun} policy.`, { nodes: nodes('Choose', `the best ${noun} policy`), relations,
    questions: [['q', 'decision', `the best ${noun} policy`]] });
  add(`reference-${i}`, `Follow the earlier ${noun} recommendation.`, { nodes: nodes('Follow', `the earlier ${noun} recommendation`), relations,
    questions: [['q', 'reference', `the earlier ${noun} recommendation`]] });
}
// Rehearse resolved quantities and literal preservation alongside multiword ambiguity.
// These families address development errors; existing validation texts/gold remain fixed.
const comparators = ['no more than', 'at most', 'exactly', 'at least', 'fewer than', 'more than'];
const counts = ['4', '6', '8', '3', '9', '2'];
const counted = ['logs', 'versions', 'replicas', 'attempts', 'snapshots', 'workers'];
const literals = ['`mode = 2`', '`ready = true`', '`limit = 9`', '`key = null`', '`port = 7`', '`name = id`'];
const unresolved = ['the unspecified subsystem', 'the affected handler', 'the selected module', 'the unknown component', 'the relevant adapter', 'the intended service'];
const conditions = ['fully ready', 'sufficiently tested', 'properly approved', 'completely stable', 'safe enough', 'adequately prepared'];
for (let i = 0; i < 6; i++) {
  const comparator = comparators[i], count = counts[i], target = counted[i], literal = literals[i];
  add(`resolved-quantity-${i}`, `Keep ${comparator} ${count} ${target}.`, {
    nodes: [...nodes('Keep', target), ['n', 'quantity', count], ['c', 'comparator', comparator]],
    relations: [...relations, ['quantity', 't', 'n'], ['comparator', 'n', 'c']] });
  add(`resolved-literal-${i}`, `Keep ${literal} unchanged.`, { protect: [literal],
    nodes: [...nodes('Keep', literal), ['l', 'literal', literal]], relations });
  add(`multiword-target-${i}`, `Inspect ${unresolved[i]}.`, { nodes: nodes('Inspect', unresolved[i]), relations,
    questions: [['q', 'target', unresolved[i]]] });
  add(`multiword-condition-${i}`, `Run the ${nouns[i]} when ${conditions[i]}.`, {
    nodes: [...nodes('Run', nouns[i]), ['c', 'condition', `when ${conditions[i]}`]],
    relations: [...relations, ['condition', 'a', 'c']], questions: [['q', 'condition', conditions[i]]] });
}
for (const [id, verb, noun] of [['checksum', 'Check', 'checksum'], ['exporter', 'Review', 'exporter']]) {
  add(`heldout-space-${id}`, `${verb}the ${noun}.`, { nodes: nodes(verb, noun), relations,
    edits: [{ kind: 'insert', at: verb.length, text: ' ' }], expected: `${verb} the ${noun}.` }, 'validation');
}
for (const [id, verb, noun] of [['profiler', 'inspect', 'profiler'], ['ledger', 'update', 'ledger']]) {
  add(`heldout-repeat-${id}`, `Please please ${verb} the ${noun}.`, { nodes: nodes(verb, noun), relations,
    edits: [{ kind: 'delete', quote: 'please ' }], expected: `Please ${verb} the ${noun}.` }, 'validation');
}
const heldout = [
  ['keep-history', 'Never remove the event history.', { nodes: [['a', 'action', 'Never remove', 'prohibited'], ['t', 'target', 'event history']], relations }],
  ['keep-output', 'Do not remove the compiled output.', { nodes: [['a', 'action', 'Do not remove', 'prohibited'], ['t', 'target', 'compiled output']], relations }],
  ['keep-check', 'Check the checksum.', { nodes: nodes('Check', 'checksum'), relations }],
  ['keep-polite', 'Please inspect the profiler.', { nodes: nodes('inspect', 'profiler'), relations }],
  ['target', 'Review that subsystem.', { nodes: nodes('Review', 'that subsystem'), relations, questions: [['q', 'target', 'that subsystem']] }],
  ['scope', 'Update index.ts where applicable.', { protect: ['index.ts'], nodes: [...nodes('Update', 'index.ts'), ['l', 'literal', 'index.ts'], ['s', 'scope', 'where applicable']],
    relations: [...relations, ['scope', 'a', 's']], questions: [['q', 'scope', 'where applicable']] }],
  ['condition', 'Run exporter.ts when appropriate.', { protect: ['exporter.ts'], nodes: [...nodes('Run', 'exporter.ts'), ['l', 'literal', 'exporter.ts'], ['c', 'condition', 'when appropriate']],
    relations: [...relations, ['condition', 'a', 'c']], questions: [['q', 'condition', 'appropriate']] }],
  ['reference', 'Follow the earlier procedure.', { nodes: nodes('Follow', 'the earlier procedure'), relations, questions: [['q', 'reference', 'the earlier procedure']] }],
];
for (const [id, text, spec] of heldout) add(`heldout-${id}`, text, spec, 'validation');
module.exports = rows;
