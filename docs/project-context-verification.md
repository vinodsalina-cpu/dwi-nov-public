# Project Context verification handoff

This handoff records completed Linux ARM64 validation for the exact tested source and packaged extension. Native Windows/macOS validation and live Git branch switching remain pending.

## Identity and artifacts

- Requested base: `fdeea2630192b467af5af36067a51b12bf225089`.
- Isolated baseline: `fa96d7f474cd5f4c58c9f5f2643432f1782a2e89`.
- Tested source commit: `494b7b126820f1d55323ee9ad54a52ae9fe7fbed` on `codex/project-context-foundation`.
- Source archive SHA-256: `f4189d53e102afac6441187c1152ead744aeb5768cc0a12c4097685822b50260`.
- Installed VSIX SHA-256: `1c8595fc12b27e848d3232d1ff80a3155179d8bcb94ed45df7ad47cfe5634ae9`.
- Extension identity: `dwi-nov.dwi-nov@0.1.0`.
- Test platform: Linux ARM64 in the project container; the VS Code UI run used a Linux virtual display.
- Final package size: 850 files, 603.01 MB. Packaging used the existing pinned asset after its digest was verified.
- Final packaging environment:
  - `DWI_ONNX_GRAPHS=/tmp/dwi-onnx-v13.KGY89m/vsix-graphs`
  - `DWI_BUILD_CHECKPOINT=/home/coder/dwi-models/modernbert-v13-evidence-midpoint-01a1f922`
- `prepare-workspace` installed the freshly built package into the dedicated VS Code profile and verified the package hash and installed extension ID.

## Automated results

- Dependencies installed in the staged container with `npm ci --ignore-scripts --no-audit --no-fund`.
- `npm run test:project-context`: 7 passed.
- `npm run test:review`: 37 passed. All combined batches passed, including 120 mutating phase/command cases.
- Direct VS Code 1.109.0 extension-host run with Chromium sandboxing enabled: 3 passed, including the packaged ModernBERT path and native persistence.

The repository's `@vscode/test-electron` runner appends `--no-sandbox`, so `npm test` is not the evidence command for this environment. The extension-host result above came from the pinned Linux VS Code binary directly, with sandboxing enabled.

### Reproduce the direct sandboxed extension-host run

Run within the exact staged workspace using the helper and owner token. Use a fresh dedicated profile and extensions directory for each run:

```sh
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" env \
  VSCODE_TEST_OPTIONS='{"mochaOpts":{"ui":"tdd","timeout":20000},"files":["/home/coder/workspace/out/test/extension.test.js"],"preload":[],"colorDefault":false}' \
  /home/coder/.cache/dwi-vscode-test/vscode-linux-arm64-1.109.0/code \
  --user-data-dir=/tmp/dwi-vscode-test-user-data-fresh \
  --extensions-dir=/tmp/dwi-vscode-test-extensions-fresh \
  --disable-gpu --disable-updates --skip-welcome --skip-release-notes \
  --disable-workspace-trust \
  --extensionDevelopmentPath=/home/coder/workspace \
  --extensionTestsPath=/home/coder/workspace/node_modules/@vscode/test-cli/out/runner.cjs \
  /home/coder/workspace/test/fixtures/workspace
```

This command does not override the Chromium sandbox. If the pinned VS Code binary is absent from cache, obtain the pinned version using the repository downloader before running this command.

## Installed-extension manual UI result

The freshly prepared installed extension was exercised in VS Code 1.147.0 on the Linux virtual display:

1. Home → initialize → Project displayed a single Recent group.
2. Chose and approved the exact staged fixture README.
3. Typed and saved a synthetic prompt.
4. `Developer: Reload Window` restored the exact saved text.
5. Archived the item; `archivedAt` persisted.
6. Restored it; `archivedAt` cleared, and reopening showed the exact original text.

Screenshots are available locally when that evidence folder is accessible:

- `/Users/vi/.codex/visualizations/2026/11/25/01a21175-2840-7302-beef-cc56d5d4604d/dwi-verified-project.png`
- `/Users/vi/.codex/visualizations/2026/11/25/01a21175-2840-7302-beef-cc56d5d4604d/dwi-verified-context-preview.png`
- `/Users/vi/.codex/visualizations/2026/11/25/01a21175-2840-7302-beef-cc56d5d4604d/dwi-verified-reloaded.png`
- `/Users/vi/.codex/visualizations/2026/11/25/01a21175-2840-7302-beef-cc56d5d4604d/dwi-verified-restored.png`

## Boundaries and remaining checks

- **Known issue on merged `13c4eef`: reopening a saved clean draft drops Step 3.** On Linux ARM64, enter `Please review the parser documentation today.` in Step 1, click **Next** once, wait for Step 3, then save and reopen the project prompt. A focused check using the same sidebar commands and JSON checkpoint round trip restored the exact input text but returned to `draft` with no proposal, even though the checkpoint contained it. The restore path requires the underlying draft to be `ready`, while this sidebar route still has state `editor`. The existing checkpoint suite passed and covers a different route that marks the draft `ready` before rewriting. Fix deferred.
- Native Windows and macOS target validation remain pending; Linux virtual-display results do not establish native UI behavior on those platforms.
- The guest reports Git is unavailable. Git fingerprint and branch logic were exercised in pure synthetic coverage; switching branches against a live guest repository remains unverified.
- No Latitude devices were available for target-hardware validation.

## Container procedure

Run from the exact worktree. Preserve the helper command session while waiting for a FIFO assignment. Use the returned owner token in every subsequent command.

```sh
bash scripts/headless-vscode.sh status
bash scripts/headless-vscode.sh acquire "$CODEX_THREAD_ID"
# If the claim is busy, keep the acquire session alive and report that it is waiting.
bash scripts/headless-vscode.sh start "$OWNER_TOKEN"
bash scripts/headless-vscode.sh status
bash scripts/headless-vscode.sh stage "$OWNER_TOKEN" \
  /Users/vi/.codex/worktrees/project-context-foundation/n18-combined-preview
```

Install dependencies and run project commands only inside the staged Linux container with `bash scripts/headless-vscode.sh run "$OWNER_TOKEN" <command> [args...]`. For installed-extension UI validation, package only the staged tree and prepare the dedicated profile:

```sh
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npx --no-install vsce package \
  --allow-missing-repository --no-rewrite-relative-links \
  --out /home/coder/workspace/dwi-nov.vsix
bash scripts/headless-vscode.sh prepare-workspace "$OWNER_TOKEN"
bash scripts/headless-vscode.sh screenshot "$OWNER_TOKEN"
```

Record the package SHA-256 printed by preparation and actual command outcomes. Check container status, memory alerts, and cgroup events after each run; pause further tests if an alert or OOM event occurs. Keep the configured 3 GiB ceiling, memory watcher, default `/dev/shm`, and Chromium sandbox settings unchanged. Do not bypass the helper or disturb another owner's claim. Release the claim with the helper's release command and owner token when finished.

### Resource observations for these runs

The memory watcher was running with the 3 GiB ceiling. The cgroup `memory.events` counters `low`, `high`, `max`, `oom`, `oom_kill`, and `oom_group_kill` were all 0, and there were no new memory alerts during these runs. The final snapshot was 1.54 GiB of 3 GiB, and the FIFO claim was released.

## If a run is interrupted

- If acquire is waiting, leave its command session alive. Interrupting it cancels the request. Do not remove another waiter's request or infer ownership from a message.
- If a force-killed acquire leaves a stale waiter, inspect `queue-status` and cancel only this thread's UUID using `cancel-thread <thread-uuid>`.
- Never revoke an owner or stop the container because a heartbeat is missing. Report a stalled owner and wait. Only after the user verifies inactivity may they explicitly request `queue-recover --confirm-inactive`; recovery refuses while helper operations are active and stops the container before handoff.
- `queue-reset --confirm` is only for canceling waiting requests when no owner exists. Do not reset or recover another owner's session without explicit user instruction.
- If the container or dependencies are unavailable, report the blocker and list every check not run. Do not fall back to host execution.

Architecture and storage boundaries are described in [Project Context architecture](project-context-architecture.md).
