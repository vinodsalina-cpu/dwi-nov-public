// Run as the VS Code extensionTestsPath with test/fixtures/orders-import as workspace.
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {after: previous} = require('../prototypes/modernbert/formal-postgres-result.json');

exports.run = async () => {
  const vscode = require('vscode');
  const api = await vscode.extensions.getExtension('dwi-nov.dwi-nov').activate();
  const root = vscode.workspace.workspaceFolders[0].uri;
  const views = api.projectContext;
  const project = await views.initializeRoot(root, 'Orders import');
  const rules = 'PostgreSQL destination table: staging.orders\nUse DATABASE_URL for the PostgreSQL connection.';
  const initial = await views.setupState(project);
  await views.updateSetup(project, initial.project.revision, {type:'add', source:{
    category:'rules', title:'Orders storage rule', enabled:true, reference:'', content:rules, provenance:'Project maintainer', lifetime:'Project',
  }});
  const setup = await views.setupState(project);
  const rule = setup.project.setup.sources.find(item => item.title === 'Orders storage rule');
  await views.approveSetupReview(await views.startSetupReview(project, rule.id));
  const created = await api.createProjectPrompt(project, 'Orders ingestion');
  await vscode.commands.executeCommand('dwi.projectContext.open', {projectId:project, promptId:created.promptId});

  async function until(get) {
    const end = Date.now() + 45000;
    while (Date.now() < end) {
      const state = api.getSnapshot(), value = get(state);
      if (value) return value;
      await delay(30);
    }
    const state = api.getSnapshot();
    throw Error('Timed out: ' + JSON.stringify([state.phase, state.notice, state.clarification?.status, state.clarification?.message]));
  }
  function send(type, fields = {}) {
    const {version, revision} = api.getSnapshot();
    const result = api.dispatch({type, version, revision, ...fields});
    assert.equal(result.status, 'accepted', JSON.stringify({type, result}));
  }
  const settled = () => until(s => s.clarification && !['checking','resume'].includes(s.clarification.status) && s.clarification);
  send('edit', {text:previous.source});
  send('review');
  for (const flag of api.getSnapshot().flags) send('keep', {start:flag.start, scope:'occurrence'});
  send('rewrite');
  assert.equal((await settled()).status, 'ready');
  const proposal = api.getSnapshot().rewrite;
  assert.equal(proposal.proposed, previous.shared.text);

  const files = ['orders-api.md','schema.sql'];
  const content = [];
  for (const file of files) {
    const uri = vscode.Uri.joinPath(root, file);
    content.push(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
    await vscode.commands.executeCommand('dwiNov.attachRepositoryFile', uri);
  }
  let step = await settled();
  assert.equal(step.total, 3);
  assert.equal(step.question.quotes[0], 'PostgreSQL destination table');
  await vscode.commands.executeCommand('dwi.projectContext.attachApprovedSources');
  step = await settled();
  assert.equal(step.total, 2);
  const answers = [
    ['Existing ID policy', 'Update the existing row by id.'],
    ['Connection retry scope', 'API connection only'],
  ];
  for (const [label, answer] of answers) {
    assert.equal(step.status, 'questions');
    assert.equal(step.question.quotes[0], label);
    assert.equal(step.question.reference.label, 'orders-api.md');
    const choice = step.question.control.kind === 'choice';
    assert.equal(choice, label === 'Connection retry scope');
    const input = choice ? {selected:[step.question.control.options.find(o => o.label === answer).id]} : answer;
    console.log('Developer Q&A', JSON.stringify([step.question.prompt, answer]));
    send('submit-clarification', {questionId:step.question.id, input});
    step = await settled();
  }
  assert.equal(step.status, 'ready', JSON.stringify([step.question,step.message]));
  assert.deepEqual(step.decisions.map(d => d.answer), answers.map(a => a[1]));
  assert.equal(api.readWorkerInput(api.getSnapshot().version), undefined);
  const wording = [step.mapping.wording, 'Relevant Context', ...files.map((file,i) => '[Repository] ' + file + '\n' + content[i]), '[Rules] Orders storage rule\n' + rules].join('\n\n');
  send('confirm-rewrite', {proposalId:proposal.id, wording});
  await until(s => s.rewrite?.review.status === 'ready' && s.rewrite.review.wording === wording);
  if (!api.readWorkerInput(api.getSnapshot().version)) send('confirm-rewrite', {proposalId:proposal.id, wording});
  assert.equal(api.readWorkerInput(api.getSnapshot().version).wording, wording);
  console.log('Approved prompt', JSON.stringify(wording));
  await vscode.commands.executeCommand('dwiNov.scratch');
  await vscode.commands.executeCommand('dwi.projectContext.open', {projectId:project, promptId:created.promptId});
  assert.equal(api.readWorkerInput(api.getSnapshot().version).wording, wording);
  const exact = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root,'approved-prompt.txt')));
  assert.equal(wording, exact);
  const saved = await views.readPrompt(project, created.promptId);
  await views.savePrompt(project, created.promptId, saved.value.checkpoint, saved.revision, wording);
  await vscode.commands.executeCommand('dwi.projectContext.copyFinal', {projectId:project, promptId:created.promptId});
  assert.equal(await vscode.env.clipboard.readText(), wording);
};
