# Ticket 001 — Carry the approved orders destination into the final map

**Assignment for a fresh Codex chat.** Implement this ticket, run its checks, and commit the verified change locally. DWI is a desktop VS Code extension that turns a draft into an explicitly approved worker prompt. Step 3 clarifies and maps the request. Step 4 displays and copies the result. The first deliverable is a source-backed destination in the final semantic map which changes correctly when the user changes the attached rule.

## Start here

- On this Mac, open `/Users/vi/Documents/ChatGPT/dwi gpt/dwi-consolidated`. The integration branch is `codex/consolidated-project`. The reviewed baseline is `525a46ea1e6b108147f4e8d8345746a9a9b0098c`. Start from the branch tip containing this ticket. An ancestor check is sufficient. Keep any existing user edits. Use a task worktree if the checkout is busy, then integrate the verified commit into the consolidation branch.
- Read [AGENTS.md](../AGENTS.md). The operating target for this ticket is the claimed local Linux ARM64 VS Code container. All project tests run there under its existing 3 GiB ceiling, memory watcher and Chromium sandbox. Preserve NordVPN and the pinned pnpm version. The fixture uses local text files. No PostgreSQL server, live orders API, cloud account, credentials, or new model is required.
- Start with [the existing extension-host scenario](../test/project-context-clarification.cjs) and [its reference prompt](../test/fixtures/orders-import/approved-prompt.txt). They already exercise real attachment commands, typed answers, explicit confirmation, reopening and clipboard copy.

## Reproduce the gap

The fixture asks for a Python script to fetch orders from an API, save them in PostgreSQL and retry once on a connection failure. The API spec leaves the destination open. The schema establishes which tables exist. The approved **Orders storage rule** selects the destination. The user separately chooses **Update the existing row by id.** and **API connection only**.

Today the preliminary map receives the reviewed wording plus submitted answers. A unique rule value suppresses the destination question. The raw rule text is appended later to the worker prompt. Consequently a check for `staging.orders` anywhere in the copied text can pass even when the map has lost the save-to-table relation. The two relevant entry points are [context resolution](../src/core/context-sources.ts) and [Step 3 assessment](../src/core/step-three.ts).

## Definition of done

| Case | Required observation |
| --- | --- |
| Original fixture | Keep the existing scenario passing. Files alone expose the destination, duplicate-ID and retry-scope decisions. Attaching one approved destination leaves only the latter two questions. After the answers, inspect the final frame exposed by the workflow. Its PostgreSQL **save** action points to `staging.orders`. The relation identifies the attached rule and its exact supporting line, `PostgreSQL destination table: staging.orders`. The map also binds one retry to the API connection and the update-by-ID policy to an existing row. The original golden prompt and clipboard comparison still pass byte for byte. |
| Same prompt, changed rule | In a disposable copy of the fixture, let the schema declare **both** `staging.orders` and `staging.orders_archive`. Confirm the first destination. Edit the same project rule to select the second table, approve the revised excerpt and use the normal **Attach approved sources** command on the same prompt. The save relation and cited line move to `staging.orders_archive`. The first table may still appear in the schema attachment. It must cease to be the active destination. Both still-applicable human answers survive without asking again. |
| Approval and persistence | Immediately after reattachment, the previous approval is stale. `readWorkerInput` with the old version and with the current unconfirmed version must yield no release. Late work for the old evidence cannot restore the first destination. After explicit confirmation of the current revision, the visible preview, copied text, saved final and released worker wording agree. Reopen the saved prompt and verify its current destination and evidence. Keep historical records readable. |
| Conflicting rules | On the two-table schema, attach two separately identifiable approved rules selecting different destinations. Ask one destination question, with the alternatives traceable to their respective excerpts. Keep unrelated answers. Until a choice is made, the workflow exposes no approved worker input for that revision. Selecting either candidate binds that destination to the save action and records the user's resolution. No rule wins by attachment order. |

Use structured assertions on the final mapping and its evidence. The exact property names are an implementation choice. A flat list of table names, a search of the composed prompt, a mocked mapper by itself, or a test-only reconstruction of the relation cannot establish acceptance.

## Implementation sequence

1. **Get a failing assertion.** Keep the original approved-prompt fixture intact. Extend its scenario or a neighbouring test with the mapping assertion, and capture the failure on the baseline. Add the two-table variant in a disposable workspace or as a separate fixture. The original exact-output check remains independent.
2. **Carry the smallest sufficient evidence.** Extend the resolver to retain resolved values alongside open decisions. Preserve the owning source ID, label, exact excerpt and the prompt action or occurrence the value qualifies. Reuse the existing question/answer identities and frame/graph structures where possible. Supply the current reviewed wording, typed answers and relevant resolved facts to final mapping. Keep approved attachment text distinct from user-authored wording so existing source offsets and protected spans stay valid. If the encoder does not emit the relation despite receiving the fact, attach the explicitly evidenced relation in the host's final map. Keep its provenance inspectable. Generalize over source values; table names belong in fixtures.
3. **Make rule changes revision-safe.** Inspect [context replacement, assessment and worker release](../src/core/review-workflow.ts), [mapping validation](../src/core/prompt-mapping.ts) and the [approved-source adapter](../src/project-context/vscode-views.ts). Use the existing cancellation/version guards. Invalidate what depends on changed evidence, retain applicable answers and reject old completions. Keep older checkpoints readable if metadata is added. Exercise the real project edit → approve excerpt → reattach sequence.
4. **Verify and commit.** Add focused resolver/workflow coverage for a stale result and conflicting evidence where the extension-host test would be nondeterministic. Run the installed-extension case with the bundled ModernBERT/Candle path. Keep this ticket to the mapping and its existing callers. Step 4 layout changes, new models, training, and native Windows/macOS qualification belong to later work.

## Run on this Mac

Use one Bash session for the following blocks so the owner token and functions persist. Run the blocks in order and inspect the helper output between project commands. Keep an acquire process alive while queued and report a busy instance. On a new memory alert or OOM event, pause further tests and investigate per AGENTS.md. A historical log entry or cumulative counter needs comparison with the starting status.

### 1. Claim and stage the exact working tree

```bash
cd '/Users/vi/Documents/ChatGPT/dwi gpt/dwi-consolidated'
# If using a separate task worktree, cd there before computing ticket_root.
set -euo pipefail
ticket_root=$(git rev-parse --show-toplevel)
git merge-base --is-ancestor 525a46ea1e6b108147f4e8d8345746a9a9b0098c HEAD
git status --short --branch
qa() { bash "$ticket_root/scripts/headless-vscode.sh" "$@"; }
qa status
ticket_owner=$(qa acquire "${CODEX_THREAD_ID:?Run in the executing Codex chat}" |
  python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["state"]=="active"; print(r["token"])')
trap 'qa release "$ticket_owner"' EXIT
qa start "$ticket_owner"
qa status
qa stage "$ticket_owner" "$ticket_root"
guest() {
  qa run "$ticket_owner" bash -lc '
    export PATH="$PATH:/home/coder/.cargo/bin:/tmp/dwi-pnpm-bin:/tmp/dwi-native-bin"
    exec "$@"
  ' bash "$@"
}
```

Stage again after host source or test edits. Staging replaces the guest workspace, so install and rebuild again. Keep guest caches for dependencies separate from the staged code. Handle an expected failing test in a conditional or a separate invocation so the red result is recorded without mistaking it for a passing run.

### 2. Install and package

The previous successful Linux run used the exported four-file v13 bundle at `/tmp/dwi-candle-export-01a2177e` **inside the guest**. Prefer an existing configured `DWI_CANDLE_BUNDLE`. Check that the files exist each time. The packager verifies their pinned digests and builds the native worker from the staged source. If that temporary export is gone, use the [v13 export procedure](../native/candle/README.md) or a trusted copy of the four pinned assets. If provisioning fails, record which inputs and checks are blocked and finish independent unit coverage.

```bash
guest bash -ec '
  test "$(pnpm --version)" = "$(node -p "require(\"./package.json\").packageManager.split(\"@\").pop()")"
  pnpm install --frozen-lockfile --store-dir /home/coder/.local/share/pnpm/store
'
guest bash -ec '
  export DWI_CANDLE_BUNDLE="${DWI_CANDLE_BUNDLE:-/tmp/dwi-candle-export-01a2177e}"
  for asset in decoder.json tokenizer.json dwi-backbone-q8.gguf heads.safetensors; do
    test -r "$DWI_CANDLE_BUNDLE/$asset" || { echo "Missing $DWI_CANDLE_BUNDLE/$asset" >&2; exit 1; }
  done
  pnpm exec vsce package --target linux-arm64 --allow-missing-repository \
    --no-rewrite-relative-links --out /home/coder/workspace/dwi-nov.vsix
'
qa prepare-workspace "$ticket_owner"
```

If the recipe pin changes on a later baseline, use its checked-in pin. If the guest has a different pnpm on PATH, select the pinned installation before retrying. Record the VSIX SHA-256 and extension ID printed by preparation.

### 3. Run the checks

```bash
guest pnpm run test:review
guest pnpm run test:project-context
guest bash -ec '
  installed=(/home/coder/.dwi-test-extensions/dwi-nov.dwi-nov-*)
  test "${#installed[@]}" -eq 1 && test -f "${installed[0]}/package.json" || exit 1
  export DWI_EXPECT_EXTENSION_PATH="${installed[0]}"
  code_bin=/home/coder/.cache/dwi-vscode-test/vscode-linux-arm64-1.109.0/code
  test -x "$code_bin" || code_bin=/usr/share/code/code
  scratch_dir=$(mktemp -d /tmp/dwi-orders-ticket.XXXXXXXX)
  trap '\''rm -rf -- "$scratch_dir"'\'' EXIT
  cp -R test/fixtures/orders-import "$scratch_dir/orders-import"
  "$code_bin" --user-data-dir="$scratch_dir/profile" --extensions-dir="$scratch_dir/extensions" \
    --disable-gpu --disable-updates --skip-welcome --skip-release-notes \
    --extensionDevelopmentPath="$DWI_EXPECT_EXTENSION_PATH" \
    --extensionTestsPath=/home/coder/workspace/test/project-context-clarification.cjs \
    "$scratch_dir/orders-import"
'
qa status
```

The direct Electron run loads the **installed** extension directory and executes the test entry point from the staged source. In the test, compare the activated extension's real path to `DWI_EXPECT_EXTENSION_PATH`, and report its ID, manifest version and `vscode.version`. The orders entry point exports `run()` and needs the VS Code host. The two pnpm suites do not launch it. Keep the sandbox enabled. Use the shared helper's headless controls if the disposable fixture needs a trust decision.

### 4. Close out

Keep the prior failure, passing test outputs, actual map relation and citation before and after the switch, conflict result, approval invalidation, installed path/ID/version/hash and resource observations in the completion report. Clean up the run's VSIX and disposable guest build output after the final check, following AGENTS.md. The guest profile created above cleans itself up. Preserve the active verified installation and dependency/model caches. Release the claim as soon as checks and cleanup finish.

```bash
qa release "$ticket_owner"
trap - EXIT
```

Commit only ticket-owned changes, integrate the verified commit into the local consolidation branch, and report the commit and any unverified checks. A successful run ends with a user-visible proof: switching the approved rule changes where the worker is instructed to save, preserves the earlier API-only retry decision, and requires a fresh approval.
