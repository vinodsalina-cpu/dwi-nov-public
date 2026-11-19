# Reusable Markov component — new-thread handoff

Build the first Block 1 feature in `/Users/vi/Pictures/n18`: a reusable Markov anomaly detector with highlighting and a developer-review FSM. Keep the implementation lean.

The user will share the new thread's initial state. Inspect current files and changes before starting. At handoff save time, the workspace already contains modifications and new review-related files. Their implementation and readiness have not been assessed here. Preserve that work and reconcile this handoff with it.

## Existing scorer and licensed probability table

- Source: `/Users/vi/Pictures/aisdlc/dwi-v2/src/core/noise.ts`
- Model: `/Users/vi/Pictures/aisdlc/dwi-v2/vendor/gibb-model.json`
- Preserve the adjacent `gibb-LICENSE`.

## Recorded baseline parameters

| Parameter | Baseline |
| --- | --- |
| Individual-word threshold | `0.018782003473122023` |
| Minimum suspicious words per window | `2` |
| Minimum suspicious-word length | `4` ASCII letters |
| Candidate windows | `2–4` words |
| Window-score multiplier | `0.35` |

These are the existing baseline, not newly selected optimum settings. Keep them configurable. Single-word settings were evaluated but not promoted. Preserve the evidence in `/Users/vi/Documents/DWI/Experiments/markov-eligibility-review-2026-11-18/REPORT.txt`. Additional repetition, keyboard and symbol rules belong to the later rules feature.

## Detector and review state

The detector returns findings with offsets and scores. The workflow owns the current text revision, approvals and permission to advance. The UI highlights findings and lets the developer correct or explicitly keep them.

```text
Submit → Check
  Empty input → Stay in editor
  No unresolved flags → Ready for Harper
  Flags → Developer reviews every flag
    Correct text → Recheck revised text
    Keep wording → Record approval and recheck
  Any unresolved flag → Stay in review
  All flags resolved → Ready for Harper
```

Every flag must be reviewed before advancing. A clear result must apply to the current text revision. Preserve intentional-word approvals through rechecks. Address the known repeated-term problem with request-scoped term approval, an occurrence-only option and revocation. Preserve source offsets and invalidate approvals when the approved wording changes.

## Minimal sidebar webview editor plan

Use the existing DWI sidebar for one editable prompt. On **Review**, highlight the flagged spans and show the unresolved count. Selecting a flag offers **Correct in place**, **Keep once**, or **Keep throughout this request**. Allow the developer to revoke an approval.

Keep one `RequestReview` FSM in the extension host (`src/core/request-review.ts`). The webview sends edits and review actions with the revision they refer to, then renders the flags, approvals and readiness returned by the host. Recheck edited text before displaying it as ready. A stale action or a dismissed review leaves current findings unresolved.

For this feature, **Preview Harper input** displays the exact text released by the FSM's guarded `advance()` call. The host checks that the submitted revision is current. Empty input or even one unresolved flag blocks release. Once Harper is integrated, it consumes that same handoff.

Include the sidebar in the combined walkthrough below: resolve one of several flags and attempt to advance, resolve the rest and inspect the released text, then edit or revoke an approval and verify that the preview reflects current readiness.

## Combined validation

Validate the complete flow in one batch. Cover every defined valid transition, correction and approval loops, repeated approved terms, edits after clearance, empty input and an attempted advance with unresolved flags. Assert that the handoff contains exactly the current reviewed text. Keep detector accuracy results distinct from FSM coverage.

Reference: [ISTQB §4.2.4, State Transition Testing](https://istqb.org/wp-content/uploads/2024/11/ISTQB_CTFL_Syllabus_v4.0.1.pdf#page=41).

Harper integration comes next. For this feature, expose a clear handoff for it.

## Boilerplate verification and delivery

The earlier boilerplate revision passed TypeScript checking and the existing Extension Host smoke test in VS Code 1.109.0. Its F5 watch task uses `$tsc-watch`; the developer will verify F5 manually. Subsequent workspace edits require their own relevant verification.

Return the implemented flow, batch-validation results, parameter choices and any remaining limitation.

This file records the handoff only. The user requested no implementation in the originating thread.
