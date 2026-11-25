import {
  createProjectRequestSchema,
  inspectionScopeRequestSchema,
  inspectionConsentRequestSchema,
  updateRepositoryRootRequestSchema,
  updateProjectBriefRequestSchema,
  reviewSnapshotRequestSchema,
  projectContextSchema,
  projectSchema,
  projectEventSchema,
  reorderSourcesRequestSchema,
  sourceSchema,
  updateSourceRequestSchema,
  type Project,
  type ProjectContext,
  type ProjectContextClient,
  type ProjectContextSource,
} from '@dwi/contracts';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Browser HTTP/SSE adapter. The UI depends on ProjectContextClient, never on fetch directly. */
export class HttpProjectContextClient implements ProjectContextClient {
  constructor(private readonly baseUrl = '') {}

  private async request<T>(path: string, init?: RequestInit, parse?: (value: unknown) => T): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers },
    });
    const value: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = value && typeof value === 'object' ? value as { message?: string; details?: unknown } : {};
      throw new ApiError(error.message ?? `Request failed (${response.status})`, response.status, error.details ?? value);
    }
    return parse ? parse(value) : value as T;
  }

  listProjects = () => this.request<Project[]>('/api/projects', undefined, (v) => (Array.isArray(v) ? v : (v as { projects: unknown[] }).projects).map((item) => projectSchema.parse(item)));
  getActiveProject = () => this.request<Project | null>('/api/active-project', undefined, (v) => v == null ? null : projectSchema.parse(v));
  updateRepositoryRoot = (projectId: string, input: Parameters<ProjectContextClient['updateRepositoryRoot']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/repository-root`, { method: 'PUT', body: JSON.stringify(updateRepositoryRootRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  updateBrief = (projectId: string, input: Parameters<ProjectContextClient['updateBrief']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/brief`, { method: 'PUT', body: JSON.stringify(updateProjectBriefRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  createProject = (input: Parameters<ProjectContextClient['createProject']>[0]) => this.request<ProjectContext>('/api/projects', { method: 'POST', body: JSON.stringify(createProjectRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  setActiveProject = (projectId: string) => this.request<void>(`/api/projects/${encodeURIComponent(projectId)}/active`, { method: 'PUT' });
  getProjectContext = (projectId: string) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/context`, undefined, (v) => projectContextSchema.parse(v));
  addSource = (projectId: string, source: Omit<ProjectContextSource, 'id' | 'projectId' | 'updatedAt'>) => this.request<ProjectContextSource>(`/api/projects/${encodeURIComponent(projectId)}/sources`, { method: 'POST', body: JSON.stringify(source) }, (v) => sourceSchema.parse(v));
  updateSource = (projectId: string, sourceId: string, patch: Parameters<ProjectContextClient['updateSource']>[2]) => this.request<ProjectContextSource>(`/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`, { method: 'PATCH', body: JSON.stringify(updateSourceRequestSchema.parse(patch)) }, (v) => sourceSchema.parse(v));
  removeSource = (projectId: string, sourceId: string) => this.request<void>(`/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
  reorderSources = (projectId: string, input: Parameters<ProjectContextClient['reorderSources']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/order`, { method: 'PUT', body: JSON.stringify(reorderSourcesRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  setInspectionScope = (projectId: string, input: Parameters<ProjectContextClient['setInspectionScope']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/inspection/scope`, { method: 'PUT', body: JSON.stringify(inspectionScopeRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  approveInspectionScope = (projectId: string, input: Parameters<ProjectContextClient['approveInspectionScope']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/inspection/approve`, { method: 'POST', body: JSON.stringify(inspectionConsentRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  collectRepositoryEvidence = (projectId: string, input: Parameters<ProjectContextClient['collectRepositoryEvidence']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/inspection/collect`, { method: 'POST', body: JSON.stringify(inspectionConsentRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));
  reviewSnapshot = (projectId: string, input: Parameters<ProjectContextClient['reviewSnapshot']>[1]) => this.request<ProjectContext>(`/api/projects/${encodeURIComponent(projectId)}/snapshots/review`, { method: 'POST', body: JSON.stringify(reviewSnapshotRequestSchema.parse(input)) }, (v) => projectContextSchema.parse(v));

  subscribe(projectId: string, listener: Parameters<ProjectContextClient['subscribe']>[1]): () => void {
    const stream = new EventSource(`${this.baseUrl}/api/events?projectId=${encodeURIComponent(projectId)}`);
    const receive = (event: MessageEvent<string>) => {
      try { listener(projectEventSchema.parse(JSON.parse(event.data))); } catch { /* Ignore malformed or unrelated event payloads. */ }
    };
    stream.onmessage = receive;
    stream.addEventListener('project.context.updated', receive as EventListener);
    stream.addEventListener('project.context.conflict', receive as EventListener);
    return () => stream.close();
  }
}
