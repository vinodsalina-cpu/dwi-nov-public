# Ticket 002 — Use one Step 4 preview for copy and worker approval

**Assignment for a fresh Codex chat.** Implement this ticket, verify the installed extension on Linux, and commit the change locally. DWI is a VS Code extension for reviewing a draft before handing it to a worker. A developer who has finished reviewing should see the exact final prompt, be able to copy it, and separately choose whether to release that same wording to the worker.

**Start on this Mac** in `/Users/vi/Documents/ChatGPT/dwi gpt/dwi-consolidated`, on `codex/consolidated-project` or a task worktree based on its current tip. The required ancestor is `ae738dc193e45c47e39e095566879d91edc2a56c`. That commit implements Ticket 001, including the approved orders destination, its citation, retained answers and approval invalidation. Read [AGENTS.md](../AGENTS.md). Preserve other work in the checkout.

## What the user should experience

After the user proceeds from reviewed wording, a settled prompt opens directly in Step 4. Show the exact prompt, **Copy prompt**, **Approve for worker**, **Back to revise** and collapsed **Review details**. Missing decisions still go through the existing question controls. A conflict between reviewed edits shows the source phrase, the competing choices and what remains to resolve. Back returns to the chosen editing step and keeps answered questions and saved edits.

Today a ready Step 3 owns `copy-ready-prompt` and reads `readyPreview`. The mapped Step 4 owns `copy-prompt` and reads `preview`. The provider validates two message shapes, and confirmation selects a composition path again. The renderer already merges anchored edits. The work is to carry one current host result through both entry paths and give the user a single final screen. Keep existing wording, renderer rules, bundled model and project data formats wherever possible.

## Acceptance cases

| Case | Pass condition |
| --- | --- |
| **Direct and edited routes** | Cover (a) ready clarification with no edited mapping, (b) saved Step 3 mapping edits, and (c) the existing mapping-only caller with clarification disabled. Equivalent inputs yield the same visible text and use one Copy control and handler. An already settled case needs no extra mapping form, question or inference pass just to show Step 4. Typed questions remain reachable when needed. Back lets the user edit without bouncing them forward. |
| **Copy and approval are independent** | On a project prompt, copy before approval. Clipboard and saved final equal the displayed host string exactly, including whitespace, quotes, line endings and approved attachments once. `readWorkerInput(currentVersion)` is still empty. In Scratch, copying works without a project record. An explicit approval of checked wording releases exactly that text. If validation is pending or fails, show the state and keep release gated. Opening Step 4, copying, or finishing an asynchronous check alone cannot approve. Existing non-Step-4 callers and read-only archived copies continue to work. |
| **Two conflicts with a round trip** | Use the existing PostgreSQL case in [the Step 3 suite](../test/step-three.cjs). Choose **around 50k rows**, go Back to Step 3, then return. Only the retry conflict remains. Choose **retry once**. Repeat in reverse order with the same choices. The final prompt is identical in both orders, both choices survive, and unrelated edits remain present. Copy and approval are unavailable while either conflict remains. For an unplaceable edit, show the existing recovery path to revise the wording. |
| **Old or unsaved input** | Send a captured Copy and approval from revision A after editing a mapping or reattaching a rule on revision B. The clipboard sentinel, current saved-final record and worker release must remain untouched by those stale requests. Block actions while the displayed edit is dirty. A late copy acknowledgement from A must not mark B as copied. Cover duplicate clicks, save failure, and a clipboard failure after a successful save with truthful feedback. |
| **Ticket 001 still holds through Step 4** | In the two-table fixture, switch the approved rule from `staging.orders` to `staging.orders_archive` and reattach it. The previous approval expires, the API-only retry answer survives, and after fresh approval the worker keeps the save-to-table binding **and its rule citation**. Preview, clipboard, saved final and approved wording agree. Reopening the saved prompt restores the current result. Use the original byte-for-byte golden case as well. [Installed orders scenario](../test/project-context-clarification.cjs) |

## Implementation order

1. **Capture the baseline.** Extend the sidebar harness with a failing user-facing assertion, such as taking the ready route to the final screen and explicitly approving its exact text via the visible control. Exercise the shipped webview scripts. Comparing button IDs or counting rendered buttons alone is insufficient. [Sidebar harness](../test/review-sidebar.cjs)
2. **Unify the host result.** Start at `ReviewWorkflow.composedPrompt`, the snapshot, `confirm-rewrite` and `readWorkerInput`. Adapt the current ready and manual mapping inputs to the same result shape. Carry existing workflow, proposal and mapping revision identity, the exact text or blocking reason, and the matching reviewed frame with its bindings. Preserve stale-action rejection and source-bound approval. Where other callers still use old fields or messages, provide compatible adapters backed by the same result. [Workflow](../src/core/review-workflow.ts) · [Renderer](../src/core/final-prompt.ts) · [Composition of reviewed edits](../src/core/clarification.ts)
3. **Connect the screen.** Give one component ownership of final text, Copy, approval and status. The host obtains copy text from the current result. Use the existing project save and clipboard paths and the established explicit-confirmation command. Keep focus on the next unresolved choice, then on a usable final action. Carry the host's string through copy, including CRLF that a textarea would normalize. [Provider and controls](../src/review-editor.ts) · [Navigation](../media/review-editor.js) · [Mapping editor](../media/mapping-editor.js) · [Project save](../src/extension.ts)
4. **Verify both layers.** Use deterministic fixtures for stale events and failure injection, then exercise the installed extension with the bundled Candle runtime. Keep concrete output for both conflict orders, the two distinct side effects and the orders-rule switch. The next request-family benchmark and native Windows/macOS qualification are later milestones.

## Run and verify

Use one persistent Bash session on the host. The repository supplies the [claim, stage, install and package commands](ticket-001-orders-mapping.md#run-on-this-mac). Follow **sections 1 and 2** there, substituting the actual task worktree before staging. First check this ticket's baseline:

```bash
cd '/Users/vi/Documents/ChatGPT/dwi gpt/dwi-consolidated'
git merge-base --is-ancestor ae738dc193e45c47e39e095566879d91edc2a56c HEAD
git status --short --branch
```

Use the resulting `qa`, `guest` and `ticket_owner` from those sections. Keep the FIFO claim alive while waiting. Record the VSIX SHA-256 from `prepare-workspace`. After changing host source, stage the exact worktree, reinstall and rebuild before taking fresh evidence. Run these checks only in the claimed 3 GiB container:

```bash
guest pnpm run test:review
guest pnpm run test:project-context
qa status
```

The first command compiles and runs the Step 3 suite plus the workflow, sidebar and adapter harnesses. The second covers persistence and checkpoint restoration. Inspect watcher alerts and cgroup events between runs.

### Installed orders regression

Ticket 001's passing run used a **normal VS Code window with a trusted disposable fixture**. Direct extension-test mode on this installation lost that trust state. The following blocks create a disposable driver and run the real checked-in orders scenario against the freshly installed DWI. The helper appends diagnostics to stdout, so the setup creates a unique path on the host and passes it explicitly to the guest.

```bash
ticket_fixture="/tmp/dwi-step4-$(uuidgen)"
guest mkdir -m 700 "$ticket_fixture"
guest cp -R test/fixtures/orders-import "$ticket_fixture/orders-import"
guest node -e '
  const fs = require("node:fs"), path = require("node:path");
  const dir = path.join(process.argv[1], "driver");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({
    name:"dwi-step4-driver", publisher:"local-qa", version:"0.0.1",
    engines:{vscode:"^1.109.0"}, main:"./run.cjs", activationEvents:["onStartupFinished"],
    extensionDependencies:["dwi-nov.dwi-nov"],
    capabilities:{untrustedWorkspaces:{supported:"limited",description:"Waits for fixture trust before starting the test."}}
  }));
  async function activate() {
    const vscode = require("vscode"), fs = require("node:fs");
    if (!vscode.workspace.isTrusted) await new Promise(resolve => {
      const sub = vscode.workspace.onDidGrantWorkspaceTrust(() => { sub.dispose(); resolve(); });
    });
    const log = (...items) => fs.appendFileSync(process.env.DWI_RESULT + ".log", items.join(" ") + "\n");
    let result = 1;
    try {
      await require("/home/coder/workspace/test/project-context-clarification.cjs").run(log);
      result = 0;
    } catch (e) { log(e.stack || String(e)); }
    fs.writeFileSync(process.env.DWI_RESULT, String(result));
    await vscode.commands.executeCommand("workbench.action.quit");
  }
  fs.writeFileSync(path.join(dir, "run.cjs"), "exports.activate = " + activate.toString() + ";\n");
' "$ticket_fixture"
```

Launch in the background from that same shell. If VS Code asks, verify the folder on the Linux virtual display and grant trust only to the disposable fixture. Use the helper's screenshot, click and key controls. The second block waits for the run and reads the test result. Keep the temporary logs until their outcome is recorded.

```bash
guest bash -ec '
  case_dir=$1
  shopt -s nullglob
  installed=(/home/coder/.dwi-test-extensions/dwi-nov.dwi-nov-*)
  test "${#installed[@]}" -eq 1
  export DWI_EXPECT_EXTENSION_PATH="${installed[0]}" DWI_RESULT="$case_dir/result"
  code_bin=/home/coder/.cache/dwi-vscode-test/vscode-linux-arm64-1.109.0/code
  test -x "$code_bin" || code_bin=/usr/share/code/code
  timeout -k 10s 300s "$code_bin" --user-data-dir="$case_dir/profile" --extensions-dir="$case_dir/extensions" \
    --disable-gpu --disable-updates --skip-welcome --skip-release-notes \
    --extensionDevelopmentPath="$DWI_EXPECT_EXTENSION_PATH" --extensionDevelopmentPath="$case_dir/driver" \
    "$case_dir/orders-import" >"$case_dir/launch.log" 2>&1
' bash "$ticket_fixture" &
ticket_driver_pid=$!
```

```bash
ticket_driver_status=0
wait "$ticket_driver_pid" || ticket_driver_status=$?
guest bash -ec '
  test -f "$1/result" || { tail -40 "$1/launch.log"; exit 1; }
  cat "$1/result.log"
  test "$(cat "$1/result")" = 0
' bash "$ticket_fixture"
test "$ticket_driver_status" -eq 0
qa status
```

### Installed sidebar walkthrough

Use the prepared extension's DWI view on the Linux display. Open **Dwi Nov: Open** or Scratch and proceed from reviewed wording. Verify the ready and edited routes through the actual sidebar. On one run copy before approving, and on another resolve one conflict, go Back, return and finish. Use the wording and row edits from the checked-in **two independent PostgreSQL conflicts** test. If setup needs a driver, seed through the existing public workflow API and perform the final navigation, conflict choices, Copy and approval in the visible controls. Use the headless helper for screenshots, click coordinates read from the current screen, and keyboard actions. A direct API confirmation alone does not exercise the new approval button. [Recorded earlier round trip](</Users/vi/Documents/ChatGPT/dwi gpt/Step 4 halfway round trip 2026-11-30/verification.json>)

Report the baseline failure, exact final text or matching hashes, worker state before and after approval, orders binding/citation, installed extension ID/version/path, package SHA-256, and new memory alerts or OOM events. Record actual failures or unavailable dependencies separately. Clean up only this run's temporary fixture/profile, VSIX, and disposable build output when the checks finish. Release the claim using `qa release "$ticket_owner"` and clear the release trap. Commit task-owned changes to the local consolidation branch. The required product evidence for this ticket is the Linux installed extension.
