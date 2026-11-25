# 46. When should DWI abstain?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Before first release

On held-out examples, how much harmful editing can it avoid at a given rate of useful suggestions? Verify any confidence signal against observed outcomes.

## Repository answer

**Coverage** 5/10

The rewrite prompt permits an unchanged result for clear text. Mapping supports CONTEXT and UNKNOWN and surfaces Needs revision when it finds no task, missing context, or unresolved points. These are concrete ways to avoid asserting a resolved task. There is no measured confidence threshold in the workflow. [Qwen client](../../src/core/qwen-rewrite.ts#L2) · [Intent mapper](../../src/core/prompt-mapping.ts#L21) · [Host workflow](../../src/core/review-workflow.ts#L199)

## Evidence and next steps

**Next work.** Use concrete keep/clarify conditions for the initial flow, then calibrate any learned confidence signal from actual outcomes.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q46-d1"></a>

#### Q46-D1 — Use explicit outcomes before calibrated thresholds

**Decision.** Return proposal, unchanged, needs-context, unsupported-length/coverage or failed as distinct outcomes. Use concrete unresolved dependencies and invalid plans for clarification/failure; keep model uncertainty visible as review information. Do not make an arbitrary confidence cutoff reject every unfamiliar but potentially useful proposal.

**Grounding.** The current frame and host already distinguish missing context, failed checks and exact source retention. That supports a useful initial policy while calibration data accumulates. [Current mapping call](../../src/core/review-workflow.ts#L199) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675)

[Follow-up — Measure useful coverage versus harmful edits; add a learned abstention threshold only when it improves that tradeoff.]
