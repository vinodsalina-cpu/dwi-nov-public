// Run after pnpm run vscode:prepublish in the staged Linux workspace.
const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {ModernBertWorker} = require('../../out/core/modernbert-rewrite');
const {createRewriteRequest} = require('../../out/core/rewrite-request');
const {applyEditResult} = require('../../out/core/edit-contract');

const cases = [
  {
    id: 'additional-platform',
    source: 'Test the export. Test the export on Windows too.',
    equivalents: ['Test the export, including on Windows.', 'Test the export. Also test it on Windows.'],
    losses: ['Test the export on Windows.', 'Test the export.'],
  },
  {
    id: 'repeated-instruction',
    source: 'Test the export. Test the export.',
    equivalents: ['Test the export.'],
    losses: ['Test the export on Windows.'],
  },
  {
    id: 'restricted-platform',
    source: 'Test the export only on Windows.',
    equivalents: ['Test the export on Windows only.'],
    losses: ['Test the export.', 'Test the export, including on Windows.'],
  },
];

function verdict(row, result) {
  if (!['unchanged', 'proposal'].includes(result.kind)) return result.kind;
  if (result.text === row.source) return 'original retained';
  if (row.equivalents.includes(result.text)) return 'accepted rewrite';
  if (row.losses.includes(result.text)) return 'scope changed';
  return 'needs human scoring';
}

test('bundled rewrite preserves export scope across additive, duplicate and restricted instructions', async t => {
  const worker = new ModernBertWorker({
    node: process.execPath, workingDirectory: path.resolve(__dirname, '../../out/modernbert'),
    script: path.resolve(__dirname, '../../out/core/modernbert/worker.js'),
  });
  t.after(() => worker.dispose());
  for (const row of cases) await t.test(row.id, async () => {
    const request = createRewriteRequest({revision: 0, text: row.source}, row.id, row.id);
    const result = applyEditResult(request, await worker.rewrite(request, new AbortController().signal));
    assert.ok(result.ok, JSON.stringify(result));
    const outcome = verdict(row, result.value);
    console.log(JSON.stringify({source: row.source, kind: result.value.kind, output: result.value.text, outcome}));
    assert.ok(['original retained', 'accepted rewrite'].includes(outcome), outcome);
  });
});
