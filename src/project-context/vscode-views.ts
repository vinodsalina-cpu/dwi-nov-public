import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { open, readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { contextCharacterLimit, type ContextSource as RuntimeContextSource } from '../core/context-sources';
import { FileRecordStore } from './file-store';
import { isApprovedContext, isProjectValue, type ApprovedContext, type ContextSource, type ProjectCandidate, type ProjectValue, type RecordHeader, type StoredRecord } from './contracts';
import { ProjectContextService } from './service';
import { containsPath, hasObviousSecret, isSecretLikePath, resolveWorkspaceRoots, unsupportedStorageReason, type WorkspaceRoot } from './vscode-host';

type Node = { label: string; description?: string; command?: string; projectId?: string; promptId?: string; contextValue?: string; collapsible?: vscode.TreeItemCollapsibleState };
type ProjectEntry = { id: string; record: StoredRecord; value: ProjectValue; root?: WorkspaceRoot; available: boolean };
const RECENT_PROJECTS_KEY = 'dwi.projectContext.hiddenProjects';
const MAX_HIDDEN_PROJECTS = 100;
const RECENT_LIMIT = 20;
const RECENT_PROMPTS_KEY = 'dwi.projectContext.recentPrompts';

/** Host adapter: the file store and service remain the sole owners of durable records. */
export class ProjectContextViews implements vscode.TreeDataProvider<Node>, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<Node | undefined>();
	readonly onDidChangeTreeData = this.changed.event;
	private roots: readonly WorkspaceRoot[] = [];
	private entries: ProjectEntry[] = [];
	private selectedProjectId?: string;
	private readonly subscriptions: vscode.Disposable[] = [];
	private readonly store: FileRecordStore;
	private readonly gitApi?: { repositories: readonly { rootUri: vscode.Uri; state: { onDidChange: vscode.Event<void>; HEAD?: { name?: string; commit?: string } } }[]; onDidOpenRepository?: vscode.Event<{ rootUri: vscode.Uri; state: { onDidChange: vscode.Event<void>; HEAD?: { name?: string; commit?: string } } }> };
	private refreshing?: Promise<void>;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.store = new FileRecordStore(vscode.Uri.joinPath(context.globalStorageUri, 'project-context').fsPath);
		this.gitApi = this.getGitApi();
		this.subscriptions.push(
			vscode.workspace.onDidChangeWorkspaceFolders(() => { void this.refresh(); }),
			vscode.workspace.onDidGrantWorkspaceTrust(() => { void this.refresh(); }),
			vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('dwiNov.projectContext')) void this.refresh(); }),
			vscode.window.onDidChangeActiveTextEditor(() => { this.changed.fire(undefined); }),
		);
		this.watchGit();
		void this.refresh();
	}

	private getGitApi() {
		try {
			const extension = vscode.extensions.getExtension<{ getAPI(version: 1): unknown }>('vscode.git');
			if (!extension) return undefined;
			const api = extension.exports?.getAPI(1) as ProjectContextViews['gitApi'];
			return api;
		} catch { return undefined; }
	}

	private watchGit() {
		const bind = (repository: { rootUri: vscode.Uri; state: { onDidChange: vscode.Event<void> } }) => {
			this.subscriptions.push(repository.state.onDidChange(() => { void this.refresh(); }));
		};
		for (const repository of this.gitApi?.repositories ?? []) bind(repository);
		if (this.gitApi?.onDidOpenRepository) this.subscriptions.push(this.gitApi.onDidOpenRepository(bind));
	}

	private service(root: WorkspaceRoot, validateContextSource?: (source: ContextSource) => Promise<boolean>): ProjectContextService {
		return new ProjectContextService(this.store, {
			checkout: { checkoutKey: root.identity, rootLabel: root.name, rootLocator: root.canonicalPath },
			promptId: () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
			now: () => new Date().toISOString(),
			validateContextSource: validateContextSource ?? (() => false),
		});
	}

	private trusted(): void { if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before using project context.'); }
	private localUri(uri: vscode.Uri): void { const reason = unsupportedStorageReason(uri); if (reason) throw new Error(reason); }

	async refresh(notify = true): Promise<void> {
		if (this.refreshing) return this.refreshing;
		this.refreshing = (async () => {
			this.roots = await resolveWorkspaceRoots();
			const rootsByIdentity = new Map(this.roots.map(root => [root.identity, root]));
			const projects = await this.store.list('project');
			const entries: ProjectEntry[] = [];
			for (const header of projects) {
				if (header.key.kind !== 'project') continue;
				const record = await this.store.read(header.key).catch(() => undefined);
				if (!record || !isProjectValue(record.value)) continue;
				const value = record.value;
				const root = rootsByIdentity.get(value.checkoutKey);
				entries.push({ id: header.key.projectId, record, value, root, available: !!root && root.canonicalPath === value.rootLocator });
			}
			this.entries = entries;
			if (this.selectedProjectId && !entries.some(entry => entry.id === this.selectedProjectId)) this.selectedProjectId = undefined;
			if (notify) this.changed.fire(undefined);
		})().finally(() => { this.refreshing = undefined; });
		return this.refreshing;
	}

	getTreeItem(node: Node): vscode.TreeItem {
		const collapsible = node.collapsible ?? (node.contextValue === 'projectContext.project' || node.contextValue === 'projectContext.group' || node.contextValue?.endsWith('Group') ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
		const item = new vscode.TreeItem(node.label, collapsible);
		item.description = node.description;
		item.contextValue = node.contextValue;
		if (node.command) item.command = { command: node.command, title: node.label, arguments: [{ projectId: node.projectId, promptId: node.promptId }] };
		return item;
	}

	async getChildren(node?: Node): Promise<Node[]> {
		await this.refresh(false);
		if (node?.contextValue === 'projectContext.home') return this.homeEntries();
		if (node?.contextValue === 'projectContext.group') return this.recentProjectNodes();
		if (node?.contextValue === 'projectContext.recentPrompts') return this.recentPromptNodes(this.context.globalState.get(RECENT_PROMPTS_KEY, []));
		if (node?.projectId && ['projectContext.projectRecents', 'projectContext.activeGroup', 'projectContext.completedGroup', 'projectContext.archivedGroup'].includes(node.contextValue ?? '')) return this.projectChildren(node.projectId, node.contextValue);
		if (node) return [];
		const activeProjectId = await this.getActiveProjectId();
		if (activeProjectId) return [
			{ label: 'Home', contextValue: 'projectContext.home', collapsible: vscode.TreeItemCollapsibleState.Collapsed },
			...await this.projectChildren(activeProjectId),
		];
		return this.homeEntries();
	}

	private homeEntries(): Node[] {
		const hidden = new Set(this.context.globalState.get<string[]>(RECENT_PROJECTS_KEY, []));
		const recent = [...this.entries].filter(entry => !hidden.has(entry.id)).sort((a, b) => b.record.summary.updatedAt.localeCompare(a.record.summary.updatedAt)).slice(0, RECENT_LIMIT);
		const recentPrompts = this.context.globalState.get<Array<{ projectId: string; promptId: string; title: string; updatedAt: string }>>(RECENT_PROMPTS_KEY, []).slice(0, RECENT_LIMIT);
		const nodes: Node[] = [{ label: 'Initialize Project', command: 'dwi.projectContext.initialize', contextValue: 'projectContext.initialize' }];
		if (recent.length) nodes.push({ label: 'Recent projects', contextValue: 'projectContext.group', collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		if (recentPrompts.length) nodes.push({ label: 'Recent prompts', contextValue: 'projectContext.recentPrompts', collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		return nodes;
	}

	private recentProjectNodes(): Node[] {
		const hidden = new Set(this.context.globalState.get<string[]>(RECENT_PROJECTS_KEY, []));
		return [...this.entries].filter(entry => !hidden.has(entry.id)).sort((a, b) => b.record.summary.updatedAt.localeCompare(a.record.summary.updatedAt)).slice(0, RECENT_LIMIT).map(entry => ({ label: entry.record.summary.title, description: entry.available ? entry.root?.canonicalPath : 'Unavailable checkout', command: 'dwi.projectContext.select', projectId: entry.id, contextValue: 'projectContext.project', collapsible: vscode.TreeItemCollapsibleState.None }));
	}

	private recentPromptNodes(items: Array<{ projectId: string; promptId: string; title: string; updatedAt: string }>): Node[] {
		return items.slice(0, RECENT_LIMIT).map(prompt => ({ label: prompt.title, description: `${prompt.updatedAt} · ${this.entries.some(entry => entry.id === prompt.projectId && entry.available) ? 'Available' : 'Unavailable project'}`, command: 'dwi.projectContext.open', projectId: prompt.projectId, promptId: prompt.promptId, contextValue: 'projectContext.prompt' }));
	}

	private async projectChildren(projectId: string, group?: string): Promise<Node[]> {
		const entry = this.entries.find(item => item.id === projectId);
		if (!entry || !entry.available || !entry.root) return [{ label: 'Checkout unavailable', description: entry?.value.rootLocator, contextValue: 'projectContext.unavailable' }];
		const service = this.service(entry.root);
		const prompts = await service.listPrompts(projectId, true);
		if (group === 'projectContext.activeGroup' || group === 'projectContext.completedGroup' || group === 'projectContext.archivedGroup') {
			const selected = group === 'projectContext.activeGroup' ? prompts.filter(item => !item.summary.archivedAt && !item.summary.completed) : group === 'projectContext.completedGroup' ? prompts.filter(item => !item.summary.archivedAt && item.summary.completed) : prompts.filter(item => !!item.summary.archivedAt);
			return selected.map(item => ({ label: item.summary.title, description: item.summary.updatedAt, command: 'dwi.projectContext.open', projectId, promptId: item.key.kind === 'prompt' ? item.key.promptId : undefined, contextValue: 'projectContext.prompt' }));
		}
		const nodes: Node[] = [{ label: entry.record.summary.title, description: this.checkoutDescription(entry.root), contextValue: 'projectContext.projectHeader', collapsible: vscode.TreeItemCollapsibleState.None },
			{ label: 'New prompt', command: 'dwi.projectContext.new', projectId, contextValue: 'projectContext.new' },
			{ label: 'Review context…', command: 'dwi.projectContext.reviewContext', projectId, contextValue: 'projectContext.reviewContext' },
			{ label: 'Hide recent project', command: 'dwi.projectContext.hideRecent', projectId, contextValue: 'projectContext.hideProject' },
			{ label: 'Attach approved sources', command: 'dwi.projectContext.attachApprovedSources', projectId, contextValue: 'projectContext.attachSources' }];
		const active = prompts.filter(item => !item.summary.archivedAt && !item.summary.completed);
		const completed = prompts.filter(item => !item.summary.archivedAt && item.summary.completed);
		const archived = prompts.filter(item => !!item.summary.archivedAt);
		const recents = await service.listRecents(projectId, RECENT_LIMIT);
		const promptNode = (item: RecordHeader): Node => ({ label: item.summary.title, description: item.summary.updatedAt, command: 'dwi.projectContext.open', projectId, promptId: item.key.kind === 'prompt' ? item.key.promptId : undefined, contextValue: 'projectContext.prompt' });
		if (group === 'projectContext.projectRecents') return recents.map(promptNode);
		nodes.push({ label: `Recent (${recents.length})`, contextValue: 'projectContext.projectRecents', projectId, collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		if (group !== 'projectContext.activeGroup') nodes.push({ label: `Active (${active.length})`, contextValue: 'projectContext.activeGroup', projectId, collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		if (group !== 'projectContext.completedGroup') nodes.push({ label: `Completed (${completed.length})`, contextValue: 'projectContext.completedGroup', projectId, collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		if (group !== 'projectContext.archivedGroup') nodes.push({ label: `Archived (${archived.length})`, contextValue: 'projectContext.archivedGroup', projectId, collapsible: vscode.TreeItemCollapsibleState.Collapsed });
		return nodes;
	}

	private checkoutDescription(root: WorkspaceRoot): string {
		return `${root.canonicalPath}${this.gitApi ? ' · Git state monitored' : ''}`;
	}

	async initialize(): Promise<string | undefined> {
		this.trusted();
		const roots = await resolveWorkspaceRoots();
		if (!roots.length) { await vscode.window.showWarningMessage('Add an available local file folder before initializing a project.'); return; }
		const choice = await vscode.window.showQuickPick(roots.map(root => ({ label: root.name, description: root.canonicalPath, root })), { placeHolder: 'Choose a project folder' });
		if (!choice) return;
		const name = await vscode.window.showInputBox({ prompt: 'Project display name', value: choice.root.name, validateInput: value => value.trim() ? undefined : 'Enter a project name' });
		if (!name?.trim()) return;
		return this.initializeRoot(choice.root.uri, name.trim());
	}

	async initializeRoot(uri: vscode.Uri, name: string): Promise<string | undefined> {
		this.trusted(); this.localUri(uri);
		if (!vscode.workspace.workspaceFolders?.some(folder => folder.uri.toString() === uri.toString() || folder.uri.scheme === 'file' && folder.uri.fsPath === uri.fsPath)) throw new Error('Choose a current workspace folder.');
		const roots = await resolveWorkspaceRoots();
		const canonical = await realpath(uri.fsPath);
		const root = roots.find(item => item.canonicalPath === canonical);
		if (!root) throw new Error('Choose a current, available workspace folder.');
		if (!name.trim()) throw new Error('Enter a project name.');
		const identity = { ...root, name: name.trim() };
		const record = await this.service(identity).initialize();
		this.selectedProjectId = record.key.projectId;
		await this.context.globalState.update(RECENT_PROJECTS_KEY, (this.context.globalState.get<string[]>(RECENT_PROJECTS_KEY, [])).filter(id => id !== record.key.projectId));
		await this.refresh();
		return record.key.projectId;
	}

	async getActiveProjectId(): Promise<string | undefined> {
		await this.refresh(false);
		const candidates: ProjectCandidate[] = this.entries.filter(entry => entry.available && entry.root).map(entry => ({
			projectId: entry.id, location: entry.root!.canonicalPath, active: true,
			containsActiveResource: !!vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.scheme === 'file' && containsPath(entry.root!.canonicalPath, vscode.window.activeTextEditor.document.uri.fsPath),
			depth: entry.root!.canonicalPath.split(/[\\/]/).filter(Boolean).length,
		}));
		const storedSelection = this.context.workspaceState.get<string>('dwi.projectContext.activeProject');
		const requested = storedSelection ?? this.selectedProjectId;
		const explicit = requested && candidates.some(candidate => candidate.projectId === requested) ? requested : undefined;
		const resolver = new ProjectContextService(this.store, { checkout: { checkoutKey: '', rootLabel: '', rootLocator: '' }, promptId: () => '', now: () => new Date().toISOString(), validateContextSource: () => false });
		const result = await resolver.prepareScope({ explicitProjectId: explicit, activeResource: vscode.window.activeTextEditor?.document.uri.fsPath, candidates });
		return result.kind === 'resolved' ? result.projectId : undefined;
	}

	async selectProject(projectId?: string): Promise<string | undefined> {
		this.trusted(); await this.refresh();
		if (!projectId) {
			const choice = await vscode.window.showQuickPick(this.entries.map(entry => ({ label: entry.record.summary.title, description: entry.available ? entry.value.rootLocator : `Unavailable · ${entry.value.rootLocator}`, id: entry.id, unavailable: !entry.available })), { placeHolder: 'Select a registered project' });
			projectId = choice?.id;
		}
		if (!projectId) return;
		const entry = this.entries.find(item => item.id === projectId);
		if (!entry) throw new Error('Project is not registered.');
		if (!entry.available || !entry.root || !await this.verifyOwningProject(projectId)) throw new Error('The registered checkout is unavailable or has changed identity.');
		this.selectedProjectId = projectId; await this.context.workspaceState.update('dwi.projectContext.activeProject', projectId); this.changed.fire(undefined); return projectId;
	}

	async verifyOwningProject(projectId: string): Promise<boolean> {
		await this.refresh();
		const entry = this.entries.find(item => item.id === projectId);
		if (!entry || !entry.available || !entry.root || entry.root.canonicalPath !== entry.value.rootLocator) return false;
		try { return await realpath(entry.value.rootLocator) === entry.root.canonicalPath && entry.root.identity === entry.value.checkoutKey; } catch { return false; }
	}

	private async requireProject(projectId: string, mutate = false): Promise<{ entry: ProjectEntry; service: ProjectContextService }> {
		if (mutate) this.trusted();
		await this.refresh();
		const entry = this.entries.find(item => item.id === projectId);
		if (!entry) throw new Error('Project is not registered.');
		if (!await this.verifyOwningProject(projectId)) throw new Error('The owning checkout is unavailable or has changed identity.');
		return { entry, service: this.service(entry.root!) };
	}

	async createPrompt(projectId: string, title: string, checkpoint?: unknown) { const { service } = await this.requireProject(projectId, true); const value = await service.createPrompt(projectId, title, checkpoint); await this.refresh(); return value; }
	async readPrompt(projectId: string, promptId: string) { const { service } = await this.requireProject(projectId); return service.readPrompt(projectId, promptId); }
	private async rememberPrompt(projectId: string, promptId: string): Promise<void> {
		const entry = this.entries.find(item => item.id === projectId);
		const record = entry?.root ? await this.service(entry.root).readPrompt(projectId, promptId).catch(() => undefined) : undefined;
		const current = this.context.globalState.get<Array<{ projectId: string; promptId: string; title: string; updatedAt: string }>>(RECENT_PROMPTS_KEY, []);
		const title = record?.summary.title ?? current.find(item => item.projectId === projectId && item.promptId === promptId)?.title;
		if (title) await this.context.globalState.update(RECENT_PROMPTS_KEY, [{ projectId, promptId, title, updatedAt: new Date().toISOString() }, ...current.filter(item => item.projectId !== projectId || item.promptId !== promptId)].slice(0, RECENT_LIMIT));
	}
	async touchPrompt(projectId: string, promptId: string) { const { service } = await this.requireProject(projectId, true); const value = await service.touchPrompt(projectId, promptId); await this.rememberPrompt(projectId, promptId); await this.refresh(); return value; }
	async listPrompts(projectId: string) { const { service } = await this.requireProject(projectId); return service.listPrompts(projectId); }
	async markComplete(projectId: string, promptId: string) { const { service } = await this.requireProject(projectId, true); const value = await service.markComplete(projectId, promptId); await this.refresh(); return value; }
	async archivePrompt(projectId: string, promptId: string) { const { service } = await this.requireProject(projectId, true); const value = await service.archivePrompt(projectId, promptId); await this.refresh(); return value; }
	async restorePrompt(projectId: string, promptId: string) { const { service } = await this.requireProject(projectId, true); const value = await service.restorePrompt(projectId, promptId); await this.refresh(); return value; }
	async readProject(projectId: string) { const { service } = await this.requireProject(projectId); return service.readProject(projectId); }
	async savePrompt(projectId: string, promptId: string, checkpoint: unknown, expectedRevision: number) { const { service } = await this.requireProject(projectId, true); const value = await service.savePrompt(projectId, promptId, checkpoint, undefined, expectedRevision); await this.refresh(); return value; }
	async hideRecent(projectId: string, promptId?: string): Promise<void> {
		this.trusted();
		if (promptId) { const { service } = await this.requireProject(projectId, true); await service.hideRecent(projectId, promptId); }
		else { await this.requireProject(projectId, true); const hidden = this.context.globalState.get<string[]>(RECENT_PROJECTS_KEY, []); await this.context.globalState.update(RECENT_PROJECTS_KEY, [...new Set([...hidden, projectId])].slice(-MAX_HIDDEN_PROJECTS)); }
		await this.refresh();
	}

	async reviewContext(projectId?: string): Promise<void> {
		this.trusted();
		const selected = await this.selectProject(projectId);
		if (!selected) return;
		const { entry, service } = await this.requireProject(selected, true);
		const basis = await this.checkoutFingerprint(entry.root!);
		const project = await service.readProject(selected);
		if (!project) throw new Error('Project record is unavailable.');
		const files = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: true, openLabel: 'Review excerpts' });
		if (!files?.length) return;
		const sources = await this.readSelectedSources(entry.root!, files);
		const approved: ApprovedContext = { consentedAt: new Date().toISOString(), basisFingerprint: basis, sources };
		const preview = sources.map(source => `--- ${source.reference} ---\n${source.excerpt}`).join('\n\n');
		const previewContent = `Review these exact excerpts before approval.\n\n${preview}`;
		const document = await vscode.workspace.openTextDocument({ language: 'markdown', content: previewContent });
		const editor = await vscode.window.showTextDocument(document, { preview: false });
		const answer = await vscode.window.showInformationMessage('Review the open excerpts, then approve them for reviewer context.', 'Approve');
		if (answer !== 'Approve') return;
		if (document.isClosed || editor.document !== document || document.getText() !== previewContent) throw new Error('Approval preview changed or closed; review the excerpts again.');
		const currentBasis = await this.checkoutFingerprint(entry.root!);
		if (currentBasis !== basis) throw new Error('Checkout changed during review; review context again.');
		for (let i = 0; i < sources.length; i++) await this.validateSelectedSource(entry.root!, files[i], sources[i]);
		const sourceByReference = new Map(sources.map(source => [source.reference, source]));
		const approvalService = this.service(entry.root!, source => {
			const expected = sourceByReference.get(source.reference);
			return expected && expected.fingerprint === source.fingerprint && expected.excerpt === source.excerpt
				? this.validateApprovedSource(entry.root!, source)
				: Promise.resolve(false);
		});
		await approvalService.approveContext(selected, approved, basis, project.revision);
		await this.refresh();
	}

	private async readSelectedSources(root: WorkspaceRoot, files: readonly vscode.Uri[]): Promise<ContextSource[]> {
		const sources: ContextSource[] = []; let total = 0;
		for (const uri of files) {
			this.localUri(uri);
			if (isSecretLikePath(uri.fsPath)) throw new Error(`Sensitive file name rejected: ${basename(uri.fsPath)}`);
			const resolved = await realpath(uri.fsPath);
			if (!containsPath(root.canonicalPath, resolved)) throw new Error(`Selection is outside the project: ${basename(uri.fsPath)}`);
			const reference = relative(root.canonicalPath, resolved);
			if (isSecretLikePath(reference)) throw new Error(`Sensitive file name rejected: ${reference}`);
			const bytes = await this.readBoundedFile(resolved, contextCharacterLimit * 4, reference);
			const excerpt = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
			if (excerpt.length > contextCharacterLimit || hasObviousSecret(excerpt)) throw new Error(`Sensitive or oversized content rejected: ${reference}`);
			total += excerpt.length; if (total > contextCharacterLimit) throw new Error('Selected excerpts exceed the context limit. Select fewer files.');
			sources.push({ reference, excerpt, capturedAt: new Date().toISOString(), fingerprint: createHash('sha256').update(bytes).digest('hex') });
		}
		return sources;
	}

	private async validateSelectedSource(root: WorkspaceRoot, uri: vscode.Uri, source: ContextSource): Promise<void> {
		const resolved = await realpath(uri.fsPath);
		if (isSecretLikePath(uri.fsPath) || isSecretLikePath(source.reference) || isSecretLikePath(resolved) || !containsPath(root.canonicalPath, resolved) || relative(root.canonicalPath, resolved) !== source.reference) throw new Error(`Source identity changed or became sensitive: ${source.reference}`);
		const bytes = await this.readBoundedFile(resolved, contextCharacterLimit * 4, source.reference);
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		if (text.length > contextCharacterLimit || hasObviousSecret(text) || createHash('sha256').update(bytes).digest('hex') !== source.fingerprint || text !== source.excerpt) throw new Error(`Source changed during approval: ${source.reference}`);
	}

	private async validateApprovedSource(root: WorkspaceRoot, source: ContextSource): Promise<boolean> {
		if (!source.reference || isAbsolute(source.reference) || source.reference.split(/[\\/]/).includes('..') || isSecretLikePath(source.reference)) return false;
		try {
			await this.validateSelectedSource(root, vscode.Uri.file(resolve(root.canonicalPath, source.reference)), source);
			return true;
		} catch { return false; }
	}

	private async readBoundedFile(path: string, maximumBytes: number, reference: string): Promise<Buffer> {
		const handle = await open(path, 'r');
		try {
			const info = await handle.stat();
			if (!info.isFile() || info.size > maximumBytes) throw new Error(`File is not a bounded regular file: ${reference}`);
			const buffer = Buffer.alloc(maximumBytes + 1);
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
			if (bytesRead > maximumBytes) throw new Error(`File is not a bounded regular file: ${reference}`);
			return buffer.subarray(0, bytesRead);
		} finally { await handle.close(); }
	}

	async attachApprovedSources(projectId: string): Promise<readonly RuntimeContextSource[]> {
		this.trusted();
		const { entry, service } = await this.requireProject(projectId);
		const project = await service.readProject(projectId);
		if (!project || !isProjectValue(project.value) || !project.value.approvedContext || !isApprovedContext(project.value.approvedContext)) return [];
		const approved = project.value.approvedContext;
		const currentBasis = await this.checkoutFingerprint(entry.root!);
		const stale: string[] = [];
		const valid: RuntimeContextSource[] = [];
		for (const source of approved.sources) {
			const uri = vscode.Uri.file(resolve(entry.root!.canonicalPath, source.reference));
			try { await this.validateSelectedSource(entry.root!, uri, source); valid.push({ id: `${projectId}:${project.revision}:${source.fingerprint ?? createHash('sha256').update(source.reference).digest('hex')}`, label: `${source.reference} · approved ${project.revision}`, category: 'documents', content: source.excerpt }); }
			catch { stale.push(source.reference); }
		}
		if (currentBasis !== approved.basisFingerprint || stale.length) {
			if (stale.length) await vscode.window.showWarningMessage(`Some approved context sources changed and were not attached: ${stale.join(', ')}`);
			else await vscode.window.showInformationMessage('Approved context basis is now stale; review sources before relying on them.');
		}
		return valid;
	}

	async clarificationEvidence(projectId: string, wording: string, signal: AbortSignal): Promise<import('../core/step-three').ApprovedEvidence> {
		const unknown = {relevance: 'unknown' as const, references: []};
		if (!vscode.workspace.isTrusted) return unknown;
		const {entry, service} = await this.requireProject(projectId, true);
		const project = await service.readProject(projectId);
		const approved = project && isProjectValue(project.value) ? project.value.approvedContext : undefined;
		const root = entry.root;
		if (!root || !approved?.sources.length || await this.checkoutFingerprint(root) !== approved.basisFingerprint) return unknown;
		const words = wording.toLowerCase().match(/[a-z][\w./-]{3,}/gu) ?? [];
		const common = new Set(['please', 'would', 'should', 'could', 'after', 'before', 'change', 'there', 'which', 'when',
			'that', 'this', 'thing', 'update', 'have', 'with', 'from', 'your', 'make', 'what', 'file', 'using', 'component', 'specific']);
		const terms = [...new Set(words.filter(word => !common.has(word)))].slice(0, 24);
		if (!terms.length) return unknown;
		let complete = approved.sources.length <= 100;
		const references: import('../core/step-three').Reference[] = [];
		for (const source of approved.sources.slice(0, 100)) {
			signal.throwIfAborted();
			if (!await this.validateApprovedSource(root, source)) { complete = false; continue; }
			const path = source.reference.toLowerCase();
			const lines = source.excerpt.split(/\r?\n/u);
			const line = lines.findIndex(value => {
				const tokens = new Set(value.toLowerCase().match(/[a-z][\w./-]{3,}/gu) ?? []);
				return terms.some(term => tokens.has(term));
			});
			if (line < 0 && !terms.some(term => path.split(/[/._-]/u).includes(term) || term === path)) continue;
			const start = Math.max(0, line - 2);
			references.push({ label: `${source.reference}:${Math.max(1, line + 1)}`,
				excerpt: lines.slice(start, Math.max(3, line + 3)).join('\n').slice(0, 2_000) });
			if (references.length === 3) break;
		}
		return { relevance: references.length ? 'match' : complete ? 'none' : 'unknown', references };
	}

	private async checkoutFingerprint(root: WorkspaceRoot): Promise<string | undefined> {
		const matching = this.gitApi?.repositories.find(repository => repository.rootUri.scheme === 'file' && containsPath(root.canonicalPath, repository.rootUri.fsPath));
		if (!matching) return undefined;
		const uri = matching.rootUri;
		try {
			const head = await readFile(resolve(uri.fsPath, '.git', 'HEAD'), 'utf8').catch(() => '');
			const branch = String(matching.state.HEAD?.name ?? '') + '\0' + String(matching.state.HEAD?.commit ?? '');
			return createHash('sha256').update(`${head}\0${branch}`).digest('hex');
		} catch { return undefined; }
	}

	dispose(): void { this.changed.dispose(); for (const subscription of this.subscriptions) subscription.dispose(); }
}
