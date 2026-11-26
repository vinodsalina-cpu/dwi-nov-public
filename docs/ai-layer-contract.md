# Shared source, obligation and edit contract

Step 1 implementation, 22 November 2026. The types and pure application functions live in [edit-contract.ts](../src/core/edit-contract.ts); the [worked examples](../src/test/fixtures/edit-contract-examples.ts) use those same types. They can be serialized as annotation or worker-response examples. They are authored fixtures, not model outputs or held-out quality measurements.

## Source ownership and identity

The host calls `createSourceSnapshot({ id, revision, text, ... })` and `createEditRequest(source, jobId)`. It retains the active request while work runs. The snapshot is deeply frozen and contains:

- The exact original JavaScript string, source ID and nonnegative revision.
- A digest of the text, boundary table and protected-literal policy. Changing any of those changes the digest, even if the host accidentally reuses a revision.
- Stable boundary IDs mapped to UTF-16 offsets. By default these are grapheme boundaries, so surrogate pairs, combining sequences and CRLF cannot be split. The host may supply a smaller allowed set containing both source ends.
- Protected literal occurrences with IDs, kinds and source ranges. Equal strings at two locations are distinct occurrences.

Worker results carry only `{ id, revision, digest }`, the job ID and `schemaVersion: 1`. They cannot redefine the source or boundary policy. The host must pass its **current** request to `applyEditResult`; the function cannot discover application state or cancel a worker by itself. Requests and snapshots reconstructed from worker JSON are not trusted host objects. Training-data readers reconstruct a snapshot through the host constructor instead.

The digest uses SHA-256 over a deterministic JSON description encoded as UTF-16LE. Text is never normalized or trimmed. `sourceRange(source, start, end)` converts a nonempty numeric annotation range into boundary IDs; model output supplies IDs directly. Insertions use one `at` boundary rather than an empty range.

## Obligation representation

`ObligationFrame` contains a source reference, nodes, directed relations and unresolved questions.

| Component | Contract |
| --- | --- |
| Node | Unique ID, role and one or more exact source ranges. Roles may overlap; evidence may be discontinuous. |
| Action | Additionally carries `required`, `permitted`, `prohibited` or `unspecified` modality. |
| Other roles | Target, condition, exception, scope, quantity, comparator and literal. |
| Relation | Unique ID, recognized relation kind, and existing `from`/`to` node IDs. |
| Unresolved question | Unique ID, question text and source evidence identifying the uncertainty. |

`validateObligationFrame` checks source binding, fields, evidence coordinates and graph references. It does not decide whether a role was correctly inferred, whether all obligations were found, or whether a relation is semantically true. Contradictory source instructions can therefore still be represented for review. There is no invented confidence score or automatic semantic approval.

## Edit operations and outcomes

Each operation has a unique ID. `replace` and `delete` use a nonempty source range; `insert` uses a source boundary. Replacement/insertion content is an ordered list of literal `text` pieces or exact source `copy` pieces. This preserves source spelling, indentation and code without asking a model to regenerate them.

Results distinguish:

| Outcome | Application behavior |
| --- | --- |
| `proposal` | Validate and apply a nonempty edit list atomically; return text, original-coordinate `TextChange` entries and output provenance. |
| `unchanged` | Return the exact source and no changes. |
| `needs-context` | Return source-backed questions; no applied text. |
| `unsupported` | Explain a length or representation-coverage issue; no applied text. |
| `failed` | Report execution failure; no applied text. |

An empty proposal or a proposal whose final text equals the source must use `unchanged`. Unknown fields are rejected, including fabricated approval fields. Optional obligation frames are validated with every outcome.

`applyEditResult(request, unknownInput)` returns either `{ ok: true, value }` or `{ ok: false, error: { code, path, message } }`. Successful results are deeply frozen. Malformed JSON-shaped responses do not mutate the source or partially apply edits. Host-construction mistakes throw immediately; constructors are not a model-input boundary.

## Exact application rules

1. Verify schema version, job identity and source identity. Resolve all ranges against the host snapshot.
2. Validate all operations and content, then sort by original source position without changing the submitted array.
3. Reject overlap, insertions inside a replaced range and operations sharing a start boundary. Combine multiple same-boundary insertions into one ordered content list. Adjacent nonempty ranges are allowed; an insertion at the end of a preceding replacement is allowed.
4. Copy untouched intervals directly from the source. Resolve every copy piece against that same original snapshot, never the intermediate output. Return existing `TextChange`-compatible offsets for later workflow integration.
5. Check that each protected source occurrence survives as one complete original/copy segment exactly once. A raw generated string matching the literal is not a source-copy reference. Partial overwrites, splitting an occurrence, deletion and duplicate copies are rejected.
6. Return the full result only after all checks succeed. Provenance identifies the source range for each copied output segment and `null` for generated text.

Protected-copy validation proves exact occurrence provenance. It does not prove that surrounding generated text leaves an identifier's lexical role or the request's meaning unchanged. Those effects remain part of text/semantic review. The function grants no human approval and does not replace Harper or Markov. Its returned changes can enter the existing `RequestReview.edit` path, where new text is rechecked; the tests exercise this boundary with a newly generated anomaly.

## Model and review integration

The live rewrite service accepts `EditRequest` and returns an untrusted result for host validation. The current Qwen transport requests JSON operations directly; it does not wrap a generated whole string in an inferred diff or repair malformed responses. The [ModernBERT prototype](../prototypes/modernbert/README.md) now implements the same boundary with a shared adapter, task heads and an owned offline Python worker. It compiles predicted KEEP/DELETE and insertion plans into operations, retaining untouched source as host copies. The prototype can be explicitly injected into `ReviewWorkflow`; it does not switch the default backend or introduce an ONNX deployment package.

`createRewriteRequest` snapshots the exact wording entering the model, including accepted/projected spelling corrections. Source IDs distinguish workflow instances and branches, revisions identify draft state, and every invocation gets a fresh job ID. The host also reuses Harper's existing recognized technical-literal ranges, expanded to whole graphemes, as protected source occurrences. That recognizer is a practical protection policy, not an exhaustive parser of every path or identifier.

The workflow rejects a result from an abandoned job even when a retry uses the same source. It then calls `applyEditResult` against its retained host request. Invalid source references, fabricated approval fields, invalid obligation graphs, overlapping edits and protected-copy violations return a recoverable notice without changing the draft. Valid obligation frames remain attached to their original source snapshot and edit result.

| Result | Review behavior |
| --- | --- |
| `proposal` / `unchanged` | Store the exact assembled text and edit evidence as an unapproved proposal; run wording checks. |
| `needs-context` | Retain source-backed questions in `rewriteOutcome` and show the question text; do not invent a proposal. |
| `unsupported` / `failed` | Retain the distinct outcome and message; allow an explicit retry without approval or source mutation. |

Wording checks use an isolated `RequestReview` based on the source's existing decisions. Projected corrections and model edits enter it with their exact original-coordinate changes, so occurrence approvals survive untouched spans and new generated words are checked again. Harper and Markov examine the completed wording; findings are available in `rewrite.review.groups` and summarized for the user. A completed check never releases downstream input. The user can correct the wording or explicitly confirm the exact result, including any displayed findings. Detector thresholds and the single-word correction control are unchanged.

Step 3 opens **Input** above **Mappings**. Input shows corrected wording with change highlights and provides Rewrite and History. Opening Mappings checks the exact wording and shows editable, populated sections. **Confirm** opens the prompt preview. Mapping and returning to revise keep the draft in the session. Downstream release requires a separate explicit approval through the host API. Edited wording must pass a fresh check before that API can accept approval. Textareas normalize line endings on read, so mapping uses the exact saved proposal or undo-restored wording, including CRLF.

`WorkerInput` is available only for the current confirmed workflow version. It carries:

- The exact `sourceText` and confirmed `wording`.
- Host-issued `approval.kind` (`proposal`, `source` or `edited`), job ID and original source reference.
- The exact model `changes` and `provenance` when the proposal is selected; an empty change list when the source is selected.
- A whole-source replacement and generated provenance when the human supplies different wording. That explicit human choice is not attributed to the model's copy proofs or obligation inference.
- The validated original `editResult`, including any obligation frame, for traceability.

Restored branches retain the original inference source reference; the outer workflow revision is refreshed for current command freshness. Public snapshots and downstream input are detached copies. The transport retains its abort/deadline handling, refuses truncated completions and uses `keep_alive: 0`. The optional intent-mapping check remains advisory and grants no approval.

## Worked examples

| Fixture | Demonstrates |
| --- | --- |
| `permission` | Remove a redundant preface while retaining linked action, target, prohibition and approval condition; preserve CRLF. |
| `repeated` | Correct an action beside the second of two identical protected paths. |
| `multiple-words` | Replace one word with two through the rewrite contract; do not widen the one-word correction control. |
| `source-copy` | Copy a protected path inside a larger replacement. |
| `keep` | Preserve a clear request exactly. |
| `clarify` | Return an unresolved-target question without inventing a rewrite. |
| `unicode` | Preserve emoji, combining marks, code and line endings. |

For example, `source-copy` changes `Please check src/parser.ts carefully.` to `Inspect src/parser.ts carefully.` with a generated `Inspect ` piece followed by a copy reference to the original path. The unchanged suffix comes directly from the original snapshot.

## Validation

The focused script is `pnpm run test:contract`. The existing `pnpm run test:review` now includes it before the review workflow, sidebar and adapter regressions. Run both compilation and tests through the owned `codex-vscode-linux` helper; do not run them on the macOS host. No native Latitude or model-quality claim follows from these contract tests.

Validation completed on 22 November 2026 in `codex-vscode-linux`: TypeScript compilation, all 18 contract tests, and the existing review regressions passed. The latter include real Harper/Markov checks, all 120 mutating phase/command pairs, retries, cancellation, stale results, sidebar behavior, approval rebasing and adapter transport checks. Cgroup OOM counters remained zero. The memory watcher was running; its displayed monitoring-unavailable log entry was historical, dated 21 November, rather than a new test-run alert.

The staged source archive had SHA-256 `c1725d85ad064d3b8b1e4b1cf1143a89500925cdefe81c0c61bb524ce92bd986`. The contract, examples, test file and package manifest were also hash-compared against the host worktree after the run and matched. Validation used Node-based tests in the Linux instance; no installed-extension GUI walkthrough was needed for this pure domain module.

The integration tests in `test/rewrite-contract.cjs` cover the real workflow with authored worker responses, exact copy/edit application, stale jobs, explicit outcomes, failed checks, cancellation, branch recovery, approval metadata and real Harper/Markov rechecking. The sidebar tests exercise mapping, revision history and exact wording across textarea line-ending normalization. They also check that mapping leaves downstream approval pending. The extension-host suite additionally exercises the default Qwen JSON transport with a controlled response and exact-result approval inside VS Code. These tests validate application behavior; they do not measure live model edit quality.

**Integration validation — 22 November 2026:** `npm run test:review` passed compilation, all 27 contract/integration tests and every existing review regression, including the 120 phase/command cases. The two Extension Host tests passed on the container's installed VS Code **1.147.0**, with Chromium's sandbox enabled and a fresh temporary profile/extensions directory. The normal `npm test` download attempt for the pinned **1.109.0** timed out during version resolution, before launching tests; minimum-version execution remains pending that download.

The installed-host run launched `/usr/share/code/code` directly with `--extensionDevelopmentPath=/home/coder/workspace` and `--extensionTestsPath=/home/coder/workspace/node_modules/@vscode/test-cli/out/runner.cjs`. `VSCODE_TEST_OPTIONS` selected `out/test/extension.test.js`, TDD mode, a 20-second Mocha timeout and `failZero: true`. This avoided the sandbox-disabling flags automatically added by the current `@vscode/test-electron` launcher; that launcher must not be used to bypass the project sandbox rule. The temporary profile was removed after the run.

The integration source archive SHA-256 was `2a9c2fa4089bb9ce17130c2d304928978d188f4889a7d3843a74522279e7db7a`. All 15 relevant source, test and package-manifest files were hash-compared with the host worktree after testing and matched. Container cgroup memory events, including OOM counters, remained zero; the 3 GiB ceiling, warning-only watcher and VPN configuration were unchanged. These are Linux virtual-display results, not native macOS or Latitude validation.
