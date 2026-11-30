const test = require('node:test');
const assert = require('node:assert/strict');
const {render} = require('./render.cjs');

const edited = {wording: 'Update the API client.\r\nRequirements:\r\n- Retry 3 times.\r\n- Keep CSV.',
  originalSections: {requirements: ['Retry 3 times.', 'Keep CSV.']}, userEdits: {requirements: ['Retry once.', 'Keep CSV.']}};
test('replaces approved requirements in place and keeps surrounding wording and line endings', () => {
  assert.equal(render(edited).prompt, edited.wording.replace('Retry 3 times.', 'Retry once.'));
});
test('requires review when the superseded requirement also occurs outside its section', () => {
  assert.equal(render({...edited, wording: edited.wording + '\r\nRetry 3 times.'}).status, 'review');
});
test('requires review when the parsed list differs from the anchored list', () => {
  assert.equal(render({...edited, originalSections: {requirements: ['Retry 3 times.']}}).status, 'review');
});
test('preserves ordered repetitions and extra instructions', () => {
  for (const wording of ['Please check A. Then check B\nThen check B.\nPlease check A.',
    'Please check A. Check B\nCheck B.\nPlease check A.\nKeep C.']) {
    assert.equal(render({wording, originalSections: {}, userEdits: {}}).prompt, wording);
  }
});
test('removes a full echo in request-shaped prose', () => {
  const first = 'I need a CSV file. Keep the header';
  assert.equal(render({wording: first + '\nKeep the header.\nI need a CSV file.',
    originalSections: {}, userEdits: {}}).prompt, first);
});

function prose(wording, before, after) {
  return render({wording, originalSections: {requirements: [before]}, userEdits: {requirements: [after]}});
}

test('applies the Step 3 edit to the repeated PostgreSQL prose', () => {
  const [item] = require('./postgres-prose-edit.json');
  const expected = item.wording.split('\n')[0].replace('retry 3 times', 'retry once');
  assert.deepEqual(prose(item.wording, item.edit.from, item.edit.to), {status: 'ready', prompt: expected});
});
test('anchors the complete sentence and preserves other quantities and CRLF', () => {
  const wording = 'Fetch 3 batches. Retry 3 times.\r\nKeep 3 logs.';
  assert.equal(prose(wording, 'Retry 3 times.', 'Retry once.').prompt, wording.replace('Retry 3 times.', 'Retry once.'));
});
test('returns ambiguous, missing or embedded prose anchors to review', () => {
  for (const [wording, before] of [
    ['Retry 3 times. Reconnect. Retry 3 times.', 'Retry 3 times.'],
    ['Only retry 3 times.', 'retry 3 times.'],
    ['Retry 3 times per host.', 'Retry 3 times'],
    ['Keep the defaults.', 'Retry 3 times.'],
    ['Example: `Retry 3 times.`', 'Retry 3 times.'],
  ]) assert.equal(prose(wording, before, 'Retry once.').status, 'review');
});

test('merges Step 3 Objective and Requirements changes in the repeated PostgreSQL example', () => {
  const [{wording, originalSections}] = require('./results/inputs.json');
  const requirements = originalSections.requirements.map(row => row.replace('retry 3 times', 'retry once'));
  const objective = originalSections.objective[0].split('\n');
  const expected = wording.split('\n')[0].replace('retry 3 times', 'retry once').replace('around 50k', 'around 10k');
  for (const editedRows of [[0], [1], [0, 1]]) {
    const revised = objective.map((row, i) => editedRows.includes(i) ? row.replace('around 50k', 'around 10k') : row);
    for (const userEdits of [{objective: revised, requirements}, {requirements, objective: revised}]) {
      assert.deepEqual(render({wording, originalSections, userEdits}), {status: 'ready', prompt: expected});
    }
  }
});

test('conflicting edits to the same row count require review', () => {
  const [{wording, originalSections}] = require('./results/inputs.json');
  const objective = originalSections.objective[0].split('\n').map((row, i) => row.replace('50k', i ? '20k' : '10k'));
  assert.equal(render({wording, originalSections, userEdits: {objective}}).status, 'review');
});
