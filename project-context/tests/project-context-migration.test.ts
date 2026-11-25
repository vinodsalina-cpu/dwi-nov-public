import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SqliteProjectContextStore } from "../apps/bff/src/sqlite-store.js";

test("legacy SQLite migration preserves source identity and order without certifying an unpaired observed hash", () => {
  const directory = mkdtempSync(join(tmpdir(), "dwi-legacy-migration-"));
  const databasePath = join(directory, "legacy.sqlite");
  const legacyDb = new DatabaseSync(databasePath);
  legacyDb.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, repository_path TEXT, revision INTEGER NOT NULL DEFAULT 0, scope_json TEXT NOT NULL DEFAULT '[]', scope_approved INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'empty');
    CREATE TABLE sources(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, category TEXT NOT NULL, data_json TEXT NOT NULL, rank INTEGER NOT NULL);
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE evidence(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL, content TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0);`);
  legacyDb.prepare("INSERT INTO projects(id,name,repository_path,revision,scope_json,scope_approved,state) VALUES(?,?,?,?,?,?,?)")
    .run("legacy-project", "Legacy project", directory, 7, '["README.md"]', 1, "initialized");
  legacyDb.prepare("INSERT INTO settings(key,value) VALUES('active-project',?)").run("legacy-project");
  const sourceBase = {
    projectId: "legacy-project", contentKind: "repository-evidence" as const, scope: "repository" as const,
    authority: "unreviewed" as const, transport: "local" as const, enabled: true, status: "approved" as const,
    capabilities: { canView: true, canEditContent: true, canConfigure: true, canReorder: true, canRemove: true },
    configured: true, configuration: { rawHash: "legacy-excerpt-hash", observedHash: "hash-without-corresponding-saved-content" },
    provenance: "bounded-inspection:README.md", updatedAt: "2026-10-01T00:00:00.000Z"
  };
  const oldSource = { ...sourceBase, id: "legacy-repository-source", category: "repository", title: "README.md", content: "Only the old excerpt was stored." };
  const secondSource = { ...sourceBase, id: "legacy-rule-source", category: "rules", contentKind: "rule", title: "Rule", content: "Keep this content." };
  legacyDb.prepare("INSERT INTO sources(id,project_id,category,data_json,rank) VALUES(?,?,?,?,?)").run(oldSource.id, oldSource.projectId, oldSource.category, JSON.stringify(oldSource), 0);
  legacyDb.prepare("INSERT INTO sources(id,project_id,category,data_json,rank) VALUES(?,?,?,?,?)").run(secondSource.id, secondSource.projectId, secondSource.category, JSON.stringify(secondSource), 1);
  legacyDb.close();

  const migratedStore = new SqliteProjectContextStore(databasePath);
  try {
    const context = migratedStore.getContext("legacy-project");
    assert.deepEqual(context.orderedSourceIds, ["legacy-repository-source", "legacy-rule-source"]);
    assert.equal(context.sources[0]?.id, oldSource.id);
    assert.equal(context.sources[0]?.content, oldSource.content);
    assert.equal(context.sources[0]?.status, "stale");
    assert.deepEqual(context.initialization.scope, [], "legacy consent is cleared during migration");
    assert.equal(context.initialization.scopeApproved, false);
    assert.equal(context.initialization.state, "review-needed", "old repository source records require migration review even if the legacy project claimed initialization");
    assert.deepEqual(context.brief.evidenceRefs, [], "legacy rows must not be silently presented as reviewed-brief evidence");
    const migratedSnapshot = context.snapshots.find((snapshot) => snapshot.sourceId === oldSource.id);
    assert.ok(migratedSnapshot);
    assert.equal(migratedSnapshot.rawHash, null);
    assert.equal(migratedSnapshot.rawBytes, null);
    assert.equal(migratedSnapshot.reviewStatus, "stale");
    assert.equal(migratedSnapshot.isCurrent, false);
    assert.match(migratedSnapshot.legacyReason ?? "", /observed hash had no saved matching content/i);
    assert.equal(migratedSnapshot.rawContent, undefined, "legacy excerpt is not misrepresented as full raw source content");
    assert.equal(migratedSnapshot.excerpt, oldSource.content);
    assert.equal(migratedSnapshot.reviewedVersionId, migratedSnapshot.versionId, "prior approval remains an untrusted legacy review marker, not current certification");
    assert.equal(migratedStore.getActiveProject()?.id, "legacy-project");
  } finally {
    migratedStore.close(); rmSync(directory, { recursive: true, force: true });
  }
});
