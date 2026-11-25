// Authored pattern families. Validation uses separately authored requests below;
// no validation output is consumed by the trainer or used to create training rows.
const rows = [];
function add(id, text, spec, split = 'train') {
  rows.push([`v2-${id}`, split, text, { ...spec, group: spec.group ?? id }]);
}
const targets = ['cache.ts', 'queue.ts', 'token.ts', 'worker.ts', 'client.ts', 'router.ts'];
const targetNodes = target => [['t', 'target', target], ['l', 'literal', target]];
const variants = [
  ['Chek', 'Check'], ['Reviw', 'Review'], ['Updat', 'Update'],
  ['Inspec', 'Inspect'], ['Verfy', 'Verify'], ['Repaire', 'Repair'],
];
for (const [index, target] of targets.entries()) {
  const [typo, correction] = variants[index];
  for (const [variant, prefix, suffix] of [['plain', '', '.'], ['polite', 'Please ', ' after approval.']]) {
    const verb = prefix ? typo.toLowerCase() : typo;
    const replacement = prefix ? correction.toLowerCase() : correction;
    const text = `${prefix}${verb} ${target}${suffix}`;
    add(`typo-${variant}-${index}`, text, { group: `typo-${typo}`, protect: [target],
      nodes: [['a', 'action', verb], ...targetNodes(target), ...(prefix ? [['c', 'condition', 'after approval']] : [])],
      relations: [['target', 'a', 't'], ...(prefix ? [['condition', 'a', 'c']] : [])],
      edits: [{ kind: 'replace', quote: verb, text: replacement }], expected: text.replace(verb, replacement) });
  }
  const verb = ['Inspect', 'Check', 'Review', 'Update', 'Verify', 'Repair'][index];
  const joined = `${verb}the ${target} file.`;
  add(`space-${index}`, joined, { group: `space-${verb}`, protect: [target],
    nodes: [['a', 'action', verb], ...targetNodes(target)], relations: [['target', 'a', 't']],
    edits: [{ kind: 'insert', at: verb.length, text: ' ' }], expected: `${verb} the ${target} file.` });
  const end = `${verb} ${target}`;
  add(`period-${index}`, end, { group: 'terminal-period', protect: [target],
    nodes: [['a', 'action', verb], ...targetNodes(target)], relations: [['target', 'a', 't']],
    edits: [{ kind: 'insert', at: end.length, text: '.' }], expected: end + '.' });
  const redundant = `Please kindly ${verb.toLowerCase()} ${target}.`;
  add(`redundant-${index}`, redundant, { group: 'kindly-deletion', protect: [target],
    nodes: [['a', 'action', verb.toLowerCase()], ...targetNodes(target)], relations: [['target', 'a', 't']],
    edits: [{ kind: 'delete', quote: 'kindly ' }], expected: redundant.replace('kindly ', '') });
  const before = `Inspect ${target} prior to release.`;
  add(`concise-${index}`, before, { group: 'prior-to-before', protect: [target],
    nodes: [['a', 'action', 'Inspect'], ...targetNodes(target), ['c', 'condition', 'prior to release']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']],
    edits: [{ kind: 'replace', quote: 'prior to', text: 'before' }], expected: before.replace('prior to', 'before') });
  const prohibition = `Do not modify ${target} until I approve.`;
  add(`prohibition-${index}`, prohibition, { group: 'explicit-prohibition', protect: [target],
    nodes: [['a', 'action', 'Do not modify', 'prohibited'], ...targetNodes(target), ['c', 'condition', 'until I approve']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']] });
  const clean = `${verb} ${target}.`;
  add(`clean-${index}`, clean, { group: `clean-${verb}`, protect: [target],
    nodes: [['a', 'action', verb], ...targetNodes(target)], relations: [['target', 'a', 't']] });
}

// Surrounding separators vary, while the evidence deliberately excludes them.
const ambiguousTargets = [
  ['Fix it.', 'Fix', 'it'], ['Inspect that file.', 'Inspect', 'that file'],
  ['Update this module.', 'Update', 'this module'], ['Check\tthe relevant file.', 'Check', 'the relevant file'],
  ['Review\r\nthe selected component.', 'Review', 'the selected component'],
  ['Please repair the affected service.', 'repair', 'the affected service'],
];
for (const [i, [text, action, evidence]] of ambiguousTargets.entries()) {
  add(`question-target-${i}`, text, { group: 'unspecified-file-target',
    nodes: [['a', 'action', action], ['t', 'target', evidence]], relations: [['target', 'a', 't']],
    questions: [['q', 'target', evidence]] });
}
const scopes = ['where appropriate', 'in the necessary places', 'where needed', 'everywhere required', 'in the relevant areas', 'where applicable'];
const conditions = ['safe', 'approved', 'suitable', 'permitted', 'ready for use', 'acceptable'];
const decisions = ['the best policy', 'the most suitable mode', 'whichever option is better', 'the ideal strategy', 'the preferred setting', 'the optimal approach'];
const references = ['the earlier approach', 'that recommendation', 'the previous suggestion', 'what we discussed', 'that method', 'the former procedure'];
for (let i = 0; i < 6; i++) {
  const target = targets[i], separator = [' ', '  ', '\t', '\r\n', ' ', ' '][i];
  add(`question-scope-${i}`, `Update ${target}${separator}${scopes[i]}.`, { group: 'unspecified-update-scope', protect: [target],
    nodes: [['a', 'action', 'Update'], ...targetNodes(target), ['s', 'scope', scopes[i]]],
    relations: [['target', 'a', 't'], ['scope', 'a', 's']], questions: [['q', 'scope', scopes[i]]] });
  add(`question-condition-${i}`, `Deploy ${target} when${separator}${conditions[i]}.`, { group: 'unspecified-deploy-condition', protect: [target],
    nodes: [['a', 'action', 'Deploy'], ...targetNodes(target), ['c', 'condition', `when${separator}${conditions[i]}`]],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']], questions: [['q', 'condition', conditions[i]]] });
  add(`question-decision-${i}`, `Choose${separator}${decisions[i]}.`, { group: 'unspecified-choice',
    nodes: [['a', 'action', 'Choose'], ['t', 'target', decisions[i]]], relations: [['target', 'a', 't']],
    questions: [['q', 'decision', decisions[i]]] });
  add(`question-reference-${i}`, `Follow${separator}${references[i]}.`, { group: 'unspecified-reference',
    nodes: [['a', 'action', 'Follow'], ['t', 'target', references[i]]], relations: [['target', 'a', 't']],
    questions: [['q', 'reference', references[i]]] });
}
for (const [i, target] of targets.entries()) {
  add(`resolved-target-${i}`, `Review ${target}, then update it.`, { group: 'resolved-file-reference', protect: [target],
    nodes: [['a', 'action', 'Review'], ...targetNodes(target), ['b', 'action', 'update'], ['it', 'target', 'it']],
    relations: [['target', 'a', 't'], ['target', 'b', 'it'], ['reference', 'it', 't'], ['before', 'a', 'b']] });
  add(`resolved-condition-${i}`, `Deploy ${target} when all tests pass.`, { group: 'specified-deploy-condition', protect: [target],
    nodes: [['a', 'action', 'Deploy'], ...targetNodes(target), ['c', 'condition', 'when all tests pass']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']] });
  add(`resolved-scope-${i}`, `Update ${target} in the test suite.`, { group: 'specified-update-scope', protect: [target],
    nodes: [['a', 'action', 'Update'], ...targetNodes(target), ['s', 'scope', 'in the test suite']],
    relations: [['target', 'a', 't'], ['scope', 'a', 's']] });
}

const heldOut = [
  ['typo', 'Reviw database.ts.', { protect: ['database.ts'], nodes: [['a', 'action', 'Reviw'], ...targetNodes('database.ts')],
    relations: [['target', 'a', 't']], edits: [{ kind: 'replace', quote: 'Reviw', text: 'Review' }], expected: 'Review database.ts.' }],
  ['inner-typo', 'Please verfy session.ts after approval.', { protect: ['session.ts'],
    nodes: [['a', 'action', 'verfy'], ...targetNodes('session.ts'), ['c', 'condition', 'after approval']], relations: [['target', 'a', 't'], ['condition', 'a', 'c']],
    edits: [{ kind: 'replace', quote: 'verfy', text: 'verify' }], expected: 'Please verify session.ts after approval.' }],
  ['spacing', 'Reviewthe serializer.', { nodes: [['a', 'action', 'Review'], ['t', 'target', 'serializer']], relations: [['target', 'a', 't']],
    edits: [{ kind: 'insert', at: 6, text: ' ' }], expected: 'Review the serializer.' }],
  ['period', 'Verify events.ts', { protect: ['events.ts'], nodes: [['a', 'action', 'Verify'], ...targetNodes('events.ts')], relations: [['target', 'a', 't']],
    edits: [{ kind: 'insert', at: 16, text: '.' }], expected: 'Verify events.ts.' }],
  ['concise', 'Inspect schema.ts prior to release.', { protect: ['schema.ts'], nodes: [['a', 'action', 'Inspect'], ...targetNodes('schema.ts'), ['c', 'condition', 'prior to release']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']], edits: [{ kind: 'replace', quote: 'prior to', text: 'before' }], expected: 'Inspect schema.ts before release.' }],
  ['redundant', 'Please kindly verify the database.', { nodes: [['a', 'action', 'verify'], ['t', 'target', 'database']], relations: [['target', 'a', 't']],
    edits: [{ kind: 'delete', quote: 'kindly ' }], expected: 'Please verify the database.' }],
  ['unicode', '😀 Reviw cafe\u0301.ts.', { protect: ['cafe\u0301.ts'], nodes: [['a', 'action', 'Reviw'], ...targetNodes('cafe\u0301.ts')], relations: [['target', 'a', 't']],
    edits: [{ kind: 'replace', quote: 'Reviw', text: 'Review' }], expected: '😀 Review cafe\u0301.ts.' }],
  ['linebreak', 'Please\r\nupdat schema.ts.', { protect: ['schema.ts'], nodes: [['a', 'action', 'updat'], ...targetNodes('schema.ts')], relations: [['target', 'a', 't']],
    edits: [{ kind: 'replace', quote: 'updat', text: 'update' }], expected: 'Please\r\nupdate schema.ts.' }],
  ['target', 'Please fix the unspecified handler.', { nodes: [['a', 'action', 'fix'], ['t', 'target', 'the unspecified handler']], relations: [['target', 'a', 't']], questions: [['q', 'target', 'the unspecified handler']] }],
  ['target-tab', 'Inspect\tthat component.', { nodes: [['a', 'action', 'Inspect'], ['t', 'target', 'that component']], relations: [['target', 'a', 't']], questions: [['q', 'target', 'that component']] }],
  ['scope', 'Update schema.ts in the appropriate locations.', { protect: ['schema.ts'], nodes: [['a', 'action', 'Update'], ...targetNodes('schema.ts'), ['s', 'scope', 'in the appropriate locations']],
    relations: [['target', 'a', 't'], ['scope', 'a', 's']], questions: [['q', 'scope', 'in the appropriate locations']] }],
  ['scope-line', 'Update session.ts\r\nwhere changes are necessary.', { protect: ['session.ts'], nodes: [['a', 'action', 'Update'], ...targetNodes('session.ts'), ['s', 'scope', 'where changes are necessary']],
    relations: [['target', 'a', 't'], ['scope', 'a', 's']], questions: [['q', 'scope', 'where changes are necessary']] }],
  ['condition', 'Deploy schema.ts when sufficiently stable.', { protect: ['schema.ts'], nodes: [['a', 'action', 'Deploy'], ...targetNodes('schema.ts'), ['c', 'condition', 'when sufficiently stable']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']], questions: [['q', 'condition', 'sufficiently stable']] }],
  ['condition-tab', 'Deploy session.ts when\tappropriate.', { protect: ['session.ts'], nodes: [['a', 'action', 'Deploy'], ...targetNodes('session.ts'), ['c', 'condition', 'when\tappropriate']],
    relations: [['target', 'a', 't'], ['condition', 'a', 'c']], questions: [['q', 'condition', 'appropriate']] }],
  ['decision', 'Choose the most appropriate policy.', { nodes: [['a', 'action', 'Choose'], ['t', 'target', 'the most appropriate policy']], relations: [['target', 'a', 't']], questions: [['q', 'decision', 'the most appropriate policy']] }],
  ['decision-space', 'Choose  whichever strategy works best.', { nodes: [['a', 'action', 'Choose'], ['t', 'target', 'whichever strategy works best']], relations: [['target', 'a', 't']], questions: [['q', 'decision', 'whichever strategy works best']] }],
  ['reference', 'Follow the approach mentioned before.', { nodes: [['a', 'action', 'Follow'], ['t', 'target', 'the approach mentioned before']], relations: [['target', 'a', 't']], questions: [['q', 'reference', 'the approach mentioned before']] }],
  ['reference-tab', 'Follow\tthat earlier suggestion.', { nodes: [['a', 'action', 'Follow'], ['t', 'target', 'that earlier suggestion']], relations: [['target', 'a', 't']], questions: [['q', 'reference', 'that earlier suggestion']] }],
  ['keep-prohibition', 'Do not modify schema.ts until I approve.', { protect: ['schema.ts'], nodes: [['a', 'action', 'Do not modify', 'prohibited'], ...targetNodes('schema.ts'), ['c', 'condition', 'until I approve']], relations: [['target', 'a', 't'], ['condition', 'a', 'c']] }],
  ['keep-clean', 'Verify database.ts.', { protect: ['database.ts'], nodes: [['a', 'action', 'Verify'], ...targetNodes('database.ts')], relations: [['target', 'a', 't']] }],
  ['keep-condition', 'Deploy events.ts when all tests pass.', { protect: ['events.ts'], nodes: [['a', 'action', 'Deploy'], ...targetNodes('events.ts'), ['c', 'condition', 'when all tests pass']], relations: [['target', 'a', 't'], ['condition', 'a', 'c']] }],
  ['keep-scope', 'Update database.ts in the test suite.', { protect: ['database.ts'], nodes: [['a', 'action', 'Update'], ...targetNodes('database.ts'), ['s', 'scope', 'in the test suite']], relations: [['target', 'a', 't'], ['scope', 'a', 's']] }],
  ['keep-quantity', 'Keep exactly 2 copies.', { nodes: [['a', 'action', 'Keep'], ['t', 'target', 'copies'], ['q', 'quantity', '2'], ['c', 'comparator', 'exactly']], relations: [['target', 'a', 't'], ['quantity', 't', 'q'], ['comparator', 'q', 'c']] }],
  ['keep-literal', 'Keep `x = 1` unchanged.', { protect: ['`x = 1`'], nodes: [['a', 'action', 'Keep'], ['t', 'target', '`x = 1`'], ['l', 'literal', '`x = 1`']], relations: [['target', 'a', 't']] }],
];
for (const [id, text, spec] of heldOut) add(`heldout-${id}`, text, { ...spec, group: `heldout-${id}` }, 'validation');
module.exports = rows;
