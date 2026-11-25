const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setImmediate: tick } = require('node:timers/promises');
const { examples } = require('../prototypes/modernbert/export-examples.cjs');
const { applyEditResult, createEditRequest, createSourceSnapshot } = require('../out/core/edit-contract');
const { ModernBertWorker } = require('../out/core/modernbert-rewrite');
const { ReviewWorkflow } = require('../out/core/review-workflow');

const decoded = fs.readFileSync(process.env.DWI_DECODED, 'utf8').trim().split('\n').map(JSON.parse);
test('all Python-decoded operations and obligation frames pass the actual host contract', () => {
  for (const row of examples()) {
    const output = decoded.find(r => r.id === row.id);
    const applied = applyEditResult(row.request, output.result);
    assert.equal(applied.ok, true, JSON.stringify(applied.error));
    if (row.expectedText !== undefined) assert.equal(applied.value.text, row.expectedText, row.id);
    else assert.equal(applied.value.kind, 'needs-context');
  }
});

test('Python proposal enters review unchanged and still requires explicit approval', async () => {
  const row = examples().find(row => row.id === 'copy');
  const decodedResult = decoded.find(row => row.id === 'copy').result;
  const flow = new ReviewWorkflow({
    rewrite(request) {
      // Rebind the test fixture to this host job; boundary IDs are identical for the same text.
      const source = { id: request.source.id, revision: request.source.revision, digest: request.source.digest };
      return Promise.resolve({ ...decodedResult, jobId: request.jobId, source,
        obligations: { ...decodedResult.obligations, source } });
    },
    harper: async input => ({ ...input, findings: [] }),
  });
  const send = (type, payload = {}) => flow.dispatch({ type, version: flow.snapshot.version, revision: flow.snapshot.revision, ...payload });
  try {
    send('edit', { text: row.request.source.text }); send('review');
    for (const word of flow.snapshot.flags) send('keep', { start: word.start, scope: 'occurrence' });
    assert.equal(send('rewrite').status, 'accepted');
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(flow.snapshot.text, row.request.source.text);
    assert.equal(flow.snapshot.workerInput, undefined);
    assert.equal(flow.snapshot.rewrite.proposed, row.expectedText);
    assert.deepEqual(flow.snapshot.rewrite.result.edits, decodedResult.edits);
    assert.equal(send('confirm-rewrite', { proposalId: flow.snapshot.rewrite.id, wording: row.expectedText }).status, 'accepted');
    assert.equal(flow.snapshot.workerInput.approval.kind, 'proposal');
    assert.equal(flow.snapshot.workerInput.wording, row.expectedText);
  } finally { flow.cancel(); }
});

function worker() { return new ModernBertWorker({ python: process.env.DWI_PYTHON,
  checkpoint: process.env.DWI_CHECKPOINT, workingDirectory: path.resolve('prototypes/modernbert') }); }

test('trained tiny worker loads locally, reuses the process, binds jobs and unloads on dispose', async () => {
  const service = worker();
  try {
    let pid;
    for (const row of examples().slice(0, 3)) {
      const result = await service.rewrite(row.request, new AbortController().signal);
      const applied = applyEditResult(row.request, result);
      assert.equal(applied.ok, true, JSON.stringify(applied.error));
      assert.equal(result.jobId, row.request.jobId);
      assert.notEqual(result.kind, 'failed');
      if (pid) assert.equal(service.child.pid, pid); else pid = service.child.pid;
    }
    await service.dispose();
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  } finally { await service.dispose(); }
});

test('cancellation waits for process exit and a retry starts a fresh worker', async () => {
  const service = worker();
  try {
    const abort = new AbortController();
    const first = service.rewrite(examples()[0].request, abort.signal);
    const pid = service.child.pid;
    await assert.rejects(service.rewrite(examples()[1].request, new AbortController().signal), /busy/);
    abort.abort();
    await assert.rejects(first, /cancelled/);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    const request = createEditRequest(createSourceSnapshot({ id: 'short', revision: 0, text: 'Keep it.' }), 'retry');
    const result = await service.rewrite(request, new AbortController().signal);
    assert.equal(applyEditResult(request, result).ok, true);
    assert.notEqual(service.child.pid, pid);
  } finally { await service.dispose(); }
});

test('worker timeout and missing checkpoint fail without leaving a child', async () => {
  const service = new ModernBertWorker({ python: process.env.DWI_PYTHON, checkpoint: process.env.DWI_CHECKPOINT,
    workingDirectory: path.resolve('prototypes/modernbert'), timeoutMs: 1 });
  try {
    await assert.rejects(service.rewrite(examples()[0].request, new AbortController().signal), /timed out/);
    assert.equal(service.child, undefined);
  } finally { await service.dispose(); }
  const missing = new ModernBertWorker({ python: process.env.DWI_PYTHON, checkpoint: process.env.DWI_CHECKPOINT + '-missing',
    workingDirectory: path.resolve('prototypes/modernbert') });
  try { await assert.rejects(missing.rewrite(examples()[0].request, new AbortController().signal), /exited/); }
  finally { await missing.dispose(); }
});
