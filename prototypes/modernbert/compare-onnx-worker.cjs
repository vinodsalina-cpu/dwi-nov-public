// Compare the standalone Node worker against a PyTorch parity-harness report.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ModernBertWorker } = require('../../out/core/modernbert-rewrite');
const { applyEditResult } = require('../../out/core/edit-contract');

function rows(file) {
  return fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

async function main() {
  const [bundle, examples, reference] = process.argv.slice(2);
  if (!reference) throw new Error('Usage: compare-onnx-worker.cjs BUNDLE EXAMPLES.jsonl TORCH.jsonl');
  const expected = rows(reference);
  const inputs = new Map(rows(examples).map(row => [row.id, row.request]));
  const worker = new ModernBertWorker({
    node: process.execPath, workingDirectory: path.resolve(bundle),
    script: path.resolve(__dirname, '../../out/core/modernbert/worker.js'),
  });
  try {
    const differences = [];
    for (const reform of expected) {
      const { id, rewrite, mapping } = reform;
      const request = inputs.get(id);
      assert.ok(request, id);
      const signal = new AbortController().signal;
      const result = await worker.rewrite(request, signal);
      try {
        assert.deepEqual(result, rewrite);
        assert.deepEqual(applyEditResult(request, result), applyEditResult(request, rewrite));
      } catch { differences.push({ id, mode: 'rewrite', torchKind: rewrite.kind, nodeKind: result.kind }); }
      const parsed = await worker.parse(request, signal);
      try { assert.deepEqual(parsed, mapping); }
      catch { differences.push({ id, mode: 'mapping', torchKind: mapping.kind, nodeKind: parsed.kind }); }
    }
    console.log(JSON.stringify({ fixtures: expected.length, differences }));
    if (differences.length) process.exitCode = 1;
  } finally {
    await worker.dispose();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
