'use strict';

const assert = require('node:assert/strict');
const { isProjectValue, isPromptValue } = require('../out/project-context/contracts');
const { ProjectContextError, ProjectContextService } = require('../out/project-context/service');
const { readProjectSetup } = require('../out/project-context/setup');

class MemoryStore {
  records = new Map();

  key(key) {
    return `${key.kind}:${key.projectId}:${key.promptId || ''}`;
  }

  async read(key) {
    const record = this.records.get(this.key(key));
    return record && structuredClone(record);
  }

  async list(kind, projectId) {
    return [...this.records.values()]
      .filter(record => record.key.kind === kind && (!projectId || record.key.projectId === projectId))
      .map(({ key, revision, summary }) => ({
        key: structuredClone(key),
        revision,
        summary: structuredClone(summary),
      }));
  }

  async write(key, expectedRevision, next) {
    const id = this.key(key);
    const old = this.records.get(id);
    if ((expectedRevision === null && old) ||
        (expectedRevision !== null && old?.revision !== expectedRevision)) {
      return { kind: 'conflict', current: old && structuredClone(old) };
    }

    const record = {
      key: structuredClone(key),
      revision: (old?.revision || 0) + 1,
      summary: structuredClone(next.summary),
      value: structuredClone(next.value),
    };
    this.records.set(id, record);
    return { kind: 'saved', record: structuredClone(record) };
  }
}

(async () => {
  let tick = 0;
  let id = 0;
  const store = new MemoryStore();
  const validatedSources = [];
  const host = {
    checkout: {
      checkoutKey: 'checkout-a',
      rootLabel: 'Repo A',
      rootLocator: 'opaque:a',
      fingerprint: 'f1',
    },
    promptId: () => `prompt-${++id}`,
    now: () => new Date(1700000000000 + tick++ * 1000).toISOString(),
    validateContextSource: source => {
      validatedSources.push(source.reference);
      return source.reference !== 'invalid-source';
    },
  };
  const firstWindow = new ProjectContextService(store, host);
  const secondWindow = new ProjectContextService(store, host);

  const [firstProject, secondProject] = await Promise.all([
    firstWindow.initialize(),
    secondWindow.initialize(),
  ]);
  assert.equal(firstProject.key.projectId, secondProject.key.projectId);
  assert.equal((await firstWindow.listProjects()).length, 1);
  const projectId = firstProject.key.projectId;

  const resolved = await firstWindow.prepareScope({
    candidates: [
      {
        projectId,
        location: '/work',
        active: true,
        containsActiveResource: true,
        depth: 1,
      },
      {
        projectId: 'nested',
        location: '/work/sub',
        active: true,
        containsActiveResource: true,
        depth: 2,
      },
      {
        projectId: 'sibling',
        location: '/work-other',
        active: true,
        containsActiveResource: false,
        depth: 1,
      },
    ],
    activeResource: '/work-other/file.ts',
  });
  assert.equal(resolved.projectId, 'nested');
  assert.equal(resolved.reason, 'deepest-active');

  const windowsResolved = await firstWindow.prepareScope({
    candidates: [
      {
        projectId: 'win-parent',
        location: 'C:\\Work',
        active: true,
        containsActiveResource: true,
        depth: 1,
        hostToken: 'preserved metadata',
      },
      {
        projectId: 'win-sibling',
        location: 'C:\\Work-old',
        active: true,
        containsActiveResource: false,
        depth: 1,
      },
    ],
    activeResource: 'C:\\Work-old\\file.ts',
  });
  assert.equal(windowsResolved.projectId, 'win-parent');

  const explicit = await firstWindow.prepareScope({
    candidates: [{ projectId, location: '/ignored', active: false }],
    explicitProjectId: projectId,
  });
  assert.equal(explicit.projectId, projectId);
  assert.equal((await firstWindow.prepareScope({
    candidates: [
      { projectId: 'one', location: '/a', active: true },
      { projectId: 'two', location: '/b', active: true },
    ],
  })).kind, 'ambiguous');

  const reviewed = {
    consentedAt: host.now(),
    basisFingerprint: 'f1',
    sources: [{
      reference: 'doc#1',
      excerpt: 'vetted excerpt',
      capturedAt: host.now(),
      fingerprint: 'f1',
    }],
  };
  await assert.rejects(
    () => firstWindow.approveContext(projectId, reviewed, 'f2'),
    ProjectContextError,
  );
  await assert.rejects(
    () => firstWindow.approveContext(projectId, {
      ...reviewed,
      sources: [{ ...reviewed.sources[0], reference: 'invalid-source' }],
    }, 'f1'),
    /runtime validation/,
  );
  assert.equal((await firstWindow.readProject(projectId)).revision, 1);
  const approved = await firstWindow.approveContext(projectId, reviewed, 'f1', 1);
  assert.deepEqual(validatedSources, ['invalid-source', 'doc#1']);
  assert.equal(firstWindow.contextFreshness(approved, 'f1'), 'fresh');
  assert.equal(firstWindow.contextFreshness(approved, 'f2'), 'stale');
  await assert.rejects(
    () => secondWindow.approveContext(projectId, reviewed, 'f1', 1),
    /Concurrent update conflict/,
  );

  const firstPrompt = await firstWindow.createPrompt(projectId, 'Prompt one', { state: 1 });
  const secondPrompt = await firstWindow.createPrompt(projectId, 'Prompt two');
  assert.equal((await firstWindow.listRecents(projectId)).length, 2);
  await firstWindow.touchPrompt(projectId, firstPrompt.key.promptId);
  const archivedPrompt = await firstWindow.archivePrompt(projectId, secondPrompt.key.promptId);
  await assert.rejects(() => firstWindow.touchPrompt(projectId, secondPrompt.key.promptId), /archived prompt/);
  await assert.rejects(() => secondWindow.markComplete(projectId, secondPrompt.key.promptId), /archived prompt/);
  assert.equal((await firstWindow.readPrompt(projectId, secondPrompt.key.promptId)).revision, archivedPrompt.revision);
  await assert.rejects(() => firstWindow.savePrompt(projectId, secondPrompt.key.promptId, { state: 3 }, undefined, archivedPrompt.revision), /archived prompt/);
  assert.deepEqual(
    (await firstWindow.listRecents(projectId)).map(record => record.key.promptId),
    [firstPrompt.key.promptId],
  );
  await firstWindow.restorePrompt(projectId, secondPrompt.key.promptId);
  await firstWindow.hideRecent(projectId, secondPrompt.key.promptId);
  assert.equal(
    (await firstWindow.listRecents(projectId))
      .some(record => record.key.promptId === secondPrompt.key.promptId),
    false,
  );
  assert.deepEqual(
    (await firstWindow.readPrompt(projectId, firstPrompt.key.promptId)).value.checkpoint,
    { state: 1 },
  );

  assert.ok((await firstWindow.listPrompts(projectId)).some(record => record.key.promptId === secondPrompt.key.promptId),
    'hiding a recent item preserves its project membership');
  const staleEditorRevision = (await firstWindow.readPrompt(projectId, firstPrompt.key.promptId)).revision;
  const newerEdit = await firstWindow.savePrompt(
    projectId,
    firstPrompt.key.promptId,
    { state: 2 },
    'Prompt one',
    staleEditorRevision,
  );
  assert.equal(newerEdit.revision, staleEditorRevision + 1);
  await assert.rejects(
    () => secondWindow.savePrompt(
      projectId,
      firstPrompt.key.promptId,
      { state: 3 },
      'Stale title',
      staleEditorRevision,
    ),
    /Concurrent update conflict/,
  );
  await assert.rejects(() => secondWindow.markComplete(projectId, firstPrompt.key.promptId, true, staleEditorRevision), /Concurrent update conflict/);
  await assert.rejects(() => secondWindow.restorePrompt(projectId, firstPrompt.key.promptId, staleEditorRevision), /Concurrent update conflict/);
  const afterStaleEdit = await firstWindow.readPrompt(projectId, firstPrompt.key.promptId);
  assert.deepEqual(afterStaleEdit.value.checkpoint, { state: 2 });
  assert.equal(afterStaleEdit.summary.title, 'Prompt one');
  const exactCopy = 'Review the parser documentation.\n\nRelevant Context\n\nRead README.md.\n';
  const completed = await firstWindow.savePrompt(projectId, firstPrompt.key.promptId, { state: 2 },
    undefined, afterStaleEdit.revision, exactCopy);
  assert.equal(completed.summary.completed, true);
  assert.equal(completed.value.agentReadyCopy, exactCopy);
  const touched = await secondWindow.touchPrompt(projectId, firstPrompt.key.promptId);
  assert.equal(touched.summary.updatedAt, completed.summary.updatedAt, 'opening is separate from saved recency');
  await assert.rejects(() => firstWindow.archivePrompt(projectId, firstPrompt.key.promptId, completed.revision), /Concurrent update conflict/);
  const savedAgain = await firstWindow.savePrompt(projectId, firstPrompt.key.promptId, { state: 2 }, undefined, touched.revision);
  assert.equal(savedAgain.summary.completed, true);
  const revised = await firstWindow.savePrompt(projectId, firstPrompt.key.promptId, { state: 3 }, undefined, savedAgain.revision);
  assert.equal(revised.summary.completed, false);
  assert.equal(revised.value.agentReadyCopy, exactCopy, 'new work preserves the last completed copy');

  await firstWindow.markComplete(projectId, firstPrompt.key.promptId);
  assert.equal(await firstWindow.readAgentReadyCopy(projectId, firstPrompt.key.promptId), undefined);
  const otherId = 'project-other';
  assert.equal((await firstWindow.listRecents(otherId)).length, 0);
  await assert.rejects(() => firstWindow.createPrompt(otherId, 'isolated'), ProjectContextError);

  const legacy = { initialized: true };
  let setupRecord = await firstWindow.saveDraftSetup(projectId, legacy);
  assert.deepEqual(readProjectSetup(setupRecord.value.draftSetup), {
    brief: { content: '', unknowns: [], evidenceRefs: [] }, sources: [],
  });
  const editSetup = async operation => {
    setupRecord = await firstWindow.updateProjectSetup(projectId, setupRecord.revision, operation);
    return readProjectSetup(setupRecord.value.draftSetup);
  };
  const brief = { content: 'Release brief', unknowns: ['Release date'], evidenceRefs: ['README.md'] };
  assert.deepEqual((await editSetup({ type: 'brief', brief })).brief, brief);
  assert.deepEqual(setupRecord.value.draftSetup.legacyDraftSetup, legacy);
  const template = { title: 'Design note', enabled: true, reference: '', content: 'Review the design', provenance: '', lifetime: '' };
  await editSetup({ type: 'add', source: { ...template, category: 'documents' } });
  await editSetup({ type: 'add', source: { ...template, category: 'rules' } });
  const { sources: [firstSource, ruleSource, nextSource] } = await editSetup({ type: 'add', source: { ...template, category: 'documents' } });
  assert.deepEqual((await editSetup({ type: 'move', id: nextSource.id, direction: -1 })).sources.map(source => source.id),
    [nextSource.id, ruleSource.id, firstSource.id]);
  assert.equal((await editSetup({ type: 'toggle', id: nextSource.id, enabled: false })).sources[0].enabled, false);
  await assert.rejects(() => secondWindow.updateProjectSetup(projectId, setupRecord.revision - 1,
    { type: 'remove', id: firstSource.id }), /Concurrent update conflict/);
  await assert.rejects(() => editSetup({ type: 'add', source: { ...template, category: 'connectors', reference: 'catalog' } }), /cannot contain inline text/);
  await assert.rejects(() => editSetup({ type: 'add', source: { ...template, category: 'repository', reference: '../secret', content: '' } }), /checkout-relative/);
  assert.deepEqual((await editSetup({ type: 'remove', id: firstSource.id })).sources.map(source => source.id),
    [nextSource.id, ruleSource.id]);

  const recoveredProject = structuredClone(await firstWindow.readProject(projectId));
  recoveredProject.recovered = true;
  store.records.set(store.key(recoveredProject.key), recoveredProject);
  assert.equal((await firstWindow.readProject(projectId)).key.projectId, projectId);
  await assert.rejects(() => firstWindow.saveDraftSetup(projectId, {}), /read-only/);

  const recoveredPrompt = structuredClone(await firstWindow.readPrompt(projectId, firstPrompt.key.promptId));
  recoveredPrompt.recovered = true;
  store.records.set(store.key(recoveredPrompt.key), recoveredPrompt);
  assert.equal((await firstWindow.readPrompt(projectId, firstPrompt.key.promptId)).key.promptId,
    firstPrompt.key.promptId);
  await assert.rejects(
    () => firstWindow.savePrompt(
      projectId,
      firstPrompt.key.promptId,
      {},
      undefined,
      recoveredPrompt.revision,
    ),
    /read-only/,
  );

  console.log('project-context core checks passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
