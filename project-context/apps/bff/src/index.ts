import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, realpathSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import {
  createProjectRequestSchema, inspectionScopeRequestSchema, inspectionConsentRequestSchema,
  categoryCapabilitiesSchema, projectContextSchema, reorderSourcesRequestSchema, sourceCategories, sourceSchema,
  updateProjectBriefRequestSchema, updateRepositoryRootRequestSchema, reviewSnapshotRequestSchema, updateSourceRequestSchema,
  type CategoryCapabilities, type InspectionEntry, type InspectionManifest, type ProjectContext, type ProjectContextSource, type ProjectEvent, type ProjectSnapshot
} from "@dwi/contracts";
import { assertCapability, validateOrder } from "@dwi/domain";
import { ProjectContextApplication, type EventPublisher } from "@dwi/application";
import { SqliteProjectContextStore } from "./sqlite-store.js";

export interface BffOptions {
  databasePath?: string; host?: string; port?: number; store?: SqliteProjectContextStore;
  authToken?: string;
  managedCategories?: Partial<Record<typeof sourceCategories[number], { owner?: string }>>;
}
type Listener = (event: ProjectEvent) => void;
const now = () => new Date().toISOString();
class Events implements EventPublisher {
  private listeners = new Map<string, Set<Listener>>();
  publish(event: ProjectEvent) { for (const listener of this.listeners.get(event.projectId) ?? []) listener(event); }
  subscribe(projectId: string, listener: Listener) {
    const listeners = this.listeners.get(projectId) ?? new Set<Listener>(); listeners.add(listener); this.listeners.set(projectId, listeners);
    return () => { listeners.delete(listener); if (!listeners.size) this.listeners.delete(projectId); };
  }
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}
function fail(status: number, code: string, message: string, details?: unknown): never { throw new HttpError(status, code, message, details); }
function idParam(value: string | undefined): string { if (!value || value.length > 100) fail(400, "invalid_id", "Invalid identifier."); return value; }
async function body(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) fail(413, "body_too_large", "Request body exceeds 1 MB."); }
  try { return raw ? JSON.parse(raw) : {}; } catch { fail(400, "invalid_json", "Request body must be valid JSON."); }
}
async function validated<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await body(req));
  if (!result.success) fail(400, "invalid_request", "Request does not match the expected shape.", result.error.issues);
  return result.data;
}
function send(res: ServerResponse, status: number, value: unknown) {
  if (status === 204) { res.writeHead(status, { "cache-control": "no-store" }); res.end(); return; }
  const data = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data), "cache-control": "no-store", "x-content-type-options": "nosniff" }); res.end(data);
}
function publicSource(source: ProjectContextSource) { return sourceSchema.parse(source); }
function publicSourceForPolicy(source: ProjectContextSource, policy: CategoryCapabilities): ProjectContextSource {
  const category = policy[source.category];
  return { ...source, capabilities: { ...source.capabilities, canConfigure: source.capabilities.canConfigure && category.canConfigure }, owner: source.owner ?? (!category.canConfigure ? category.owner : undefined) };
}
function publicContext(context: ProjectContext, policy = context.categoryCapabilities): ProjectContext {
  const sourceIds = new Set(context.sources.filter(source => source.capabilities.canView).map(source => source.id));
  const sources = context.sources.filter(source => sourceIds.has(source.id)).map(source => publicSourceForPolicy(source, policy));
  const snapshots = context.snapshots.filter(snapshot => sourceIds.has(snapshot.sourceId)).map(({ rawContent: _rawContent, ...snapshot }) => snapshot);
  const referenceIds = new Set([...sourceIds, ...snapshots.map(snapshot => snapshot.versionId)]);
  return projectContextSchema.parse({ ...context, sources, snapshots, brief: { ...context.brief, evidenceRefs: context.brief.evidenceRefs.filter(id => referenceIds.has(id)) }, categoryCapabilities: policy, orderedSourceIds: context.orderedSourceIds.filter(id => sourceIds.has(id)) });
}
function sendContentConflict(res: ServerResponse, reason: "stale_source_edit" | "stale_brief_edit", current: ProjectContext, policy: CategoryCapabilities, events: Events) {
  const context = publicContext(current, policy);
  events.publish({ type: "project.context.conflict", projectId: context.project.id, revision: context.revision, context, reason });
  return send(res, 409, { error: "revision_conflict", message: reason === "stale_source_edit" ? "This source edit is based on an older project revision. Reload or reconcile the draft before saving." : "This brief edit is based on an older project revision. Reload or reconcile the draft before saving.", reason, revision: context.revision, context });
}
function defaultFor(category: typeof sourceCategories[number]) {
  const map = {
    rules: { contentKind: "rule", scope: "project", authority: "project", transport: "local" },
    repository: { contentKind: "repository-evidence", scope: "repository", authority: "unreviewed", transport: "local" },
    documents: { contentKind: "document", scope: "project", authority: "developer", transport: "local" },
    connectors: { contentKind: "connector", scope: "external", authority: "external", transport: "http" },
    mcp: { contentKind: "mcp-server", scope: "external", authority: "external", transport: "mcp" },
    "working-memory": { contentKind: "working-memory", scope: "personal", authority: "developer", transport: "local" }
  } as const;
  return map[category];
}
const secretKey = /(token|secret|password|credential|api[_-]?key|private[_-]?key|authorization)/i;
function safeConfiguration(value: Record<string, unknown> = {}) {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (secretKey.test(key)) fail(400, "secret_not_allowed", "Credentials must not be stored in local source configuration.");
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) || !(item === null || ["string", "number", "boolean"].includes(typeof item))) fail(400, "invalid_configuration", "Configuration fields must be named scalar values.");
    if (typeof item === "string" && item.length > 1000) fail(400, "invalid_configuration", "Configuration values are limited to 1000 characters.");
    result[key] = item;
  }
  return result;
}
function ensureProjectPath(value?: string) {
  if (!value) fail(400, "repository_required", "Set the project repository path before defining inspection scope.");
  let root: string;
  try { root = realpathSync(value); } catch { fail(400, "invalid_repository", "Repository path does not exist or cannot be read."); }
  if (!statSync(root).isDirectory()) fail(400, "invalid_repository", "Repository path must be a directory.");
  return root;
}
function checkoutInfo(value?: string | null) {
  if (!value) return null;
  const root = ensureProjectPath(value); const info = statSync(root);
  return { path: root, rootIdentity: createHash("sha256").update(`${root}\0${info.dev}\0${info.ino}`).digest("hex"), checkoutId: randomUUID() };
}
function hashScope(paths: string[], checkoutId: string, rootIdentity: string) {
  return createHash("sha256").update(JSON.stringify({ paths, checkoutId, rootIdentity })).digest("hex");
}
function pathIsWithin(path: string, parent: string) { return path === parent || path.startsWith(`${parent}/`); }
function deriveState(context: ProjectContext): ProjectContext["initialization"]["state"] {
  const snapshotById = new Map(context.snapshots.map(snapshot => [snapshot.versionId, snapshot]));
  const staleReference = context.brief.evidenceRefs.some(id => { const snapshot = snapshotById.get(id); return snapshot && (!snapshot.isCurrent || snapshot.reviewStatus === "stale"); });
  if (context.snapshots.some(snapshot => snapshot.isCurrent && snapshot.reviewStatus !== "approved") || staleReference || (!context.brief.reviewedAt && context.snapshots.some(snapshot => snapshot.reviewStatus !== "approved"))) return "review-needed";
  if (context.brief.reviewedAt) return "initialized";
  if (context.initialization.scope.length) return context.initialization.scopeApproved ? "ready-to-collect" : "scope-pending";
  return "empty";
}
const categoryBand: Record<typeof sourceCategories[number], number> = { rules: 0, repository: 2, documents: 3, connectors: 4, mcp: 4, "working-memory": 5 };
function insertionOrder(context: ProjectContext, source: ProjectContextSource) {
  const currentSources = new Map(context.sources.map(item => [item.id, item]));
  const order = [...context.orderedSourceIds];
  let at = order.findIndex(id => {
    const other = currentSources.get(id);
    return other && !(other.scope === "inherited" && other.authority === "enforced") && categoryBand[other.category] > categoryBand[source.category];
  });
  if (at < 0) at = order.length;
  order.splice(at, 0, source.id); return order;
}
function consentMatches(context: ProjectContext, input: { checkoutId: string; rootIdentity: string; scopeHash: string }) {
  const checkout = context.checkout; const init = context.initialization;
  return Boolean(checkout && init.scopeCheckoutId === input.checkoutId && init.scopeRootIdentity === input.rootIdentity && init.scopeHash === input.scopeHash &&
    checkout.checkoutId === input.checkoutId && checkout.rootIdentity === input.rootIdentity && input.scopeHash === hashScope(init.scope, input.checkoutId, input.rootIdentity));
}
function cleanRelativePath(value: string) {
  if (isAbsolute(value) || value.includes("\\") || value.split("/").some(segment => segment === ".." || segment === "." || !segment)) fail(400, "invalid_scope", "Inspection paths must be normalized relative paths inside the repository.");
  if (value.split("/").some(segment => segment.startsWith(".") || ["node_modules", "vendor", "dist", "build"].includes(segment))) fail(400, "excluded_scope", "Hidden and generated paths are not available for repository inspection.");
  return value;
}
const sensitiveFile = /(^|\/)(\.env($|\.)|id_rsa|id_ed25519|credentials(\.json)?$|secrets?\.|.*\.pem$|.*\.key$)/i;
const secretText = /(-----BEGIN (?:RSA |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|(?:password|secret|token|api[_-]?key)\s*[:=]\s*["'][^"']{8,})/i;
const inspectionLimits = { maxPaths: 20, maxFiles: 100, maxFileBytes: 64_000, maxExcerptChars: 20_000, maxDepth: 8 } as const;
function collectFiles(root: string, relativeScope: string, budget: { count: number; entries: InspectionEntry[]; stopped?: boolean }) {
  const resolved = resolve(root, relativeScope); const rel = relative(root, resolved);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`)) fail(400, "invalid_scope", "Inspection scope must stay inside the configured repository root.");
  const files: Array<{ path: string; rawContent: string; rawHash: string; rawBytes: number; excerpt: string; excerptHash: string; excerptTruncated: boolean }> = [];
  if (budget.stopped) { budget.entries.push({ path: relativeScope, status: "truncated", reason: "Run file limit reached before this approved scope path was inspected." }); return files; }
  let stat;
  try { stat = lstatSync(resolved); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") { budget.entries.push({ path: relativeScope, status: "missing", reason: "The explicitly scoped path no longer exists." }); return files; }
    budget.entries.push({ path: relativeScope, status: "skipped", reason: "The scoped path could not be inspected." }); return files;
  }
  if (stat.isSymbolicLink()) { budget.entries.push({ path: relativeScope, status: "skipped", reason: "Symbolic links are excluded." }); return files; }
  const real = realpathSync(resolved); const realRel = relative(root, real);
  if (realRel === ".." || realRel.startsWith(`..${sep}`)) { budget.entries.push({ path: relativeScope, status: "outside-scope", reason: "The resolved path is outside the approved checkout root." }); return files; }
  const visit = (abs: string, relPath: string, depth: number) => {
    if (budget.stopped) return;
    if (depth > inspectionLimits.maxDepth) { budget.entries.push({ path: relPath, status: "truncated", reason: `Maximum depth ${inspectionLimits.maxDepth} reached.` }); return; }
    let current;
    try { current = lstatSync(abs); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") budget.entries.push({ path: relPath, status: "missing", reason: "The path disappeared during inspection." });
      else budget.entries.push({ path: relPath, status: "skipped", reason: "The path became unreadable during inspection." });
      return;
    }
    if (current.isSymbolicLink()) { budget.entries.push({ path: relPath, status: "skipped", reason: "Symbolic links are excluded." }); return; }
    let entries: import("node:fs").Dirent[] = [];
    if (current.isDirectory()) {
      try { entries = readdirSync(abs, { withFileTypes: true }).slice(0, 251); }
      catch { budget.entries.push({ path: relPath, status: "skipped", reason: "Directory listing was not readable." }); return; }
      if (entries.length > 250) { entries = entries.slice(0, 250); budget.entries.push({ path: relPath, status: "truncated", reason: "Directory entry limit of 250 reached." }); }
      for (const entry of entries) {
        if (budget.stopped) break;
        const childRel = `${relPath}/${entry.name}`;
        if (entry.name.startsWith(".") || ["node_modules", "vendor", "dist", "build"].includes(entry.name)) { budget.entries.push({ path: childRel, status: "skipped", reason: "Hidden or generated path excluded by inspection policy." }); continue; }
        if (entry.isSymbolicLink()) { budget.entries.push({ path: childRel, status: "skipped", reason: "Symbolic links are excluded." }); continue; }
        if (sensitiveFile.test(childRel)) { budget.entries.push({ path: childRel, status: "skipped", reason: "Sensitive filename excluded by inspection policy." }); continue; }
        const child = resolve(abs, entry.name); let childReal: string;
        try { childReal = realpathSync(child); } catch (error) { budget.entries.push({ path: childRel, status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "skipped", reason: "Path could not be resolved during inspection." }); continue; }
        const contained = relative(root, childReal); if (contained === ".." || contained.startsWith(`..${sep}`) || lstatSync(child).isSymbolicLink()) { budget.entries.push({ path: childRel, status: "outside-scope", reason: "Resolved path is not a regular path inside the approved checkout." }); continue; }
        visit(child, childRel, depth + 1);
      }
      if (budget.stopped) budget.entries.push({ path: relPath, status: "truncated", reason: "Remaining directory entries were not inspected after the run file limit was reached." });
      return;
    }
    if (budget.count >= inspectionLimits.maxFiles) { budget.entries.push({ path: relPath, status: "truncated", reason: `Maximum of ${inspectionLimits.maxFiles} files reached.` }); budget.stopped = true; return; }
    budget.count++;
    if (sensitiveFile.test(relPath)) { budget.entries.push({ path: relPath, status: "skipped", reason: "Sensitive filename excluded by inspection policy." }); return; }
    if (current.size > inspectionLimits.maxFileBytes) { budget.entries.push({ path: relPath, status: "truncated", reason: `File exceeds ${inspectionLimits.maxFileBytes} bytes; raw content was not read.`, rawBytes: current.size }); return; }
    let bytes: Buffer;
    let fd: number | undefined;
    try {
      fd = openSync(abs, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      const opened = fstatSync(fd);
      if (!opened.isFile()) { budget.entries.push({ path: relPath, status: "skipped", reason: "Only regular files are inspected." }); return; }
      if (opened.size > inspectionLimits.maxFileBytes) { budget.entries.push({ path: relPath, status: "truncated", reason: `File exceeds ${inspectionLimits.maxFileBytes} bytes; raw content was not read.`, rawBytes: opened.size }); return; }
      bytes = readFileSync(fd);
    } catch { budget.entries.push({ path: relPath, status: "skipped", reason: "File could not be read without following links." }); return; }
    finally { if (fd !== undefined) closeSync(fd); }
    if (bytes.length > inspectionLimits.maxFileBytes) { budget.entries.push({ path: relPath, status: "truncated", reason: `File grew beyond ${inspectionLimits.maxFileBytes} bytes during inspection.`, rawBytes: bytes.length }); return; }
    if (bytes.includes(0)) { budget.entries.push({ path: relPath, status: "skipped", reason: "Binary content is excluded." }); return; }
    const rawContent = bytes.toString("utf8"); if (secretText.test(rawContent)) { budget.entries.push({ path: relPath, status: "skipped", reason: "Content matched the local secret filter." }); return; }
    const rawHash = createHash("sha256").update(bytes).digest("hex"); const excerpt = rawContent.slice(0, inspectionLimits.maxExcerptChars);
    const excerptTruncated = excerpt.length < rawContent.length; const excerptHash = createHash("sha256").update(excerpt).digest("hex");
    files.push({ path: relPath, rawContent, rawHash, rawBytes: bytes.length, excerpt, excerptHash, excerptTruncated });
    budget.entries.push({ path: relPath, status: "inspected", rawHash, rawBytes: bytes.length });
  };
  visit(real, relativeScope, 0);
  return files;
}

export function createApp(options: BffOptions = {}): Server {
  const store = options.store ?? new SqliteProjectContextStore(options.databasePath);
  const categoryCapabilities = categoryCapabilitiesSchema.parse(Object.fromEntries(sourceCategories.map(category => [category, options.managedCategories?.[category] ? { canConfigure: false, ...options.managedCategories[category] } : { canConfigure: true }])));
  const events = new Events(); const app = new ProjectContextApplication(store, events);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1"); const path = url.pathname;
    try {
      const hostHeader = req.headers.host ?? "";
      const hostName = hostHeader.startsWith("[") ? hostHeader.slice(1, hostHeader.indexOf("]")) : hostHeader.split(":")[0]!;
      const originHeader = req.headers.origin;
      const loopbacks = new Set(["localhost", "127.0.0.1", "::1"]);
      if (!loopbacks.has(hostName) || (originHeader && !loopbacks.has(new URL(originHeader).hostname))) fail(403, "origin_rejected", "The local API accepts requests only from loopback origins.");
      if (options.authToken && req.headers.authorization !== `Bearer ${options.authToken}`) {
        return send(res, 401, { error: "unauthorized", message: "The Project Context host session is required." });
      }
      if (req.method === "GET" && path === "/api/projects") return send(res, 200, store.listProjects());
      if (req.method === "GET" && path === "/api/active-project") return send(res, 200, store.getActiveProject());
      if (req.method === "POST" && path === "/api/projects") {
        const input = await validated(req, createProjectRequestSchema);
        if (input.repositoryPath && !isAbsolute(input.repositoryPath)) fail(400, "invalid_repository", "Repository path must be absolute.");
        if (input.repositoryPath) ensureProjectPath(input.repositoryPath);
        const context = store.createProject(input.name, input.repositoryPath);
        return send(res, 201, publicContext(context, categoryCapabilities));
      }
      const activeMatch = path.match(/^\/api\/projects\/([^/]+)\/active$/);
      if (req.method === "PUT" && activeMatch) { store.setActiveProject(idParam(activeMatch[1]!)); return send(res, 204, null); }
      const contextMatch = path.match(/^\/api\/projects\/([^/]+)\/context$/);
      if (req.method === "GET" && contextMatch) return send(res, 200, publicContext(app.context(idParam(contextMatch[1]!)), categoryCapabilities));
      const rootMatch = path.match(/^\/api\/projects\/([^/]+)\/repository-root$/);
      if (req.method === "PUT" && rootMatch) {
        const projectId = idParam(rootMatch[1]!); const input = await validated(req, updateRepositoryRootRequestSchema); const current = app.context(projectId);
        if (input.repositoryPath && !isAbsolute(input.repositoryPath)) fail(400, "invalid_repository", "Repository path must be absolute.");
        const nextRoot = checkoutInfo(input.repositoryPath);
        const checkout = nextRoot ? { ...nextRoot, checkoutId: current.checkout?.rootIdentity === nextRoot.rootIdentity ? current.checkout.checkoutId : nextRoot.checkoutId } : null;
        const changedRoot = current.checkout?.rootIdentity !== (checkout?.rootIdentity ?? null);
        const updated = store.updateContext(projectId, context => {
          const snapshots = changedRoot ? context.snapshots.map(snapshot => snapshot.checkoutId === context.checkout?.checkoutId && snapshot.isCurrent
            ? { ...snapshot, isCurrent: false, reviewStatus: snapshot.reviewStatus === "approved" ? "stale" as const : snapshot.reviewStatus }
            : snapshot) : context.snapshots;
          const next = { ...context, checkout, project: { ...context.project, repositoryPath: checkout?.path }, snapshots,
            initialization: changedRoot ? { ...context.initialization, scope: [], scopeApproved: false, scopeCheckoutId: undefined, scopeRootIdentity: undefined, scopeHash: undefined } : context.initialization };
          return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
        }, current.revision);
        app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
      }
      const briefMatch = path.match(/^\/api\/projects\/([^/]+)\/brief$/);
      if (req.method === "PUT" && briefMatch) {
        const projectId = idParam(briefMatch[1]!); const input = await validated(req, updateProjectBriefRequestSchema); const current = app.context(projectId);
        if (input.expectedRevision !== current.revision) return sendContentConflict(res, "stale_brief_edit", current, categoryCapabilities, events);
        const visibleSourceIds = new Set(current.sources.filter(source => source.capabilities.canView).map(source => source.id));
        const visibleSnapshotIds = new Set(current.snapshots.filter(snapshot => visibleSourceIds.has(snapshot.sourceId)).map(snapshot => snapshot.versionId));
        const validRefs = new Set([...visibleSourceIds, ...visibleSnapshotIds]);
        const unknownRefs = input.evidenceRefs.filter(reference => !validRefs.has(reference));
        if (unknownRefs.length) fail(400, "invalid_evidence_reference", "Brief references must identify a configured source or an observed snapshot version.", { unknownRefs });
        const brief = { content: input.content, unknowns: input.unknowns, evidenceRefs: input.evidenceRefs, ...(input.markReviewed ? { reviewedAt: now() } : {}) };
        const updated = store.updateContext(projectId, context => {
          const next = { ...context, brief };
          return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
        }, current.revision);
        app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
      }
      const eventMatch = req.method === "GET" && path === "/api/events" ? url.searchParams.get("projectId") : null;
      if (eventMatch) {
        const projectId = idParam(eventMatch); app.context(projectId);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" }); res.write(": connected\n\n");
        const unsubscribe = events.subscribe(projectId, event => {
          const visibleEvent = { ...event, context: publicContext(event.context, categoryCapabilities) };
          res.write(`data: ${JSON.stringify(visibleEvent)}\n\n`);
        });
        const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 20_000); req.on("close", () => { clearInterval(heartbeat); unsubscribe(); }); return;
      }
      const sourceCollection = path.match(/^\/api\/projects\/([^/]+)\/sources$/);
      if (req.method === "POST" && sourceCollection) {
        const projectId = idParam(sourceCollection[1]!); const input = await validated(req, z.object({ category: z.enum(sourceCategories), title: z.string().trim().min(1).max(300), content: z.string().max(100_000).optional(), enabled: z.boolean().optional(), configuration: z.record(z.string(), z.unknown()).optional(), reference: z.string().max(2000).optional(), provenance: z.string().max(1000).optional(), lifetime: z.string().max(200).optional() }));
        if (!categoryCapabilities[input.category].canConfigure) fail(403, "category_managed", `The ${input.category} category is managed${categoryCapabilities[input.category].owner ? ` by ${categoryCapabilities[input.category].owner}` : ""}.`);
        const base = defaultFor(input.category); const created = publicSource({ id: randomUUID(), projectId, category: input.category, ...base,
          title: input.title, content: input.content ?? "", enabled: input.enabled ?? true, status: "unreviewed", configured: true,
          ...(["connectors", "mcp"].includes(input.category) ? { material: { availability: "unavailable", representation: "reference", origin: "user-supplied", limitation: "Reference only; no connection or tool execution is implemented.", fallback: "Add a user-supplied document reference." } } : {}),
          connectionState: ["connectors", "mcp"].includes(input.category) ? "configured" : "not-applicable",
          capabilities: { canView: true, canEditContent: ["rules", "repository", "documents", "working-memory"].includes(input.category), canConfigure: true, canReorder: true, canRemove: true },
          configuration: safeConfiguration(input.configuration), reference: input.reference, provenance: input.category === "working-memory" ? input.provenance : undefined, lifetime: input.category === "working-memory" ? input.lifetime : undefined, updatedAt: new Date().toISOString() });
        store.addSource(projectId, created); const context = app.changed(app.context(projectId)); const result = context.sources.find(source => source.id === created.id)!;
        return send(res, 201, publicSourceForPolicy(result, categoryCapabilities));
      }
      const sourceMatch = path.match(/^\/api\/projects\/([^/]+)\/sources\/([^/]+)$/);
      if (sourceMatch) {
        const projectId = idParam(sourceMatch[1]!); const sourceId = idParam(sourceMatch[2]!); const context = app.context(projectId); const source = context.sources.find(item => item.id === sourceId);
        if (!source || !source.capabilities.canView) fail(404, "not_found", "Source not found.");
        if (req.method === "PATCH") {
          const patch = await validated(req, updateSourceRequestSchema);
          if (patch.expectedRevision !== context.revision) return sendContentConflict(res, "stale_source_edit", context, categoryCapabilities, events);
          const contentChanged = patch.content !== undefined && patch.content !== source.content;
          const configChanged = (patch.configuration !== undefined && JSON.stringify(patch.configuration) !== JSON.stringify(source.configuration)) ||
            (patch.title !== undefined && patch.title !== source.title) || (patch.enabled !== undefined && patch.enabled !== source.enabled) ||
            (patch.reference !== undefined && patch.reference !== source.reference) ||
            (patch.provenance !== undefined && patch.provenance !== source.provenance) || (patch.lifetime !== undefined && patch.lifetime !== source.lifetime);
          if (contentChanged) assertCapability(source, "canEditContent");
          if (configChanged) {
            assertCapability(source, "canConfigure");
            if (!categoryCapabilities[source.category].canConfigure) fail(403, "category_managed", `The ${source.category} category is managed${categoryCapabilities[source.category].owner ? ` by ${categoryCapabilities[source.category].owner}` : ""}.`);
          }
          if ((patch.provenance !== undefined || patch.lifetime !== undefined) && source.category !== "working-memory") fail(403, "forbidden", "Only working-memory entries accept user provenance and lifetime edits.");
          const editableConfiguration = patch.configuration !== undefined && source.category !== "repository"
            ? { configuration: { ...source.configuration, ...safeConfiguration(patch.configuration) } } : {};
          const corrected = contentChanged ? { provenance: `${source.provenance?.split("; local correction")[0] ?? "local"}; local correction`, status: "unreviewed" as const } : {};
          const { expectedRevision: _expectedRevision, ...sourcePatch } = patch;
          const updated = publicSource({ ...source, ...(sourcePatch.title !== undefined ? { title: sourcePatch.title } : {}), ...(sourcePatch.content !== undefined ? { content: sourcePatch.content } : {}), ...(sourcePatch.enabled !== undefined ? { enabled: sourcePatch.enabled } : {}), ...(sourcePatch.reference !== undefined ? { reference: sourcePatch.reference } : {}), ...editableConfiguration, ...(sourcePatch.provenance !== undefined ? { provenance: sourcePatch.provenance } : {}), ...(sourcePatch.lifetime !== undefined ? { lifetime: sourcePatch.lifetime } : {}), ...corrected, updatedAt: now() });
          const updatedContext = store.updateContext(projectId, current => {
            const sources = current.sources.map(item => item.id === sourceId ? updated : item);
            const next = { ...current, sources }; return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
          }, patch.expectedRevision);
          app.changed(updatedContext); return send(res, 200, publicSourceForPolicy(updated, categoryCapabilities));
        }
        if (req.method === "DELETE") { assertCapability(source, "canRemove"); if (!categoryCapabilities[source.category].canConfigure) fail(403, "category_managed", `The ${source.category} category is managed${categoryCapabilities[source.category].owner ? ` by ${categoryCapabilities[source.category].owner}` : ""}.`); store.removeSource(projectId, sourceId); const updated = app.context(projectId); app.changed(updated); return send(res, 204, null); }
      }
      const orderMatch = path.match(/^\/api\/projects\/([^/]+)\/order$/);
      if (req.method === "PUT" && orderMatch) {
        const projectId = idParam(orderMatch[1]!); const input = await validated(req, reorderSourcesRequestSchema); const current = app.context(projectId);
        if (input.expectedRevision !== current.revision) { const context = publicContext(current, categoryCapabilities); const event: ProjectEvent = { type: "project.context.conflict", projectId, revision: current.revision, context }; events.publish(event); return send(res, 409, { error: "revision_conflict", message: "Project context changed in another client.", revision: current.revision, orderedSourceIds: context.orderedSourceIds, context }); }
        const visible = publicContext(current, categoryCapabilities); const violation = validateOrder(visible, input.orderedSourceIds); if (violation) fail(400, "invalid_order", violation);
        for (const [index, id] of input.orderedSourceIds.entries()) if (visible.orderedSourceIds[index] !== id) assertCapability(visible.sources.find(source => source.id === id)!, "canReorder");
        let visibleIndex = 0;
        const canonicalOrder = current.orderedSourceIds.map(id => current.sources.find(source => source.id === id)?.capabilities.canView ? input.orderedSourceIds[visibleIndex++]! : id);
        const context = store.reorder(projectId, input.expectedRevision, canonicalOrder); app.changed(context); return send(res, 200, publicContext(context, categoryCapabilities));
      }
      const scopeMatch = path.match(/^\/api\/projects\/([^/]+)\/inspection\/scope$/);
      if (req.method === "PUT" && scopeMatch) {
        const projectId = idParam(scopeMatch[1]!); const input = await validated(req, inspectionScopeRequestSchema); const context = app.context(projectId);
        const checkout = context.checkout; if (!checkout || input.checkoutId !== checkout.checkoutId || input.rootIdentity !== checkout.rootIdentity) fail(409, "checkout_changed", "Select and confirm the current checkout before setting inspection scope.");
        const root = ensureProjectPath(checkout.path); const paths = [...new Set(input.paths.map(cleanRelativePath))].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
        if (!paths.length || paths.length > inspectionLimits.maxPaths) fail(400, "scope_too_large", `Inspection scope requires 1-${inspectionLimits.maxPaths} explicit paths.`);
        for (const item of paths) {
          const resolved = resolve(root, item); const rel = relative(root, resolved);
          if (rel.startsWith(`..${sep}`) || rel === "..") fail(400, "invalid_scope", "Inspection paths must be inside the repository root.");
          try { if (lstatSync(resolved).isSymbolicLink()) fail(400, "invalid_scope", "Symbolic links are excluded from repository inspection."); }
          catch (error) { if (error instanceof HttpError) throw error; fail(400, "invalid_scope", `Inspection path is missing or unreadable: ${item}`); }
        }
        const scopeHash = hashScope(paths, checkout.checkoutId, checkout.rootIdentity);
        const updated = store.updateContext(projectId, current => {
          const next = { ...current, initialization: { ...current.initialization, scope: paths, scopeApproved: false, scopeCheckoutId: checkout.checkoutId, scopeRootIdentity: checkout.rootIdentity, scopeHash } };
          return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
        }, context.revision);
        app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
      }
      const inspectionAction = path.match(/^\/api\/projects\/([^/]+)\/inspection\/(approve|collect)$/);
      if (inspectionAction && req.method === "POST") {
        const projectId = idParam(inspectionAction[1]!); const action = inspectionAction[2]!; const input = await validated(req, inspectionConsentRequestSchema); const context = app.context(projectId);
        if (!consentMatches(context, input)) fail(409, "consent_stale", "The checkout or inspection scope changed. Review and approve the current scope again.");
        if (action === "approve") {
          const updated = store.updateContext(projectId, current => {
            const next = { ...current, initialization: { ...current.initialization, scopeApproved: true } };
            return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
          }, context.revision);
          app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
        }
        if (!context.initialization.scopeApproved) fail(409, "consent_required", "Approve the displayed checkout and scope before inspection.");
        const currentRoot = checkoutInfo(context.checkout?.path);
        if (!currentRoot || currentRoot.rootIdentity !== input.rootIdentity) fail(409, "checkout_changed", "The checkout root changed after consent. Confirm its identity and scope again.");
        const startTime = now(); const runId = randomUUID(); const entries: InspectionEntry[] = []; const files: Array<ReturnType<typeof collectFiles>[number] & { sourceRoot: string }> = [];
        const processedRoots: string[] = []; const budget = { count: 0, entries };
        for (const scopePath of context.initialization.scope) {
          const parent = processedRoots.find(candidate => pathIsWithin(scopePath, candidate));
          if (parent) { entries.push({ path: scopePath, status: "deduplicated", coveredBy: parent, reason: "Covered by an earlier approved parent scope." }); continue; }
          processedRoots.push(scopePath);
          for (const file of collectFiles(currentRoot.path, scopePath, budget)) files.push({ ...file, sourceRoot: scopePath });
        }
        const sources = [...context.sources]; const sourceIdByRoot = new Map<string, string>();
        for (const rootPath of processedRoots) {
          let source = sources.find(item => item.category === "repository" && item.reference === rootPath);
          if (!source) {
            source = publicSource({ id: randomUUID(), projectId, category: "repository", ...defaultFor("repository"), title: rootPath, content: "", reference: rootPath, enabled: true, status: "unreviewed", configured: true, connectionState: "not-applicable", capabilities: { canView: true, canEditContent: true, canConfigure: true, canReorder: true, canRemove: true }, configuration: {}, provenance: "Repository source registered by the developer.", updatedAt: now() });
            sources.push(source);
          }
          sourceIdByRoot.set(rootPath, source.id);
        }
        const snapshots = [...context.snapshots]; const manifestEntries = [...entries];
        for (const file of files) {
          const sourceId = sourceIdByRoot.get(file.sourceRoot)!;
          const priorVersion = snapshots.find(snapshot => snapshot.checkoutId === input.checkoutId && snapshot.path === file.path && snapshot.rawHash === file.rawHash);
          for (let i = 0; i < snapshots.length; i++) {
            const old = snapshots[i]!;
            if (old.checkoutId === input.checkoutId && old.path === file.path && old.isCurrent && old.versionId !== priorVersion?.versionId) snapshots[i] = { ...old, isCurrent: false, reviewStatus: "stale" };
          }
          let snapshot: ProjectSnapshot;
          if (priorVersion) {
            snapshot = { ...priorVersion, sourceId, isCurrent: true, rawContent: file.rawContent, ...(priorVersion.reviewStatus === "stale" ? { reviewStatus: "unreviewed" as const } : {}) };
            snapshots[snapshots.findIndex(item => item.versionId === snapshot.versionId)] = snapshot;
          } else {
            snapshot = { versionId: randomUUID(), sourceId, checkoutId: input.checkoutId, path: file.path, rawHash: file.rawHash, rawBytes: file.rawBytes, rawContent: file.rawContent,
              excerptHash: file.excerptHash, excerpt: file.excerpt, excerptTruncated: file.excerptTruncated, observedAt: now(), reviewStatus: "unreviewed", isCurrent: true };
            snapshots.push(snapshot);
          }
          const manifestIndex = manifestEntries.findIndex(entry => entry.path === file.path && entry.status === "inspected");
          if (manifestIndex >= 0) manifestEntries[manifestIndex] = { ...manifestEntries[manifestIndex]!, snapshotId: snapshot.versionId };
        }
        for (const missing of manifestEntries.filter(entry => entry.status === "missing")) for (let i = 0; i < snapshots.length; i++) {
          const old = snapshots[i]!;
          if (old.checkoutId === input.checkoutId && old.isCurrent && pathIsWithin(old.path, missing.path)) snapshots[i] = { ...old, isCurrent: false, reviewStatus: "stale" };
        }
        for (const old of context.snapshots) if (old.checkoutId === input.checkoutId && !context.initialization.scope.some(scopePath => pathIsWithin(old.path, scopePath))) {
          manifestEntries.push({ path: old.path, status: "outside-scope", reason: "Previously observed path was not included in this run's approved scope." });
        }
        const completedAt = now(); const manifest: InspectionManifest = { runId, checkoutId: input.checkoutId, rootIdentity: input.rootIdentity, scope: context.initialization.scope, scopeHash: input.scopeHash, startedAt: startTime, completedAt, limits: inspectionLimits, entries: manifestEntries };
        const updated = store.updateContext(projectId, current => {
          if (!consentMatches(current, input) || !current.initialization.scopeApproved) throw new HttpError(409, "consent_stale", "Consent changed while inspection was running.");
          const next = { ...current, sources, orderedSourceIds: sources.reduce((order, source) => order.includes(source.id) ? order : insertionOrder({ ...current, sources, orderedSourceIds: order }, source), current.orderedSourceIds), snapshots,
            inspectionRuns: [...current.inspectionRuns, manifest] };
          return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
        }, context.revision);
        app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
      }
      const reviewMatch = path.match(/^\/api\/projects\/([^/]+)\/snapshots\/review$/);
      if (req.method === "POST" && reviewMatch) {
        const projectId = idParam(reviewMatch[1]!); const input = await validated(req, reviewSnapshotRequestSchema); const current = app.context(projectId);
        const snapshot = current.snapshots.find(item => item.versionId === input.versionId && item.sourceId === input.sourceId);
        if (!snapshot) fail(404, "snapshot_not_found", "Snapshot version not found.");
        const snapshotSource = current.sources.find(source => source.id === snapshot.sourceId);
        if (!snapshotSource?.capabilities.canView) fail(404, "snapshot_not_found", "Snapshot version not found.");
        if (input.correction !== undefined && input.correction !== snapshot.correction) assertCapability(snapshotSource, "canEditContent");
        if (snapshot.checkoutId !== current.checkout?.checkoutId || !snapshot.isCurrent || snapshot.reviewStatus === "stale") fail(409, "snapshot_stale", "Only the current snapshot from the active checkout can be reviewed.");
        if (!snapshot.rawHash || snapshot.rawHash !== input.expectedRawHash || snapshot.excerptHash !== input.expectedExcerptHash) fail(409, "snapshot_version_conflict", "The raw snapshot or displayed excerpt changed. Reload the version before reviewing.");
        if (input.reviewedExcerpt !== snapshot.excerpt) fail(400, "excerpt_mismatch", "Review must apply to the exact excerpt displayed by the server.");
        const updated = store.updateContext(projectId, context => {
          const snapshots = context.snapshots.map(item => item.versionId === snapshot.versionId ? { ...item, reviewStatus: "approved" as const, reviewedVersionId: snapshot.versionId, reviewedRawHash: snapshot.rawHash!, reviewedExcerptHash: snapshot.excerptHash, reviewedExcerpt: snapshot.excerpt, correction: input.correction, reviewedAt: now() } : item);
          const next = { ...context, snapshots }; return { ...next, initialization: { ...next.initialization, state: deriveState(next) } };
        }, current.revision);
        app.changed(updated); return send(res, 200, publicContext(updated, categoryCapabilities));
      }
      return send(res, 404, { error: "not_found", message: "Route not found." });
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof HttpError) return send(res, error.status, { error: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) });
      const err = error as Error & { code?: string; context?: ProjectContext };
      const map: Record<string, [number, string]> = { not_found: [404, "not_found"], forbidden: [403, "forbidden"], revision_conflict: [409, "revision_conflict"], invalid_order: [400, "invalid_order"] };
      const status = map[err.code ?? ""]?.[0] ?? 500; const code = map[err.code ?? ""]?.[1] ?? "internal_error";
      const conflictContext = err.context ? publicContext(err.context, categoryCapabilities) : undefined;
      const conflictReason = err.code === "revision_conflict" ? path.match(/^\/api\/projects\/[^/]+\/sources\/[^/]+$/) ? "stale_source_edit" : path.endsWith("/brief") ? "stale_brief_edit" : path.endsWith("/order") ? "ordering_revision_conflict" : "project_context_revision_conflict" : undefined;
      if (err.code === "revision_conflict" && conflictContext) events.publish({ type: "project.context.conflict", projectId: conflictContext.project.id, revision: conflictContext.revision, context: conflictContext, reason: conflictReason });
      const conflictMessage = conflictReason === "stale_source_edit" ? "This source edit is based on an older project revision. Reload or reconcile the draft before saving." : conflictReason === "stale_brief_edit" ? "This brief edit is based on an older project revision. Reload or reconcile the draft before saving." : err.message;
      return send(res, status, { error: code, message: status === 500 ? "Internal server error." : conflictMessage, ...(conflictContext ? { revision: conflictContext.revision, orderedSourceIds: conflictContext.orderedSourceIds, context: conflictContext } : {}), ...(conflictReason ? { reason: conflictReason } : {}) });
    }
  });
  Object.assign(server, { store, application: app, closeStore: () => store.close() });
  return server;
}

export async function startBff(options: BffOptions = {}) {
  const server = createApp(options); const port = options.port ?? Number(process.env.PORT ?? 8787); const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  await new Promise<void>((resolveStart, reject) => { server.once("error", reject); server.listen(port, host, resolveStart); });
  return server;
}

