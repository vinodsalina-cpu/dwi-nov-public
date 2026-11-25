import type { Capabilities, ProjectContextSource, ProjectContext } from "@dwi/contracts";

export const editableCapabilities: Capabilities = {
  canView: true, canEditContent: true, canConfigure: true, canReorder: true, canRemove: true
};

export function capabilitiesFor(source: Pick<ProjectContextSource, "capabilities">): Capabilities {
  return { ...source.capabilities };
}

export function orderedSources(context: ProjectContext): ProjectContextSource[] {
  const byId = new Map(context.sources.map(source => [source.id, source]));
  return context.orderedSourceIds.flatMap(id => {
    const source = byId.get(id);
    return source ? [source] : [];
  });
}

export function validateOrder(context: ProjectContext, orderedSourceIds: string[]): string | undefined {
  const current = context.orderedSourceIds;
  if (orderedSourceIds.length !== current.length || new Set(orderedSourceIds).size !== current.length ||
      orderedSourceIds.some(id => !current.includes(id))) return "Order must contain every configured source exactly once.";
  const protectedIds = current.filter(id => {
    const source = context.sources.find(item => item.id === id);
    return source?.authority === "enforced" && source.scope === "inherited";
  });
  if (protectedIds.some((id, index) => orderedSourceIds[index] !== id)) {
    return "Inherited enforced sources must remain in their protected leading band.";
  }
  return undefined;
}

export function assertCapability(source: ProjectContextSource, capability: keyof Capabilities): void {
  if (!source.capabilities[capability]) throw Object.assign(new Error(`Source does not allow ${capability}.`), { code: "forbidden" });
}
