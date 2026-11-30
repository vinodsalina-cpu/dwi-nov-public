const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sentences, replaceSentences} = require('../out/core/formal-sentences');
const {copyeditSentence} = require('../out/core/formal-copyedit');
const {bundledFormal} = require('../out/core/bundled-formal');
const {applyEditResult, sourceRef, sourceRange} = require('../out/core/edit-contract');
const {createRewriteRequest} = require('../out/core/rewrite-request');

test('lowercase starts split at true boundaries and retain literal offsets and layout', () => {
  const input = '  Ask Dr. smith about v1.2 and e.g. dates. then send it.\r\n\r\nStop!  ';
  const units = sentences(input);
  assert.deepEqual(units.map(u => u.text), ['Ask Dr. smith about v1.2 and e.g. dates.', 'then send it.', 'Stop!']);
  for (const u of units) assert.equal(input.slice(u.start, u.end), u.text);
  assert.equal(replaceSentences(input, units, units.map(u => u.text)), input);
});

test('findings select edits, and the actual verb choice reaches the assembled wording', async () => {
  const choices = [];
  const choose = async rest => { choices.push(rest); return 'supply'; };
  const edit = (s, flags) => copyeditSentence(s, new Set(flags), choose);
  const text = 'hey i need a brief report';
  assert.equal(await edit(text, ['repetition']), text);
  assert.equal(await edit(text, ['register']), 'Supply a brief report.');
  assert.deepEqual(choices, ['a brief report']);
  for (const s of ['I need a report signed.', 'I need to approve the report.', 'When ready, run the tests.', 'Return `api` exactly.']) {
    assert.equal(await edit(s, ['register','structure']), s);
  }
  assert.deepEqual(choices, ['a brief report']);
});

test('reject a model edit that deletes part of a word during whole-prompt assembly', async () => {
  const original = 'Give the complete report.';
  const request = createRewriteRequest({text: original, revision: 0}, 'regression', 'formal');
  const worker = {
    probe: async (_, kinds) => kinds.map(() => true),
    formalVerb: async () => 'provide',
    rewrite: async r => {
      const base = {schemaVersion: 1, jobId: r.jobId, source: sourceRef(r.source)};
      if (!r.jobId.endsWith('-whole')) return {...base, kind: 'unchanged'};
      assert.equal(r.source.text, 'Provide the complete report.');
      return {...base, kind:'proposal', edits:[{id:'truncate',kind:'delete',range:sourceRange(r.source, 5, 6)}]};
    },
  };
  for (const mode of ['shared', 'separate']) {
    const compared = await bundledFormal(worker, request, new AbortController().signal, mode);
    assert.equal(compared.original, original);
    assert.equal(applyEditResult(request, compared.result).value.text, 'Provide the complete report.');
  }
});

test('bundled formal review ignores a new quote around the entire request', async () => {
  const original = "The sign-in page says 'pasword required'. Correct the message.";
  const request = createRewriteRequest({text: original, revision: 0}, 'regression', 'quote');
  const worker = {
    probe: async (rows, kinds) => rows.flatMap(() => kinds.map(() => false)),
    formalVerb: async () => 'provide',
    rewrite: async r => ({
      schemaVersion: 1, jobId: r.jobId, source: sourceRef(r.source), kind:'proposal',
      edits: [
        {id:'open', kind:'insert', at:r.source.boundaries[0].id, content:[{kind:'text', text:'"'}]},
        {id:'close', kind:'insert', at:r.source.boundaries.at(-1).id, content:[{kind:'text', text:'"'}]},
      ],
    }),
  };
  const compared = await bundledFormal(worker, request, new AbortController().signal, 'shared');
  assert.equal(compared.result.kind, 'unchanged');
});

test('retry an over-budget shared probe with smaller sentence groups', async () => {
  const text = 'Check the source. Keep the number. Send the report.';
  const request = createRewriteRequest({text, revision:0}, 'regression', 'budget');
  const calls = [];
  const worker = {
    probe: async (rows, kinds) => {
      calls.push(rows);
      return rows.length > 1 ? {unsupported:'length'} : kinds.map(() => false);
    },
    formalVerb: async () => 'provide',
    rewrite: async r => ({schemaVersion:1, jobId:r.jobId, source:sourceRef(r.source), kind:'unchanged'}),
  };
  const result = await bundledFormal(worker, request, new AbortController().signal, 'shared');
  assert.equal(result.result.kind, 'unchanged');
  assert.deepEqual(calls.filter(rows => rows.length === 1).flat(), sentences(text).map(row => row.text));
});

test('preserve word boundaries and the operation on case-sensitive paths', async () => {
  for (const [text, start, length, replacement] of [
    ['Envíame el informe antes del martes.', 18, 0, 'review'],
    ['rename `src/report.ts` to `src/Report.ts`', 0, 6, 'Update'],
  ]) {
    const request = createRewriteRequest({text, revision:0}, 'regression', 'meaning');
    const worker = {
      probe: async (rows, kinds) => rows.flatMap(() => kinds.map(() => false)),
      formalVerb: async () => 'provide',
      rewrite: async r => {
        const edit = length ? {kind:'replace', range:sourceRange(r.source, start, start + length)} :
          {kind:'insert', at:r.source.boundaries.find(boundary => boundary.offset === start).id};
        return {schemaVersion:1, jobId:r.jobId, source:sourceRef(r.source), kind:'proposal',
          edits:[{id:'damaging', ...edit, content:[{kind:'text', text:replacement}]}]};
      },
    };
    const result = await bundledFormal(worker, request, new AbortController().signal, 'shared');
    assert.equal(applyEditResult(request, result.result).value.text, text);
  }
});
