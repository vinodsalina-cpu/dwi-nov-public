import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { HttpProjectContextClient } from './client';
import { VsCodeProjectContextClient } from './hostClient';

const host = typeof window.acquireVsCodeApi === 'function' ? new VsCodeProjectContextClient() : undefined;
if (host) {
  document.documentElement.classList.add('vscode-host');
  document.getElementById('project-context-return')?.addEventListener('click', () => host.returnToDraft());
}

const root = document.getElementById('root');
if (root) {
  const client = host ?? new HttpProjectContextClient();
  createRoot(root).render(<React.StrictMode><App client={client} /></React.StrictMode>);
}
