import { z } from "zod";

export const sourceCategories = ["rules", "repository", "documents", "connectors", "mcp", "working-memory"] as const;
export type SourceCategory = typeof sourceCategories[number];
export const sourceStatuses = ["unreviewed", "approved", "stale", "unavailable"] as const;
export const contentKinds = ["rule", "repository-evidence", "document", "connector", "mcp-server", "working-memory"] as const;
export const sourceScopes = ["inherited", "project", "repository", "external", "personal"] as const;
export const sourceAuthorities = ["enforced", "project", "team", "developer", "external", "unreviewed"] as const;
export const sourceTransports = ["local", "http", "mcp", "manual", "fixture"] as const;
/** Availability, representation, and authority describe different properties of a source. */
export const sourceMaterialSchema = z.object({
  availability: z.enum(["available", "unavailable"]),
  representation: z.enum(["reference", "document", "excerpt", "working-memory", "policy"]),
  origin: z.enum(["user-supplied", "synthetic-development-fixture", "retrieved"]),
  adapterId: z.string().optional(), sourceIdentity: z.string().optional(), owner: z.string().optional(), version: z.string().optional(),
  limitation: z.string().optional(), fallback: z.string().optional()
});
export type SourceMaterial = z.infer<typeof sourceMaterialSchema>;

export const capabilitiesSchema = z.object({
  canView: z.boolean(), canEditContent: z.boolean(), canConfigure: z.boolean(), canReorder: z.boolean(), canRemove: z.boolean()
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;
export const capabilityReasonsSchema = z.object({
  canView: z.string().optional(), canEditContent: z.string().optional(), canConfigure: z.string().optional(),
  canReorder: z.string().optional(), canRemove: z.string().optional()
});

export const sourceSchema = z.object({
  id: z.string().min(1), projectId: z.string().min(1), category: z.enum(sourceCategories),
  contentKind: z.enum(contentKinds), scope: z.enum(sourceScopes), authority: z.enum(sourceAuthorities), transport: z.enum(sourceTransports),
  material: sourceMaterialSchema.optional(),
  title: z.string(), content: z.string().default(""), enabled: z.boolean(), status: z.enum(sourceStatuses),
  capabilities: capabilitiesSchema, capabilityReasons: capabilityReasonsSchema.optional(), owner: z.string().optional(), configured: z.boolean().default(true),
  configuration: z.record(z.string(), z.unknown()).default({}),
  reference: z.string().optional(),
  connectionState: z.enum(["not-applicable", "configured", "connected", "synchronized", "failed"]).default("not-applicable"),
  provenance: z.string().optional(), lifetime: z.string().optional(), updatedAt: z.string()
});
export type ProjectContextSource = z.infer<typeof sourceSchema>;

export const projectSchema = z.object({ id: z.string().min(1), name: z.string().min(1), repositoryPath: z.string().optional(), revision: z.number().int().nonnegative() });
export type Project = z.infer<typeof projectSchema>;
export const categoryCapabilitySchema = z.object({ canConfigure: z.boolean(), owner: z.string().optional() });
export const categoryCapabilitiesSchema = z.object({
  rules: categoryCapabilitySchema, repository: categoryCapabilitySchema, documents: categoryCapabilitySchema,
  connectors: categoryCapabilitySchema, mcp: categoryCapabilitySchema, "working-memory": categoryCapabilitySchema
}).default({
  rules: { canConfigure: true }, repository: { canConfigure: true }, documents: { canConfigure: true },
  connectors: { canConfigure: true }, mcp: { canConfigure: true }, "working-memory": { canConfigure: true }
});
export type CategoryCapabilities = z.infer<typeof categoryCapabilitiesSchema>;
export const checkoutSchema = z.object({ checkoutId: z.string().min(1), rootIdentity: z.string().min(1), path: z.string().min(1) });
export const projectBriefSchema = z.object({ content: z.string(), unknowns: z.array(z.string()), evidenceRefs: z.array(z.string()), reviewedAt: z.string().optional() });
export const snapshotSchema = z.object({
  versionId: z.string().min(1), sourceId: z.string().min(1), checkoutId: z.string().min(1), path: z.string(),
  rawHash: z.string().min(1).nullable(), rawBytes: z.number().int().nonnegative().nullable(), rawContent: z.string().optional(), legacyReason: z.string().optional(), excerptHash: z.string().min(1), excerpt: z.string(),
  excerptTruncated: z.boolean(), observedAt: z.string(), reviewStatus: z.enum(["unreviewed", "approved", "stale"]),
  reviewedVersionId: z.string().optional(), reviewedRawHash: z.string().optional(), reviewedExcerptHash: z.string().optional(),
  reviewedExcerpt: z.string().optional(), correction: z.string().optional(), reviewedAt: z.string().optional(), isCurrent: z.boolean()
});
export type ProjectSnapshot = z.infer<typeof snapshotSchema>;
export const inspectionEntrySchema = z.object({ path: z.string(), status: z.enum(["inspected", "skipped", "truncated", "missing", "outside-scope", "deduplicated"]), reason: z.string().optional(), coveredBy: z.string().optional(), rawHash: z.string().optional(), rawBytes: z.number().int().nonnegative().optional(), snapshotId: z.string().optional() });
export type InspectionEntry = z.infer<typeof inspectionEntrySchema>;
export const inspectionLimitsSchema = z.object({ maxPaths: z.number().int(), maxFiles: z.number().int(), maxFileBytes: z.number().int(), maxExcerptChars: z.number().int(), maxDepth: z.number().int() });
export const inspectionManifestSchema = z.object({ runId: z.string(), checkoutId: z.string(), rootIdentity: z.string(), scope: z.array(z.string()), scopeHash: z.string(), startedAt: z.string(), completedAt: z.string(), limits: inspectionLimitsSchema, entries: z.array(inspectionEntrySchema) });
export type InspectionManifest = z.infer<typeof inspectionManifestSchema>;
export const projectContextSchema = z.object({
  project: projectSchema, checkout: checkoutSchema.nullable(), sources: z.array(sourceSchema), orderedSourceIds: z.array(z.string()),
  revision: z.number().int().nonnegative(), categoryCapabilities: categoryCapabilitiesSchema,
  brief: projectBriefSchema, snapshots: z.array(snapshotSchema), inspectionRuns: z.array(inspectionManifestSchema),
  initialization: z.object({ state: z.enum(["empty", "scope-pending", "ready-to-collect", "review-needed", "initialized"]), scope: z.array(z.string()), scopeApproved: z.boolean(), scopeCheckoutId: z.string().optional(), scopeRootIdentity: z.string().optional(), scopeHash: z.string().optional() })
});
export type ProjectContext = z.infer<typeof projectContextSchema>;

export const createProjectRequestSchema = z.object({ name: z.string().trim().min(1), repositoryPath: z.string().optional() });
export const updateRepositoryRootRequestSchema = z.object({ repositoryPath: z.string().nullable() });
export const updateProjectBriefRequestSchema = z.object({ expectedRevision: z.number().int().nonnegative(), content: z.string().max(20_000), unknowns: z.array(z.string().trim().min(1).max(500)).max(100), evidenceRefs: z.array(z.string().min(1).max(200)).max(100), markReviewed: z.boolean() });
export const updateSourceRequestSchema = z.object({ expectedRevision: z.number().int().nonnegative(), title: z.string().optional(), content: z.string().optional(), enabled: z.boolean().optional(), configuration: z.record(z.string(), z.unknown()).optional(), reference: z.string().max(2000).optional(), provenance: z.string().max(1000).optional(), lifetime: z.string().max(200).optional() });
export const reorderSourcesRequestSchema = z.object({ expectedRevision: z.number().int().nonnegative(), orderedSourceIds: z.array(z.string()).min(1) });
export const inspectionScopeRequestSchema = z.object({ paths: z.array(z.string().min(1)).min(1), checkoutId: z.string().min(1), rootIdentity: z.string().min(1) });
export const inspectionConsentRequestSchema = z.object({ checkoutId: z.string().min(1), rootIdentity: z.string().min(1), scopeHash: z.string().min(1) });
export const reviewSnapshotRequestSchema = z.object({ sourceId: z.string().min(1), versionId: z.string().min(1), expectedRawHash: z.string().min(1), expectedExcerptHash: z.string().min(1), reviewedExcerpt: z.string().max(20_000), correction: z.string().max(10_000).optional() });

export const projectEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("project.context.updated"), projectId: z.string(), revision: z.number().int(), context: projectContextSchema }),
  z.object({ type: z.literal("project.context.conflict"), projectId: z.string(), revision: z.number().int(), context: projectContextSchema, reason: z.string().optional() })
]);
export type ProjectEvent = z.infer<typeof projectEventSchema>;

const hostCall = <T extends z.ZodType>(method: string, payload: T) => z.object({ kind: z.literal("request"), id: z.string().min(1), method: z.literal(method), payload });
const emptyPayload = z.object({}).strict();
/** Method-specific payload validation for a future VS Code host message bridge. */
export const hostRequestSchema = z.discriminatedUnion("method", [
  hostCall("projects.list", emptyPayload),
  hostCall("projects.active.get", emptyPayload),
  hostCall("projects.create", createProjectRequestSchema),
  hostCall("projects.root.update", z.object({ projectId: z.string().min(1), ...updateRepositoryRootRequestSchema.shape })),
  hostCall("project.brief.update", z.object({ projectId: z.string().min(1), ...updateProjectBriefRequestSchema.shape })),
  hostCall("projects.active.set", z.object({ projectId: z.string().min(1) })),
  hostCall("context.get", z.object({ projectId: z.string().min(1) })),
  hostCall("sources.add", z.object({ projectId: z.string().min(1), source: sourceSchema.omit({ id: true, projectId: true, updatedAt: true }) })),
  hostCall("sources.update", z.object({ projectId: z.string().min(1), sourceId: z.string().min(1), patch: updateSourceRequestSchema })),
  hostCall("sources.remove", z.object({ projectId: z.string().min(1), sourceId: z.string().min(1) })),
  hostCall("sources.reorder", z.object({ projectId: z.string().min(1), ...reorderSourcesRequestSchema.shape })),
  hostCall("inspection.scope.set", z.object({ projectId: z.string().min(1), ...inspectionScopeRequestSchema.shape })),
  hostCall("inspection.scope.approve", z.object({ projectId: z.string().min(1), ...inspectionConsentRequestSchema.shape })),
  hostCall("inspection.collect", z.object({ projectId: z.string().min(1), ...inspectionConsentRequestSchema.shape })),
  hostCall("snapshot.review", z.object({ projectId: z.string().min(1), ...reviewSnapshotRequestSchema.shape }))
]);
export type HostRequest = z.infer<typeof hostRequestSchema>;
export const hostResponseSchema = z.object({ kind: z.literal("response"), id: z.string().min(1), ok: z.boolean(), result: z.unknown().optional(), error: z.object({ code: z.string(), message: z.string(), reason: z.string().optional(), revision: z.number().int().nonnegative().optional(), context: projectContextSchema.optional(), details: z.unknown().optional() }).optional() }).refine((message) => message.ok ? message.error === undefined : message.error !== undefined);

/** Host-neutral boundary: web uses HTTP/SSE; VS Code will use validated host messages. */
export interface ProjectContextClient {
  listProjects(): Promise<Project[]>;
  getActiveProject(): Promise<Project | null>;
  createProject(input: z.infer<typeof createProjectRequestSchema>): Promise<ProjectContext>;
  updateRepositoryRoot(projectId: string, input: z.infer<typeof updateRepositoryRootRequestSchema>): Promise<ProjectContext>;
  updateBrief(projectId: string, input: z.infer<typeof updateProjectBriefRequestSchema>): Promise<ProjectContext>;
  setActiveProject(projectId: string): Promise<void>;
  getProjectContext(projectId: string): Promise<ProjectContext>;
  addSource(projectId: string, source: Omit<ProjectContextSource, "id" | "projectId" | "updatedAt">): Promise<ProjectContextSource>;
  updateSource(projectId: string, sourceId: string, patch: z.infer<typeof updateSourceRequestSchema>): Promise<ProjectContextSource>;
  removeSource(projectId: string, sourceId: string): Promise<void>;
  reorderSources(projectId: string, input: z.infer<typeof reorderSourcesRequestSchema>): Promise<ProjectContext>;
  setInspectionScope(projectId: string, input: z.infer<typeof inspectionScopeRequestSchema>): Promise<ProjectContext>;
  approveInspectionScope(projectId: string, input: z.infer<typeof inspectionConsentRequestSchema>): Promise<ProjectContext>;
  collectRepositoryEvidence(projectId: string, input: z.infer<typeof inspectionConsentRequestSchema>): Promise<ProjectContext>;
  reviewSnapshot(projectId: string, input: z.infer<typeof reviewSnapshotRequestSchema>): Promise<ProjectContext>;
  subscribe(projectId: string, listener: (event: ProjectEvent) => void): () => void;
}
