# Project Context verification handoff

This is a reproducible handoff for the exact implementation worktree. **No test, build, dependency install, packaging, or UI command outcome is asserted here.** Outcomes are pending the separate container handoff. Do not run these project commands on the macOS host.

## Identity and scope

- Requested base: `fdeea2630192b467af5af36067a51b12bf225089`.
- Isolated baseline: `fa96d7f474cd5f4c58c9f5f2643432f1782a2e89`.
- Branch: `codex/project-context-foundation`.
- Exact worktree: `/Users/vi/.codex/worktrees/project-context-foundation/n18-combined-preview`.
- Linux is the only measured platform. Native Windows and macOS validation remain pending; no Latitude devices are available.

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

Install dependencies and run all applicable unit, integration, extension-host, and UI checks inside the staged Linux container. Use the repository scripts as defined in `package.json`; for example:

```sh
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npm ci
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npm test
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npm run test:project-context
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npm run test:review
```

These are commands to execute, not reported results. Confirm which checks are applicable from the current package scripts before running them. For installed-extension UI validation, package only the staged tree and prepare the dedicated profile:

```sh
bash scripts/headless-vscode.sh run "$OWNER_TOKEN" npx --no-install vsce package \
  --allow-missing-repository --no-rewrite-relative-links \
  --out /home/coder/workspace/dwi-nov.vsix
bash scripts/headless-vscode.sh prepare-workspace "$OWNER_TOKEN"
bash scripts/headless-vscode.sh screenshot "$OWNER_TOKEN"
```

Record the package SHA-256 printed by preparation and the actual command outcomes. Check container status, memory alerts, and cgroup events after each run; pause further tests if an alert or OOM event occurs. Keep the configured 3 GiB ceiling, memory watcher, default `/dev/shm`, and Chromium sandbox settings unchanged. Do not bypass the helper or disturb another owner's claim. Release the claim with the helper's release command and owner token when finished.

## If the run is interrupted

- If acquire is waiting, leave its command session alive. Interrupting it cancels the request. Do not remove another waiter's request or infer ownership from a message.
- If a force-killed acquire leaves a stale waiter, inspect `queue-status` and cancel only this thread's UUID using `cancel-thread <thread-uuid>`.
- Never revoke an owner or stop the container because a heartbeat is missing. Report a stalled owner and wait. Only after the user verifies inactivity may they explicitly request `queue-recover --confirm-inactive`; recovery refuses while helper operations are active and stops the container before handoff.
- `queue-reset --confirm` is only for canceling waiting requests when no owner exists. Do not reset or recover another owner's session without explicit user instruction.
- If the container or dependencies are unavailable, report the blocker and list every check not run. Do not fall back to host execution.

## Evidence to record

Keep results separate by test type and platform: unit/core, integration, extension-host, installed-extension UI, and native OS validation. Include exact commands, pass/fail/blocker status, package hash if produced, memory alerts/cgroup events, and any screenshots. At this handoff all outcomes are pending; no counts or platform claims have been filled in.

Architecture and storage boundaries are described in [Project Context architecture](project-context-architecture.md).
