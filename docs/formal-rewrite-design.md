# Formal rewrite and context resolution

## Intended flow

After the existing spelling, grammar and punctuation review, run formal rewriting as a mandatory first substep for every new review. “Formal” means standard, clear wording appropriate to a developer request; it does not mean adding politeness, a template, new requirements or guessed facts. The person reviews and can edit or keep the source. The next substep uses explicitly attached context to resolve missing information and asks focused questions when needed. Only after answers are recorded does the final mapping analyze the resulting wording. The existing typed question controls and explicit approval remain in use.

## Local Qwen formal rewrite

This flow runs when `dwiNov.formalRewrite` is set to `ollama`. The bundled engines are described in the comparison below.

1. Segment the reviewed text at sentence boundaries and retain the separators and protected literals.
2. Correct grammar, spelling, capitalization and punctuation. Split run-ons while retaining their conditions.
3. Edit each resulting sentence for formality. Use direct instructions and remove first-person framing and courtesies while preserving who owns or performs each action.
4. Review each sentence for redundant wording. Keep the existing word order and remove repetition.
5. Join the edits in source order. A separate coherence pass identifies sentences whose removal preserves the meaning. The host checks suggested pairs and removes exact repeats.
6. Check the result against the original. Each local Qwen call in steps 2 through 4 sees only the sentence under review. A stage that alters a protected literal, quantity or optional qualifier retains the preceding wording. The author can review the candidate or keep the original.


## Next substeps — attached context and questions

Treat attached context as evidence to inspect, not as an automatic instruction or proof of the author's intent. Associate a potential gap with the relevant source occurrence and the context evidence that might resolve it. Distinguish a directly supported answer, conflicting evidence, insufficient evidence and unavailable context. Show any proposed resolution to the person and retain its provenance; do not silently turn a guess into a requirement.

Use the existing typed question flow when a material decision remains unresolved. Ask about a decision only when its absence would materially change the action, target, scope, constraint or outcome, and the available evidence does not resolve it adequately. Allow an explicit skip where appropriate, retain unresolved status after a skip, and reevaluate when answers or attachments change. Questions should be source-specific rather than a fixed checklist. Run the final mapping on the composed wording after this substep; preserve answers and attached context in the copied and explicitly approved worker text.

### Metric-backed decision

The decision needs measured, calibrated evidence, not an invented confidence percentage. Annotate examples with the actual missing decision, whether supplied context resolves it, and whether asking would change execution. On held-out request families and context sources, measure:

- **Gap recall and precision:** material missing decisions found / all material missing decisions; material findings / all gap findings.
- **Resolution accuracy and unsupported-resolution rate:** correct context-backed resolutions / attempted resolutions; resolutions not supported by their cited context / attempted resolutions.
- **Question usefulness and avoidability:** questions judged material / questions asked; questions already resolved by adequate available context / questions asked.
- **Downstream preservation:** complete action–target–condition relations retained, including prohibitions, exceptions, quantities and literals; separately report invented or dropped obligations.

For the first implementation, count unresolved material decisions. An explicit, unambiguous prompt value or confirmed answer closes its decision. Otherwise, group directly supported answer values from attached excerpts. Exactly one compatible value with adequate source evidence closes the gap. Zero supported values or competing values leave it open. Ask through the typed question UI only for open material decisions. Track skipped decisions separately and require acknowledgment of any remaining material gap before mapping. After answers, map the composed prompt and its evidence for that revision. Invalidate that mapping if the wording, answers or attachments change.

Calibrate any operating threshold on labeled development examples against the relative cost of missed material gaps and unnecessary questions, then report performance on an independent held-out set. Until calibration exists, expose an uncalibrated decision as such and favor a focused question or unresolved state over an unsupported automatic resolution. A raw model score or lexical overlap is not a probability that context resolves the gap.

## Shared and separate analysis comparison

Keep the exact source as a selectable original variant. For the experiment, retain the original, the shared-pass candidate and the separate-pass candidate for each input. Record an unchanged result or a failed attempt explicitly.

The earlier analysis prototype reads the entire prompt for each deviation kind and combines the findings by occurrence. Its shared-pass alternative reads the entire prompt once and can assign several findings to a clause. Both then rewrite affected clauses, assemble the prompt and check consequential changes against the original. Those later operations still count toward elapsed time.

Compare both on the same model, CPU, inputs and downstream checks. Present variants to a reviewer without revealing the method. Record clarity against the original, preservation of each named obligation, readiness for review and wall-clock time from submission to a reviewable result. Report failed attempts and cold and warm runs separately. The measured v13 KEEP baseline provides a third point of reference. The current Qwen formal rewrite uses a different backend from v13, so a comparison across those backends measures the complete systems and cannot isolate the effect of pass count.

### Bundled v13 comparison on Linux ARM64, 2026-11-30

The extension setting `dwiNov.formalRewrite` selects `bundled-shared` (default), `bundled-separate`, or the previous `ollama` engine. Both bundled modes use the same v13 encoder and edit heads on CPU. The shared mode scores one masked yes/no answer per sentence and deviation kind in one encoder invocation. The separate mode groups those same questions by kind and runs three encoder invocations. These are uncalibrated uses of the insertion vocabulary projection. Flagged sentences go through the bundled editor, and the assembled text goes through the editor once more. The host can fold adjacent verbatim repeats in plain prose when the repeat flag is present. The final edit contract checks source identity and protected occurrences. The original remains available for approval.

| Original control | Shared pass | Separate passes | Obligations preserved by each of the three |
| --- | --- | --- | --- |
| Test the export. Test the export. (0.044 ms) | Test the export. (145 ms) | Test the export. (189 ms) | Test the export. Both candidates removed the duplicate. |
| Test the export. Test the export on Windows too. (0.044 ms) | Test the export. Test the export on Windows too. (175 ms) | Test the export. Test the export on Windows too. (233 ms) | General export test and additional Windows coverage. |
| Update the export and keep CSV quoting as it is, but do not deploy until I approve. (0.108 ms) | Update the export and keep CSV quoting as it is, but do not deploy until I approve. (140 ms) | Update the export and keep CSV quoting as it is, but do not deploy until I approve. (208 ms) | Update the export, preserve existing CSV quoting, and withhold deployment until the author approves. |

Both modes marked all five sentences for all three deviations, including repetition on first sentences. The one visible improvement came from the host's exact-repeat rule. Neither mode clarified the dense instruction. These three cases establish that the shared pass delivered the same wording faster once the worker was warm. The experiment used no independent blinded clarity rating.

Times are medians of eight runs per cell in the same Linux ARM64 container (two configured vCPUs, 3 GiB). The two modes share one warmed worker and alternate execution order. Timing covers creation of the source request through validation of the final edit, including IPC and all inference. The original control measures request creation and validation of unchanged text. Timings exclude the VS Code interface and the subsequent clarification and mapping steps. A separate first request with a fresh worker on the duplicate took 789 ms shared and 725 ms separate, one observation each.

Reproduce from the bundled build with `pnpm exec node prototypes/modernbert/compare-formal-passes.cjs`. The harness checks the original and matches candidate text against obligation-reviewed wordings. New wording requires review. [Raw timings, flags, prompts and outputs](../prototypes/modernbert/formal-pass-results.json)

### Lowercase run-on and empty edit plans

On the verbatim Python/API/PostgreSQL request, v13 selected the proposal outcome but decoded 242 KEEP labels and zero inserted fragments. The resulting edit list was empty. Previously the bundled sentence path received only a signal to run inference, and treated the lowercase start after “retry once.” as part of the same sentence.

The bundled and Ollama paths now share the source-offset splitter. Bundled mode uses the register and structure flags for constrained prose edits, including splitting independent imperatives. For a recognized request for a deliverable, the bundled encoder scores formal verb alternatives in context. The extension supplies the bounded constructions, punctuation and terminology rules. A native clarification outcome can coexist with wording cleanup. The subsequent context stage still evaluates the resulting request. Native edits that truncate a word by deletion or change a guarded operator or quantity are discarded in favor of the preceding wording. The original remains available in the review.

The comparison harness requires an actual change on this case. Both modes produced the same six sentences in all eight warm runs and preserved the original retry count, optional async preference, approximate volume and complete deliverable. The three earlier comparison cases also passed. [Exact source, candidate texts, timing samples and decoder trace](../prototypes/modernbert/formal-postgres-result.json)

## Starting examples for evaluation

| Source and context | Intended behavior |
| --- | --- |
| “Test the export. Test the export on Windows too.” | Keep the general test and Windows as additional coverage. “Test the export, including on Windows.” is acceptable. “Test the export on Windows.” drops the general scope. |
| “Fix the login. Please fix the login.” | One equivalent instruction may replace the duplicate, provided no constraint is lost. |
| “Fix the login on Windows. Fix the login only after I approve.” | Preserve both Windows scope and the approval condition; similarity does not make either sentence disposable. |
| “Update the export and keep CSV quoting as it is, but do not deploy until I approve.” | Separate or standardize clauses while retaining the action, CSV constraint and deployment prohibition. |
| “Fix the affected file.” Context: “The billing export is in `src/export.ts`.” | Assess whether the context actually identifies the affected file; do not assume a topical match is conclusive. Ask if the target remains ambiguous. |
| “Update `src/export.ts` after approval.” | Keep the literal path and condition; ask no question merely to fill a template. |

Track how often a prompt reaches review with a usable candidate or original, and how often a useful rewrite is offered. Count scope loss separately. Run the bundled-model contrast cases with `pnpm exec node --test prototypes/modernbert/export-scope-eval.cjs` after bundling. New wording requires human scoring against the obligations.

Include explicit no-op examples, repeated text with different qualifiers, mixed-language and code-containing requests, changed answers, contradictory attachments and unsupported model outputs. Keep author- or request-family-held-out evaluation separate from training and compare the complete existing baseline and proposed pipeline for useful rewrites, harmful changes, unnecessary questions, latency and peak memory.

## Evidence status

**Evidence awaits — proceed.** Evaluate useful rewrites and meaning changes on held-out prompts, including the PostgreSQL cases with competing retry or row counts.

**Evidence awaits — proceed:** collect labeled context-resolution and question-utility examples and calibrate the decision as part of development. No particular numerical threshold is specified before those measurements. Native Latitude measurements follow the project's device-availability policy.
