// Sequential checkpoint comparison through the real worker and host edit contract.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { examples } = require('./export-examples.cjs');
const { applyEditResult } = require('../../out/core/edit-contract');
const { ModernBertWorker } = require('../../out/core/modernbert-rewrite');
const { values } = parseArgs({ options: {
  python: { type: 'string', default: '/home/coder/.dwi-modernbert-venv/bin/python' },
  checkpoint: { type: 'string' }, baseline: { type: 'string' }, control: { type: 'string' },
  output: { type: 'string' }, legacy: { type: 'boolean', default: false },
  'preserve-clarification': { type: 'boolean', default: false },
  previous: { type: 'boolean', default: false },
  'through-rewrites': { type: 'boolean', default: false },
  'through-gates': { type: 'boolean', default: false },
  'preserve-successes': { type: 'boolean', default: false },
} });
if (!values.checkpoint || !values.output) throw new Error('Provide --checkpoint and --output paths.');
if (values['preserve-clarification'] && !values.baseline) throw new Error('Clarification parity requires --baseline.');
if (values['preserve-successes'] && !values.baseline) throw new Error('Success preservation requires --baseline.');
const digest = text => createHash('sha256').update(text).digest('hex');
function questions(result, includeType = true) {
  return (result.questions ?? []).map(q => JSON.stringify([includeType ? q.question : null,
    q.evidence.map(r => [r.start, r.end]).sort()])).sort();
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function emptyStats() {
  return { examples: 0, hostAccepted: 0, correctOutcome: 0, textExamples: 0, exactText: 0,
    rewriteExamples: 0, exactRewrites: 0, keepExamples: 0, exactKeeps: 0, changedKeeps: 0,
    questionExamples: 0, exactQuestions: 0, exactQuestionBoundaries: 0, outcomes: {} };
}
async function measure(label, checkpoint, rows, dataset) {
  checkpoint = path.resolve(checkpoint);
  const relativeOutput = path.relative(checkpoint, path.resolve(values.output));
  if (!relativeOutput.startsWith('..') && !path.isAbsolute(relativeOutput)) throw new Error('Keep reports outside the immutable checkpoint.');
  const manifestBytes = fs.readFileSync(path.join(checkpoint, 'manifest.json'));
  const worker = new ModernBertWorker({ python: path.resolve(values.python), checkpoint, workingDirectory: __dirname });
  const report = { label, checkpoint, manifestSha256: digest(manifestBytes), training: JSON.parse(manifestBytes).training,
    cohorts: {}, examples: [] };
  try {
    for (const row of rows) {
      const result = await worker.rewrite(row.request, new AbortController().signal);
      const applied = applyEditResult(row.request, result);
      const stats = report.cohorts[row.cohort + '/' + row.split] ??= emptyStats();
      stats.examples++; stats.hostAccepted += Number(applied.ok);
      stats.correctOutcome += Number(applied.ok && result.kind === row.result.kind);
      stats.outcomes[result.kind] = (stats.outcomes[result.kind] ?? 0) + 1;
      const text = applied.ok && 'text' in applied.value ? applied.value.text : undefined;
      const exactText = row.expectedText !== undefined && text === row.expectedText;
      const exactQuestions = applied.ok && row.result.kind === 'needs-context' && result.kind === 'needs-context'
        && same(questions(result), questions(row.result));
      const exactBoundaries = applied.ok && row.result.kind === 'needs-context' && result.kind === 'needs-context'
        && same(questions(result, false), questions(row.result, false));
      if (row.expectedText !== undefined) { stats.textExamples++; stats.exactText += Number(exactText); }
      if (row.result.kind === 'proposal') { stats.rewriteExamples++; stats.exactRewrites += Number(exactText); }
      if (row.result.kind === 'unchanged') {
        stats.keepExamples++; stats.exactKeeps += Number(exactText);
        stats.changedKeeps += Number(text !== undefined && text !== row.request.source.text);
      }
      if (row.result.kind === 'needs-context') {
        stats.questionExamples++; stats.exactQuestions += Number(exactQuestions); stats.exactQuestionBoundaries += Number(exactBoundaries);
      }
      report.examples.push({ id: row.id, cohort: row.cohort, split: row.split, expectedKind: row.result.kind,
        kind: result.kind, hostAccepted: applied.ok, exactText, exactQuestions, exactBoundaries,
        ...(text === undefined ? {} : { text }), ...(result.questions ? { questions: result.questions } : {}),
        ...(applied.ok ? {} : { error: applied.error }), ...(result.message ? { message: result.message } : {}) });
    }
  } finally { await worker.dispose(); }
  const heads = spawnSync(values.python, ['-m', 'dwi_modernbert.evaluate', '--checkpoint', checkpoint, '--examples', dataset], {
    cwd: __dirname, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, HF_HUB_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false' },
  });
  if (heads.status !== 0) throw new Error(heads.stderr || String(heads.error));
  report.heads = JSON.parse(heads.stdout);
  if (digest(fs.readFileSync(path.join(checkpoint, 'manifest.json'))) !== report.manifestSha256) throw new Error('Checkpoint changed during evaluation.');
  return report;
}
async function main() {
  const rows = examples({ legacy: values.legacy, previous: values.previous, throughRewrites: values['through-rewrites'], throughGates: values['through-gates'] });
  const contents = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dwi-modernbert-compare-'));
  const dataset = path.join(temp, 'examples.jsonl');
  fs.writeFileSync(dataset, contents);
  const report = { scope: 'Authored cases, including related templates across splits. Legacy validation informed this iteration; expanded validation was excluded from optimizer updates.',
    datasetSha256: digest(contents), models: [] };
  try {
    for (const [label, checkpoint] of [['baseline', values.baseline], ['control', values.control], ['candidate', values.checkpoint]]) {
      if (!checkpoint) continue;
      const measured = await measure(label, checkpoint, rows, dataset);
      report.models.push(measured);
      console.log(JSON.stringify({ label, cohorts: measured.cohorts,
        insertion: Object.fromEntries(Object.entries(measured.heads).map(([key, value]) => [key, value.insertion])) }));
    }
    if (values['preserve-clarification']) {
      const baseline = report.models.find(m => m.label === 'baseline');
      const candidate = report.models.find(m => m.label === 'candidate');
      const checked = baseline.examples.filter(x => x.expectedKind === 'needs-context' || x.kind === 'needs-context');
      const changed = checked.filter(before => {
        const after = candidate.examples.find(x => x.id === before.id);
        return before.kind !== after.kind || !same(before.questions ?? [], after.questions ?? []);
      }).map(x => x.id);
      report.clarificationParity = { checked: checked.length, changed };
      console.log(JSON.stringify({ clarificationParity: report.clarificationParity }));
      if (changed.length) process.exitCode = 1;
    }
    if (values['preserve-successes']) {
      const baseline = report.models.find(m => m.label === 'baseline');
      const candidate = report.models.find(m => m.label === 'candidate');
      const checked = baseline.examples.filter(x => x.exactText || x.exactQuestions);
      const regressed = checked.filter(before => {
        const after = candidate.examples.find(x => x.id === before.id);
        return (before.exactText && !after.exactText) || (before.exactQuestions && !after.exactQuestions);
      }).map(x => x.id);
      report.successPreservation = { checked: checked.length, regressed };
      console.log(JSON.stringify({ successPreservation: report.successPreservation }));
      if (regressed.length) process.exitCode = 1;
    }
    fs.writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n');
    if (report.models.some(m => Object.values(m.cohorts).some(s => s.hostAccepted !== s.examples))) process.exitCode = 1;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
