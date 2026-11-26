const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { FileRecordStore, RecordCorruptionError } = require('../out/project-context/file-store');

const safePart = value => Buffer.from(value, 'utf8').toString('hex');

const execFile = promisify(require('node:child_process').execFile);
const key = { kind: 'prompt', projectId: 'project-A_1', promptId: 'prompt~A' };
const input = (title, value) => ({ summary: { title, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }, value });
async function fixture(fn) {
	const root = await mkdtemp(join(tmpdir(), 'dwi context store '));
	try { await fn(root); } finally { await rm(root, { recursive: true, force: true }); }
}

describe('FileRecordStore', () => {
	it('isolates unsafe identifiers, supports creates and expected-version conflicts across store objects', async () => fixture(async root => {
		const legacy = join(root, 'prototype.sqlite'); await writeFile(legacy, 'must remain opaque');
		const a = new FileRecordStore(root); const b = new FileRecordStore(root);
		const [one, other] = await Promise.all([a.write(key, null, input('one', { body: 'private' })), b.write(key, null, input('other', {}))]);
		assert.equal([one, other].filter(x => x.kind === 'saved').length, 1);
		assert.equal([one, other].filter(x => x.kind === 'conflict').length, 1);
		const current = await a.read(key); assert.equal(current.revision, 1);
		const [left, right] = await Promise.all([a.write(key, 1, input('left', 1)), b.write(key, 1, input('right', 2))]);
		assert.equal([left, right].filter(x => x.kind === 'saved').length, 1);
		assert.equal([left, right].filter(x => x.kind === 'conflict').length, 1);
		assert.equal((await a.read(key)).revision, 2);
		assert.equal((await a.list('prompt', key.projectId)).length, 1);
		assert.equal(await readFile(legacy, 'utf8'), 'must remain opaque');
		assert.equal((await a.list('prompt', 'different-project')).length, 0);
	}));

	it('does not replace incomplete or malformed committed slots and recovers latest valid history read-only', async () => fixture(async root => {
		const store = new FileRecordStore(root);
		await store.write(key, null, input('first', { v: 1 })); await store.write(key, 1, input('second', { v: 2 }));
		const dir = join(root, 'projects', safePart(key.projectId), 'prompts', safePart(key.promptId));
		await writeFile(join(dir, '2', 'metadata.json'), '{');
		await mkdir(join(dir, '3'));
		const recovered = await store.read(key);
		assert.equal(recovered.revision, 1); assert.equal(recovered.recovered, true);
		assert.equal((await store.write(key, 1, input('overwrite?', {}))).kind, 'conflict');
		assert.equal(await readFile(join(dir, '2', 'metadata.json'), 'utf8'), '{');
		await rm(join(dir, '1'), { recursive: true }); await rm(join(dir, '2'), { recursive: true });
		await assert.rejects(store.read(key), RecordCorruptionError);
		await assert.rejects(store.write(key, null, input('replacement', {})), RecordCorruptionError);
	}));

	it('keeps completion through tag changes without reviving or dropping a finalized copy', async () => fixture(async root => {
		const { ProjectContextService } = require('../out/project-context/service');
		const { ReviewWorkflow } = require('../out/core/review-workflow');
		const store = new FileRecordStore(root);
		const service = new ProjectContextService(store, { now: () => new Date().toISOString() });
		const workflow = new ReviewWorkflow();
		function dispatch(type, fields) {
			const { version, revision } = workflow.snapshot;
			assert.equal(workflow.dispatch({ type, version, revision, ...fields }).status, 'accepted');
		}
		dispatch('edit', { text: 'Preserve the source.' });
		dispatch('open-copy', { key: 'copy', base: 'Preserve the source.', text: 'Review the alternative.' });
		const checkpoint = workflow.exportCheckpoint();

		for (const initialCopy of [undefined, 'Exact reviewed wording']) {
			const promptId = initialCopy ? 'finalized' : 'manual';
			const promptKey = { ...key, promptId };
			let saved = (await store.write(promptKey, null, input(promptId, { schemaVersion: 1, checkpoint }))).record;
			const save = async (next, finalText) => {
				saved = await service.savePrompt(key.projectId, promptId, next, undefined, saved.revision, finalText);
			};
			const read = () => service.readAgentReadyCopy(key.projectId, promptId);
			if (initialCopy) await save(checkpoint, initialCopy);
			else saved = await service.markComplete(key.projectId, promptId);

			for (const tags of [{ task: 'TEST' }, { task: 'FIX', criticality: 'high' }, { criticality: 'high' }, undefined]) {
				const next = structuredClone(checkpoint);
				if (tags) next.tags = tags;
				next.branches[0].tags = { task: 'REUSE' };
				await save(next);
				assert.deepEqual(saved.value.checkpoint.tags, tags);
				assert.equal(saved.summary.completed, true);
				assert.equal(await read(), initialCopy);
			}

			const changed = structuredClone(checkpoint);
			changed.tags = { task: 'TEST' };
			changed.contextSources = [{ id: 'rule', label: 'Scope', category: 'rules', content: 'Preserve spacing.' }];
			await save(changed);
			assert.equal(saved.summary.completed, false, 'changing attached material in the same save reopens the draft');
			saved = await service.markComplete(key.projectId, promptId);
			await save({ ...changed, tags: { task: 'FIX' } });
			assert.equal(saved.summary.completed, true);
			assert.equal(await read(), undefined, 'retagging after manual completion cannot revive an obsolete copy');
		}
	}));

	it('checks legacy copy provenance across edits and manual completion', async () => fixture(async root => {
		const {ProjectContextService} = require('../out/project-context/service');
		const store = new FileRecordStore(root);
		const service = new ProjectContextService(store, {now: () => new Date().toISOString()});
		const old = {schemaVersion: 1, checkpoint: {schemaVersion: 1, branches: [], text: 'first'}};
		const final = {...old, agentReadyCopy: 'Exact final wording'};
		const edited = {...final, checkpoint: {...old.checkpoint, text: 'revised'}};
		async function write(revision, value, completed, updatedAt) {
			const next = input('Legacy', value);
			Object.assign(next.summary, {completed, updatedAt});
			assert.equal((await store.write(key, revision, next)).kind, 'saved');
		}
		const first = '2026-01-02T00:00:00.000Z', later = '2026-01-03T00:00:00.000Z';
		const read = () => service.readAgentReadyCopy(key.projectId, key.promptId);
		await write(null, old, false, first);
		await write(1, final, true, first);
		assert.equal(await read(), final.agentReadyCopy);
		await write(2, edited, false, later);
		await write(3, edited, true, later);
		assert.equal(await read(), undefined, 'manual completion cannot revive the earlier wording');
		await write(4, {...edited, checkpoint: {...edited.checkpoint, tags: {task: 'TEST'}}}, true, later);
		assert.equal(await read(), undefined, 'a metadata-only legacy save cannot prove that stale wording was finalized');
		await service.savePrompt(key.projectId, key.promptId, edited.checkpoint, undefined, 5, 'Reviewed revision');
		assert.equal(await read(), 'Reviewed revision');
	}));

	it('lists summaries without opening payloads and isolates bad items', async () => fixture(async root => {
		const store = new FileRecordStore(root);
		await store.write(key, null, input('visible', { large: true }));
		const project = join(root, 'projects', safePart(key.projectId));
		const prompt = join(project, 'prompts', safePart(key.promptId));
		await writeFile(join(prompt, '1', 'payload.json'), '{broken');
		const headers = await store.list('prompt', key.projectId);
		assert.equal(headers.length, 1); assert.equal(headers[0].summary.title, 'visible');
		assert.deepEqual(Object.keys(headers[0]).sort(), ['key', 'revision', 'summary']);
		await assert.rejects(store.read(key), RecordCorruptionError);
		await assert.rejects(store.read({ kind: 'prompt', projectId: '../escape', promptId: 'evil' }), TypeError);
		await assert.rejects(store.write({ kind: 'project', projectId: '' }, null, input('bad', {})), TypeError);
	}));

	it('reads bounded project history newest first and skips invalid payloads and incomplete slots', async () => fixture(async root => {
		const store = new FileRecordStore(root);
		const project = { kind: 'project', projectId: key.projectId };
		for (let revision = 1; revision <= 3; revision++) {
			await store.write(project, revision === 1 ? null : revision - 1, input(`Revision ${revision}`, { revision }));
		}
		const dir = join(root, 'projects', safePart(project.projectId), 'project');
		await writeFile(join(dir, '2', 'payload.json'), '{broken');
		await mkdir(join(dir, '4'));
		await mkdir(join(dir, '.stage-in-progress'));
		assert.deepEqual((await store.readProjectRevisions(project.projectId, 5)).map(record => [record.revision, record.value.revision]), [[3, 3], [1, 1]]);
		assert.deepEqual((await store.readProjectRevisions(project.projectId, 1)).map(record => record.revision), [3]);
		assert.deepEqual(await store.readProjectRevisions(project.projectId, 0), []);
	}));

	it('stores case-distinct identifiers in distinct portable paths', async () => fixture(async root => {
		const store = new FileRecordStore(root);
		const upper = { kind: 'project', projectId: 'Project-A' };
		const lower = { kind: 'project', projectId: 'project-a' };
		assert.notEqual(safePart(upper.projectId), safePart(lower.projectId));
		assert.equal(safePart('a'.repeat(50)).length, 100);
		await store.write(upper, null, input('upper', { id: 'upper' }));
		await store.write(lower, null, input('lower', { id: 'lower' }));
		assert.equal((await store.read(upper)).value.id, 'upper');
		assert.equal((await store.read(lower)).value.id, 'lower');
		assert.equal((await store.list('project')).length, 2);
	}));

	it('serializes independent process revision races without replacing the winner', async () => fixture(async root => {
		const store = new FileRecordStore(root); await store.write(key, null, input('base', {}));
		const source = `const {FileRecordStore}=require(${JSON.stringify(join(process.cwd(), 'out/project-context/file-store'))}); const s=new FileRecordStore(process.argv[2]); s.write(${JSON.stringify(key)},1,{summary:{title:process.argv[3],createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-02T00:00:00.000Z'},value:{}}).then(x=>process.stdout.write(x.kind));`;
		const script = join(root, 'race.cjs'); await writeFile(script, source);
		const run = title => execFile(process.execPath, [script, root, title]);
		const results = await Promise.all([run('p1'), run('p2')]);
		assert.deepEqual(results.map(x => x.stdout).sort(), ['conflict', 'saved']);
		assert.equal((await store.read(key)).revision, 2);
	}));
});
