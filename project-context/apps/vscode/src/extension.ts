import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import {
  hostRequestSchema, hostResponseSchema, projectContextSchema, projectEventSchema,
  projectSchema, sourceSchema, type HostRequest, type ProjectEvent, type ProjectContext,
} from '@dwi/contracts';

const viewType = 'dwi.projectContext';
const nonce = () => randomBytes(18).toString('base64url');

class LocalBff {
  private child?: ChildProcess;
  private readonly token = randomBytes(32).toString('base64url');
  private url?: string;
  private starting?: Promise<string>;
  private readonly views = new Map<string, Set<vscode.Webview>>();
  private readonly eventControllers = new Map<string, AbortController>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  start(): Promise<string> {
    if (this.url) return Promise.resolve(this.url);
    if (this.starting) return this.starting;
    if (!vscode.workspace.isTrusted) return Promise.reject(new Error('Project Context needs a trusted workspace before starting its local backend.'));
    let startupTimer: ReturnType<typeof setTimeout>;
    this.starting = new Promise<string>((resolve, reject) => {
      const storageDir = join(this.context.globalStorageUri.fsPath, 'project-context');
      mkdirSync(storageDir, { recursive: true });
      const bundle = join(this.context.extensionPath, 'out', 'project-context', 'service.mjs');
      const child = spawn(process.execPath, [bundle], {
        cwd: this.context.extensionPath,
        env: {
          PATH: process.env.PATH ?? '',
          ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
          ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
          ELECTRON_RUN_AS_NODE: '1', DWI_CONTEXT_TOKEN: this.token,
          DWI_DB_PATH: join(storageDir, 'project-context.sqlite'), HOST: '127.0.0.1', PORT: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      });
      this.child = child;
      let output = '';
      let settled = false;
      const fail = (message: string) => {
        if (!settled) { settled = true; reject(new Error(message)); }
      };
      child.stdout!.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = output.match(/Project Context BFF listening on (http:\/\/127\.0\.0\.1:\d+)/);
        if (match && !settled) { settled = true; clearTimeout(startupTimer); this.url = match[1]; resolve(match[1]!); }
        if (output.length > 8192) output = output.slice(-2048);
      });
      child.stderr!.on('data', (chunk: Buffer) => { output += chunk.toString(); if (output.length > 8192) output = output.slice(-2048); });
      child.once('error', error => { clearTimeout(startupTimer); fail(`Could not start the local BFF: ${error.message}`); });
      child.once('exit', (code, signal) => {
        clearTimeout(startupTimer);
        if (this.child === child) { this.url = undefined; this.starting = undefined; this.child = undefined; }
        if (!settled) fail(`The local BFF stopped before it became ready (exit ${code ?? signal ?? 'unknown'}). ${output.slice(-1000)}`);
      });
      startupTimer = setTimeout(() => {
        const message = `The local BFF did not start within 15 seconds. ${output.slice(-1000)}`;
        child.kill(); this.child = undefined; this.starting = undefined; fail(message);
      }, 15_000);
    }).finally(() => { if (!this.url) this.starting = undefined; });
    return this.starting;
  }

  async request(path: string, init?: RequestInit): Promise<unknown> {
    const base = await this.start();
    const headers = new Headers(init?.headers);
    headers.set('authorization', 'Bearer ' + this.token);
    const response = await fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(30_000) });
    const value: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
      const error = value && typeof value === 'object' ? value as { error?: string; message?: string; reason?: string; revision?: number; context?: ProjectContext } : {};
      throw Object.assign(new Error(error.message ?? `BFF request failed (${response.status}).`), { code: error.error ?? `http_${response.status}`, reason: error.reason, revision: error.revision, context: error.context, details: value });
    }
    return value;
  }

  subscribe(projectId: string, webview: vscode.Webview) {
    const clients = this.views.get(projectId) ?? new Set<vscode.Webview>();
    clients.add(webview); this.views.set(projectId, clients);
    if (!this.eventControllers.has(projectId)) {
      const controller = new AbortController(); this.eventControllers.set(projectId, controller);
      void this.readEvents(projectId, controller.signal);
    }
  }

  unsubscribe(webview: vscode.Webview) {
    for (const [projectId, clients] of this.views) {
      clients.delete(webview);
      if (!clients.size) { this.views.delete(projectId); this.eventControllers.get(projectId)?.abort(); this.eventControllers.delete(projectId); }
    }
  }

  private async readEvents(projectId: string, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const base = await this.start();
        const response = await fetch(`${base}/api/events?projectId=${encodeURIComponent(projectId)}`, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
          headers: { accept: 'text/event-stream', authorization: 'Bearer ' + this.token },
        });
        if (!response.ok || !response.body) throw new Error(`Event stream failed (${response.status}).`);
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
        while (!signal.aborted) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary: number;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
            const data = frame.split('\n').find(line => line.startsWith('data:'))?.slice(5).trim();
            if (!data) continue;
            try {
              const event = projectEventSchema.parse(JSON.parse(data));
              for (const webview of this.views.get(projectId) ?? []) void webview.postMessage({ kind: 'event', event });
            } catch { /* Ignore malformed event frames. */ }
          }
        }
      } catch { if (signal.aborted) break; await new Promise(resolve => setTimeout(resolve, 750)); }
    }
  }

  async execute(request: HostRequest, webview: vscode.Webview) {
    const payload = request.payload as Record<string, unknown>;
    const json = (value: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    let path: string; let init: RequestInit | undefined;
    switch (request.method) {
      case 'projects.list': path = '/api/projects'; break;
      case 'projects.active.get': path = '/api/active-project'; break;
      case 'projects.create': path = '/api/projects'; init = json(payload); break;
      case 'projects.root.update': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/repository-root`; init = { ...json({ repositoryPath: payload.repositoryPath }), method: 'PUT' }; break;
      case 'project.brief.update': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/brief`; init = { ...json(payload), method: 'PUT' }; break;
      case 'projects.active.set': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/active`; init = { method: 'PUT' }; break;
      case 'context.get': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/context`; break;
      case 'sources.add': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/sources`; init = json(payload.source); break;
      case 'sources.update': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/sources/${encodeURIComponent(String(payload.sourceId))}`; init = { ...json(payload.patch), method: 'PATCH' }; break;
      case 'sources.remove': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/sources/${encodeURIComponent(String(payload.sourceId))}`; init = { method: 'DELETE' }; break;
      case 'sources.reorder': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/order`; init = { ...json({ expectedRevision: payload.expectedRevision, orderedSourceIds: payload.orderedSourceIds }), method: 'PUT' }; break;
      case 'inspection.scope.set': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/inspection/scope`; init = { ...json({ paths: payload.paths, checkoutId: payload.checkoutId, rootIdentity: payload.rootIdentity }), method: 'PUT' }; break;
      case 'inspection.scope.approve': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/inspection/approve`; init = json({ checkoutId: payload.checkoutId, rootIdentity: payload.rootIdentity, scopeHash: payload.scopeHash }); break;
      case 'inspection.collect': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/inspection/collect`; init = json({ checkoutId: payload.checkoutId, rootIdentity: payload.rootIdentity, scopeHash: payload.scopeHash }); break;
      case 'snapshot.review': path = `/api/projects/${encodeURIComponent(String(payload.projectId))}/snapshots/review`; init = json({ sourceId: payload.sourceId, versionId: payload.versionId, expectedRawHash: payload.expectedRawHash, expectedExcerptHash: payload.expectedExcerptHash, reviewedExcerpt: payload.reviewedExcerpt, correction: payload.correction }); break;
      default: throw new Error('Unsupported host request.');
    }
    const result = await this.request(path, init);
    if (request.method === 'projects.list' && Array.isArray(result)) return result.map(item => projectSchema.parse(item));
    if (request.method === 'projects.active.get') return result == null ? null : projectSchema.parse(result);
    if (request.method === 'context.get' || request.method === 'projects.create' || request.method === 'projects.root.update' || request.method === 'project.brief.update' || request.method === 'sources.reorder' || request.method.startsWith('inspection.') || request.method === 'snapshot.review') {
      const context = projectContextSchema.parse(result); this.subscribe(context.project.id, webview); return context;
    }
    if (request.method === 'sources.add' || request.method === 'sources.update') return sourceSchema.parse(result);
    return result;
  }

  async dispose() {
    for (const controller of this.eventControllers.values()) controller.abort();
    this.eventControllers.clear(); this.views.clear();
    const child = this.child; this.child = undefined; this.url = undefined; this.starting = undefined;
    if (child && child.exitCode === null) { child.kill(); await new Promise<void>(resolve => child.once('exit', () => resolve())); }
  }
}

class ProjectContextView implements vscode.WebviewViewProvider {
  private readonly service: LocalBff;
  constructor(private readonly context: vscode.ExtensionContext) { this.service = new LocalBff(context); }

  resolveWebviewView(view: vscode.WebviewView, _viewContext: vscode.WebviewViewResolveContext, token: vscode.CancellationToken) {
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'out', 'project-context', 'webview')],
    };
    const receive = view.webview.onDidReceiveMessage(async (raw: unknown) => {
      if (raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'return-to-draft') {
        await vscode.commands.executeCommand('dwiNov.returnToDraft');
        return;
      }
      const parsed = hostRequestSchema.safeParse(raw);
      const id = raw && typeof raw === 'object' && 'id' in raw && typeof raw.id === 'string' ? raw.id : '';
      if (!parsed.success) {
        if (id) void view.webview.postMessage({ kind: 'response', id, ok: false, error: { code: 'invalid_request', message: 'Host request did not match an allowed operation.' } });
        return;
      }
      try {
        const result = await this.service.execute(parsed.data, view.webview);
        const response = hostResponseSchema.parse({ kind: 'response', id: parsed.data.id, ok: true, result });
        void view.webview.postMessage(response);
      } catch (error) {
        const err = error as Error & { code?: string; reason?: string; revision?: number; context?: ProjectContext; details?: unknown };
        const response = hostResponseSchema.parse({ kind: 'response', id: parsed.data.id, ok: false, error: { code: err.code ?? 'host_error', message: err.message, reason: err.reason, revision: err.revision, context: err.context, details: err.details } });
        void view.webview.postMessage(response);
      }
    }, undefined, this.context.subscriptions);
    view.onDidDispose(() => { receive.dispose(); this.service.unsubscribe(view.webview); }, undefined, this.context.subscriptions);
    view.webview.html = this.html(view.webview, '<div role="status">Starting Project Context…</div>');
    void this.service.start().then(() => { if (!token.isCancellationRequested) view.webview.html = this.html(view.webview); }).catch(error => {
      if (!token.isCancellationRequested) view.webview.html = this.html(view.webview, `<section class="startup-error"><h2>Project Context is unavailable</h2><p>${escapeHtml(error instanceof Error ? error.message : 'Could not start the local backend.')}</p></section>`);
    });
  }

  private html(webview: vscode.Webview, fallback?: string) {
    const root = vscode.Uri.joinPath(this.context.extensionUri, 'out', 'project-context', 'webview');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
    const scriptNonce = nonce();
    const scripts = `<script nonce="${scriptNonce}" type="module" src="${asset('app.js')}"></script>`;
    const styles = `<link rel="stylesheet" href="${asset('app.css')}">`;
    const content = fallback ?? '<div id="root"></div>';
    const csp = `default-src 'none'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${scriptNonce}' ${webview.cspSource}; connect-src 'none';`;
    const glyph = (path: string) => `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
    const rail = `<nav class="project-context-rail" aria-label="DWI modules">
      <button id="project-context-return" type="button" aria-label="Return to draft" title="Return to draft">${glyph('M2 11l9-9 3 3-9 9H2zM9 4l3 3')}</button>
      <span aria-current="page" aria-label="Project Context" title="Project Context">${glyph('M2 4h4l1.5 2H14v7H2zM5 8.5h6M5 10.5h4')}</span>
    </nav>`;
    return `<!doctype html><html lang="en" class="vscode-host"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}">${styles}<title>Project Context</title></head><body class="project-context-window">${rail}${content}${scripts}</body></html>`;
  }

  dispose() { return this.service.dispose(); }
}

function escapeHtml(value: string) { return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!); }

export function registerProjectContext(context: vscode.ExtensionContext) {
  const provider = new ProjectContextView(context);
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(viewType, provider, { webviewOptions: { retainContextWhenHidden: true } }));
  return provider;
}
