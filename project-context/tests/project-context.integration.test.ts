import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import test from "node:test";
import { SqliteProjectContextStore } from "../apps/bff/src/sqlite-store.js";
import { createApp } from "../apps/bff/src/index.js";
import { sourceSchema, type ProjectContext, type ProjectContextSource, type ProjectEvent, type ProjectSnapshot } from "@dwi/contracts";
import { fixtureProjectName, representativeSources } from "../dev/fixtures/source-adapter.js";

test("the packaged service accepts requests only from its extension host session", async t => {
  const store = new SqliteProjectContextStore(":memory:");
  const server = createApp({ store, authToken: "test-host-token" });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(close => server.close(() => close()));
    store.close();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const endpoint = `http://127.0.0.1:${address.port}/api/projects`;
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { authorization: "Bearer wrong-token" } })).status, 401);
  const response = await fetch(endpoint, { headers: { authorization: "Bearer test-host-token" } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
});

async function nextEvent(reader: ReadableStreamDefaultReader<Uint8Array>, decoder = new TextDecoder()) {
  let text = "";
  while (true) {
    const boundary = text.indexOf("\n\n");
    if (boundary >= 0) {
      const frame = text.slice(0, boundary); text = text.slice(boundary + 2);
      const data = frame.split("\n").find(line => line.startsWith("data: "))?.slice(6);
      if (data) return JSON.parse(data) as ProjectEvent;
    }
    const chunk = await reader.read();
    if (chunk.done) throw new Error("SSE stream ended before an event arrived.");
    text += decoder.decode(chunk.value, { stream: true });
  }
}

test("synthetic adapter keeps source identity, availability, representations and capabilities distinct", () => {
  assert.equal(fixtureProjectName, "DWI Representative Fixtures (Synthetic)");
  assert.ok(representativeSources.length >= 9);
  assert.ok(representativeSources.every(source => source.material.origin === "synthetic-development-fixture" && source.material.adapterId === "representative-source-fixtures-v1"));
  const materialVersions = representativeSources.map(source => `${source.material.sourceIdentity}:${source.material.version ?? "current"}`);
  assert.equal(new Set(materialVersions).size, representativeSources.length);
  assert.equal(representativeSources.filter(source => source.material.sourceIdentity === "fixture:observed:readme").length, 2, "one logical fixture source can expose separate current and stale versions");
  assert.ok(representativeSources.some(source => source.category === "connectors" && source.material.availability === "unavailable" && source.material.fallback));
  assert.ok(representativeSources.some(source => source.category === "mcp" && /no server was contacted/i.test(source.provenance ?? "")));
  assert.ok(representativeSources.some(source => source.category === "rules" && source.material.version === "v1"));
  assert.ok(representativeSources.some(source => source.category === "rules" && source.material.version === "v2"));
  assert.ok(representativeSources.some(source => source.status === "stale" && source.material.availability === "available"));
  assert.ok(representativeSources.some(source => source.capabilities.canEditContent && !source.capabilities.canConfigure));
  assert.ok(representativeSources.some(source => !source.capabilities.canEditContent && source.capabilities.canConfigure));
  assert.ok(representativeSources.some(source => source.content.length === 0));
  assert.ok(representativeSources.some(source => source.title.length > 100 && source.content.length > 1000));
});

test("Project Context manual setup, exact snapshot review, bounded collection, root consent, global order and persistence", async t => {
  const directory = mkdtempSync(join(tmpdir(), "dwi-context-flow-"));
  const rootAPath = join(directory, "checkout-a"); const rootBPath = join(directory, "checkout-b");
  mkdirSync(join(rootAPath, "src"), { recursive: true }); mkdirSync(rootBPath, { recursive: true });
  const rootA = realpathSync(rootAPath); const rootB = realpathSync(rootBPath);
  const original = `# Snapshot A\n${"a".repeat(25_000)}`;
  writeFileSync(join(rootA, "README.md"), original);
  writeFileSync(join(rootA, "src", "a.txt"), "A nested source file.");
  writeFileSync(join(rootA, "src", ".env"), "SHOULD_NOT_BE_READ=1");
  writeFileSync(join(rootA, "gone.txt"), "It will disappear after consent.");
  writeFileSync(join(rootA, "vanish.txt"), "An explicitly inspected file later disappears.");
  writeFileSync(join(rootA, "oversize.txt"), "x".repeat(64_001));
  let store = new SqliteProjectContextStore(join(directory, "context.sqlite"));
  let server = createApp({ store });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  t.after(async () => {
    if (activeReader) await activeReader.cancel().catch(() => {});
    server.closeAllConnections();
    if (server.listening) await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    store.close(); rmSync(directory, { recursive: true, force: true });
  });
  let address = server.address(); assert.ok(address && typeof address === "object");
  let base = `http://127.0.0.1:${address.port}`;
  const call = async <T = unknown>(path: string, init: RequestInit = {}) => {
    const response = await fetch(`${base}${path}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
    return { response, value: (response.status === 204 ? undefined : await response.json()) as T };
  };
  const json = (body: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(body) });
  const created = await call<ProjectContext>("/api/projects", json({ name: "Manual first project" }));
  assert.equal(created.response.status, 201);
  const projectId = created.value.project.id; const api = `/api/projects/${projectId}`;
  assert.equal(created.value.initialization.state, "empty");
  assert.equal(created.value.snapshots.length, 0); assert.equal(created.value.inspectionRuns.length, 0);

  // Registering a URL records a source reference; it does not fetch or approve its content.
  const reference = await call<ProjectContextSource>(`${api}/sources`, json({ category: "connectors", title: "Design reference", reference: "https://example.invalid/design" }));
  assert.equal(reference.response.status, 201); assert.equal(reference.value.status, "unreviewed");

  // A manually authored brief is enough to complete setup without an inspection run.
  const streamResponse = await fetch(`${base}/api/events?projectId=${projectId}`);
  const reader = streamResponse.body!.getReader();
  activeReader = reader;
  const events = nextEvent(reader);
  const manual = await call<ProjectContext>(`${api}/brief`, json({ expectedRevision: store.getContext(projectId).revision, content: "A locally maintained project brief.", unknowns: ["Runtime deployment remains unknown.", "The receiving agent's access to the design reference is unknown."], evidenceRefs: [reference.value.id], markReviewed: true }, "PUT"));
  assert.equal(manual.response.status, 200); assert.equal(manual.value.initialization.state, "initialized");
  assert.deepEqual(manual.value.brief.evidenceRefs, [reference.value.id]);
  assert.equal(manual.value.sources.find(source => source.id === reference.value.id)?.status, "unreviewed");
  assert.equal(manual.value.inspectionRuns.length, 0);
  assert.equal(manual.value.snapshots.length, 0, "an explicitly authored brief and source reference initialize without inspection or fetching");
  let eventTimeout: NodeJS.Timeout | undefined;
  const event = await Promise.race([events, new Promise<never>((_, reject) => { eventTimeout = setTimeout(() => reject(new Error("Timed out waiting for context event")), 4_000); })]);
  if (eventTimeout) clearTimeout(eventTimeout);
  assert.equal(event.type, "project.context.updated"); assert.equal(event.projectId, projectId);
  assert.equal(event.revision, event.context.revision); assert.deepEqual(event.context, manual.value);
  assert.deepEqual(event.context.categoryCapabilities, manual.value.categoryCapabilities);
  await reader.cancel();
  activeReader = undefined;

  // Consent belongs to this checkout identity and normalized inspection scope.
  const associated = await call<ProjectContext>(`${api}/repository-root`, json({ repositoryPath: rootA }, "PUT"));
  assert.equal(associated.response.status, 200); assert.ok(associated.value.checkout);
  assert.equal(associated.value.project.repositoryPath, rootA);
  const checkout = associated.value.checkout!;
  const scoped = await call<ProjectContext>(`${api}/inspection/scope`, json({ paths: ["README.md", "src/a.txt", "src", "gone.txt", "vanish.txt", "oversize.txt"], checkoutId: checkout.checkoutId, rootIdentity: checkout.rootIdentity }, "PUT"));
  assert.equal(scoped.response.status, 200); assert.equal(scoped.value.initialization.scopeApproved, false);
  const scopeHash = scoped.value.initialization.scopeHash!;
  const consent = { checkoutId: checkout.checkoutId, rootIdentity: checkout.rootIdentity, scopeHash };
  assert.equal((await call(`${api}/inspection/collect`, json(consent))).response.status, 409, "collection requires explicit approval of the displayed scope");
  const approved = await call<ProjectContext>(`${api}/inspection/approve`, json(consent));
  assert.equal(approved.response.status, 200); assert.equal(approved.value.initialization.scopeApproved, true);
  rmSync(join(rootA, "gone.txt"));
  const collected = await call<ProjectContext>(`${api}/inspection/collect`, json(consent));
  assert.equal(collected.response.status, 200);
  const run = collected.value.inspectionRuns.at(-1)!;
  assert.equal(run.checkoutId, checkout.checkoutId); assert.equal(run.rootIdentity, checkout.rootIdentity);
  assert.deepEqual(run.scope, ["README.md", "src/a.txt", "src", "gone.txt", "vanish.txt", "oversize.txt"].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)));
  assert.equal(run.limits.maxFileBytes, 64_000); assert.equal(run.limits.maxExcerptChars, 20_000);
  const byStatus = (status: string) => run.entries.filter(entry => entry.status === status);
  const readmeEntry = run.entries.find(entry => entry.path === "README.md" && entry.status === "inspected"); assert.ok(readmeEntry);
  assert.equal(readmeEntry.rawBytes, Buffer.byteLength(original)); assert.equal(readmeEntry.rawHash, createHash("sha256").update(original).digest("hex"));
  assert.ok(readmeEntry.snapshotId);
  assert.ok(byStatus("deduplicated").some(entry => entry.path === "src/a.txt" && entry.coveredBy === "src"));
  assert.ok(byStatus("missing").some(entry => entry.path === "gone.txt"));
  assert.ok(byStatus("inspected").some(entry => entry.path === "vanish.txt"));
  assert.ok(byStatus("truncated").some(entry => entry.path === "oversize.txt" && entry.rawHash === undefined && entry.rawBytes === 64_001));
  assert.ok(byStatus("skipped").some(entry => entry.path === "src/.env"));
  const firstSnapshot = collected.value.snapshots.find(snapshot => snapshot.versionId === readmeEntry.snapshotId)!;
  assert.equal(firstSnapshot.rawHash, readmeEntry.rawHash);
  assert.equal(firstSnapshot.rawContent, undefined, "the BFF returns only the bounded excerpt, never the full repository file body");
  assert.equal(firstSnapshot.excerpt, original.slice(0, run.limits.maxExcerptChars));
  assert.equal(firstSnapshot.excerptTruncated, true);
  assert.equal(firstSnapshot.excerptHash, createHash("sha256").update(firstSnapshot.excerpt).digest("hex"));
  assert.notEqual(firstSnapshot.rawHash, firstSnapshot.excerptHash, "raw version hash and excerpt hash are separate");
  assert.equal(collected.value.initialization.state, "review-needed");

  const reviewPath = `${api}/snapshots/review`;
  const review = (snapshot: ProjectSnapshot, patch: Partial<{ expectedRawHash: string; expectedExcerptHash: string; reviewedExcerpt: string; correction: string }> = {}) => call<ProjectContext>(reviewPath, json({ sourceId: snapshot.sourceId, versionId: snapshot.versionId, expectedRawHash: snapshot.rawHash, expectedExcerptHash: snapshot.excerptHash, reviewedExcerpt: snapshot.excerpt, correction: "Developer correction attached to the exact reviewed version.", ...patch }));
  assert.equal((await review(firstSnapshot, { expectedRawHash: "0".repeat(64) })).response.status, 409, "a hash from another or unseen version cannot be reviewed");
  assert.equal((await review(firstSnapshot, { reviewedExcerpt: `${firstSnapshot.excerpt}changed` })).response.status, 400, "review cannot be detached from the exact displayed excerpt");
  const reviewed = await review(firstSnapshot);
  assert.equal(reviewed.response.status, 200);
  const approvedSnapshot = reviewed.value.snapshots.find(snapshot => snapshot.versionId === firstSnapshot.versionId)!;
  assert.equal(approvedSnapshot.reviewStatus, "approved"); assert.equal(approvedSnapshot.reviewedVersionId, firstSnapshot.versionId);
  assert.equal(approvedSnapshot.reviewedRawHash, firstSnapshot.rawHash); assert.equal(approvedSnapshot.reviewedExcerptHash, firstSnapshot.excerptHash);
  assert.match(approvedSnapshot.correction ?? "", /Developer correction/);
  assert.equal(reviewed.value.initialization.state, "review-needed", "reviewing one excerpt cannot hide other current unreviewed observations");

  // A file that disappears after an approved observation is explicitly missing, and its old version is no longer current.
  const vanishSnapshot = collected.value.snapshots.find(snapshot => snapshot.path === "vanish.txt" && snapshot.isCurrent)!;
  const reviewedVanish = await review(vanishSnapshot);
  assert.equal(reviewedVanish.response.status, 200);
  rmSync(join(rootA, "vanish.txt"));
  const afterMissing = await call<ProjectContext>(`${api}/inspection/collect`, json(consent));
  assert.equal(afterMissing.response.status, 200);
  assert.ok(afterMissing.value.inspectionRuns.at(-1)!.entries.some(entry => entry.path === "vanish.txt" && entry.status === "missing"));
  const disappeared = afterMissing.value.snapshots.find(snapshot => snapshot.versionId === vanishSnapshot.versionId)!;
  assert.equal(disappeared.isCurrent, false); assert.equal(disappeared.reviewStatus, "stale");

  // A changed observation is a new unreviewed snapshot. The earlier reviewed correction remains attached to its old version.
  const changedContent = `# Snapshot B\n${"b".repeat(25_000)}`;
  writeFileSync(join(rootA, "README.md"), changedContent);
  const recollected = await call<ProjectContext>(`${api}/inspection/collect`, json(consent));
  assert.equal(recollected.response.status, 200);
  const currentSnapshot = recollected.value.snapshots.find(snapshot => snapshot.path === "README.md" && snapshot.isCurrent)!;
  const priorSnapshot = recollected.value.snapshots.find(snapshot => snapshot.versionId === firstSnapshot.versionId)!;
  assert.notEqual(currentSnapshot.versionId, firstSnapshot.versionId);
  assert.notEqual(currentSnapshot.rawHash, firstSnapshot.rawHash);
  assert.equal(currentSnapshot.rawContent, undefined); assert.equal(currentSnapshot.reviewStatus, "unreviewed");
  assert.equal(priorSnapshot.isCurrent, false); assert.equal(priorSnapshot.reviewStatus, "stale");
  assert.match(priorSnapshot.correction ?? "", /Developer correction/);
  assert.equal((await review(priorSnapshot)).response.status, 409, "a stale exact version cannot be approved after recollection");
  assert.equal(recollected.value.initialization.state, "review-needed", "new observation reopens review after initialization");

  // Returning to identical bytes may reuse an exact version, but it must again be current and safely reviewable.
  writeFileSync(join(rootA, "README.md"), original);
  const reverted = await call<ProjectContext>(`${api}/inspection/collect`, json(consent));
  assert.equal(reverted.response.status, 200);
  const revertedSnapshot = reverted.value.snapshots.find(snapshot => snapshot.path === "README.md" && snapshot.isCurrent)!;
  assert.equal(revertedSnapshot.rawHash, firstSnapshot.rawHash);
  assert.equal(revertedSnapshot.excerpt, original.slice(0, 20_000));
  assert.equal(revertedSnapshot.reviewStatus, "unreviewed", "a formerly reviewed version needs renewed review after a different observation displaced it");
  assert.equal(revertedSnapshot.isCurrent, true);
  assert.equal((await review(revertedSnapshot)).response.status, 200, "a reverted exact version remains reviewable instead of becoming a stale dead end");

  // Narrowing scope records omission without claiming disappearance or staling the untouched snapshot.
  const narrowed = await call<ProjectContext>(`${api}/inspection/scope`, json({ paths: ["src/a.txt"], checkoutId: checkout.checkoutId, rootIdentity: checkout.rootIdentity }, "PUT"));
  const narrowConsent = { checkoutId: checkout.checkoutId, rootIdentity: checkout.rootIdentity, scopeHash: narrowed.value.initialization.scopeHash! };
  assert.equal((await call(`${api}/inspection/approve`, json(narrowConsent))).response.status, 200);
  const narrowCollected = await call<ProjectContext>(`${api}/inspection/collect`, json(narrowConsent));
  assert.equal(narrowCollected.response.status, 200);
  const narrowRun = narrowCollected.value.inspectionRuns.at(-1)!;
  assert.ok(narrowRun.entries.some(entry => entry.path === "README.md" && entry.status === "outside-scope"));
  const stillKnown = narrowCollected.value.snapshots.find(snapshot => snapshot.versionId === revertedSnapshot.versionId)!;
  assert.equal(stillKnown.isCurrent, true); assert.equal(stillKnown.reviewStatus, "approved", "scope omission is not evidence of source disappearance or a reason to stale a reviewed version");

  const changedRoot = await call<ProjectContext>(`${api}/repository-root`, json({ repositoryPath: rootB }, "PUT"));
  assert.equal(changedRoot.response.status, 200); assert.notEqual(changedRoot.value.checkout?.checkoutId, checkout.checkoutId);
  assert.notEqual(changedRoot.value.checkout?.rootIdentity, checkout.rootIdentity);
  assert.deepEqual(changedRoot.value.initialization.scope, []); assert.equal(changedRoot.value.initialization.scopeApproved, false);
  assert.equal((await call(`${api}/inspection/collect`, json(narrowConsent))).response.status, 409, "old checkout consent cannot transfer to a different root");
  assert.ok(changedRoot.value.snapshots.filter(snapshot => snapshot.checkoutId === checkout.checkoutId).every(snapshot => !snapshot.isCurrent));

  // One project-wide canonical order can move sources across category boundaries; stale revisions recover with current context.
  const locked = sourceSchema.parse({
    id: "protected-inherited-rule", projectId, category: "rules", contentKind: "rule", scope: "inherited", authority: "enforced", transport: "local",
    title: "Organization policy", content: "Managed inherited content.", enabled: true, status: "approved", configured: true,
    capabilities: { canView: true, canEditContent: false, canConfigure: false, canReorder: false, canRemove: false }, owner: "Organization", updatedAt: new Date().toISOString()
  });
  store.addSource(projectId, locked);
  assert.equal((await call(`${api}/sources/${locked.id}`, json({ expectedRevision: store.getContext(projectId).revision, content: "override" }, "PATCH"))).response.status, 403);
  assert.equal((await call(`${api}/sources/${locked.id}`, { method: "DELETE" })).response.status, 403);
  const added: ProjectContextSource[] = [];
  for (const category of ["rules", "repository", "documents", "connectors", "mcp", "working-memory"] as const) {
    const response = await call<ProjectContextSource>(`${api}/sources`, json({ category, title: `${category} item`, content: `Fixture for ${category}` }));
    assert.equal(response.response.status, 201); added.push(response.value);
  }
  const documentSource = added.find(source => source.category === "documents")!;
  const correctedDocument = await call<ProjectContextSource>(`${api}/sources/${documentSource.id}`, json({ expectedRevision: store.getContext(projectId).revision, title: "Edited local document", content: "An explicit local correction." }, "PATCH"));
  assert.equal(correctedDocument.response.status, 200); assert.equal(correctedDocument.value.status, "unreviewed");
  assert.match(correctedDocument.value.provenance ?? "", /local correction/i);
  const connector = added.find(source => source.category === "connectors")!;
  assert.equal((await call(`${api}/sources/${connector.id}`, json({ expectedRevision: store.getContext(projectId).revision, content: "Do not write to upstream." }, "PATCH"))).response.status, 403);
  assert.equal((await call(`${api}/sources/${connector.id}`, json({ expectedRevision: store.getContext(projectId).revision, configuration: { api_key: "never-store" } }, "PATCH"))).response.status, 400);
  const workingMemory = added.find(source => source.category === "working-memory")!;
  const memoryEdit = await call<ProjectContextSource>(`${api}/sources/${workingMemory.id}`, json({ expectedRevision: store.getContext(projectId).revision, provenance: "Manual note", lifetime: "current project" }, "PATCH"));
  assert.equal(memoryEdit.response.status, 200); assert.equal(memoryEdit.value.provenance, "Manual note"); assert.equal(memoryEdit.value.lifetime, "current project");
  assert.equal((await call(`${api}/sources/${workingMemory.id}`, { method: "DELETE" })).response.status, 204);
  let context = (await call<ProjectContext>(`${api}/context`)).value;
  const protectedIds = context.orderedSourceIds.filter(id => {
    const source = context.sources.find(item => item.id === id)!;
    return source.scope === "inherited" && source.authority === "enforced";
  });
  const movableIds = context.orderedSourceIds.filter(id => !protectedIds.includes(id));
  const invalidProtectedMove = await call(`${api}/order`, json({ expectedRevision: context.revision, orderedSourceIds: [...movableIds, ...protectedIds] }, "PUT"));
  assert.equal(invalidProtectedMove.response.status, 400, "enforced inherited rules stay in the protected leading band");
  context = (await call<ProjectContext>(`${api}/context`)).value;
  const currentProtectedIds = context.orderedSourceIds.filter(id => protectedIds.includes(id));
  const nextOrder = [...currentProtectedIds, ...context.orderedSourceIds.filter(id => !protectedIds.includes(id)).reverse()];
  const moved = await call<ProjectContext>(`${api}/order`, json({ expectedRevision: context.revision, orderedSourceIds: nextOrder }, "PUT"));
  assert.equal(moved.response.status, 200); assert.deepEqual(moved.value.orderedSourceIds, nextOrder);
  assert.notEqual(moved.value.sources.find(source => source.id === added[0]!.id)?.category, moved.value.sources.find(source => source.id === added.at(-1)!.id)?.category);
  const conflict = await call<{ revision: number; context: ProjectContext }>(`${api}/order`, json({ expectedRevision: context.revision, orderedSourceIds: context.orderedSourceIds }, "PUT"));
  assert.equal(conflict.response.status, 409); assert.equal(conflict.value.revision, moved.value.revision);
  assert.equal(conflict.value.context.revision, conflict.value.revision); assert.deepEqual(conflict.value.context.orderedSourceIds, nextOrder);

  await new Promise<void>(resolveClose => server.close(() => resolveClose())); store.close();
  store = new SqliteProjectContextStore(join(directory, "context.sqlite")); server = createApp({ store });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  address = server.address(); assert.ok(address && typeof address === "object"); base = `http://127.0.0.1:${address.port}`;
  context = (await call<ProjectContext>(`${api}/context`)).value;
  assert.equal(context.brief.content, "A locally maintained project brief.");
  assert.deepEqual(context.brief.unknowns, ["Runtime deployment remains unknown.", "The receiving agent's access to the design reference is unknown."]);
  assert.deepEqual(context.brief.evidenceRefs, [reference.value.id]);
  assert.deepEqual(context.orderedSourceIds, nextOrder);
  assert.equal(context.inspectionRuns.length, 5);
  assert.equal(context.sources.find(source => source.id === documentSource.id)?.content, "An explicit local correction.");
  assert.equal(context.snapshots.find(snapshot => snapshot.versionId === firstSnapshot.versionId)?.correction, "Developer correction attached to the exact reviewed version.");
});

test("managed category policy counts disabled sources and rejects configuration writes", async t => {
  const directory = mkdtempSync(join(tmpdir(), "dwi-managed-category-"));
  const store = new SqliteProjectContextStore(join(directory, "context.sqlite"));
  const created = store.createProject("Managed category project"); const projectId = created.project.id;
  const source = sourceSchema.parse({
    id: "managed-mcp-source", projectId, category: "mcp", contentKind: "mcp-server", scope: "external", authority: "external", transport: "fixture",
    title: "Managed disabled MCP", content: "", enabled: false, status: "unreviewed", configured: true,
    capabilities: { canView: true, canEditContent: false, canConfigure: true, canReorder: true, canRemove: true },
    configuration: { name: "fixture" }, updatedAt: new Date().toISOString()
  });
  store.addSource(projectId, source);
  const server = createApp({ store, managedCategories: { mcp: { owner: "Organization" } } });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => {
    if (server.listening) await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    store.close(); rmSync(directory, { recursive: true, force: true });
  });
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const contextResponse = await fetch(`${base}/api/projects/${projectId}/context`);
  const context = await contextResponse.json() as { categoryCapabilities: { mcp: { canConfigure: boolean; owner?: string } }; sources: ProjectContextSource[] };
  assert.deepEqual(context.categoryCapabilities.mcp, { canConfigure: false, owner: "Organization" });
  const configuredMcp = context.sources.filter(item => item.category === "mcp" && item.configured !== false);
  assert.equal(configuredMcp.length, 1, "disabled configured sources still contribute to the category count");
  assert.equal(configuredMcp[0]?.enabled, false); assert.equal(configuredMcp[0]?.capabilities.canConfigure, false);
  const createResponse = await fetch(`${base}/api/projects/${projectId}/sources`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ category: "mcp", title: "Forbidden server" }) });
  assert.equal(createResponse.status, 403);
  const updateResponse = await fetch(`${base}/api/projects/${projectId}/sources/${source.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedRevision: store.getContext(projectId).revision, configuration: { endpoint: "https://example.invalid" } }) });
  assert.equal(updateResponse.status, 403);
});

test("two-client source and brief saves reject stale revisions without overwriting newer content", async t => {
  const directory = mkdtempSync(join(tmpdir(), "dwi-context-cas-"));
  const store = new SqliteProjectContextStore(join(directory, "context.sqlite"));
  const server = createApp({ store }); server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => { if (server.listening) await new Promise<void>(resolveClose => server.close(() => resolveClose())); store.close(); rmSync(directory, { recursive: true, force: true }); });
  const address = server.address(); assert.ok(address && typeof address === "object"); const base = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, body: unknown, method = "POST") => {
    const response = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { response, value: await response.json() as Record<string, any> };
  };
  const created = await call("/api/projects", { name: "Two-client CAS" }); assert.equal(created.response.status, 201);
  const id = created.value.project.id as string; const api = `/api/projects/${id}`;
  const sourceResult = await call(`${api}/sources`, { category: "documents", title: "Shared source", content: "Initial", reference: "manual://fixture" });
  const source = sourceResult.value as ProjectContextSource;
  const baseRevision = (await (await fetch(`${base}${api}/context`)).json() as ProjectContext).revision;
  const winner = await call(`${api}/sources/${source.id}`, { expectedRevision: baseRevision, title: "Client A", content: "Winner" }, "PATCH");
  assert.equal(winner.response.status, 200);
  const loser = await call(`${api}/sources/${source.id}`, { expectedRevision: baseRevision, title: "Client B", content: "Must not overwrite" }, "PATCH");
  assert.equal(loser.response.status, 409); assert.equal(loser.value.error, "revision_conflict");
  assert.match(loser.value.reason, /source/i); assert.equal(loser.value.context.revision, loser.value.revision);
  assert.equal(loser.value.context.sources.find((item: ProjectContextSource) => item.id === source.id).content, "Winner");

  const briefRevision = loser.value.revision as number;
  const briefA = await call(`${api}/brief`, { expectedRevision: briefRevision, content: "Brief by A", unknowns: [], evidenceRefs: [], markReviewed: true }, "PUT");
  assert.equal(briefA.response.status, 200);
  const briefB = await call(`${api}/brief`, { expectedRevision: briefRevision, content: "Stale brief by B", unknowns: [], evidenceRefs: [], markReviewed: true }, "PUT");
  assert.equal(briefB.response.status, 409); assert.equal(briefB.value.error, "revision_conflict");
  assert.match(briefB.value.reason, /brief/i); assert.equal(briefB.value.context.brief.content, "Brief by A");
});
