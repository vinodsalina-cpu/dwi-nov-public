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
