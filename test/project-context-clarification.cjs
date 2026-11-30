// Run in a VS Code extension host using a disposable copy of test/fixtures/orders-import.
const assert = require('node:assert/strict');
const {realpath} = require('node:fs/promises');
const {setTimeout: delay} = require('node:timers/promises');
const {after: previous} = require('../prototypes/modernbert/formal-postgres-result.json');

exports.run = async (report = console.log) => {
  const vscode = require('vscode');
  const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
  const api = await extension.activate();
  assert.equal(extension.isActive, true);
  if (process.env.DWI_EXPECT_EXTENSION_PATH) {
    assert.equal(await realpath(extension.extensionPath), await realpath(process.env.DWI_EXPECT_EXTENSION_PATH));
  }
  report('Activated extension', JSON.stringify({
    id: extension.id, version: extension.packageJSON.version, vscode: vscode.version, path: extension.extensionPath,
  }));
  const root = vscode.workspace.workspaceFolders[0].uri;
  const file = name => vscode.Uri.joinPath(root, name);
  const read = async name => new TextDecoder().decode(await vscode.workspace.fs.readFile(file(name)));
  const views = api.projectContext;
  const project = await views.initializeRoot(root, 'Orders import');
  const destinationField = 'PostgreSQL destination table';
  const ruleLabel = 'Orders storage rule';
  const line = table => destinationField + ': ' + table;
  const rule = table => line(table) + '\nUse DATABASE_URL for the PostgreSQL connection.';
  const answers = [
    ['Existing ID policy', 'Update the existing row by id.'],
    ['Connection retry scope', 'API connection only'],
  ];

  async function addRule(title, table) {
    const setup = await views.setupState(project);
    await views.updateSetup(project, setup.project.revision, {type:'add', source:{
      category:'rules', title, enabled:true, reference:'', content:rule(table), provenance:'Project maintainer', lifetime:'Project',
    }});
    const updated = await views.setupState(project);
    const source = updated.project.setup.sources.find(item => item.title === title);
    await approveRule(source.id);
    return source;
  }
  async function approveRule(id) {
    await views.approveSetupReview(await views.startSetupReview(project, id));
  }
  const storageRule = await addRule(ruleLabel, 'staging.orders');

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
  function dispatch(type, fields = {}) {
    const {version, revision} = api.getSnapshot();
    return api.dispatch({type, version, revision, ...fields});
  }
  function send(type, fields) {
    const result = dispatch(type, fields);
    assert.equal(result.status, 'accepted', JSON.stringify({type, result}));
  }
  const settled = () => until(s => s.clarification && !['checking','resume'].includes(s.clarification.status) && s.clarification);
  const attach = () => vscode.commands.executeCommand('dwi.projectContext.attachApprovedSources');
  function verifyMapping(step, table, source = storageRule) {
    assert.equal(step.status, 'ready', JSON.stringify([step.question,step.message]));
    const {frame, wording} = step.mapping;
    assert.ok(frame.graph?.nodes.length, 'the installed backend returned a semantic graph');
    const targets = frame.bindings?.filter(binding => binding.field === destinationField);
    assert.equal(targets?.length, 1, 'one active destination is bound to the save action');
    const [destination] = targets;
    assert.equal(destination.kind, 'target');
    assert.equal(destination.value, table);
    assert.deepEqual(destination.sources, [{sourceId:project + ':' + source.id, label:source.title, excerpt:line(table)}]);
    assert.match(destination.action.quote, /^save\b.*\bPostgreSQL\b/u);
    const duplicate = frame.bindings.find(binding => binding.field === 'Existing ID policy');
    assert.equal(duplicate.kind, 'condition');
    assert.deepEqual(duplicate.action, destination.action);
    assert.equal(duplicate.value, answers[0][1]);
    assert.ok(duplicate.decision.questionId);
    const retry = frame.bindings.find(binding => binding.field === 'Connection retry scope');
    assert.equal(retry.kind, 'scope');
    assert.equal(retry.action.quote, 'retry once');
    assert.equal(retry.quantity, 1);
    assert.equal(retry.value, answers[1][1]);
    assert.ok(retry.decision.questionId);
    for (const {action} of [destination, duplicate, retry]) {
      assert.equal(wording.slice(action.start, action.end), action.quote);
    }
    assert.deepEqual(step.decisions.slice(0, 2).map(d => d.answer), answers.map(a => a[1]));
    return destination;
  }
  async function open(prompt) {
    await vscode.commands.executeCommand('dwi.projectContext.open', prompt);
  }
  async function start(title) {
    const {promptId} = await api.createProjectPrompt(project, title);
    const prompt = {projectId:project, promptId};
    await open(prompt);
    send('edit', {text:previous.source});
    send('review');
    for (const flag of api.getSnapshot().flags) send('keep', {start:flag.start, scope:'occurrence'});
    send('rewrite');
    assert.equal((await settled()).status, 'ready');
    assert.equal(api.getSnapshot().rewrite.proposed, previous.shared.text);

    for (const name of ['orders-api.md','schema.sql']) {
      await vscode.commands.executeCommand('dwiNov.attachRepositoryFile', file(name));
    }
    let step = await settled();
    assert.equal(step.total, 3);
    assert.equal(step.question.quotes[0], destinationField);
    await attach();
    step = await settled();
    assert.equal(step.total, 2);
    for (const [label, answer] of answers) {
      assert.equal(step.status, 'questions');
      assert.equal(step.question.quotes[0], label);
      assert.equal(step.question.reference.label, 'orders-api.md');
      const choice = step.question.control.kind === 'choice';
      assert.equal(choice, label === 'Connection retry scope');
      const input = choice ? {selected:[step.question.control.options.find(option => option.label === answer).id]} : answer;
      send('submit-clarification', {questionId:step.question.id, input});
      step = await settled();
    }
    return {prompt, step};
  }
  async function confirm() {
    const snapshot = api.getSnapshot();
    const wording = snapshot.finalPreview?.text;
    assert.ok(wording);
    assert.equal(api.readWorkerInput(snapshot.version), undefined);
    const {proposalId, frameId, editVersion} = snapshot.finalPreview;
    const command = {proposalId, frameId, editVersion};
    send('confirm-rewrite', command);
    await until(s => s.rewrite?.review.status === 'ready' && s.rewrite.review.wording === wording);
    if (!api.readWorkerInput(api.getSnapshot().version)) send('confirm-rewrite', command);
    const approved = api.getSnapshot();
    const worker = api.readWorkerInput(approved.version);
    assert.equal(worker.wording, wording);
    assert.equal(approved.finalPreview.text, wording);
    assert.deepEqual(worker.mapping.bindings, approved.clarification.mapping.frame.bindings);
    return worker;
  }
  async function copy(prompt, wording) {
    await vscode.env.clipboard.writeText('clipboard sentinel');
    await vscode.commands.executeCommand('dwi.projectContext.copyFinal', prompt);
    assert.equal(await vscode.env.clipboard.readText(), wording);
    const saved = await views.readPrompt(project, prompt.promptId);
    assert.equal(saved.value.agentReadyCopy, wording);
    assert.equal(saved.value.agentReadyCopyCurrent, true);
    assert.equal(saved.value.checkpoint.proposal.confirmed, wording);
  }
  async function reopen(prompt) {
    await vscode.commands.executeCommand('dwiNov.scratch');
    await open(prompt);
    return settled();
  }

  const original = await start('Orders ingestion');
  verifyMapping(original.step, 'staging.orders');
  const golden = await read('approved-prompt.txt');
  assert.equal((await confirm()).wording, golden);
  verifyMapping(await reopen(original.prompt), 'staging.orders');
  assert.equal(api.readWorkerInput(api.getSnapshot().version).wording, golden);
  await copy(original.prompt, golden);
  report('Original golden prompt and clipboard matched byte for byte');

  const schema = await read('schema.sql');
  await vscode.workspace.fs.writeFile(file('schema.sql'), new TextEncoder().encode(
    schema + schema.slice(schema.indexOf('CREATE TABLE')).replace('staging.orders', 'staging.orders_archive')));
  const variant = await start('Orders ingestion, two tables');
  const before = verifyMapping(variant.step, 'staging.orders');
  const capturedPreview = api.getSnapshot().finalPreview;
  const approved = await confirm();
  await copy(variant.prompt, approved.wording);
  report('Before rule switch', JSON.stringify(before));

  const oldExcerpt = await views.setupSnapshot(project);
  const setup = await views.setupState(project);
  await views.updateSetup(project, setup.project.revision, {type:'edit', id:storageRule.id,
    source:{...storageRule, content:rule('staging.orders_archive')}});
  await approveRule(storageRule.id);
  const snapshots = await views.setupSnapshot(project);
  const historical = await views.setupSnapshot(project, snapshots.versions.find(item =>
    item.consentedAt === oldExcerpt.versions[0].consentedAt).revision);
  assert.deepEqual(historical.sources, [{reference:ruleLabel, excerpt:rule('staging.orders')}]);
  assert.equal(api.readWorkerInput(approved.version).wording, approved.wording, 'approval applies to the still-attached excerpt');

  await attach();
  const reattached = api.getSnapshot();
  assert.equal(api.dispatch({...capturedPreview, type:'confirm-rewrite'}).status, 'stale');
  assert.equal(api.readWorkerInput(approved.version), undefined);
  assert.equal(api.readWorkerInput(reattached.version), undefined);
  assert.equal(reattached.clarification?.mapping, undefined);
  report('Approval expired at reattachment', JSON.stringify({approved:approved.version, reattached:reattached.version}));
  const switched = await settled();
  const after = verifyMapping(switched, 'staging.orders_archive');
  assert.deepEqual(switched.questionIds, variant.step.questionIds);
  report('After rule switch', JSON.stringify(after));
  const current = api.getSnapshot();
  assert.equal(api.readWorkerInput(current.version), undefined);
  assert.match(current.finalPreview.text, /^CREATE TABLE staging\.orders \(/mu);
  assert.doesNotMatch(current.finalPreview.text, /^PostgreSQL destination table: staging\.orders$/mu);
  const revised = await confirm();
  await copy(variant.prompt, revised.wording);
  const reopened = await reopen(variant.prompt);
  assert.deepEqual(verifyMapping(reopened, 'staging.orders_archive'), after);
  assert.equal(api.getSnapshot().finalPreview.text, revised.wording);
  assert.equal(api.readWorkerInput(api.getSnapshot().version).wording, revised.wording);

  const conflictingRule = await addRule('Alternative storage rule', 'staging.orders');
  await attach();
  const conflict = await settled();
  assert.equal(conflict.status, 'questions');
  assert.equal(conflict.total, answers.length + 1);
  assert.deepEqual(conflict.decisions, switched.decisions);
  assert.equal(conflict.question.quotes[0], destinationField);
  assert.deepEqual(conflict.question.control.options.map(option => option.label), ['staging.orders','staging.orders_archive']);
  assert.equal(conflict.question.reference.excerpt, '[Alternative storage rule] ' + line('staging.orders') + '\n[Orders storage rule] ' + line('staging.orders_archive'));
  assert.equal(api.readWorkerInput(api.getSnapshot().version), undefined);
  assert.equal(dispatch('keep-draft', {proposalId:api.getSnapshot().rewrite.id}).status, 'blocked');
  send('submit-clarification', {questionId:conflict.question.id, input:{selected:[conflict.question.control.options[0].id]}});
  const resolution = verifyMapping(await settled(), 'staging.orders', conflictingRule);
  assert.deepEqual(resolution.decision, {questionId:conflict.question.id, answer:'staging.orders'});
  assert.equal(api.readWorkerInput(api.getSnapshot().version), undefined);
  report('Conflict resolution', JSON.stringify(resolution));
};
