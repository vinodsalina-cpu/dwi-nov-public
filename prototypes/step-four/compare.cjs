const fs = require('node:fs');
const {promptPreview} = require('../../out/core/clarification');
const {mappingSections} = require('../../out/core/mapping-summary');
const {render} = require('./render.cjs');

const [framesPath, inputsPath, outputsPath] = process.argv.slice(2);
const rows = JSON.parse(fs.readFileSync(framesPath, 'utf8'));
const inputs = [];
const outputs = [];
for (const {id, status, wording, parsed, frame} of rows) {
  if (status !== 'ready') throw Error(id + ' is ' + status);
  const input = {id, wording, originalSections: mappingSections(parsed, parsed, wording), userEdits: frame.reviewFields ?? {}};
  inputs.push(input);
  const current = promptPreview({frame, parsed}, wording).text;
  if (current === undefined) throw Error(id + ' still has an open preview question');
  outputs.push({id, current, deterministic: render(input)});
}
fs.writeFileSync(inputsPath, JSON.stringify(inputs, null, 2) + '\n');
fs.writeFileSync(outputsPath, JSON.stringify(outputs, null, 2) + '\n');
