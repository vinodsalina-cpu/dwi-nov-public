import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import type { InspectionManifest, Project, ProjectContext, ProjectContextSource, ProjectSnapshot } from "@dwi/contracts";
import type { ProjectContextStore } from "@dwi/application";

function now() { return new Date().toISOString(); }
function parseJson<T>(value: unknown): T { return JSON.parse(String(value)) as T; }
function rootIdentity(path?: string | null) {
  if (!path) return null;
  try { const canonical = realpathSync(path); const stat = statSync(canonical); return { path: canonical, identity: createHash("sha256").update(`${canonical}\0${stat.dev}\0${stat.ino}`).digest("hex") }; }
  catch { return null; }
}

export class SqliteProjectContextStore implements ProjectContextStore {
  readonly db: DatabaseSync;
  constructor(file = process.env.DWI_DB_PATH ?? ".runtime/project-context.sqlite") {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, repository_path TEXT, revision INTEGER NOT NULL DEFAULT 0, scope_json TEXT NOT NULL DEFAULT '[]', scope_approved INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'empty');
      CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, category TEXT NOT NULL, data_json TEXT NOT NULL, rank INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL, content TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS project_snapshots(version_id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, source_id TEXT NOT NULL, checkout_id TEXT NOT NULL, path TEXT NOT NULL, raw_content TEXT, data_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);`);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const columns = new Set(this.db.prepare("PRAGMA table_info(projects)").all().map(row => String(row.name)));
      const additions: Array<[string, string]> = [
        ["checkout_id", "TEXT"], ["root_identity", "TEXT"], ["brief_json", "TEXT"], ["inspection_runs_json", "TEXT"],
        ["scope_checkout_id", "TEXT"], ["scope_root_identity", "TEXT"], ["scope_hash", "TEXT"]
      ];
      for (const [name, type] of additions) if (!columns.has(name)) this.db.exec(`ALTER TABLE projects ADD COLUMN ${name} ${type}`);
      if (!this.db.prepare("SELECT version FROM schema_migrations WHERE version=1").get()) this.migrateLegacyData();
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  private migrateLegacyData() {
      const projects = this.db.prepare("SELECT * FROM projects ORDER BY rowid").all();
      for (const project of projects) {
        const projectId = String(project.id); const existing = this.db.prepare("SELECT checkout_id FROM projects WHERE id=?").get(projectId)?.checkout_id;
        const pathInfo = rootIdentity(project.repository_path == null ? null : String(project.repository_path));
        const checkoutId = pathInfo ? String(existing ?? randomUUID()) : null;
        const rows = this.db.prepare("SELECT id,data_json,rank FROM sources WHERE project_id=? ORDER BY rank").all(projectId);
        const sources = rows.map(row => parseJson<ProjectContextSource>(row.data_json));
        const brief = project.brief_json ? parseJson<ProjectContext["brief"]>(project.brief_json) : { content: "", unknowns: [], evidenceRefs: [] };
        const snapshots: ProjectSnapshot[] = [];
        const oldRuns = project.inspection_runs_json ? parseJson<InspectionManifest[]>(project.inspection_runs_json) : [];
        for (const source of sources) {
          if (source.category !== "repository" || (!source.content && !source.configuration.observedHash)) continue;
          const versionId = `legacy:${source.id}`;
          const excerptHash = createHash("sha256").update(source.content).digest("hex");
          const wasApproved = source.status === "approved";
          const legacyReason = source.configuration.observedHash
            ? "Legacy observed hash had no saved matching content. This item is not verified; recollect the current checkout before review."
            : "Legacy source content may be a shortened excerpt; the original raw bytes and hash were not recorded.";
          const snapshot: ProjectSnapshot = {
            versionId, sourceId: source.id, checkoutId: checkoutId ?? `legacy:${projectId}`, path: source.reference ?? source.provenance?.replace(/^bounded-inspection:/, "") ?? source.title,
            rawHash: null, rawBytes: null, legacyReason, excerptHash, excerpt: source.content,
            excerptTruncated: false, observedAt: source.updatedAt, reviewStatus: wasApproved ? "stale" : "unreviewed",
            ...(wasApproved ? { reviewedVersionId: versionId, reviewedExcerptHash: excerptHash, reviewedExcerpt: source.content, reviewedAt: source.updatedAt } : {}),
            isCurrent: false
          };
          snapshots.push(snapshot);
          this.db.prepare("INSERT OR IGNORE INTO project_snapshots(version_id,project_id,source_id,checkout_id,path,raw_content,data_json) VALUES(?,?,?,?,?,?,?)")
            .run(versionId, projectId, source.id, snapshot.checkoutId, snapshot.path, null, JSON.stringify(snapshot));
          if (source.status === "approved") {
            const stale = { ...source, status: "stale" as const, updatedAt: now() };
            this.db.prepare("UPDATE sources SET data_json=? WHERE id=?").run(JSON.stringify(stale), source.id);
          }
        }
        const migratedBrief = brief;
        const needsReview = snapshots.length > 0;
        const state = needsReview ? "review-needed" : (brief.reviewedAt || (sources.length > 0 && project.state === "initialized") ? "initialized" : "empty");
        this.db.prepare(`UPDATE projects SET checkout_id=?,root_identity=?,brief_json=?,inspection_runs_json=?,scope_json='[]',scope_approved=0,
          scope_checkout_id=NULL,scope_root_identity=NULL,scope_hash=NULL,state=?,revision=revision+1 WHERE id=?`)
          .run(checkoutId, pathInfo?.identity ?? null, JSON.stringify(migratedBrief), JSON.stringify(oldRuns), state, projectId);
      }
      this.db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(1,?)").run(now());
  }
  listProjects(): Project[] {
    return this.db.prepare("SELECT id,name,repository_path,revision FROM projects ORDER BY rowid").all().map(row => ({ id: String(row.id), name: String(row.name), repositoryPath: row.repository_path == null ? undefined : String(row.repository_path), revision: Number(row.revision) }));
  }
  getActiveProject(): Project | null {
    const id = this.db.prepare("SELECT value FROM settings WHERE key='active-project'").get()?.value;
    return id == null ? null : (this.listProjects().find(p => p.id === String(id)) ?? null);
  }
  setActiveProject(projectId: string) {
    if (!this.db.prepare("SELECT id FROM projects WHERE id=?").get(projectId)) throw Object.assign(new Error("Project not found."), { code: "not_found" });
    this.db.prepare("INSERT INTO settings(key,value) VALUES('active-project',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(projectId);
  }
  createProject(name: string, repositoryPath?: string): ProjectContext {
    const id = randomUUID();
    const root = rootIdentity(repositoryPath);
    this.db.prepare("INSERT INTO projects(id,name,repository_path,checkout_id,root_identity,brief_json,inspection_runs_json) VALUES(?,?,?,?,?,?,?)")
      .run(id, name, root?.path ?? repositoryPath ?? null, root ? randomUUID() : null, root?.identity ?? null, JSON.stringify({ content: "", unknowns: [], evidenceRefs: [] }), "[]");
    this.setActiveProject(id);
    return this.getContext(id);
  }
  getContext(projectId: string): ProjectContext {
    const p = this.db.prepare("SELECT * FROM projects WHERE id=?").get(projectId);
    if (!p) throw Object.assign(new Error("Project not found."), { code: "not_found" });
    const rows = this.db.prepare("SELECT data_json FROM sources WHERE project_id=? ORDER BY rank").all(projectId);
    const sources = rows.map(row => parseJson<ProjectContextSource>(row.data_json));
    const snapshots = this.db.prepare("SELECT data_json,raw_content FROM project_snapshots WHERE project_id=? ORDER BY rowid").all(projectId).map(row => {
      const snapshot = parseJson<ProjectSnapshot>(row.data_json);
      return row.raw_content == null ? snapshot : { ...snapshot, rawContent: String(row.raw_content) };
    });
    return { project: { id: String(p.id), name: String(p.name), repositoryPath: p.repository_path == null ? undefined : String(p.repository_path), revision: Number(p.revision) },
      checkout: p.checkout_id && p.root_identity && p.repository_path ? { checkoutId: String(p.checkout_id), rootIdentity: String(p.root_identity), path: String(p.repository_path) } : null,
      sources, orderedSourceIds: sources.map(s => s.id), revision: Number(p.revision),
      categoryCapabilities: {
        rules: { canConfigure: true }, repository: { canConfigure: true }, documents: { canConfigure: true },
        connectors: { canConfigure: true }, mcp: { canConfigure: true }, "working-memory": { canConfigure: true }
      },
      brief: p.brief_json ? parseJson<ProjectContext["brief"]>(p.brief_json) : { content: "", unknowns: [], evidenceRefs: [] },
      snapshots, inspectionRuns: p.inspection_runs_json ? parseJson<InspectionManifest[]>(p.inspection_runs_json) : [],
      initialization: { state: p.state as ProjectContext["initialization"]["state"], scope: parseJson<string[]>(p.scope_json), scopeApproved: Boolean(p.scope_approved),
        ...(p.scope_checkout_id ? { scopeCheckoutId: String(p.scope_checkout_id) } : {}), ...(p.scope_root_identity ? { scopeRootIdentity: String(p.scope_root_identity) } : {}), ...(p.scope_hash ? { scopeHash: String(p.scope_hash) } : {}) } };
  }
  addSource(projectId: string, source: ProjectContextSource) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db.prepare("SELECT id,data_json FROM sources WHERE project_id=? ORDER BY rank").all(projectId);
      const categoryBand: Record<string, number> = { rules: 0, repository: 2, documents: 3, connectors: 4, mcp: 4, "working-memory": 5 };
      const band = categoryBand[source.category] ?? 9;
      let index = rows.findIndex(row => {
        const other = parseJson<ProjectContextSource>(row.data_json);
        const isProtected = other.authority === "enforced" && other.scope === "inherited";
        return !isProtected && (categoryBand[other.category] ?? 9) > band;
      });
      if (index < 0) index = rows.length;
      const ordered = rows.map(row => String(row.id)); ordered.splice(index, 0, source.id);
      const insert = this.db.prepare("INSERT INTO sources(id,project_id,category,data_json,rank) VALUES(?,?,?,?,?)");
      const ranks = this.db.prepare("UPDATE sources SET rank=? WHERE project_id=? AND id=?");
      ordered.forEach((id, rank) => { if (id === source.id) insert.run(source.id, projectId, source.category, JSON.stringify(source), rank); else ranks.run(rank, projectId, id); });
      this.bump(projectId); this.db.exec("COMMIT"); return source;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  updateSource(projectId: string, sourceId: string, source: ProjectContextSource) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db.prepare("UPDATE sources SET data_json=? WHERE project_id=? AND id=?").run(JSON.stringify(source), projectId, sourceId);
      if (!Number(result.changes)) throw Object.assign(new Error("Source not found."), { code: "not_found" });
      this.bump(projectId); this.db.exec("COMMIT"); return source;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  removeSource(projectId: string, sourceId: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT rank FROM sources WHERE project_id=? AND id=?").get(projectId, sourceId);
      if (!row) throw Object.assign(new Error("Source not found."), { code: "not_found" });
      this.db.prepare("DELETE FROM sources WHERE project_id=? AND id=?").run(projectId, sourceId);
      this.db.prepare("UPDATE sources SET rank=rank-1 WHERE project_id=? AND rank>?").run(projectId, Number(row.rank));
      this.bump(projectId); this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  reorder(projectId: string, expectedRevision: number, orderedSourceIds: string[]): ProjectContext {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.getContext(projectId);
      if (current.revision !== expectedRevision) throw Object.assign(new Error("Project context changed in another client."), { code: "revision_conflict", context: current });
      if (orderedSourceIds.length !== current.sources.length || new Set(orderedSourceIds).size !== current.sources.length || orderedSourceIds.some(id => !current.orderedSourceIds.includes(id))) throw Object.assign(new Error("Order must contain every source exactly once."), { code: "invalid_order" });
      const update = this.db.prepare("UPDATE sources SET rank=? WHERE project_id=? AND id=?");
      orderedSourceIds.forEach((id, rank) => update.run(rank, projectId, id));
      this.bump(projectId); this.db.exec("COMMIT"); return this.getContext(projectId);
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  updateContext(projectId: string, update: (context: ProjectContext) => ProjectContext, expectedRevision?: number) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.getContext(projectId);
      if (expectedRevision !== undefined && current.revision !== expectedRevision) throw Object.assign(new Error("Project context changed in another client."), { code: "revision_conflict", context: current });
      const context = update(current);
      this.db.prepare(`UPDATE projects SET name=?,repository_path=?,checkout_id=?,root_identity=?,brief_json=?,inspection_runs_json=?,
        scope_json=?,scope_approved=?,scope_checkout_id=?,scope_root_identity=?,scope_hash=?,state=?,revision=revision+1 WHERE id=?`)
        .run(context.project.name, context.project.repositoryPath ?? null, context.checkout?.checkoutId ?? null, context.checkout?.rootIdentity ?? null,
          JSON.stringify(context.brief), JSON.stringify(context.inspectionRuns), JSON.stringify(context.initialization.scope), Number(context.initialization.scopeApproved),
          context.initialization.scopeCheckoutId ?? null, context.initialization.scopeRootIdentity ?? null, context.initialization.scopeHash ?? null, context.initialization.state, projectId);
      const insertSource = this.db.prepare("INSERT INTO sources(id,project_id,category,data_json,rank) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,rank=excluded.rank");
      const ranks = new Map(context.orderedSourceIds.map((id, index) => [id, index]));
      for (const source of context.sources) insertSource.run(source.id, projectId, source.category, JSON.stringify(source), ranks.get(source.id) ?? context.orderedSourceIds.length);
      const writeSnapshot = this.db.prepare(`INSERT INTO project_snapshots(version_id,project_id,source_id,checkout_id,path,raw_content,data_json) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(version_id) DO UPDATE SET raw_content=COALESCE(excluded.raw_content,project_snapshots.raw_content),data_json=excluded.data_json`);
      for (const snapshot of context.snapshots) writeSnapshot.run(snapshot.versionId, projectId, snapshot.sourceId, snapshot.checkoutId, snapshot.path, snapshot.rawContent ?? null, JSON.stringify(snapshot));
      this.db.exec("COMMIT"); return this.getContext(projectId);
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  bump(projectId: string) { this.db.prepare("UPDATE projects SET revision=revision+1 WHERE id=?").run(projectId); }
  close() { this.db.close(); }
}
