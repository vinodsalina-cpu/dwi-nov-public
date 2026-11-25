import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, BookOpen, Check, ChevronRight, CircleHelp, FileText, FolderGit2,
  LockKeyhole, Plus, RefreshCw, Save, Server, Settings2, Shield, Sparkles, Trash2, X,
} from 'lucide-react';
import { sourceCategories, projectSchema, type Project, type ProjectContext, type ProjectContextSource } from '@dwi/contracts';
type SourceCategory = typeof sourceCategories[number];
import { ApiError, HttpProjectContextClient } from './client';
import './styles.css';

const categories: { id: SourceCategory; label: string; icon: React.ReactNode; accent: string; contentKind: ProjectContextSource['contentKind'] }[] = [
  { id: 'rules', label: 'Rules', icon: <Shield />, accent: 'var(--vscode-charts-purple)', contentKind: 'rule' },
  { id: 'repository', label: 'Repository', icon: <FolderGit2 />, accent: 'var(--vscode-charts-blue)', contentKind: 'repository-evidence' },
  { id: 'documents', label: 'Documents', icon: <FileText />, accent: 'var(--vscode-charts-yellow)', contentKind: 'document' },
  { id: 'connectors', label: 'Connectors', icon: <RefreshCw />, accent: 'var(--vscode-charts-green)', contentKind: 'connector' },
  { id: 'mcp', label: 'MCP', icon: <Server />, accent: 'var(--vscode-charts-orange)', contentKind: 'mcp-server' },
  { id: 'working-memory', label: 'Working Memory', icon: <Sparkles />, accent: 'var(--vscode-charts-purple)', contentKind: 'working-memory' },
];
type Tab = 'info' | 'configure';
type Screen = { type: 'overview' } | { type: 'category'; category: SourceCategory } | { type: 'source'; sourceId: string } | { type: 'new'; category: SourceCategory } | { type: 'brief' } | { type: 'inspection' };
type Draft = { title: string; content: string; enabled: boolean; configuration: Record<string, unknown>; provenance?: string; lifetime?: string; reference?: string };
type BriefDraft = { content: string; unknowns: string[]; evidenceRefs: string[] };
type SnapshotReviewDraft = { correction: string; acknowledged: boolean };
type EditConflict = { reason: string; revision: number };
function conflictReason(error: ApiError) {
  return error.message;
}
function conflictRevision(error: ApiError, fallback: number) {
  const value = error.details as { revision?: number } | undefined;
  return value?.revision ?? fallback;
}

export function App({ client }: { client: import('@dwi/contracts').ProjectContextClient }) {
  const [projects, setProjects] = useState<import('@dwi/contracts').Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [context, setContext] = useState<ProjectContext | null>(null);
  const [tab, setTab] = useState<Tab>((sessionStorage.getItem('dwi.tab') as Tab) || 'info');
  const [screen, setScreen] = useState<Screen>({ type: 'overview' });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [newDrafts, setNewDrafts] = useState<Record<string, Draft>>({});
  const [briefDrafts, setBriefDrafts] = useState<Record<string, BriefDraft>>({});
  const [snapshotDrafts, setSnapshotDrafts] = useState<Record<string, SnapshotReviewDraft>>({});
  const [sourceBaseRevisions, setSourceBaseRevisions] = useState<Record<string, number>>({});
  const [briefBaseRevisions, setBriefBaseRevisions] = useState<Record<string, number>>({});
  const [editConflicts, setEditConflicts] = useState<Record<string, EditConflict>>({});
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [showRootForm, setShowRootForm] = useState(false);
  const [rootDraft, setRootDraft] = useState('');
  const [rootChangePending, setRootChangePending] = useState(false);
  const [scopePathDraft, setScopePathDraft] = useState('');
  const [projectName, setProjectName] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [projectListStatus, setProjectListStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [projectListAttempt, setProjectListAttempt] = useState(0);
  const activeProjectIdRef = useRef('');
  const revisionByProjectRef = useRef(new Map<string, number>());
  const returnFocusKeyRef = useRef<string | null>(null);

  const activateProject = useCallback((id: string) => {
    activeProjectIdRef.current = id; setProjectId(id); setContext(null);
  }, []);
  const commitContext = useCallback((incoming: ProjectContext) => {
    const id = incoming.project.id;
    if (activeProjectIdRef.current !== id) return false;
    const highest = revisionByProjectRef.current.get(id) ?? -1;
    if (incoming.revision < highest) return false;
    revisionByProjectRef.current.set(id, incoming.revision);
    setContext((current) => activeProjectIdRef.current !== id || (current?.project.id === id && current.revision > incoming.revision) ? current : incoming);
    return true;
  }, []);
  const refreshContext = useCallback(async (id = activeProjectIdRef.current) => {
    if (!id || activeProjectIdRef.current !== id) return undefined;
    const incoming = await client.getProjectContext(id);
    commitContext(incoming);
    return incoming;
  }, [client, commitContext]);

  useEffect(() => {
    let alive = true;
    async function loadProjects() {
      const [list, active] = await Promise.all([client.listProjects(), client.getActiveProject()]);
      if (!alive) return;
      setProjects(list.map((item) => projectSchema.parse(item)));
      const stored = active?.id ?? localStorage.getItem('dwi.activeProject') ?? '';
      const id = list.some((project) => project.id === stored) ? stored : (list[0]?.id ?? '');
      if (!id) {
        localStorage.removeItem('dwi.activeProject');
        activateProject('');
        return;
      }
      activateProject(id);
      try {
        const incoming = await client.getProjectContext(id);
        if (alive) commitContext(incoming);
      } catch (reason) {
        if (alive) showError(reason);
      }
    }
    void loadProjects().then(
      () => { if (alive) setProjectListStatus('ready'); },
      () => { if (alive) setProjectListStatus('failed'); },
    );
    return () => { alive = false; };
  }, [client, activateProject, commitContext, projectListAttempt]);
  useEffect(() => { if (!projectId) { return; } let alive = true;
    client.getProjectContext(projectId).then((value) => { if (alive) commitContext(value); }).catch((reason) => { if (alive && activeProjectIdRef.current === projectId) showError(reason); });
    const unsubscribe = client.subscribe(projectId, (event) => {
      if (!alive || event.projectId !== projectId || activeProjectIdRef.current !== projectId) return;
      if (event.context.revision !== event.revision || event.context.project.id !== projectId) return;
      const highest = revisionByProjectRef.current.get(projectId) ?? -1;
      if (event.revision < highest) return;
      revisionByProjectRef.current.set(projectId, event.revision);
      commitContext(event.context);
    });
    return () => { alive = false; unsubscribe(); };
  }, [projectId, client, commitContext, refreshContext]);
  useEffect(() => { sessionStorage.setItem('dwi.tab', tab); }, [tab]);
  useLayoutEffect(() => {
    const returnKey = returnFocusKeyRef.current;
    returnFocusKeyRef.current = null;
    if (returnKey) {
      const trigger = [...document.querySelectorAll<HTMLElement>('[data-focus-key]')].find((node) => node.dataset.focusKey === returnKey);
      if (trigger) { trigger.focus(); return; }
    }
    const target = document.querySelector<HTMLElement>('[data-screen-heading]') ?? document.querySelector<HTMLElement>('.page-heading h1');
    if (target) { target.tabIndex = -1; target.focus(); }
  }, [screen]);
  function setScreenWithFocus(next: Screen, returnKey: string) { returnFocusKeyRef.current = returnKey; setScreen(next); }
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 6000); return () => window.clearTimeout(timer); }, [notice]);

  function showError(reason: unknown) { setError(reason instanceof Error ? reason.message : 'Something went wrong.'); setNotice(''); }
  async function act<T>(operation: () => Promise<T>, onSuccess?: (value: T) => void | Promise<void>, successMessage?: string, expectedProjectId: string | null = activeProjectIdRef.current, onConflict?: (reason: ApiError) => void) {
    setBusy(true); setError(''); setNotice('');
    let result: T;
    try { result = await operation(); }
    catch (reason) { if (expectedProjectId === null) showError(reason);
      else if (expectedProjectId && activeProjectIdRef.current === expectedProjectId) { if (reason instanceof ApiError && reason.status === 409) { if (onConflict) onConflict(reason); else setError(reason.message); const conflict = reason.details as { context?: ProjectContext } | undefined; if (conflict?.context) commitContext(conflict.context); else await refreshContext(expectedProjectId); }
      else showError(reason); } setBusy(false); return undefined; }
    try { if (expectedProjectId === null || activeProjectIdRef.current === expectedProjectId) await onSuccess?.(result); if (expectedProjectId === null || activeProjectIdRef.current === expectedProjectId) if (successMessage) setNotice(successMessage); }
    catch (reason) { if (expectedProjectId === null || activeProjectIdRef.current === expectedProjectId) setNotice(`${successMessage ?? 'Changes saved.'} Latest state could not be refreshed. ${reason instanceof Error ? reason.message : ''}`.trim()); }
    setBusy(false); return result;
  }
  const orderedSources = useMemo(() => {
    if (!context) return [];
    const byId = new Map(context.sources.map((source) => [source.id, source]));
    return [...context.orderedSourceIds.map((id) => byId.get(id)).filter((s): s is ProjectContextSource => !!s), ...context.sources.filter((s) => !context.orderedSourceIds.includes(s.id))];
  }, [context]);
  const selectedSource = screen.type === 'source' ? context?.sources.find((source) => source.id === screen.sourceId) : undefined;
  const snapshotsFor = (sourceId: string) => (context?.snapshots ?? []).filter((snapshot) => snapshot.sourceId === sourceId).sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  const reviewableSnapshots = (context?.snapshots ?? []).filter((snapshot) => snapshot.reviewStatus === 'unreviewed' || snapshot.reviewStatus === 'stale');
  const briefFor = (): BriefDraft => briefDrafts[projectId] ?? { content: context?.brief.content ?? '', unknowns: context?.brief.unknowns ?? [], evidenceRefs: context?.brief.evidenceRefs ?? [] };
  const scopedCheckoutMatches = Boolean(context?.checkout && context.initialization.scopeCheckoutId === context.checkout.checkoutId && context.initialization.scopeRootIdentity === context.checkout.rootIdentity);

  async function chooseProject(id: string) {
    if (id === activeProjectIdRef.current) {
      if (context?.project.id === id) return;
      await refreshContext(id).catch(showError);
      return;
    }
    activateProject(id); localStorage.setItem('dwi.activeProject', id); await act(() => client.setActiveProject(id), undefined, undefined, id); setScreen({ type: 'overview' });
  }
  async function createProject(event: React.FormEvent) {
    event.preventDefault(); if (!projectName.trim()) return;
    await act(() => client.createProject({ name: projectName.trim(), ...(repoPath.trim() ? { repositoryPath: repoPath.trim() } : {}) }), (created) => {
      const project = (created as ProjectContext).project; setProjects((p) => [...p.filter((x) => x.id !== project.id), projectSchema.parse(project)]); localStorage.setItem('dwi.activeProject', project.id); activateProject(project.id); commitContext(created as ProjectContext); setProjectName(''); setRepoPath('');
      setScreen({ type: 'overview' }); setShowProjectForm(false);
    }, 'Project created. Add a brief or inspect a checkout when useful.', null);
  }
  function draftFor(source: ProjectContextSource): Draft {
    return drafts[`${projectId}:${source.id}`] ?? { title: source.title, content: source.content, enabled: source.enabled, configuration: source.configuration ?? {}, provenance: source.provenance, lifetime: source.lifetime, reference: source.reference };
  }
  function updateDraft(sourceId: string, update: Partial<Draft>) {
    const source = context?.sources.find((s) => s.id === sourceId); if (!source) return;
    setDrafts((all) => ({ ...all, [`${projectId}:${sourceId}`]: { ...draftFor(source), ...update } }));
  }
  async function saveSource(source: ProjectContextSource) {
    const draft = draftFor(source);
    const draftKey = `${projectId}:${source.id}`;
    const expectedRevision = sourceBaseRevisions[draftKey] ?? context?.revision ?? 0;
    const result = await act(() => client.updateSource(projectId, source.id, { ...draft, expectedRevision }), async () => {
      if (activeProjectIdRef.current !== projectId) return;
      // Refresh the complete context; source mutations can also update review and initialization state.
      commitContext(await client.getProjectContext(projectId));
      setDrafts((all) => { const next = { ...all }; delete next[draftKey]; return next; });
      setSourceBaseRevisions((all) => { const next = { ...all }; delete next[draftKey]; return next; });
      setEditConflicts((all) => { const next = { ...all }; delete next[draftKey]; return next; });
    }, 'Changes saved locally.', projectId, (reason) => setEditConflicts((all) => ({ ...all, [draftKey]: { reason: conflictReason(reason), revision: conflictRevision(reason, context?.revision ?? 0) } })));
    return Boolean(result);
  }
  async function addSource(category: SourceCategory, data: Draft) {
    const cat = categories.find((c) => c.id === category)!;
    const payload = {
      category, contentKind: cat.contentKind,
      scope: category === 'rules' ? 'project' : category === 'repository' ? 'repository' : category === 'working-memory' ? 'personal' : 'external',
      authority: category === 'rules' ? 'project' : category === 'repository' ? 'project' : category === 'working-memory' ? 'developer' : 'external',
      transport: category === 'repository' ? 'local' : category === 'documents' ? 'manual' : category === 'mcp' ? 'mcp' : category === 'connectors' ? 'http' : 'manual',
      title: data.title, content: data.content, enabled: data.enabled, status: 'unreviewed', reference: data.reference,
      capabilities: { canView: true, canEditContent: true, canConfigure: true, canReorder: true, canRemove: true },
      configured: true, connectionState: ['connectors', 'mcp'].includes(category) ? 'configured' : 'not-applicable',
      configuration: data.configuration, ...(data.provenance ? { provenance: data.provenance } : {}), ...(data.lifetime ? { lifetime: data.lifetime } : {}),
    } as Omit<ProjectContextSource, 'id' | 'projectId' | 'updatedAt'>;
    await act(() => client.addSource(projectId, payload), async () => { await refreshContext(); setScreen({ type: 'overview' }); setNewDrafts((all) => { const next = { ...all }; delete next[`${projectId}:${category}`]; return next; }); }, 'Source configuration saved. Connection status has not been verified.');
  }
  async function moveSource(source: ProjectContextSource, direction: -1 | 1) {
    const eligible = orderedSources.filter((item) => item.capabilities.canReorder);
    const index = eligible.findIndex((item) => item.id === source.id); const target = index + direction;
    if (index < 0 || target < 0 || target >= eligible.length || !context) return;
    const ids = eligible.map((item) => item.id); [ids[index], ids[target]] = [ids[target], ids[index]];
    const full = [...orderedSources];
    const reorderedEligible = ids.map((id) => full.find((s) => s.id === id)!);
    let offset = 0; const merged = full.map((item) => item.capabilities.canReorder ? reorderedEligible[offset++] : item);
    await act(() => client.reorderSources(projectId, { expectedRevision: context.revision, orderedSourceIds: merged.map((item) => item.id) }), (next) => { commitContext(next); }, 'Source order saved for this project.', projectId);
  }

  async function changeRoot(path: string) {
    await act(() => client.updateRepositoryRoot(projectId, { repositoryPath: path.trim() || null }), (next) => { commitContext(next); setRootChangePending(false); setShowRootForm(false); setScreen({ type: 'overview' }); }, 'Checkout association updated. Inspection consent must be set for this checkout.');
  }
  async function saveBrief(brief: BriefDraft) {
    const draftKey = projectId;
    const expectedRevision = briefBaseRevisions[draftKey] ?? context?.revision ?? 0;
    await act(() => client.updateBrief(projectId, { ...brief, markReviewed: true, expectedRevision }), (next) => { commitContext(next); setBriefDrafts((all) => { const copy = { ...all }; delete copy[draftKey]; return copy; }); setBriefBaseRevisions((all) => { const copy = { ...all }; delete copy[draftKey]; return copy; }); setEditConflicts((all) => { const copy = { ...all }; delete copy[draftKey]; return copy; }); setScreen({ type: 'overview' }); }, 'Project brief saved and reviewed. Its evidence references remain source references.', projectId, (reason) => setEditConflicts((all) => ({ ...all, [draftKey]: { reason: conflictReason(reason), revision: conflictRevision(reason, context?.revision ?? 0) } })));
  }
  function navigate(screen: Screen) { setScreen(screen); }
  function discardSourceDraft(source: ProjectContextSource) {
    setError('');
    const key = `${projectId}:${source.id}`;
    setDrafts((all) => { const next = { ...all }; delete next[key]; return next; });
    setSourceBaseRevisions((all) => { const next = { ...all }; delete next[key]; return next; });
    setEditConflicts((all) => { const next = { ...all }; delete next[key]; return next; });
  }
  function reloadSourceDraft(source: ProjectContextSource) { discardSourceDraft(source); }
  function rebaseSourceDraft(source: ProjectContextSource) {
    setError('');
    setSourceBaseRevisions((all) => ({ ...all, [`${projectId}:${source.id}`]: context?.revision ?? 0 }));
    setEditConflicts((all) => { const next = { ...all }; delete next[`${projectId}:${source.id}`]; return next; });
  }
  function reloadBriefDraft() {
    setError('');
    setBriefDrafts((all) => { const next = { ...all }; delete next[projectId]; return next; });
    setBriefBaseRevisions((all) => ({ ...all, [projectId]: context?.revision ?? 0 }));
    setEditConflicts((all) => { const next = { ...all }; delete next[projectId]; return next; });
  }
  function rebaseBriefDraft() {
    setError('');
    setBriefBaseRevisions((all) => ({ ...all, [projectId]: context?.revision ?? 0 }));
    setEditConflicts((all) => { const next = { ...all }; delete next[projectId]; return next; });
  }
  async function reviewSnapshot(snapshot: ProjectContext['snapshots'][number], correction: string) {
    const expectedRawHash = snapshot.rawHash;
    if (!expectedRawHash) return;
    const projectAtStart = projectId;
    await act(() => client.reviewSnapshot(projectAtStart, { sourceId: snapshot.sourceId, versionId: snapshot.versionId, expectedRawHash, expectedExcerptHash: snapshot.excerptHash, reviewedExcerpt: snapshot.excerpt, ...(correction.trim() ? { correction: correction.trim() } : {}) }), (next) => { commitContext(next); setSnapshotDrafts((all) => { const copy = { ...all }; delete copy[`${projectAtStart}:${snapshot.versionId}`]; return copy; }); }, 'The displayed excerpt version was reviewed. This does not verify its claims.', projectAtStart);
  }
  async function saveInspectionScope(paths: string[]) {
    if (!context?.checkout) return;
    const checkout = context.checkout; const projectAtStart = projectId;
    await act(() => client.setInspectionScope(projectAtStart, { paths: [...new Set(paths.map((path) => path.trim()).filter(Boolean))], checkoutId: checkout.checkoutId, rootIdentity: checkout.rootIdentity }), (next) => { commitContext(next); }, 'Inspection scope saved. Review it again before collection.', projectAtStart);
  }
  function consentInput() {
    if (!context?.checkout || !context.initialization.scopeHash) return undefined;
    return { checkoutId: context.checkout.checkoutId, rootIdentity: context.checkout.rootIdentity, scopeHash: context.initialization.scopeHash };
  }
  async function approveInspection() {
    const consent = consentInput(); if (!consent) return;
    const projectAtStart = projectId;
    await act(() => client.approveInspectionScope(projectAtStart, consent), (next) => { commitContext(next); }, 'Inspection consent saved for this checkout and scope.', projectAtStart);
  }
  async function collectInspection() {
    const consent = consentInput(); if (!consent) return;
    const projectAtStart = projectId;
    await act(() => client.collectRepositoryEvidence(projectAtStart, consent), (next) => { commitContext(next); }, 'Inspection finished. Review the recorded snapshots and skipped paths.', projectAtStart);
  }

  const status = (source: ProjectContextSource) => {
    const latest = snapshotsFor(source.id).find((snapshot) => snapshot.isCurrent);
    const state = latest?.reviewStatus ?? source.status;
    return state === 'stale' ? <span className="status status-stale">Stale</span> : state === 'unavailable' ? <span className="status status-muted">Unavailable</span> : state === 'unreviewed' ? <span className="status status-review">Review needed</span> : null;
  };
  const sourceTitle = (source: ProjectContextSource) => source.title.trim() || 'Untitled source';

  function retryProjectList() {
    setProjectListStatus('loading');
    setProjectListAttempt((attempt) => attempt + 1);
  }

  return <div className="app-shell">
    <aside className="sidebar" aria-label="Application sidebar">
      <div className="brand"><span className="brand-mark">D</span><span>DWI</span><button className="icon-button theme-button" title="Theme follows your system setting" aria-label="Theme follows system setting"><CircleHelp size={16} /></button></div>
      <div className="side-label">WORKSPACE</div>
      <button className="nav-entry active" aria-current="page"><BookOpen size={16} /><span>Project Context</span></button>
      <div className="sidebar-foot"><span className="online-dot" /> Local workspace</div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div className="crumb"><span>Project Context</span>{context && <><ChevronRight size={14} /><strong>{context.project.name}</strong></>}</div><div className="top-actions">
        {projects.length > 0 && <button className="secondary new-project-button" aria-label="New project" onClick={() => setShowProjectForm((show) => !show)}><Plus size={14} /> New project</button>}
        {projects.length > 0 && <label className="project-select-wrap"><span className="sr-only">Active project</span><select aria-label="Active project" value={projectId} onChange={(e) => chooseProject(e.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>}
      </div></header>
      <div className="content-wrap">
        {projectListStatus === 'loading' ? <div className="setup-screen load-state" role="status">Loading projects…</div> : projectListStatus === 'failed' ? <div className="setup-screen load-state">
          <span role="alert">Couldn’t load projects.</span> <button className="text-action" type="button" onClick={retryProjectList}>Retry</button>
        </div> : !projects.length ? <section className="setup-screen">
          <h1 id="empty-project-heading">No projects yet</h1>
          <form className="project-form" onSubmit={createProject} aria-labelledby="empty-project-heading">
            <label htmlFor="first-project-name">Project name
              <input id="first-project-name" name="name" autoFocus value={projectName} onChange={(event) => setProjectName(event.target.value)} required pattern=".*\S.*" />
            </label>
            <label htmlFor="first-project-repository">Repository location <span className="optional">Optional</span>
              <input id="first-project-repository" name="repositoryPath" value={repoPath} onChange={(event) => setRepoPath(event.target.value)} spellCheck={false} />
            </label>
            <button className="primary" type="submit" disabled={busy}><Plus size={16} /> Create project</button>
          </form>
        </section> : !context ? <div className="setup-screen load-state" role="status">Project context could not be loaded. <button className="text-action" onClick={() => refreshContext().catch(showError)}>Retry</button></div> : <>
          {showProjectForm && <section className="new-project-inline"><div className="new-project-title"><h2>New project</h2><button className="icon-button" onClick={() => setShowProjectForm(false)} aria-label="Close new project form"><X size={15} /></button></div><form className="project-form" onSubmit={createProject} aria-label="Create project"><label>Project name<input autoFocus value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project name" required /></label><label>Repository location <span className="optional">Optional</span><input value={repoPath} onChange={(e) => setRepoPath(e.target.value)} placeholder="/path/to/repository" /></label><button className="primary" type="submit" disabled={busy || !projectName.trim()}><Plus size={15} /> Create project</button></form></section>}
          <div className="page-heading"><div><div className="eyebrow">PROJECT CONTEXT</div><h1>{context.project.name}</h1><span className="checkout-identity">{context.checkout ? `Local checkout · ${context.checkout.path}` : 'No local checkout associated'}</span></div><div className="project-heading-actions"><button className="secondary" onClick={() => { setRootDraft(context.checkout?.path ?? ''); setRootChangePending(false); setShowRootForm((show) => !show); }}>Checkout</button><button className="secondary" onClick={() => setScreen({ type: 'inspection' })}>Inspection</button><span className="revision">Revision {context.revision}</span></div></div>
          {showRootForm && <section className="root-popover" aria-labelledby="root-heading"><div className="new-project-title"><h2 id="root-heading">Local checkout</h2><button className="icon-button" onClick={() => { setShowRootForm(false); setRootChangePending(false); }} aria-label="Close checkout form"><X size={15} /></button></div><form onSubmit={(event) => { event.preventDefault(); if ((context.checkout?.path ?? '') !== rootDraft.trim() && context.checkout) setRootChangePending(true); else void changeRoot(rootDraft); }}><label>Repository root<input value={rootDraft} onChange={(event) => { setRootDraft(event.target.value); setRootChangePending(false); }} placeholder="/path/to/checkout" /></label><div className="root-form-actions"><button className="primary" type="submit" disabled={busy}>{context.checkout ? 'Update checkout' : 'Associate checkout'}</button>{context.checkout && <button className="text-action" type="button" onClick={() => { setRootDraft(''); setRootChangePending(true); }}>Remove association</button>}</div></form>{rootChangePending && <div className="confirm-inline" role="alert"><span>Changing this checkout clears its inspection scope and consent. The project name and manually reviewed brief remain.</span><button className="primary" onClick={() => void changeRoot(rootDraft)}>Confirm checkout change</button><button className="secondary" onClick={() => setRootChangePending(false)}>Cancel</button></div>}</section>}
          <div className="tabs" role="tablist" aria-label="Project Context views" onKeyDown={(event) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const next = tab === 'info' ? 'configure' : 'info'; setTab(next); document.getElementById(next + '-tab')?.focus(); } }}><button id="info-tab" role="tab" aria-controls="info-panel" aria-selected={tab === 'info'} tabIndex={tab === 'info' ? 0 : -1} onClick={() => setTab('info')}>Info</button><button id="configure-tab" role="tab" aria-controls="configure-panel" aria-selected={tab === 'configure'} tabIndex={tab === 'configure' ? 0 : -1} onClick={() => setTab('configure')}>Configure</button></div>
          <section id={tab === 'info' ? 'info-panel' : 'configure-panel'} role="tabpanel" aria-labelledby={tab === 'info' ? 'info-tab' : 'configure-tab'} className="panel">
            {tab === 'info' && <>
              {(screen.type === 'overview' || screen.type === 'category' || screen.type === 'new') && <>
                <section className="brief-summary" aria-labelledby="brief-heading"><div className="brief-summary-heading"><div><h2 id="brief-heading">Project brief</h2><span className="small-count">{context.brief.reviewedAt ? `Reviewed ${new Date(context.brief.reviewedAt).toLocaleDateString()}` : 'Not reviewed'}</span></div><button className="text-action" data-focus-key="brief-edit" onClick={() => { if (briefBaseRevisions[projectId] === undefined) setBriefBaseRevisions((all) => ({ ...all, [projectId]: context.revision })); setScreen({ type: 'brief' }); }}>Edit brief</button></div><p className="brief-preview">{context.brief.content ? `${context.brief.content.slice(0, 480)}${context.brief.content.length > 480 ? '…' : ''}` : 'No developer-authored context yet.'}</p>{context.brief.content.length > 480 && <details className="brief-full-disclosure"><summary>Read full brief</summary><p>{context.brief.content}</p></details>}<div className="brief-summary-meta"><span>{context.brief.evidenceRefs.length} evidence references</span><span>{context.brief.unknowns.length} unknowns</span>{context.brief.unknowns.length > 0 && <details className="unknowns-disclosure"><summary>View unknowns</summary><ul>{context.brief.unknowns.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></details>}</div></section>
                {reviewableSnapshots.length > 0 && <button className="review-queue" onClick={() => setScreen({ type: 'source', sourceId: reviewableSnapshots[0]!.sourceId })}>{reviewableSnapshots.length} snapshots need review <ChevronRight size={14} /></button>}
                <div className="section-heading"><div><h2>Sources</h2><span className="small-count">{orderedSources.length} configured</span><details className="priority-help"><summary><CircleHelp size={13} aria-label="About source order" /></summary><p>Project order affects presentation and retrieval priority. It does not change source authority or protected policy.</p></details></div><button className="text-action" onClick={() => { setTab('configure'); setScreen({ type: 'overview' }); }}><Settings2 size={15} /> Manage sources</button></div>
                {orderedSources.length ? <div className="source-list">{orderedSources.map((source, index) => {
                  const movable = orderedSources.filter((item) => item.capabilities.canReorder); const movableIndex = movable.findIndex((item) => item.id === source.id);
                  return <div className="source-row" key={source.id}>
                    <button className="source-main" data-focus-key={`source:${source.id}`} title={sourceTitle(source)} aria-label={`${sourceTitle(source)}, ${source.category}${source.capabilities.canConfigure ? '' : ', locked'}`} onClick={() => setScreen({ type: 'source', sourceId: source.id })}>
                      <span className="kind-icon" style={{ color: categories.find((c) => c.id === source.category)?.accent }}>{categories.find((c) => c.id === source.category)?.icon}</span><span className="source-name">{sourceTitle(source)}</span><span className="source-type">{categories.find((c) => c.id === source.category)?.label}</span>{status(source)}{!source.capabilities.canConfigure && <span className="lock-icon" title={`Managed by ${source.owner ?? 'administrator'}`} aria-label={`Managed by ${source.owner ?? 'administrator'}`}><LockKeyhole size={14} /></span>}
                    </button><div className="order-controls"><button aria-label={`Move ${sourceTitle(source)} up in project order`} title="Move up in project order" disabled={!source.capabilities.canReorder || movableIndex === 0 || busy} onClick={() => void moveSource(source, -1)}><ArrowUp size={14} /></button><button aria-label={`Move ${sourceTitle(source)} down in project order`} title="Move down in project order" disabled={!source.capabilities.canReorder || movableIndex === movable.length - 1 || busy} onClick={() => void moveSource(source, 1)}><ArrowDown size={14} /></button><span className="row-rank">{index + 1}</span></div>
                  </div>;
                })}</div> : <div className="empty-sources"><span>No sources configured</span><button className="text-action" onClick={() => setTab('configure')}>Configure sources <ChevronRight size={14} /></button></div>}
              </>}
              {screen.type === 'brief' && <BriefEditor brief={briefFor()} references={briefReferences(context)} conflict={editConflicts[projectId]} current={context.brief} onReload={reloadBriefDraft} onReconcile={rebaseBriefDraft} onChange={(next) => setBriefDrafts((all) => ({ ...all, [projectId]: next }))} onSave={() => void saveBrief(briefFor())} onBack={() => setScreenWithFocus({ type: 'overview' }, 'brief-edit')} onCancel={() => { setError(''); returnFocusKeyRef.current = 'brief-edit'; setBriefDrafts((all) => { const next = { ...all }; delete next[projectId]; return next; }); setBriefBaseRevisions((all) => { const next = { ...all }; delete next[projectId]; return next; }); setEditConflicts((all) => { const next = { ...all }; delete next[projectId]; return next; }); setScreen({ type: 'overview' }); }} busy={busy} />}
              {screen.type === 'inspection' && <InspectionPanel context={context} pathDraft={scopePathDraft} setPathDraft={setScopePathDraft} onSetScope={saveInspectionScope} onApprove={approveInspection} onCollect={collectInspection} consentMatches={scopedCheckoutMatches && context.initialization.scopeApproved} onAssociateRoot={() => { setRootDraft(''); setShowRootForm(true); }} onBack={() => setScreen({ type: 'overview' })} busy={busy} />}
              {screen.type === 'source' && selectedSource && <SourceDetail key={selectedSource.id} projectId={projectId} source={selectedSource} snapshots={snapshotsFor(selectedSource.id)} inspectionRuns={context.inspectionRuns} reviewDrafts={snapshotDrafts} updateReviewDraft={(versionId, update) => setSnapshotDrafts((all) => ({ ...all, [`${projectId}:${versionId}`]: { ...(all[`${projectId}:${versionId}`] ?? { correction: '', acknowledged: false }), ...update } }))} onReviewSnapshot={reviewSnapshot} draft={draftFor(selectedSource)} updateDraft={(update) => updateDraft(selectedSource.id, update)} save={() => saveSource(selectedSource)} remove={async () => { if (!selectedSource.capabilities.canRemove) return; await act(() => client.removeSource(projectId, selectedSource.id), async () => { await refreshContext(projectId); setScreen({ type: 'overview' }); }, 'Source removed.', projectId); }} onBack={() => setScreenWithFocus({ type: 'overview' }, `source:${selectedSource.id}`)} onStartEdit={() => { const key = `${projectId}:${selectedSource.id}`; if (sourceBaseRevisions[key] === undefined) setSourceBaseRevisions((all) => ({ ...all, [key]: context.revision })); }} conflict={editConflicts[`${projectId}:${selectedSource.id}`]} onReload={() => reloadSourceDraft(selectedSource)} onReconcile={() => rebaseSourceDraft(selectedSource)} onCancelEdit={() => discardSourceDraft(selectedSource)} busy={busy} />}
              {screen.type === 'source' && !selectedSource && <div className="empty-sources">This source is no longer available. <button className="text-action" onClick={() => setScreen({ type: 'overview' })}>Back to sources</button></div>}
            </>}
            {tab === 'configure' && <>
              {(screen.type === 'overview' || screen.type === 'brief' || screen.type === 'inspection') && <><div className="section-heading"><div><h2>Manage sources</h2><span className="small-count">Choose a category</span></div></div><div className="category-grid">{categories.map((category) => {
                const sources = context.sources.filter((s) => s.category === category.id && s.configured !== false);
                const count = sources.length; const policy = context.categoryCapabilities[category.id]; const locked = !policy.canConfigure; const owner = policy.owner ?? 'administrator';
                return <button className="category-button" data-focus-key={`category:${category.id}`} key={category.id} aria-label={`${category.label}, ${count} configured${locked ? `, locked, managed by ${owner}` : ''}`} onClick={() => setScreen({ type: 'category', category: category.id })}><span className="category-icon" style={{ color: category.accent }}>{category.icon}</span><span className="category-label">{category.label}</span><span className="category-count">{count}</span>{locked && <span className="category-lock" title={`Managed by ${owner}`} aria-label={`Managed by ${owner}`}><LockKeyhole size={13} /></span>}<ChevronRight size={15} className="category-chevron" /></button>;
              })}</div></>}
              {screen.type === 'category' && <CategoryView category={screen.category} sources={orderedSources.filter((s) => s.category === screen.category)} allOrderedSources={orderedSources} onBack={() => setScreenWithFocus({ type: 'overview' }, `category:${screen.category}`)} onOpen={(id) => { setTab('info'); setScreen({ type: 'source', sourceId: id }); }} onAdd={() => setScreenWithFocus({ type: 'new', category: screen.category }, `add:${screen.category}`)} canConfigure={context.categoryCapabilities[screen.category].canConfigure} categoryOwner={context.categoryCapabilities[screen.category].owner} onMove={(source, direction) => moveSource(source, direction)} ranks={Object.fromEntries(orderedSources.map((source, index) => [source.id, index + 1]))} busy={busy} />}
              {screen.type === 'new' && <NewSource category={screen.category} busy={busy} draft={newDrafts[`${projectId}:${screen.category}`] ?? { title: '', content: '', enabled: true, configuration: {} }} setDraft={(draft) => setNewDrafts((all) => ({ ...all, [`${projectId}:${screen.category}`]: draft }))} onBack={() => setScreenWithFocus({ type: 'category', category: screen.category }, `add:${screen.category}`)} onCancel={() => { returnFocusKeyRef.current = `add:${screen.category}`; setNewDrafts((all) => { const next = { ...all }; delete next[`${projectId}:${screen.category}`]; return next; }); setScreen({ type: 'category', category: screen.category }); }} onAdd={(draft) => addSource(screen.category, draft)} />}
              {screen.type === 'source' && selectedSource && <SourceDetail key={selectedSource.id} projectId={projectId} source={selectedSource} snapshots={snapshotsFor(selectedSource.id)} inspectionRuns={context.inspectionRuns} reviewDrafts={snapshotDrafts} updateReviewDraft={(versionId, update) => setSnapshotDrafts((all) => ({ ...all, [`${projectId}:${versionId}`]: { ...(all[`${projectId}:${versionId}`] ?? { correction: '', acknowledged: false }), ...update } }))} onReviewSnapshot={reviewSnapshot} draft={draftFor(selectedSource)} updateDraft={(update) => updateDraft(selectedSource.id, update)} save={() => saveSource(selectedSource)} remove={async () => { if (!selectedSource.capabilities.canRemove) return; await act(() => client.removeSource(projectId, selectedSource.id), async () => { await refreshContext(projectId); setScreen({ type: 'overview' }); }, 'Source removed.', projectId); }} onBack={() => { setTab('configure'); setScreenWithFocus({ type: 'category', category: selectedSource.category }, `source:${selectedSource.id}`); }} onStartEdit={() => { const key = `${projectId}:${selectedSource.id}`; if (sourceBaseRevisions[key] === undefined) setSourceBaseRevisions((all) => ({ ...all, [key]: context.revision })); }} conflict={editConflicts[`${projectId}:${selectedSource.id}`]} onReload={() => reloadSourceDraft(selectedSource)} onReconcile={() => rebaseSourceDraft(selectedSource)} onCancelEdit={() => discardSourceDraft(selectedSource)} busy={busy} />}
            </>}
          </section>
        </>}
        {(error || notice) && <div className={`toast ${error ? 'toast-error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}<button aria-label="Dismiss" className="icon-button" onClick={() => { setError(''); setNotice(''); }}><X size={14} /></button></div>}
      </div>
    </main>
  </div>;
}

function briefReferences(context: ProjectContext) {
  const sourceRefs = context.sources.filter((source) => source.capabilities.canView).map((source) => ({ id: source.id, label: `Source · ${source.title || source.category}` }));
  const snapshotRefs = context.snapshots.map((snapshot) => ({ id: snapshot.versionId, label: `Snapshot · ${snapshot.path} · ${new Date(snapshot.observedAt).toLocaleDateString()}${snapshot.isCurrent ? ' · current' : ''}` }));
  return [...sourceRefs, ...snapshotRefs];
}

function BriefEditor({ brief, references, onChange, onSave, onBack, onCancel, busy, conflict, current, onReload, onReconcile }: { brief: BriefDraft; references: { id: string; label: string }[]; onChange: (next: BriefDraft) => void; onSave: () => void; onBack: () => void; onCancel: () => void; busy: boolean; conflict?: EditConflict; current: ProjectContext['brief']; onReload: () => void; onReconcile: () => void }) {
  const knownReferences = new Set(references.map((item) => item.id));
  useEffect(() => { document.querySelector<HTMLElement>('.brief-form textarea')?.focus(); }, []);
  return <div className="focused-surface"><div className="detail-top"><button className="back-button" type="button" onClick={onBack}><ArrowLeft size={15} /> Project Context</button></div><div className="section-heading"><div><h2 data-screen-heading tabIndex={-1}>Project brief</h2><details className="brief-help"><summary>About this brief</summary><p>DWI prepares editable instructions for a receiving coding agent. Source registration is not content verification, and snapshot review does not prove its claims.</p></details></div></div>
    {conflict && <section className="edit-conflict" role="alert"><strong>Save rejected · {conflict.reason}</strong><span>Saved revision {conflict.revision} is shown below beside your draft.</span><details><summary>Compare saved brief and rejected draft</summary><div className="conflict-columns"><div><b>Current saved</b><pre>{current.content || '(empty)'}</pre><span>{current.unknowns.join(' · ') || 'No unknowns'}</span></div><div><b>Your draft</b><pre>{brief.content || '(empty)'}</pre><span>{brief.unknowns.join(' · ') || 'No unknowns'}</span></div></div></details><div className="conflict-actions"><button className="secondary" type="button" onClick={onReload}>Discard draft and use saved brief</button><button className="primary" type="button" onClick={onReconcile}>Keep my draft against latest</button></div></section>}
    <form className="brief-form" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
      <label>Project context<textarea rows={6} maxLength={20_000} value={brief.content} onChange={(event) => onChange({ ...brief, content: event.target.value })} placeholder="Describe the project's purpose and relevant conventions." /></label>
      <label>Unknowns<textarea rows={3} maxLength={5000} value={brief.unknowns.join('\n')} onChange={(event) => onChange({ ...brief, unknowns: event.target.value.split('\n').map((line) => line.trim()).filter(Boolean) })} placeholder="Unknowns, one per line" /></label>
      <fieldset className="reference-picker"><legend>Evidence references</legend><details className="reference-help"><summary>About references</summary><p>References link to registered sources or exact snapshots. A reference alone does not mean the receiving agent can access it.</p></details>
        {references.length ? references.map((reference) => <label className="reference-choice" key={reference.id}><input type="checkbox" checked={brief.evidenceRefs.includes(reference.id)} onChange={(event) => onChange({ ...brief, evidenceRefs: event.target.checked ? [...new Set([...brief.evidenceRefs, reference.id])] : brief.evidenceRefs.filter((id) => id !== reference.id) })} /><span>{reference.label}</span></label>) : <span className="subtle">No references</span>}
        {[...brief.evidenceRefs].filter((id) => !knownReferences.has(id)).length > 0 && <details className="missing-reference"><summary>{[...brief.evidenceRefs].filter((id) => !knownReferences.has(id)).length} unavailable reference identifiers</summary>{[...brief.evidenceRefs].filter((id) => !knownReferences.has(id)).map((id) => <code key={id}>{id}</code>)}</details>}
      </fieldset>
      <div className="detail-actions"><button className="primary" type="submit" disabled={busy || (!brief.content.trim() && brief.unknowns.length === 0)}><Save size={15} /> Save and mark reviewed</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  </div>;
}

function InspectionPanel({ context, pathDraft, setPathDraft, onSetScope, onApprove, onCollect, consentMatches, onAssociateRoot, onBack, busy }: { context: ProjectContext; pathDraft: string; setPathDraft: (value: string) => void; onSetScope: (paths: string[]) => void; onApprove: () => void; onCollect: () => void; consentMatches: boolean; onAssociateRoot: () => void; onBack: () => void; busy: boolean }) {
  const [selectedRunId, setSelectedRunId] = useState(context.inspectionRuns.at(-1)?.runId ?? '');
  const paths = context.initialization.scope;
  const runs = [...context.inspectionRuns].reverse();
  const run = runs.find((item) => item.runId === selectedRunId) ?? runs[0];
  const counts = run ? Object.fromEntries(['inspected', 'skipped', 'truncated', 'missing', 'outside-scope', 'deduplicated'].map((status) => [status, run.entries.filter((entry) => entry.status === status).length])) as Record<string, number> : {};
  const canApprove = Boolean(context.checkout && context.initialization.scopeHash && paths.length && !consentMatches);
  const canCollect = Boolean(context.checkout && context.initialization.scopeHash && consentMatches);
  return <div className="focused-surface"><div className="detail-top"><button className="back-button" onClick={onBack}><ArrowLeft size={15} /> Project Context</button></div><div className="section-heading"><div><h2 data-screen-heading tabIndex={-1}>Repository inspection</h2><span className="small-count">Optional · requires consent for this checkout and scope</span></div></div>
    {!context.checkout ? <div className="empty-sources"><span>No local checkout is associated with this project.</span><button className="primary" onClick={onAssociateRoot}>Associate checkout</button></div> : <>
      <div className="checkout-card"><span>Current checkout</span><strong>{context.checkout.path}</strong><small>Consent does not transfer to another checkout.</small></div>
      <form className="scope-editor" onSubmit={(event) => { event.preventDefault(); if (pathDraft.trim()) { onSetScope([...new Set([...paths, pathDraft.trim()])]); setPathDraft(''); } }}><label htmlFor="inspection-path">Inspection paths</label><div className="scope-form"><input id="inspection-path" value={pathDraft} onChange={(event) => setPathDraft(event.target.value)} placeholder="Add a relative path" /><button className="secondary" type="submit" disabled={busy || !pathDraft.trim()}>Add path</button></div><div className="scope-chips">{paths.map((path) => <span className="scope-chip" key={path}>{path}<button aria-label={`Remove ${path}`} disabled={busy || paths.length < 2} title={paths.length < 2 ? 'At least one path is required' : `Remove ${path}`} onClick={() => onSetScope(paths.filter((item) => item !== path))}><X size={12} /></button></span>)}</div></form>
      <div className="inspection-consent"><span>{consentMatches ? 'Approved scope matches this checkout.' : 'Review the current checkout and paths, then approve before collection.'}</span><div>{!consentMatches ? <button className="primary" disabled={busy || !canApprove} onClick={onApprove}><Check size={15} /> Approve displayed scope</button> : <button className="primary" disabled={busy || !canCollect} onClick={onCollect}><FolderGit2 size={15} /> {runs.length ? 'Collect again' : 'Collect snapshots'}</button>}</div></div>
      <details className="limits-help"><summary>Inspection boundaries</summary><p>Only listed paths are considered. The report records files inspected, skipped, truncated, missing, outside scope, or covered by an overlapping path. Excerpts may omit raw content.</p></details>
    </>}
    {run && <section className="manifest-section"><div className="section-heading"><div><h3>Inspection report</h3><span className="small-count">{new Date(run.completedAt).toLocaleString()} · checkout {run.checkoutId.slice(0, 8)}</span></div>{runs.length > 1 && <label className="run-select-label">Run<select aria-label="Inspection run" value={run.runId} onChange={(event) => setSelectedRunId(event.target.value)}>{runs.map((item) => <option key={item.runId} value={item.runId}>{new Date(item.completedAt).toLocaleString()} · {item.checkoutId.slice(0, 8)}</option>)}</select></label>}</div><div className="manifest-counts">{Object.entries(counts).filter(([, count]) => count > 0).map(([key, count]) => <span key={key}><strong>{count}</strong> {key}</span>)}</div><details className="manifest-entries"><summary>Limits and paths ({run.entries.length})</summary><p className="manifest-limit-list">Maximums: {run.limits.maxPaths} paths · {run.limits.maxFiles} files · {run.limits.maxFileBytes.toLocaleString()} bytes per file · {run.limits.maxExcerptChars.toLocaleString()} excerpt characters · depth {run.limits.maxDepth}.</p><ul>{run.entries.map((entry, index) => <li key={`${entry.path}-${entry.status}-${index}`}><code>{entry.path}</code><span className={`manifest-${entry.status}`}>{entry.status}</span>{entry.reason && <span>{entry.reason}</span>}{entry.coveredBy && <span>Covered by {entry.coveredBy}</span>}{entry.rawBytes !== undefined && <span>{entry.rawBytes.toLocaleString()} bytes</span>}{entry.rawHash && <code title={entry.rawHash}>{entry.rawHash.slice(0, 12)}…</code>}</li>)}</ul></details></section>}
  </div>;
}

function CategoryView({ category, sources, allOrderedSources, onBack, onOpen, onAdd, onMove, ranks, canConfigure, categoryOwner, busy }: { category: SourceCategory; sources: ProjectContextSource[]; allOrderedSources: ProjectContextSource[]; onBack: () => void; onOpen: (id: string) => void; onAdd: () => void; onMove: (source: ProjectContextSource, direction: -1 | 1) => void; ranks: Record<string, number>; canConfigure: boolean; categoryOwner?: string; busy: boolean }) {
  const info = categories.find((c) => c.id === category)!;
  const movable = allOrderedSources.filter((source) => source.capabilities.canReorder);
  return <><div className="detail-top"><button className="back-button" onClick={onBack}><ArrowLeft size={15} /> Configure</button>{canConfigure && <button className="primary" data-focus-key={`add:${category}`} onClick={onAdd}><Plus size={15} /> Add new</button>}</div><div className="section-heading category-heading"><div><h2 data-screen-heading tabIndex={-1}>{info.label}</h2><span className="small-count">{sources.length} configured · project order</span></div></div>
    {sources.length ? <div className="source-list">{sources.map((source) => { const index = movable.findIndex((item) => item.id === source.id); return <div className="source-row category-row" key={source.id}><button className="source-main" data-focus-key={`source:${source.id}`} title={source.title} onClick={() => onOpen(source.id)}><span className="kind-icon" style={{ color: info.accent }}>{info.icon}</span><span className="source-name">{source.title || 'Untitled source'}</span><span className="source-type">{source.enabled ? (source.connectionState === 'failed' ? 'Failed' : source.connectionState) : 'Disabled'}</span>{!source.capabilities.canConfigure && <span className="lock-icon" title={`Managed by ${source.owner ?? 'administrator'}`} aria-label={`Managed by ${source.owner ?? 'administrator'}`}><LockKeyhole size={14} /></span>}</button><div className="order-controls"><button aria-label={`Move ${source.title} up in project order`} title="Move up in project order" disabled={!source.capabilities.canReorder || index === 0 || busy} onClick={() => onMove(source, -1)}><ArrowUp size={14} /></button><button aria-label={`Move ${source.title} down in project order`} title="Move down in project order" disabled={!source.capabilities.canReorder || index === movable.length - 1 || busy} onClick={() => onMove(source, 1)}><ArrowDown size={14} /></button><span className="row-rank">{ranks[source.id]}</span></div></div>; })}</div> : <div className="empty-sources"><span>No {info.label.toLowerCase()} sources configured.</span>{canConfigure ? <button className="text-action" onClick={onAdd}>Add {info.label.toLowerCase()} <Plus size={14} /></button> : <span className="managed-label"><LockKeyhole size={13} /> Managed by {categoryOwner ?? 'administrator'}</span>}</div>}
  </>;
}

function SourceDetail({ source, snapshots, inspectionRuns, projectId, reviewDrafts, updateReviewDraft, onReviewSnapshot, draft, updateDraft, save, remove, onBack, onStartEdit, conflict, onReload, onReconcile, onCancelEdit, busy }: { source: ProjectContextSource; snapshots: ProjectContext['snapshots']; inspectionRuns: ProjectContext['inspectionRuns']; projectId: string; reviewDrafts: Record<string, SnapshotReviewDraft>; updateReviewDraft: (versionId: string, update: Partial<SnapshotReviewDraft>) => void; onReviewSnapshot: (snapshot: ProjectContext['snapshots'][number], correction: string) => void; draft: Draft; updateDraft: (update: Partial<Draft>) => void; save: () => Promise<boolean>; remove: () => void; onBack: () => void; onStartEdit: () => void; conflict?: EditConflict; onReload: () => void; onReconcile: () => void; onCancelEdit: () => void; busy: boolean }) {
  const cat = categories.find((c) => c.id === source.category)!;
  const [editing, setEditing] = useState(false);
  const [showRemove, setShowRemove] = useState(false);
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreTriggerRef = useRef(false);
  useEffect(() => { if (editing) document.querySelector<HTMLElement>('.edit-fields input:not([type=checkbox]):not(:disabled), .edit-fields textarea:not(:disabled)')?.focus(); else if (restoreTriggerRef.current) { restoreTriggerRef.current = false; editTriggerRef.current?.focus(); } }, [editing]);
  const dirty = draft.title !== source.title || draft.content !== source.content || draft.enabled !== source.enabled || draft.reference !== source.reference || draft.provenance !== source.provenance || draft.lifetime !== source.lifetime || JSON.stringify(draft.configuration) !== JSON.stringify(source.configuration ?? {});
  const doc = source.contentKind === 'document'; const rule = source.contentKind === 'rule'; const repo = source.contentKind === 'repository-evidence'; const memory = source.contentKind === 'working-memory';
  if (!source.capabilities.canView) return <section className="focused-surface"><div className="detail-top"><button className="back-button" type="button" onClick={onBack}><ArrowLeft size={15} /> Sources</button></div><h2 data-screen-heading tabIndex={-1}>{source.title || 'Restricted source'}</h2><div className="visible-warning"><strong>Viewing is locked</strong><span>{source.capabilityReasons?.canView ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</span></div></section>;
  return <>
    <div className="detail-top"><button className="back-button" type="button" onClick={onBack}><ArrowLeft size={15} /> Sources</button><span className="source-detail-kind" style={{ color: cat.accent }}>{cat.icon}{cat.label}</span></div>
    <div className="source-detail-heading"><div><h2 data-screen-heading tabIndex={-1}>{source.title || 'Untitled source'}</h2><div className="detail-state">{statusBadge(source.status)}{source.material?.availability === 'unavailable' && <span className="status status-unavailable">Unavailable</span>}</div><details className="source-metadata"><summary>Source metadata</summary><dl><dt>Scope</dt><dd>{source.scope}</dd><dt>Authority</dt><dd>{source.authority}</dd><dt>Transport</dt><dd>{source.transport}</dd>{source.material && <><dt>Availability</dt><dd>{source.material.availability}</dd><dt>Representation</dt><dd>{source.material.representation}</dd><dt>Origin</dt><dd>{source.material.origin}</dd></>}{source.material?.sourceIdentity && <><dt>Material identity</dt><dd>{source.material.sourceIdentity}</dd></>}{source.material?.version && <><dt>Version</dt><dd>{source.material.version}</dd></>}{source.material?.owner && <><dt>Owner</dt><dd>{source.material.owner}</dd></>}{source.material?.adapterId && <><dt>Adapter identifier</dt><dd>{source.material.adapterId}</dd></>}</dl></details></div></div>
    {source.material?.origin === 'synthetic-development-fixture' && <div className="visible-warning"><strong>Synthetic development fixture</strong><span>Demonstration content only; no connection was made and this is not authentic policy.</span>{source.material.limitation && <details><summary>Fixture limitations</summary><p>{source.material.limitation}</p></details>}</div>}
    {source.material?.availability === 'unavailable' && <div className="visible-warning"><strong>Source unavailable</strong><span>{source.material.limitation ?? 'No source content was retrieved.'}</span>{source.material.fallback && <span>Available fallback: {source.material.fallback}</span>}</div>}
    {source.material?.availability === 'available' && source.material.origin !== 'synthetic-development-fixture' && source.material.limitation && <div className="visible-warning"><strong>Source limitation</strong><span>{source.material.limitation}</span></div>}
    {((!source.capabilities.canView) || (!source.capabilities.canEditContent) || (!source.capabilities.canConfigure) || (!source.capabilities.canReorder) || (!source.capabilities.canRemove)) && <details className="capability-help"><summary><LockKeyhole size={13} /> Action permissions</summary><ul>{!source.capabilities.canView && <li>Viewing is locked. {source.capabilityReasons?.canView ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</li>}{!source.capabilities.canEditContent && <li>Content editing is locked. {source.capabilityReasons?.canEditContent ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</li>}{!source.capabilities.canConfigure && <li>Configuration changes are locked. {source.capabilityReasons?.canConfigure ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</li>}{!source.capabilities.canReorder && <li>Project ordering is locked. {source.capabilityReasons?.canReorder ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</li>}{!source.capabilities.canRemove && <li>Removal is locked. {source.capabilityReasons?.canRemove ?? 'No specific reason was supplied.'} Owner: {source.owner ?? 'not specified'}.</li>}{!source.capabilities.canEditContent && source.capabilities.canConfigure && <li>Source configuration remains editable.</li>}</ul></details>}
    {repo && <div className="repository-registration"><div className="viewer-toolbar"><span><FolderGit2 size={15} /> Registered source</span>{!editing && (source.capabilities.canConfigure || source.capabilities.canEditContent) && <button className="secondary" ref={editTriggerRef} onClick={() => { onStartEdit(); setEditing(true); }}>{!source.capabilities.canEditContent && source.capabilities.canConfigure ? 'Edit configuration' : !source.capabilities.canConfigure ? 'Edit content' : 'Edit registration'}</button>}</div>{editing && <SourceFields category={source.category} draft={draft} onChange={updateDraft} canConfigure={source.capabilities.canConfigure} canEditContent={source.capabilities.canEditContent} />}</div>}
    {repo ? snapshots.length === 0 && source.material?.representation === 'excerpt' && source.material.availability === 'available' ? <div className="document-viewer"><div className="viewer-toolbar"><span>Supplied excerpt · read only · {source.status}</span>{source.material.version && <span className="status">{source.material.version}</span>}</div><pre>{source.content || 'The supplied excerpt is empty.'}</pre></div> : <SnapshotViewer source={source} snapshots={snapshots} inspectionRuns={inspectionRuns} projectId={projectId} reviewDrafts={reviewDrafts} updateReviewDraft={updateReviewDraft} onReviewSnapshot={onReviewSnapshot} /> : doc || rule ? <div className="document-viewer"><div className="viewer-toolbar"><span>{rule ? <Shield size={15} /> : <FileText size={15} />} {rule ? 'Rule' : 'Document'}</span>{(source.capabilities.canEditContent || source.capabilities.canConfigure) && !editing && <button className="secondary" ref={editTriggerRef} onClick={() => { onStartEdit(); setEditing(true); }}>{source.capabilities.canEditContent ? 'Edit content' : 'Edit configuration'}</button>}</div><pre>{source.content || (rule ? 'No rule content.' : 'This document has no content.')}</pre></div> : memory ? <div className="memory-viewer"><div className="viewer-toolbar"><span><Sparkles size={15} /> Working memory entry</span><span>{statusBadge(source.status)}{(source.capabilities.canEditContent || source.capabilities.canConfigure) && !editing && <button className="secondary" ref={editTriggerRef} onClick={() => { onStartEdit(); setEditing(true); }}>{source.capabilities.canEditContent ? 'Edit content' : 'Edit configuration'}</button>}</span></div><pre>{source.content || 'No entry content.'}</pre><div className="memory-meta"><div><span>Provenance</span><strong>{source.provenance ?? 'Not recorded'}</strong></div><div><span>Lifetime</span><strong>{source.lifetime ?? 'Not specified'}</strong></div><div><span>Last updated</span><strong>{new Date(source.updatedAt).toLocaleDateString()}</strong></div></div></div> : <div className="config-viewer"><div className="viewer-toolbar"><span><Settings2 size={15} /> Source configuration</span>{source.connectionState && source.connectionState !== 'not-applicable' && <span className={`connection-state ${source.connectionState}`}>{source.connectionState}</span>}</div>
      {editing ? <SourceFields category={source.category} draft={draft} onChange={updateDraft} canConfigure={source.capabilities.canConfigure} canEditContent={source.capabilities.canEditContent} /> : <div className="config-properties"><Property label="Title" value={source.title} /><Property label="Status" value={source.enabled ? `${source.status} · ${source.connectionState}` : 'Disabled'} />{source.reference && <Property label="Reference" value={source.reference} />}{Object.entries(source.configuration ?? {}).map(([key, value]) => <Property key={key} label={key} value={typeof value === 'string' ? value : JSON.stringify(value)} />)}{!Object.keys(source.configuration ?? {}).length && <p className="subtle">No connection details configured.</p>}</div>}
      {(source.capabilities.canConfigure || source.capabilities.canEditContent) && !editing && <button className="secondary" ref={editTriggerRef} onClick={() => { onStartEdit(); setEditing(true); }}>{source.capabilities.canEditContent ? (source.capabilities.canConfigure ? 'Edit' : 'Edit content') : 'Edit configuration'}</button>}
    </div>}
    {(source.capabilities.canEditContent || source.capabilities.canConfigure) && !repo && (doc || rule || memory) && editing && <SourceFields category={source.category} draft={draft} onChange={updateDraft} canConfigure={source.capabilities.canConfigure} canEditContent={source.capabilities.canEditContent} />}
    {conflict && editing && <section className="edit-conflict" role="alert"><strong>Save rejected · {conflict.reason}</strong><span>Saved revision {conflict.revision} is shown beside the rejected draft.</span><details><summary>Compare saved source and rejected draft</summary><div className="conflict-columns"><div><b>Current saved</b><pre>{source.title}{'\n'}{source.content || '(empty)'}</pre></div><div><b>Your draft</b><pre>{draft.title}{'\n'}{draft.content || '(empty)'}</pre></div></div></details><div className="conflict-actions"><button className="secondary" type="button" onClick={() => { onReload(); restoreTriggerRef.current = true; setEditing(false); }}>Discard draft and use saved source</button><button className="primary" type="button" onClick={onReconcile}>Keep my draft against latest</button></div></section>}
    {editing && <div className="detail-actions"><button className="primary" onClick={async () => { if (await save()) { restoreTriggerRef.current = true; setEditing(false); } }} disabled={busy || !dirty}><Save size={15} /> Save changes</button><button className="secondary" onClick={() => { onCancelEdit(); restoreTriggerRef.current = true; setEditing(false); }}>Cancel</button></div>}
    <div className="source-footer"><span>{source.configured ? 'Configuration saved locally' : 'Not configured'}</span>{source.category === 'mcp' || source.category === 'connectors' ? <span className="boundary-note">Saving configuration does not connect to the service.</span> : null}{source.capabilities.canRemove && <button className="danger-text" onClick={() => setShowRemove(true)}><Trash2 size={14} /> Remove source</button>}</div>
    {showRemove && <div className="confirm-inline" role="alertdialog" aria-label="Remove source"><span>Remove “{source.title}” from this project?</span><button className="danger-button" onClick={() => { setShowRemove(false); remove(); }}>Remove</button><button className="secondary" onClick={() => setShowRemove(false)}>Cancel</button></div>}
  </>;
}

function SnapshotViewer({ source, snapshots, inspectionRuns, projectId, reviewDrafts, updateReviewDraft, onReviewSnapshot }: { source: ProjectContextSource; snapshots: ProjectContext['snapshots']; inspectionRuns: ProjectContext['inspectionRuns']; projectId: string; reviewDrafts: Record<string, SnapshotReviewDraft>; updateReviewDraft: (versionId: string, update: Partial<SnapshotReviewDraft>) => void; onReviewSnapshot: (snapshot: ProjectContext['snapshots'][number], correction: string) => void }) {
  const current = snapshots.find((snapshot) => snapshot.isCurrent);
  const [versionId, setVersionId] = useState(current?.versionId ?? snapshots[0]?.versionId ?? '');
  useEffect(() => { if (!snapshots.some((snapshot) => snapshot.versionId === versionId)) setVersionId(current?.versionId ?? snapshots[0]?.versionId ?? ''); }, [snapshots, current?.versionId, versionId]);
  const snapshot = snapshots.find((item) => item.versionId === versionId);
  const draft = snapshot ? reviewDrafts[`${projectId}:${snapshot.versionId}`] ?? { correction: '', acknowledged: false } : { correction: '', acknowledged: false };
  const manifestEntries = snapshot ? inspectionRuns.flatMap((run) => run.entries.filter((entry) => entry.snapshotId === snapshot.versionId || (entry.path === snapshot.path && entry.status !== 'inspected')).map((entry) => ({ run, entry }))).sort((a, b) => b.run.completedAt.localeCompare(a.run.completedAt)) : [];
  const canReview = Boolean(snapshot?.isCurrent && snapshot.rawHash && source.capabilities.canEditContent && snapshot.reviewStatus !== 'approved');
  return <div className="snapshot-surface"><div className="viewer-toolbar"><span><FolderGit2 size={15} /> Observed repository snapshots</span>{snapshots.length > 0 && <label className="version-select">Version<select aria-label="Observed snapshot version" value={versionId} onChange={(event) => setVersionId(event.target.value)}>{snapshots.map((item) => <option key={item.versionId} value={item.versionId}>{item.path} · {new Date(item.observedAt).toLocaleString()} · {item.reviewStatus}{item.isCurrent ? ' · current' : ''}</option>)}</select></label>}</div>
    {source.reference && <div className="evidence-meta"><span>Registered reference</span><code>{source.reference}</code></div>}
    {!snapshot ? <div className="empty-sources"><span>No snapshot observations are stored for this source.</span></div> : <>
      <div className="snapshot-meta"><span className={`status status-${snapshot.reviewStatus}`}>{snapshot.isCurrent ? (snapshot.reviewStatus === 'approved' ? 'Reviewed excerpt' : snapshot.reviewStatus === 'stale' ? 'Stale review' : 'New observation') : 'Previous observation'}</span>{snapshot.isCurrent && <span>Current for this checkout</span>}<span>Observed {new Date(snapshot.observedAt).toLocaleString()}</span></div>
      <details className="snapshot-hashes"><summary>Technical versions and hashes</summary><div><span>Raw source version{snapshot.rawBytes !== null ? ` · ${snapshot.rawBytes.toLocaleString()} bytes` : ''}</span><code>{snapshot.rawHash ?? 'Raw hash unavailable'}</code></div><div><span>Displayed excerpt version</span><code>{snapshot.excerptHash}</code></div><div><span>Snapshot identifier</span><code>{snapshot.versionId}</code></div><div><span>Checkout identifier</span><code>{snapshot.checkoutId}</code></div></details>
      <div className="snapshot-excerpt"><div className="viewer-toolbar"><span>Observed excerpt · read only</span>{snapshot.excerptTruncated && <span className="status status-review">Truncated</span>}</div><pre>{snapshot.excerpt || 'The observed excerpt is empty.'}</pre>{snapshot.excerptTruncated && <span className="snapshot-warning">The displayed excerpt omits source content. Approval applies only to this excerpt hash.</span>}</div>
      {(snapshot.reviewedExcerpt || snapshot.correction) && <div className="reviewed-snapshot"><h3>Previously reviewed separately</h3>{snapshot.reviewedExcerpt && <><span className="meta-label">Developer-reviewed excerpt</span><pre>{snapshot.reviewedExcerpt}</pre></>}{snapshot.correction && <><span className="meta-label">Local correction</span><p>{snapshot.correction}</p></>}</div>}
      {canReview && <form className="snapshot-review-form" onSubmit={(event) => { event.preventDefault(); if (draft.acknowledged && snapshot) onReviewSnapshot(snapshot, draft.correction); }}><label className="acknowledge-excerpt"><input type="checkbox" checked={draft.acknowledged} onChange={(event) => updateReviewDraft(snapshot.versionId, { acknowledged: event.target.checked })} /><span>I reviewed this exact excerpt and its technical version details. This does not verify the source's claims.</span></label><label>Local correction <span className="subtle">Optional; kept separate from observed content</span><textarea rows={3} maxLength={10_000} value={draft.correction} onChange={(event) => updateReviewDraft(snapshot.versionId, { correction: event.target.value })} /></label><button className="primary" type="submit" disabled={!draft.acknowledged}>Mark this exact excerpt reviewed</button></form>}
      {!snapshot.isCurrent && <div className="stale-note">This is an older observation. Review the current version to mark the source current.</div>}{snapshot.isCurrent && !snapshot.rawHash && <div className="stale-note">This older record has no raw source hash, so it cannot be reviewed as an exact snapshot.</div>}
      {manifestEntries[0] && <details className="snapshot-manifest-note"><summary>Inspection notes for this path</summary><p>{manifestEntries[0].entry.status}{manifestEntries[0].entry.reason ? ` · ${manifestEntries[0].entry.reason}` : ''}{manifestEntries[0].entry.rawBytes !== undefined ? ` · ${manifestEntries[0].entry.rawBytes.toLocaleString()} bytes` : ''}</p></details>}
    </>}
  </div>;
}
function statusBadge(status: string) { return <span className={`status status-${status}`}>{status}</span>; }
function Property({ label, value }: { label: string; value: string }) { return <div className="property"><span>{label}</span><strong>{value}</strong></div>; }
function SourceFields({ category, draft, onChange, canConfigure = true, canEditContent = true }: { category: SourceCategory; draft: Draft; onChange: (update: Partial<Draft>) => void; canConfigure?: boolean; canEditContent?: boolean }) {
  const remote = category === 'mcp' || category === 'connectors';
  return <div className="edit-fields">{canConfigure && <label>Source title<input value={draft.title} onChange={(e) => onChange({ title: e.target.value })} /></label>}{canConfigure && <label>Reference <span className="subtle">Location or identifier; registration does not fetch or verify it.</span><input value={draft.reference ?? ''} onChange={(e) => onChange({ reference: e.target.value })} placeholder="URL, document ID, or path" /></label>}{remote && canConfigure && <>
    <label>{category === 'mcp' ? 'Server name' : 'Connector name'}<input value={String(draft.configuration.name ?? '')} onChange={(e) => onChange({ configuration: { ...draft.configuration, name: e.target.value } })} /></label>
    <label>Endpoint<input type="url" placeholder="https://example.invalid" value={String(draft.configuration.endpoint ?? '')} onChange={(e) => onChange({ configuration: { ...draft.configuration, endpoint: e.target.value } })} /></label>
    <details className="fixture-help"><summary>About connection state</summary><p>Configuration is stored locally. This source is not connected; no provider or MCP commands run.</p></details>
  </>}{canEditContent && category === 'rules' && <label>Rule content<textarea rows={7} value={draft.content} onChange={(e) => onChange({ content: e.target.value })} /></label>}{canEditContent && category === 'working-memory' && <><label>Entry<textarea rows={7} value={draft.content} onChange={(e) => onChange({ content: e.target.value })} /></label><label>Provenance<input value={draft.provenance ?? ''} onChange={(e) => onChange({ provenance: e.target.value })} /></label><label>Lifetime<input value={draft.lifetime ?? ''} onChange={(e) => onChange({ lifetime: e.target.value })} placeholder="e.g. until project completion" /></label></>}{canEditContent && category === 'repository' && <label>Local note <span className="subtle">Not an observed snapshot</span><textarea rows={4} value={draft.content} onChange={(e) => onChange({ content: e.target.value })} /></label>}{canEditContent && category === 'documents' && <label>Document content<textarea rows={8} value={draft.content} onChange={(e) => onChange({ content: e.target.value })} /></label>}{canConfigure && <label className="toggle-row"><input type="checkbox" checked={draft.enabled} onChange={(e) => onChange({ enabled: e.target.checked })} /><span>Enabled</span></label>}</div>;
}
function NewSource({ category, busy, draft, setDraft, onBack, onCancel, onAdd }: { category: SourceCategory; busy: boolean; draft: Draft; setDraft: (draft: Draft) => void; onBack: () => void; onCancel: () => void; onAdd: (draft: Draft) => void }) {
  const info = categories.find((c) => c.id === category)!;
  useEffect(() => { document.querySelector<HTMLElement>('.new-source-form input')?.focus(); }, []);
  return <><div className="detail-top"><button className="back-button" onClick={onBack}><ArrowLeft size={15} /> {info.label}</button></div><div className="section-heading"><div><h2 data-screen-heading tabIndex={-1}>Add {info.label.toLowerCase()}</h2><span className="small-count">New source configuration</span></div></div><form className="new-source-form" onSubmit={(e) => { e.preventDefault(); onAdd(draft); }}><SourceFields category={category} draft={draft} onChange={(update) => setDraft({ ...draft, ...update })} /><div className="detail-actions"><button className="primary" type="submit" disabled={busy || !draft.title.trim()}><Plus size={15} /> Save configuration</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div></form></>;
}

