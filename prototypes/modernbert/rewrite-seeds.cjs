// Counterfactual training families: identical scaffold, different original verb.
// Existing validation examples and answers are unchanged.
const rows = [];
const verbs = [['Chek', 'Check'], ['Reviw', 'Review'], ['Updat', 'Update'],
  ['Inspec', 'Inspect'], ['Verfy', 'Verify'], ['Repaire', 'Repair']];
const prefixes = ['', 'Please ', 'Please\t', 'Please\r\n', '🔎 ', '✅ Please '];
for (const [i, [typo, correct]] of verbs.entries()) {
  for (const [j, prefix] of prefixes.entries()) {
    const target = 'adapter.ts', suffix = j % 2 ? ' after approval.' : '.';
    const word = prefix.includes('Please') ? typo.toLowerCase() : typo;
    const replacement = prefix.includes('Please') ? correct.toLowerCase() : correct;
    for (const clean of [false, true]) {
      const action = clean ? replacement : word;
      rows.push([`v4-verb-${i}-${j}-${clean}`, 'train', `${prefix}${action} ${target}${suffix}`, {
        group: `v4-verb-${i}`, protect: [target],
        nodes: [['a', 'action', action], ['t', 'target', target], ['l', 'literal', target]],
        relations: [['target', 'a', 't']],
        ...(clean ? {} : { edits: [{ kind: 'replace', quote: word, text: replacement }],
          expected: `${prefix}${replacement} ${target}${suffix}` }),
      }]);
    }
  }
  for (const [j, prefix] of ['', '🔎 ', 'Please\r\n'].entries()) {
    const target = 'adapter.ts', action = correct.toLowerCase();
    const text = `${prefix}Please kindly ${action} ${target}.`;
    rows.push([`v4-delete-${i}-${j}`, 'train', text, { group: 'v4-redundant-word', protect: [target],
      nodes: [['a', 'action', action], ['t', 'target', target], ['l', 'literal', target]],
      relations: [['target', 'a', 't']], edits: [{ kind: 'delete', quote: 'kindly ' }],
      expected: text.replace('kindly ', '') }]);
  }
}
module.exports = rows;
