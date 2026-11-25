/** Synthetic, local-only adapter. It makes no provider or repository calls. */
import { randomUUID } from "node:crypto";
import type { ProjectContextSource } from "@dwi/contracts";

export type FixtureMaterial = {
  availability: "available" | "unavailable";
  representation: "reference" | "document" | "excerpt" | "working-memory" | "policy";
  origin: "synthetic-development-fixture";
  sourceIdentity: string;
  owner?: string;
  version?: string;
  limitation?: string;
  fallback?: string;
  adapterId: "representative-source-fixtures-v1";
};
export type RepresentativeFixture = Omit<ProjectContextSource, "id" | "projectId" | "updatedAt"> & { material: FixtureMaterial };

const material = (sourceIdentity: string, representation: FixtureMaterial["representation"], extra: Partial<FixtureMaterial> = {}): FixtureMaterial => ({
  availability: "available", representation, origin: "synthetic-development-fixture", sourceIdentity,
  adapterId: "representative-source-fixtures-v1", ...extra
});
const caps = (canEditContent: boolean, canConfigure: boolean, canRemove = true) => ({ canView: true, canEditContent, canConfigure, canReorder: true, canRemove });

/** Every content string and identity here is synthetic; conflicting policies are deliberately unresolved. */
export const representativeSources: RepresentativeFixture[] = [
  { category: "documents", contentKind: "document", scope: "project", authority: "developer", transport: "manual", title: "Fixture · Editable design reference", content: "Synthetic reference text. Replace with a user supplied document before relying on it.", enabled: true, status: "unreviewed", capabilities: caps(true, true), configured: true, configuration: {}, connectionState: "not-applicable", provenance: "Synthetic development fixture; no external document was retrieved.", material: material("fixture:editable-reference", "document") },
  { category: "rules", contentKind: "rule", scope: "inherited", authority: "enforced", transport: "fixture", title: "Fixture · Policy sample v2", content: "Synthetic policy v2: use four spaces for indentation. Fictional and unresolved against v1.", enabled: true, status: "unreviewed", capabilities: caps(false, true, false), capabilityReasons: { canEditContent: "Policy fixture content is immutable; its configuration remains editable.", canRemove: "Inherited synthetic policy is retained for version comparison." }, owner: "Synthetic fixture owner", configured: true, configuration: { fixtureFamily: "policy-version" }, connectionState: "not-applicable", provenance: "Synthetic policy fixture; it is not an authentic organizational policy.", material: material("fixture:policy:version-2", "policy", { owner: "Synthetic fixture owner", version: "v2", limitation: "Conflicts with synthetic v1; neither version is asserted as authoritative." }) },
  { category: "rules", contentKind: "rule", scope: "project", authority: "project", transport: "fixture", title: "Fixture · Policy sample v1", content: "Synthetic policy v1: use two spaces for indentation. Fictional and unresolved against v2.", enabled: false, status: "stale", capabilities: caps(false, true), owner: "Synthetic fixture owner", configured: true, configuration: { fixtureFamily: "policy-version" }, connectionState: "not-applicable", provenance: "Conflicting synthetic policy version for comparison only.", material: material("fixture:policy:version-1", "policy", { owner: "Synthetic fixture owner", version: "v1", limitation: "Conflicts with synthetic v2; neither version is asserted as authoritative." }) },
  { category: "connectors", contentKind: "connector", scope: "external", authority: "external", transport: "http", title: "Fixture · Unavailable design connector", content: "", enabled: false, status: "unavailable", capabilities: caps(false, true), configured: true, configuration: {}, reference: "https://example.invalid/fixture-only", connectionState: "failed", provenance: "Synthetic unavailable reference; no connection was attempted.", material: material("fixture:unavailable-connector", "reference", { availability: "unavailable", limitation: "External content is unavailable in this preview.", fallback: "Manual/reference-only setup remains available." }) },
  { category: "mcp", contentKind: "mcp-server", scope: "external", authority: "external", transport: "mcp", title: "Fixture · Unavailable MCP server", content: "", enabled: false, status: "unavailable", capabilities: caps(false, true), configured: true, configuration: {}, connectionState: "failed", provenance: "Synthetic MCP configuration example; no server was contacted and no tools were run.", material: material("fixture:mcp:design-tools", "reference", { availability: "unavailable", limitation: "No MCP connection or tool execution is represented.", fallback: "Manual/reference-only setup remains available." }) },
  { category: "repository", contentKind: "repository-evidence", scope: "repository", authority: "unreviewed", transport: "fixture", title: "Fixture · Current observed excerpt", content: "Synthetic excerpt at fixture revision current-2.", enabled: true, status: "approved", capabilities: caps(false, true), configured: true, configuration: {}, reference: "README.md", connectionState: "not-applicable", provenance: "Synthetic excerpt; not read from a checkout.", material: material("fixture:observed:readme", "excerpt", { version: "fixture-revision-current-2" }) },
  { category: "repository", contentKind: "repository-evidence", scope: "repository", authority: "unreviewed", transport: "fixture", title: "Fixture · Stale observed excerpt", content: "Synthetic older excerpt; current checkout has not been checked.", enabled: true, status: "stale", capabilities: caps(false, true), configured: true, configuration: {}, reference: "README.md", connectionState: "not-applicable", provenance: "Synthetic observation deliberately marked stale.", material: material("fixture:observed:readme", "excerpt", { version: "fixture-revision-old", limitation: "Not a current checkout observation." }) },
  { category: "working-memory", contentKind: "working-memory", scope: "personal", authority: "developer", transport: "manual", title: "Fixture · Working memory", content: "Synthetic note: confirm the target runtime before implementation.", enabled: true, status: "unreviewed", capabilities: caps(true, true), configured: true, configuration: {}, connectionState: "not-applicable", provenance: "Synthetic note supplied by this development adapter.", lifetime: "This preview session", material: material("fixture:working-memory:preview", "working-memory", { limitation: "Expires with the preview fixture database." }) },
  { category: "documents", contentKind: "document", scope: "project", authority: "developer", transport: "manual", title: "Fixture · Empty document", content: "", enabled: false, status: "unreviewed", capabilities: caps(true, true), configured: true, configuration: {}, connectionState: "not-applicable", provenance: "Synthetic empty-content rendering example.", material: material("fixture:document:empty", "document") },
  { category: "documents", contentKind: "document", scope: "project", authority: "developer", transport: "manual", title: `Fixture · Long label ${"representative-content-".repeat(5)}`, content: `Synthetic long-content example. ${"Only fixture text. ".repeat(150)}`, enabled: true, status: "unreviewed", capabilities: caps(true, false), capabilityReasons: { canConfigure: "Fixture owner fixes registration; content remains editable." }, owner: "Synthetic fixture owner", configured: true, configuration: {}, connectionState: "not-applicable", provenance: "Synthetic layout fixture; content editing is allowed while configuration is locked by its fixture owner.", material: material("fixture:long-document", "document", { owner: "Synthetic fixture owner" }) }
];

export function makeFixtureSource(projectId: string, fixture: RepresentativeFixture): ProjectContextSource {
  return { ...fixture, id: randomUUID(), projectId, updatedAt: new Date().toISOString() } as ProjectContextSource;
}
export const fixtureProjectName = "DWI Representative Fixtures (Synthetic)";
