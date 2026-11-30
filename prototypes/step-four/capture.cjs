const path = require('node:path');
const {ModernBertWorker} = require('../../out/core/modernbert-rewrite');
const {mapWithModernBert} = require('../../out/core/prompt-mapping');
const {assessStepThree, newHistory, saveStepThreeMapping} = require('../../out/core/step-three');
const {mappingSections} = require('../../out/core/mapping-summary');

async function capture(cases) {
  const worker = new ModernBertWorker({node: process.execPath, script: path.resolve('out/core/modernbert/worker.js'), workingDirectory: path.resolve('out/modernbert')});
  try {
    const snapshots = [];
    for (const item of cases) {
      const history = newHistory(item.wording);
      const services = {map: (wording, signal, id) => mapWithModernBert(worker, wording, signal, id)};
      const assess = () => assessStepThree(history, services, item.id, new AbortController().signal);
      let assessment = await assess();
      if (item.edit) {
        const {frame, parsed, wording} = assessment.mapping;
        const {requirements} = mappingSections(frame, parsed, wording);
        if (!requirements.includes(item.edit.from)) throw Error('Original requirement absent: ' + JSON.stringify(requirements));
        const fields = {requirements: requirements.map(line => line === item.edit.from ? item.edit.to : line)};
        const edited = saveStepThreeMapping(assessment.mapping, fields);
        history.mappingEdits = {wording, fields: edited.frame.reviewFields};
        assessment = await assess();
      }
      snapshots.push({id: item.id, status: assessment.status, ...assessment.mapping, questions: history.path.map(s => s.question.prompt)});
    }
    return snapshots;
  } finally {
    await worker.dispose();
  }
}
if (require.main === module) capture(process.argv[2] ? require(path.resolve(process.argv[2])) : require('./examples.json')).then(rows => console.log(JSON.stringify(rows, null, 2))).catch(error => {console.error(error); process.exitCode = 1;});
