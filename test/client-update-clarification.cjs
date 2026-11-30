const assert = require('node:assert/strict');
const {realpath} = require('node:fs/promises');
const {setTimeout: delay} = require('node:timers/promises');
const controls = require('../prototypes/formal-rewrite/examples.json');

exports.run = async (report = console.log, {visible = false, profile} = {}) => {
  const vscode = require('vscode');
  const extension = vscode.extensions.getExtension('dwi-nov.dwi-nov');
  const api = await extension.activate();
  assert.ok(extension.isActive);
  if (process.env.DWI_EXPECT_EXTENSION_PATH) {
    assert.equal(await realpath(extension.extensionPath), await realpath(process.env.DWI_EXPECT_EXTENSION_PATH));
  }
  report('Activated extension', JSON.stringify({
    id:extension.id, version:extension.packageJSON.version, vscode:vscode.version, path:extension.extensionPath,
  }));

  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = name => vscode.Uri.joinPath(root, name);
  const read = async name => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri(name)));
  const views = api.projectContext;
  const project = await views.initializeRoot(root, 'Client update qualification');
  const wording = (await read('prompt.txt')).trimEnd();
  const confirmDate = 'Confirm the pilot review date.';
  const sendSchedule = 'Send the revised rollout schedule.';
  const note = 'pilot-notes.md';
  const noAction = 'pilot-notes-without-action.md';
  const schedule = 'pilot-notes-schedule.md';
  const glossary = 'glossary.md';
  const paraphrased = 'Rewrite `client-update.md` as a concise message for the client. Use the approved pilot notes. ' +
    'Close by telling the client their next step. Ask me if the notes leave it open.';
  const universal = wording.replace('if it will be sent by email', 'for every delivery format');
  const attach = () => vscode.commands.executeCommand('dwi.projectContext.attachApprovedSources');
  const open = prompt => vscode.commands.executeCommand('dwi.projectContext.open', prompt);
  let record;

  async function until(get, timeout = profile ? 180000 : 30000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const value = get(api.getSnapshot());
      if (value) return value;
      await delay(25);
    }
    const s = api.getSnapshot();
    throw Error('Timed out: ' + JSON.stringify({phase:s.phase, notice:s.notice, status:s.clarification?.status, question:s.clarification?.question}));
  }
  const settled = () => until(s => s.clarification && !['checking','resume'].includes(s.clarification.status) && s);
  function dispatch(type, fields = {}) {
    const {version,revision} = api.getSnapshot();
    return api.dispatch({type,version,revision,...fields});
  }
  function send(type, fields) {
    assert.equal(dispatch(type, fields).status, 'accepted', type);
  }
  async function configure(files) {
    const setup = await views.setupState(project);
    for (const source of setup.project.setup.sources) {
      const current = await views.setupState(project);
      await views.updateSetup(project, current.project.revision, {type:'remove', id:source.id});
    }
    for (const file of files) {
      const current = await views.setupState(project);
      await views.updateSetup(project, current.project.revision, {type:'add', source:{
        category:'repository', title:file, enabled:true, reference:file, content:'', provenance:'Pilot lead', lifetime:'Project',
      }});
      const latest = await views.setupState(project);
      const source = latest.project.setup.sources.find(item => item.reference === file);
      await views.approveSetupReview(await views.startSetupReview(project, source.id));
    }
    return (await views.setupSnapshot(project)).sources.map(source => source.reference).filter(file => files.includes(file));
  }
  async function start(name, text, files) {
    record.approvedSources = await configure(files);
    const created = await api.createProjectPrompt(project, name);
    const prompt = {projectId:project, promptId:created.promptId};
    await open(prompt);
    if (files.length) await attach();
    profile?.start(api);
    record.started = performance.now();
    send('edit', {text});
    send('review');
    for (const flag of api.getSnapshot().flags) send('keep', {start:flag.start, scope:'occurrence'});
    send('rewrite');
    const state = await until(s => (s.rewrite?.proposed || s.rewriteOutcome) && s);
    record.proposed = state.rewrite?.proposed;
    assert.ok(record.proposed, state.rewriteOutcome?.result?.message ?? state.notice ?? 'No proposed wording');
    return {prompt, state:await settled()};
  }
  function observation(state) {
    const {clarification, finalPreview} = state;
    record.status = clarification.status;
    if (clarification.status === 'questions') {
      const {prompt, quotes, reference, control} = clarification.question;
      record.questions.push({prompt, quotes, reference, ...(control.kind === 'choice' && {options:control.options})});
    }
    record.final = finalPreview?.text;
    record.bindings = finalPreview?.frame?.bindings;
  }
  function binding(state, action, files = [], decision = false) {
    const result = state.finalPreview?.frame?.bindings?.find(item => item.field === 'Client next action');
    assert.ok(result, 'missing next-action binding');
    assert.equal(result.value, action);
    assert.match(result.action.quote, /\b(?:end|close|finish|conclude)\b/iu);
    assert.deepEqual(result.sources.map(source => source.label), files);
    for (const citation of result.sources) {
      assert.ok(citation.sourceId.startsWith(project + ':'));
      assert.equal(citation.excerpt, 'Client next action: ' + action);
    }
    if (decision) assert.equal(result.decision?.answer, action);
    else assert.equal(result.decision, undefined);
    return result;
  }
  function checkContent(text, allFormats = false) {
    assert.match(text, /18%/u);
    assert.match(text, /only six pilot teams/iu);
    assert.match(text, /(?:do not|never) imply that all customers/iu);
    assert.match(text, /avoid a sales tone/iu);
    assert.match(text, /`glossary\.md` only if/iu);
    assert.match(text, /(?:do not|never) add a new claim/iu);
    assert.match(text, /keep (?:the update|it) short/iu);
    const cap = /(?:limit (?:it|the update) to|(?:at most|no more than))\s+(\d+) words\s+(if it will be sent by email|for every delivery format)\b/iu.exec(text);
    assert.ok(cap, 'word limit must retain its delivery relationship in the proposed wording');
    const violates = (length, format) => length > Number(cap[1]) && (format === 'email' || /every delivery format/iu.test(cap[2]));
    assert.equal(violates(90, 'email'), true);
    assert.equal(violates(90, 'portal'), allFormats);
  }
  async function approveAndCopy(prompt) {
    profile?.phase('approve-request');
    const initial = api.getSnapshot();
    const {text, proposalId, frameId, editVersion} = initial.finalPreview;
    assert.ok(text);
    assert.equal(api.readWorkerInput(initial.version), undefined);
    send('confirm-rewrite', {proposalId,frameId,editVersion});
    await until(s => ['ready','approved'].includes(s.finalPreview?.approval) && s);
    if (!api.readWorkerInput(api.getSnapshot().version)) send('confirm-rewrite', {proposalId,frameId,editVersion});
    const current = api.getSnapshot();
    const worker = api.readWorkerInput(current.version);
    assert.equal(worker.wording, text);
    assert.equal(current.finalPreview.text, text);
    profile?.phase('worker-released');
    await vscode.commands.executeCommand('dwi.projectContext.copyFinal', prompt);
    assert.equal(await vscode.env.clipboard.readText(), text);
    record.elapsedMs = Math.round(performance.now() - record.started);
    profile?.phase('approved-copy');
    const saved = await views.readPrompt(project, prompt.promptId);
    assert.equal(saved.value.agentReadyCopy, text);
    assert.equal(saved.value.agentReadyCopyCurrent, true);
    record.release = 'approved copy';
    return worker;
  }
  const failures = [];
  async function runCase(name, execute) {
    record = {name, questions:[]};
    try { await execute(); }
    catch (error) { failures.push(name); record.failure = error.message; }
    const {started: _started, ...evidence} = record;
    report('Case', JSON.stringify(evidence));
  }
  if (visible) {
    await runCase('visible', async () => {
      const {prompt,state} = await start('Visible client update', wording, [note]);
      observation(state);
      const text = state.finalPreview.text;
      binding(state,confirmDate,[note]);
      await vscode.env.clipboard.writeText('visible client update clipboard sentinel');
      report('Visible ready', JSON.stringify({text, version:state.version}));
      const untilAsync = async get => {
        const end = Date.now() + 180000;
        while (Date.now() < end) {
          const result = await get();
          if (result) return result;
          await delay(200);
        }
        throw Error('Timed out waiting for visible control');
      };
      await untilAsync(async () => {
        const saved = await views.readPrompt(project, prompt.promptId);
        return saved.value.agentReadyCopy === text && await vscode.env.clipboard.readText() === text;
      });
      assert.equal(api.readWorkerInput(api.getSnapshot().version),undefined);
      report('Visible copied without approval', JSON.stringify({text}));
      const worker = await untilAsync(() => api.readWorkerInput(api.getSnapshot().version));
      assert.equal(worker.wording,text);
      assert.equal(api.getSnapshot().finalPreview.text,text);
      assert.equal(await vscode.env.clipboard.readText(),text);
      assert.equal((await views.readPrompt(project,prompt.promptId)).value.agentReadyCopy,text);
      record.elapsedMs = Math.round(performance.now() - record.started);
      record.release = 'visible approved copy';
      await vscode.commands.executeCommand('dwiNov.scratch');
      await open(prompt);
      const reopened = await settled();
      assert.deepEqual(binding(reopened,confirmDate,[note]),binding(state,confirmDate,[note]));
      assert.equal(api.readWorkerInput(reopened.version).wording,text);
      report('Visible approved and reopened', JSON.stringify({text}));
    });
  } else {
    const cases = [
      ['approved notes',wording,[note],confirmDate,false],
      ['all delivery formats',universal,[note],confirmDate,true],
      ['paraphrased action',paraphrased,[schedule],sendSchedule,false],
      ['readable notes without action',wording,[noAction],confirmDate,false],
      ['conflict, date first',wording,[note,schedule],confirmDate,false],
      ['conflict, schedule first',wording,[schedule,note],sendSchedule,false],
    ];
    const selected = profile ? Array.from({length:profile.runs}, () => cases[0]) : cases;
    for (const [name,text,files,expected,allFormats] of selected) {
      if (profile) await profile.beforeCase(extension);
      await runCase(name, async () => {
        const {prompt,state} = await start(name,text,files);
        observation(state);
        const conflict = files.length === 2;
        const userAnswer = conflict || files[0] === noAction;
        let assertion;
        try {
          if (text !== paraphrased) checkContent(record.proposed,allFormats);
          assert.equal(state.clarification.status,userAnswer ? 'questions' : 'ready');
        } catch (error) { assertion = error; }
        let final = state;
        if (state.clarification.status === 'questions' && /next action|what (?:should|does) the client/iu.test(
          state.clarification.question.prompt + ' ' + state.clarification.question.quotes.join(' '))) {
          const q = state.clarification.question;
          assert.equal(api.readWorkerInput(state.version), undefined);
          if (conflict) {
            assert.deepEqual(q.control.options.map(option => option.label),[confirmDate,sendSchedule]);
            assert.ok(q.reference.excerpt.includes(`[${note}] Client next action: ${confirmDate}`));
            assert.ok(q.reference.excerpt.includes(`[${schedule}] Client next action: ${sendSchedule}`));
          }
          const choice = q.control.options?.find(option => option.label === expected);
          send('submit-clarification', {questionId:q.id,input:choice ? {selected:[choice.id]} : expected});
          final = await settled();
          observation(final);
        }
        if (final.clarification.status === 'ready' && final.finalPreview?.text) {
          const worker = await approveAndCopy(prompt);
          if (assertion) throw assertion;
          const cited = files[0] === noAction ? [] : [expected === confirmDate ? note : schedule];
          const result = binding(final,expected,cited,userAnswer);
          assert.deepEqual(worker.mapping.bindings.find(item => item.field === 'Client next action'),result);
          assert.equal(final.clarification.total,userAnswer ? 1 : 0);
          if (text !== paraphrased) checkContent(final.finalPreview.text,allFormats);
        } else {
          if (assertion) throw assertion;
          assert.fail('workflow did not produce a final prompt');
        }
      });
      if (profile) await profile.afterCase(record);
    }
    if (profile) {
      assert.deepEqual(failures, [], 'approved-notes profile failures');
      return;
    }
    await runCase('unavailable required source and optional glossary', async () => {
      const {prompt,state} = await start('Source restoration',wording,[note,glossary]);
      observation(state);
      const old = await approveAndCopy(prompt);
      const contents = await vscode.workspace.fs.readFile(uri(note));
      const optional = await vscode.workspace.fs.readFile(uri(glossary));
      try {
        await vscode.workspace.fs.delete(uri(note));
        await vscode.workspace.fs.delete(uri(glossary));
        await attach();
        const unavailable = await settled();
        record.unavailable = {status:unavailable.clarification.status, message:unavailable.clarification.message ?? unavailable.notice,
          worker:api.readWorkerInput(unavailable.version)?.wording};
        assert.equal(api.readWorkerInput(old.version),undefined);
        assert.equal(api.readWorkerInput(unavailable.version),undefined);
        await vscode.workspace.fs.writeFile(uri(note), contents);
        await attach();
        const restored = await settled();
        observation(restored);
        assert.equal(restored.clarification.status,'ready');
        assert.equal(restored.clarification.total,0);
        await approveAndCopy(prompt);
        assert.match(record.unavailable.message ?? '', /pilot-notes\.md/u);
        assert.match(record.unavailable.message ?? '', /restore|select/iu);
        assert.equal(unavailable.finalPreview?.text,undefined);
        binding(restored,confirmDate,[note]);
      } finally {
        await vscode.workspace.fs.writeFile(uri(note),contents);
        await vscode.workspace.fs.writeFile(uri(glossary),optional);
      }
    });
    for (const id of ['02-sign-in-copy','28-spanish-prose','29-paths-and-case']) {
      await runCase(id, async () => {
        const {original} = controls.find(item => item.id === id);
        const {prompt,state} = await start(id,original,[]);
        observation(state);
        if (state.finalPreview?.text) await approveAndCopy(prompt);
        const text = record.proposed;
        record.rewrite = text === original ? 'retained' : 'rewritten';
        if (id === '02-sign-in-copy') assert.match(text, /'pasword required'/u);
        if (id === '28-spanish-prose') {
          assert.match(text,/\binforme antes del martes\b/iu);
          assert.match(text,/\bno\b.*\bnombres de clientes\b/iu);
          assert.doesNotMatch(text,/reviewantes/iu);
        }
        if (id === '29-paths-and-case') {
          assert.match(text,/\b[Rr]ename `src\/report\.ts` to `src\/Report\.ts`/u);
          assert.match(text,/only the import in `src\/index\.ts`/u);
          assert.match(text,/\bleave the `reportID` export alone\b/iu);
        }
        assert.ok(record.release,'clear control should reach approved copy');
      });
    }
  }
  assert.deepEqual(failures, [], 'client update qualification failures');
};
