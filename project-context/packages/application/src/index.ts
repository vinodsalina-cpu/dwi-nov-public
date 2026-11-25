import type { Project, ProjectContext, ProjectContextSource, ProjectEvent, Capabilities } from "@dwi/contracts";
import { z } from "zod";

export interface ProjectContextStore {
  listProjects(): Project[];
  getActiveProject(): Project | null;
  getContext(projectId: string): ProjectContext;
  createProject(name: string, repositoryPath?: string): ProjectContext;
  setActiveProject(projectId: string): void;
  addSource(projectId: string, source: ProjectContextSource): ProjectContextSource;
  updateSource(projectId: string, sourceId: string, source: ProjectContextSource): ProjectContextSource;
  removeSource(projectId: string, sourceId: string): void;
  reorder(projectId: string, expectedRevision: number, orderedSourceIds: string[]): ProjectContext;
  updateContext(projectId: string, update: (context: ProjectContext) => ProjectContext, expectedRevision?: number): ProjectContext;
  configuration?(projectId: string, sourceId: string): Record<string, unknown>;
}

export interface EventPublisher { publish(event: ProjectEvent): void; subscribe(projectId: string, listener: (event: ProjectEvent) => void): () => void; }
/** Bounded recommendation output contracts. These types do not perform model calls. */
export const templateFamilies = [
  "general", "architecture", "bug-fix", "refactor", "reuse-check", "test-creation",
  "documentation", "security-review", "code-explanation", "migration"
] as const;
export const templateDefinitions = [
  { id: "general", name: "General delivery brief" }, { id: "architecture", name: "Architecture decision" },
  { id: "bug-fix", name: "Bug fix with regression guard" }, { id: "refactor", name: "Behavior-preserving refactor" },
  { id: "reuse-check", name: "Reuse-before-create check" }, { id: "test-creation", name: "Test plan and implementation" },
  { id: "documentation", name: "Documentation update" }, { id: "security-review", name: "Security review" },
  { id: "code-explanation", name: "Code explanation" }, { id: "migration", name: "Safe migration" }
] as const;
// Scope describes connected context coverage, not severity or answer length.
export const templateScopes = ["Focused", "Connected", "Broad"] as const;
export const templateSelectionSchema = z.object({ family: z.enum(templateFamilies), scope: z.enum(templateScopes) });
export const advisoryNoiseReasonSchema = z.enum(["boilerplate", "duplicate", "generated", "irrelevant", "uncertain"]);
export const advisoryNoiseSpanSchema = z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), reason: advisoryNoiseReasonSchema, explanation: z.string().min(1) }).refine(span => span.end > span.start);
export const advisoryNoiseAnalysisSchema = z.object({
  advisory: z.literal(true), spans: z.array(advisoryNoiseSpanSchema),
  /** Empty spans mean nothing was flagged; they do not assert that the request is valid. */
  requestValidity: z.literal("not-assessed")
});
export const recommendationEvidenceSchema = z.object({ sourceId: z.string().min(1), excerpt: z.string().min(1), supports: z.string().min(1) });
export const recommendationAlternativeSchema = z.object({ id: z.string().min(1), title: z.string().min(1), description: z.string(), template: templateSelectionSchema, developerConstraintFit: z.enum(["complies", "violates", "uncertain"]), violatedConstraints: z.array(z.string()), evidence: z.array(recommendationEvidenceSchema), conflicts: z.array(z.string()), missingInformation: z.array(z.string()) }).refine(alternative => alternative.developerConstraintFit === "violates" ? alternative.violatedConstraints.length > 0 : alternative.violatedConstraints.length === 0, "Constraint fit and violations must agree.");
export const projectRecommendationSchema = z.object({
  template: templateSelectionSchema,
  alternatives: z.array(recommendationAlternativeSchema).min(1),
  developerConstraints: z.array(z.string()),
  conflicts: z.array(z.string()), missingInformation: z.array(z.string()),
  outcome: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("recommend"), alternativeId: z.string().min(1) }),
    z.object({ kind: z.literal("ask-developer"), materialIssues: z.array(z.string().min(1)).min(1) })
  ]),
  rationale: z.string(),
  /** Always advisory; an output cannot grant permissions or override developer constraints. */
  authority: z.literal("recommendation-only").default("recommendation-only")
}).superRefine((value, ctx) => {
  const ids = value.alternatives.map(alternative => alternative.id);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Alternative IDs must be unique." });
  const outcome = value.outcome;
  const recommended = outcome.kind === "recommend" ? value.alternatives.find(alternative => alternative.id === outcome.alternativeId) : undefined;
  if (outcome.kind === "recommend" && !recommended) ctx.addIssue({ code: "custom", message: "Recommended alternative must exist in this response." });
  if (recommended && (recommended.template.family !== value.template.family || recommended.template.scope !== value.template.scope)) ctx.addIssue({ code: "custom", message: "The recommended alternative must match the selected family and scope." });
  if (recommended && recommended.developerConstraintFit !== "complies") ctx.addIssue({ code: "custom", message: "A recommendation cannot violate or be uncertain against explicit developer constraints." });
});
export type AdvisoryNoiseSpan = z.infer<typeof advisoryNoiseSpanSchema>;
export type ProjectRecommendation = z.infer<typeof projectRecommendationSchema>;
export function validateAdvisoryNoiseAnalysis(input: unknown, sourceText: string) {
  const parsed = advisoryNoiseAnalysisSchema.parse(input);
  if (parsed.spans.some(span => span.end > sourceText.length)) throw new z.ZodError([{ code: "custom", path: ["spans"], message: "Noise span exceeds source text bounds." }]);
  return parsed;
}
export interface StructuralRecommendationValidator { validate(input: unknown): ReturnType<typeof projectRecommendationSchema.safeParse>; }
/** Optional port for semantic assistance; structural validation remains mandatory and authoritative. */
export interface SemanticRecommendationAssistant { assess(input: ProjectRecommendation, developerConstraints: string[]): Promise<{ concerns: string[] }>; }
/** Optional advisory detector. Empty spans never establish that a request is valid or safe. */
export interface AdvisoryNoiseAssessor {
  assess(input: { text: string; developerConstraints: string[] }): Promise<ReturnType<typeof advisoryNoiseAnalysisSchema.parse>>;
}
export class ZodRecommendationValidator implements StructuralRecommendationValidator {
  validate(input: unknown) { return projectRecommendationSchema.safeParse(input); }
}

/** Application services depend only on ports, not React, HTTP or host APIs. */
export class ProjectContextApplication {
  constructor(readonly store: ProjectContextStore, readonly events: EventPublisher) {}
  context(projectId: string) { return this.store.getContext(projectId); }
  changed(context: ProjectContext) {
    this.events.publish({ type: "project.context.updated", projectId: context.project.id, revision: context.revision, context });
    return context;
  }
}

export type { Project, ProjectContextSource, Capabilities };
