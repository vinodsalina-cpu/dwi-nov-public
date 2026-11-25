import { ApiError } from './client';
import {
  hostRequestSchema,
  updateRepositoryRootRequestSchema, updateProjectBriefRequestSchema, inspectionConsentRequestSchema, reviewSnapshotRequestSchema,
  hostResponseSchema,
  projectEventSchema,
  projectSchema,
  projectContextSchema,
  sourceSchema,
  type Project,
  type ProjectContext,
  type ProjectContextClient,
  type ProjectContextSource,
  type ProjectEvent,
} from '@dwi/contracts';

type VsCodeApi = { postMessage(message: unknown): void };
type HostEnvelope = { kind: 'event'; event: unknown };
declare global { interface Window { acquireVsCodeApi?: () => VsCodeApi } }

/** VS Code webview adapter. The VS Code API is acquired once and remains private here. */
export class VsCodeProjectContextClient implements ProjectContextClient {
  private readonly vscode: VsCodeApi;
  private readonly pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: Error) => void; timeout: number }>();
  private readonly listeners = new Set<(event: ProjectEvent) => void>();
  private readonly handleMessage = (message: MessageEvent<unknown>) => {
    const envelope = message.data as Partial<HostEnvelope> & { kind?: string };
    if (envelope?.kind === 'event') {
      const parsed = projectEventSchema.safeParse(envelope.event);
      if (parsed.success) this.listeners.forEach((listener) => listener(parsed.data));
      return;
    }
    const response = hostResponseSchema.safeParse(message.data);
    if (!response.success) return;
    const pending = this.pending.get(response.data.id);
    if (!pending) return;
    this.pending.delete(response.data.id);
    window.clearTimeout(pending.timeout);
    if (response.data.ok) pending.resolve(response.data.result);
    else { const failure = response.data.error; const code = failure?.code ?? 'host_error'; const status = code.includes('conflict') || failure?.reason ? 409 : 500; pending.reject(new ApiError(failure?.message ?? 'VS Code host request failed.', status, failure)); }
  };

  constructor() {
    if (!window.acquireVsCodeApi) throw new Error('VS Code host bridge is unavailable.');
    this.vscode = window.acquireVsCodeApi();
    window.addEventListener('message', this.handleMessage);
    window.addEventListener('unload', this.dispose, { once: true });
  }

  returnToDraft() {
    this.vscode.postMessage({ kind: 'return-to-draft' });
  }

  private readonly dispose = () => {
    window.removeEventListener('message', this.handleMessage);
    for (const pending of this.pending.values()) { window.clearTimeout(pending.timeout); pending.reject(new Error('VS Code host view closed.')); }
    this.pending.clear(); this.listeners.clear();
  };

  private call<T>(method: string, payload: Record<string, unknown>): Promise<T> {
    const id = crypto.randomUUID();
    const request = hostRequestSchema.parse({ kind: 'request', id, method, payload });
    return new Promise<T>((resolve, reject) => {
      const timeout = window.setTimeout(() => { this.pending.delete(id); reject(new Error('VS Code host request timed out.')); }, 30_000);
      this.pending.set(id, { resolve: (result) => resolve(result as T), reject, timeout });
      this.vscode.postMessage(request);
    });
  }

  listProjects = async (): Promise<Project[]> => (await this.call<unknown[]>('projects.list', {})).map((item) => projectSchema.parse(item));
  getActiveProject = async (): Promise<Project | null> => { const value = await this.call<unknown>('projects.active.get', {}); return value == null ? null : projectSchema.parse(value); };
  updateRepositoryRoot = async (projectId: string, input: Parameters<ProjectContextClient['updateRepositoryRoot']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('projects.root.update', { projectId, ...updateRepositoryRootRequestSchema.parse(input) }));
  updateBrief = async (projectId: string, input: Parameters<ProjectContextClient['updateBrief']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('project.brief.update', { projectId, ...updateProjectBriefRequestSchema.parse(input) }));
  createProject = async (input: Parameters<ProjectContextClient['createProject']>[0]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('projects.create', input));
  setActiveProject = async (projectId: string): Promise<void> => { await this.call('projects.active.set', { projectId }); };
  getProjectContext = async (projectId: string): Promise<ProjectContext> => projectContextSchema.parse(await this.call('context.get', { projectId }));
  addSource = async (projectId: string, source: Omit<ProjectContextSource, 'id' | 'projectId' | 'updatedAt'>): Promise<ProjectContextSource> => sourceSchema.parse(await this.call('sources.add', { projectId, source }));
  updateSource = async (projectId: string, sourceId: string, patch: Parameters<ProjectContextClient['updateSource']>[2]): Promise<ProjectContextSource> => sourceSchema.parse(await this.call('sources.update', { projectId, sourceId, patch }));
  removeSource = async (projectId: string, sourceId: string): Promise<void> => { await this.call('sources.remove', { projectId, sourceId }); };
  reorderSources = async (projectId: string, input: Parameters<ProjectContextClient['reorderSources']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('sources.reorder', { projectId, ...input }));
  setInspectionScope = async (projectId: string, input: Parameters<ProjectContextClient['setInspectionScope']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('inspection.scope.set', { projectId, ...input }));
  approveInspectionScope = async (projectId: string, input: Parameters<ProjectContextClient['approveInspectionScope']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('inspection.scope.approve', { projectId, ...inspectionConsentRequestSchema.parse(input) }));
  collectRepositoryEvidence = async (projectId: string, input: Parameters<ProjectContextClient['collectRepositoryEvidence']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('inspection.collect', { projectId, ...inspectionConsentRequestSchema.parse(input) }));
  reviewSnapshot = async (projectId: string, input: Parameters<ProjectContextClient['reviewSnapshot']>[1]): Promise<ProjectContext> => projectContextSchema.parse(await this.call('snapshot.review', { projectId, ...reviewSnapshotRequestSchema.parse(input) }));

  subscribe(projectId: string, listener: (event: ProjectEvent) => void): () => void {
    const scoped = (event: ProjectEvent) => { if (event.projectId === projectId) listener(event); };
    this.listeners.add(scoped);
    return () => this.listeners.delete(scoped);
  }
}
