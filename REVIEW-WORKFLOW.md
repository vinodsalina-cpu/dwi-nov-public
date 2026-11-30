# Combined request review

The first gate releases the exact source after Markov review. The second releases the exact wording a person confirms. The extension host owns both gates. The sidebar and a worker view can observe and act on the same session.

## Findings in the incoming merge

| Priority | Failure in the incoming implementation | Resolution |
| --- | --- | --- |
| High | The initial sidebar script bound events to missing elements such as `#edit` before sending its first sync. The revised inline editor also needed a matching host protocol. The activation smoke test could pass with an unusable editor. | The batch loads the real provider HTML and shipped script and drives the sidebar through mapping and revision. Host tests cover explicit release. |
| High | Each resolved view owned its own abort controller while the request, Harper result and proposal were shared. Two views could start duplicate work on one revision. Even sync or a stale command could abort a valid job in that view. | One host workflow starts effects. Commands first check the current version and phase. Only the active job object can commit its completion. |
| High | Keeping or revoking an approval changed readiness without changing the text revision. A same-revision action from another client could target a different decision or result. The client treated every snapshot as its pending acknowledgement. | Text revisions identify source coordinates. A separate monotonic version covers every committed transition. A request ID correlates replies within each view. Conflicting authors' text stays available for explicit resolution. |
| High | Revoking a surviving approval after editing could submit the draft implicitly. Invalid edit coordinates could transfer an occurrence approval, and a term approval could carry an obsolete position. | Draft revocation preserves the explicit submission gate. Replaying validated changes and checking exact case-sensitive ASCII tokens determines which approvals survive. History restores the reviewed status and approvals together. |
| Medium | Preview and explicit Harper could lint the same revision twice. Grouping overlaps could collapse multiple Markov occurrences into one advisory. Model and lint failures had incomplete cancellation, retry and stale-result handling. Trimming a rewrite could change indentation or trailing newlines. | A shared lint result retains each source span and suggestion index. Failed checks can be retried. A failed advisory keeps the Markov findings. The Qwen adapter validates completion and preserves returned whitespace. |
| Medium | A proposal and its confirmation existed only as provider fields. A second UI had no supported way to observe a transition, send a guarded update, or obtain a current confirmed release. | The activated extension now exposes one shared snapshot, subscription, command and handoff API. The source draft and confirmed wording are distinct fields. |

## Acceptance criteria and decisions

- The documented Markov gate requires explicit submission of a nonblank draft, review of every flagged occurrence, and an exact-text handoff for the current revision. Preview is advisory. Correcting a flag rechecks the source. An occurrence approval follows an unambiguous edit outside its token. A term approval covers exact-case matches while that term remains present. [Markov handoff](MARKOV-HANDOFF.md)
- Each branch has an undo and redo history for its draft edits, approvals and corrections. Editing after undo keeps the previous line in History. Editing a confirmed draft also keeps the confirmed wording there. Switching branches restores the saved position on that line. Restore original is an undoable edit on the active branch.
- The previous host allowed a rewrite as soon as Markov cleared the source. This implementation preserves that choice. An explicit Harper run is optional. Applying one of its suggestions rechecks the revised text with Markov. A human may edit the proposal or choose the original source verbatim.
- Custom replacements accept one ASCII word. The first word survives a multiword entry, and only single-word candidates are offered for a single ASCII source word. The host records clipped attempts and submitted casing mismatches in memory for future notifications.
- The worker receives the human-confirmed wording. Markov clearance describes its recorded source. The repository specifies no additional automatic check of edited proposal wording, no worker execution protocol, and no durable job delivery requirement. Worker start, acknowledgement, deduplication across restarts and job completion remain decisions for that integration.

## Finite state machine

### Draft entry check

The sidebar waits for five words and 15 visible characters after trimming. After a 200ms typing pause, Harper and Markov assess the current text locally. The editor stays in draft until the user selects **Next**. The check and the subsequent review share the detector results for that revision.

A word counts as noisy if it repeats a short pattern throughout (such as `aaa` or `abcabc`), Markov flags its full span, or Harper reports a spelling issue and its ASCII letter-pair score is at or below the shipped Markov word threshold. Grammar and punctuation findings do not count against a draft. Two distinct words without those signals are sufficient to enable **Next**. Otherwise the gate blocks a single word repeated throughout or a draft with at least 80% noisy words. This deliberately allows uncertain wording through for review.

| Eligible inputs checked | Outcome |
| --- | --- |
| 158 archived real prompts and 35 archived meaningful probes | All 193 passed. |
| 33 authored usable drafts and 20 authored noise examples used to compare cutoffs | All 33 usable drafts passed. 16 of 20 noise examples were blocked. |
| 17 additional usable drafts and 10 noise examples run after choosing the rule | All 17 usable drafts passed. 7 of 10 noise examples were blocked. |

The archived comparison uses the eligible records in the [frozen case ledger](</Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/case-outcomes.jsonl>). Archive records labelled as target corruptions test spans inside larger drafts and are excluded from the noise rejection totals. In the additional examples, unrelated real words (`apple rests limestone bicycle sorrow`), alphabet fragments, and pronounceable invented words passed. This measures detectable filler, with ordinary typos and technical vocabulary allowed.

A session starts in `draft` with empty text. The observable phase is the Markov decision plus the downstream stage. Synchronous Markov checking is an action within a transition. Its three outcomes are `draft` for blank text, `review` for unresolved flags, and `ready` for a clear nonblank source. The old public `check` state could never be observed between commands.

| Current phase | Event and guard | Next phase or result |
| --- | --- | --- |
| `draft` | Entry minimums met | Run the entry check. Keep one editor visible. Editing supersedes the old result. A failed check allows retry. |
| `draft` | Sidebar **Next** sends `start-review` after the entry check passes | Run the mandatory formal rewrite immediately if the review finds no issues. Otherwise show Step 2. Step 2 remains available from its step number. |
| `text-review` | `edit`, `choose` or `validate` | Recheck the current revision. Show editable original spans and their replacement choices in one editor. A failed check allows `retry-text-review`. |
| `text-review` | Sidebar **Next** sends `use-reviewed-wording` after the review gate passes | Run the mandatory formal rewrite on the reviewed wording, then open Step 3 with its checked result. Keep the marked-up review available through history. |
| Any reached step | Select an available step number | Change the view and keyboard focus while retaining the active draft. |
| Revisited input | **Next** on changed, eligible text followed by **Archive and continue** | Save the active timeline and reached steps in History. Review the new draft and open Step 3 if there are no issues. |
| `text-review` | Worker `next` with a checked, nonblank output and zero unresolved ranges | Apply the projected text as one history step and move to `ready`. |
| `draft` | `review` with nonblank text | Markov selects `review` or `ready` |
| `review` | `correct` targets an unresolved start and changes its text | Apply the exact edit and take the new Markov decision |
| `review` | `keep` targets an unresolved start with occurrence or term scope | Record the approval and recheck to `review` or `ready` |
| `draft`, `review`, `harper-reviewed` | `validate` on Submit requires a current displayed range and an occurrence or term scope. | Record a request-scoped decision. Draft stays editable, Markov review rechecks unresolved flags, and Harper review removes covered findings. |
| `ready` | `harper` | `checking-harper` |
| `checking-harper` | Current job succeeds with the same revision, exact source and valid UTF-16 ranges | `harper-reviewed`, including when there are zero findings |
| `checking-harper` | Current job fails, times out, or is cancelled | `ready`, with a status message |
| `harper-reviewed` | `apply-harper` selects an existing suggestion that changes text | Apply the host-owned edit and take the new Markov decision |
| `ready`, `harper-reviewed` | `rewrite` | `rewriting`, retaining the starting phase |
| `rewriting` | Current job returns complete nonblank wording | `proposal` with an ID bound to the source |
| `rewriting` | Current job fails, times out, or is cancelled | Return to its starting phase, retaining any explicit Harper findings |
| `proposal` | `confirm-rewrite` matches the proposal ID and supplies nonblank wording | `confirmed`, releasing the exact submitted wording |
| `proposal` | `keep-draft` matches the proposal ID | `confirmed`, releasing the exact reviewed source |
| `confirmed` | Read worker input for the current version | Return the release and stay in `confirmed` |

### Block 3 and the editable semantic mapping

1. After Block 2 clears its review gate, **Next** runs the formal rewrite. Its checked result opens in Step 3. If Qwen is unavailable or the rewrite fails validation, the reviewed source stays in Step 2 for retry. Expand **Input** to use Rewrite or History.
2. Open **Mappings** to review the parsed fields, or select **Next** to continue with the current wording. Both use the checked wording and the bundled encoder.
3. Step 4 presents one unresolved question and its source quote at a time. **Next** saves the answer against that question in this mapping. Revisiting the same wording restores submitted answers. Changed wording gets a fresh check.
4. The final prompt opens directly when no question remains. Explicit target paths can replace a source-backed target. Other answers remain attached to their questions. **Review details** exposes the mapping and lets the developer revise answers. **Copy prompt** copies exactly the visible prompt. **Back to revise** is available throughout.

**Manual QA order.** Compare a single action, an ordered request with constraints, and an ambiguous request. Expand the details to compare supporting quotes. Save one edited field and check the summary, then return to the wording while a fresh check is running.


**Runtime packaging.** The VSIX bundles the pinned v13 FP32 ONNX graphs, tokenizer and CPU native libraries for its build target. Builders supply the verified graph directory through `DWI_ONNX_GRAPHS` and the checkpoint location through `DWI_BUILD_CHECKPOINT` when it differs from the default. The bundler checks each model artifact's SHA-256 before packaging. VS Code starts one offline Node worker on demand and disposes it at extension shutdown. Python remains available for checkpoint training, export and parity tests.

### Rules shared by phases

| Event | Guard and transition |
| --- | --- |
| `edit` | Identical text is an accepted no-op. Changed text advances the revision, invalidates derived work and goes to `draft`. An edit from `review` immediately takes the new Markov decision. |
| `revoke` | A current approval ID is required. In `draft` the result stays unsubmitted. Elsewhere the updated approvals are rechecked. Derived jobs, proposals and confirmations are invalidated. |
| `undo`, `redo`, `restore` | The requested history step must exist. Load the text, approvals and reviewed flag under a new revision. A reviewed history entry takes the Markov decision. An unsubmitted one returns to `draft`. |
| `sync`, draft preview | Sync reads the current snapshot in any phase. A preview runs only on a current unsubmitted draft meeting the entry minimums. Failed Harper preview returns Markov advice and offers retry. Results carry their original version and revision. Preview changes no gate or history. |
| Cancellation and lifecycle | `cancel` is valid in either busy phase. An accepted source or approval change also invalidates that job. Losing the last observer cancels pending work. Disposing one of several views leaves the other observers active. |
| Stale, unavailable, malformed or late input | A mutation requires the current version and revision. A conflicting version returns `stale`. A valid command with a closed guard returns `blocked`. Invalid commands or payloads return `invalid`. Late adapter results are discarded. None of these paths starts or cancels a job. |

Every phase is reachable through the public command interface. The worker-command matrix constructs its eight phases, including both busy phases with a deliberately outstanding operation. All phases admit a changed source edit. Review can repeat while the author changes or keeps words. Undo, redo, cancellation and retry can revisit earlier phases by user choice. There is no automatic retry cycle. A stalled asynchronous Harper call releases its queue slot after 30 seconds. The packaged ModernBERT worker has a 120-second request deadline. Synchronous WASM on the extension-host thread must yield before JavaScript can process a timer or cancellation.

## Worker UI contract

`activate()` returns an API scoped to the running extension host. Subscribe to changes and read `getSnapshot()` for a detached copy. A snapshot includes phase, version, text revision, source, unresolved flags, approvals, history and any current results. Subscription returns an unsubscribe function.

Send `dispatch({type, version, revision, ...payload})`. Acknowledgement of a check or rewrite means its start was accepted. Completion arrives as a later state change. On `stale`, read the latest snapshot before deciding whether the action still applies. Webview messages also carry a local `requestId`. Peer broadcasts have no acknowledgement ID. Resuming the view or losing an acknowledgement triggers a fresh sync. A failed sync offers a manual reconnect.

At the point of handoff, call `readWorkerInput(version)`. Only the current confirmed version returns `{version, revision, proposalId, sourceText, wording}`. The operation is repeatable and read-only. An edit, revocation or history change invalidates that version. Identifiers are scoped to one host session. A consumer that later dispatches external work must define its own claim or idempotency contract.

The host keeps the shared draft and its branches in memory. The webview retains unacknowledged typing and locally edited proposals for view recreation. Conflicting local wording appears in History and opens as a separate draft. Each row’s actions include Discard.

## Validation

Run `pnpm run test:review`. The batch compiles the extension, exercises the whole-text sidebar, and checks 120 worker mutating phase/command pairs, comprising 54 admitted and 66 blocked cases under the matrix fixtures. Sync and preview add 16 read-only cases. Linked scenarios vary the data guards and exercise partial failures, retry, cancellation, stale and out-of-order results, approvals, exact wording, history and competing clients. The finite matrix covers phase/event classes. The text, history lengths and message arrival sequences are unbounded.

The sidebar walkthrough loads the shipped client script, provider HTML and activated worker API. It runs the bundled Harper WASM engine and substitutes a deterministic transport for Qwen. The DOM harness simulates layout and native popovers. The full headless batch passed under Node 22.23.5 and 26.13.1. The VS Code 1.109.0 desktop smoke test also passed, activating the extension and opening the contributed view. Pixel layout, focus and popover placement were not visually verified. The local Ollama endpoint was unavailable, so live Qwen inference remains unverified. [Workflow matrix](test/review-workflow.cjs) · [Sidebar walkthrough](test/review-sidebar.cjs) · [Adapter batch](test/review-adapters.cjs)
