// From the bundled build: pnpm exec node prototypes/modernbert/compare-formal-passes.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const {ModernBertWorker} = require('../../out/core/modernbert-rewrite');
const {createRewriteRequest} = require('../../out/core/rewrite-request');
const {bundledFormal} = require('../../out/core/bundled-formal');
const {applyEditResult, sourceRef} = require('../../out/core/edit-contract');

const cases = [
  {
    source: 'Test the export. Test the export.',
    obligations: ['Test the export'],
    accepted: ['Test the export.'],
  },
  {
    source: 'Test the export. Test the export on Windows too.',
    obligations: ['Test the export generally', 'Include a Windows export test as additional coverage'],
    accepted: ['Test the export, including on Windows.', 'Test the export. Also test it on Windows.'],
  },
  {
    source: 'Update the export and keep CSV quoting as it is, but do not deploy until I approve.',
    obligations: ['Update the export', 'Preserve existing CSV quoting', 'Withhold deployment until the author approves'],
    accepted: ['Update the export. Preserve the existing CSV quoting. Do not deploy until I approve.'],
  },
  {
    source: 'hey i need python script to fetch data from api and save in postgres db, also handle error if connection fail and retry once. use async if possible because data is big around 10k rows, make it clean and fast, give full code dont skip anything',
    obligations: ['Provide a Python script', 'Fetch API data and save it in PostgreSQL',
      'Handle connection failure and retry once', 'Use async if possible', 'Account for around 10k rows',
      'Keep the code clean and fast', 'Provide complete code without omissions'],
    accepted: ['Provide a Python script to fetch data from an API and save in a PostgreSQL database. Also handle the error if the connection fails and retry once. Use asynchronous processing if possible because data is large (around 10k rows). Make it clean and fast. Provide the full code. Do not skip anything.'],
    requiresEdit: true,
  },
];

const strategies = ['shared', 'separate'];
function startWorker() {
  return new ModernBertWorker({
    workingDirectory: path.resolve('out/modernbert'),
    node: process.execPath,
    script: path.resolve('out/core/modernbert/worker.js'),
  });
}

async function measure(worker, mode, original, tag) {
  const started = performance.now();
  const input = createRewriteRequest({text: original, revision: 0}, 'comparison', tag);
  const unchanged = {schemaVersion: 1, kind: 'unchanged', jobId: input.jobId, source: sourceRef(input.source)};
  const compared = mode === 'original' ? {original, findings: [], result: unchanged} :
    await bundledFormal(worker, input, new AbortController().signal, mode);
  const applied = applyEditResult(input, compared.result);
  const ms = performance.now() - started;
  assert.ok(applied.ok, JSON.stringify(applied));
  assert.ok('text' in applied.value, JSON.stringify(applied.value));
  assert.equal(compared.original, original);
  return {text: applied.value.text, findings: compared.findings, ms};
}

async function main() {
  const coldFirstPromptMs = {};
  for (const mode of strategies) {
    const worker = startWorker();
    try { coldFirstPromptMs[mode] = (await measure(worker, mode, cases[0].source, 'cold')).ms; }
    finally { await worker.dispose(); }
  }
  const worker = startWorker();
  const results = cases.map(({source, obligations}) => ({source, obligations}));
  try {
    for (const mode of strategies) await measure(worker, mode, cases[0].source, 'warmup');
    for (let run = 0; run < 8; run++) {
      for (const [i, {source}] of cases.entries()) {
        const order = (run + i) % 2 ? [...strategies].reverse() : strategies;
        for (const mode of ['original', ...order]) {
          const output = await measure(worker, mode, source, String(run));
          const row = results[i][mode] ??= {text: output.text, findings: output.findings, samplesMs: []};
          assert.equal(output.text, row.text);
          row.samplesMs.push(output.ms);
        }
      }
    }
  } finally { await worker.dispose(); }
  for (const [i, row] of results.entries()) {
    for (const mode of ['original', ...strategies]) {
      const times = [...row[mode].samplesMs].sort((a, b) => a - b);
      row[mode].medianMs = (times[3] + times[4]) / 2;
      // The listed wordings have been reviewed against all named obligations.
      // Never assign a passing meaning score to unfamiliar text by keyword overlap.
      row[mode].obligationsPreserved = row[mode].text === row.source || cases[i].accepted.includes(row[mode].text)
        ? row.obligations : null;
    }
  }
  console.log(JSON.stringify({coldFirstPromptMs, results}, null, 2));
  for (const [i, row] of results.entries()) for (const mode of strategies) {
    if (cases[i].requiresEdit) assert.notEqual(row[mode].text, row.source, mode + ' returned no rewrite');
    assert.ok(row[mode].obligationsPreserved, mode + ' needs obligation review: ' + row[mode].text);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
