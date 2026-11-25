# 50. Which behavior must personalization preserve?

Research group 8. What may learn locally, and when is the first candidate done?

**Research phase** After first release

Carry the first release’s intent and literal-preservation requirements into the personalization evaluation.

Test whether a learned wording preference can accidentally weaken handling of negation, conditions, literals, or permissions.

## Repository answer

**Coverage** 5/10

The rewrite prompt already calls out intent, scope, constraints, identifiers, and literal code as things to preserve. The workflow preserves request-scoped approvals and the person’s control of the released wording. These provide concrete invariants for an eventual learning loop. [Qwen client](../../src/core/qwen-rewrite.ts#L2) · [Workflow notes](../../REVIEW-WORKFLOW.md#L16) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Evidence and next steps

**Next work.** Carry intent, permission, condition and literal preservation into personalization contracts and regression examples.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q50-d1"></a>

#### Q50-D1 — Keep task obligations outside personalization control

**Decision.** Personalization may reorder equivalent suggestions or prefer a style, but it cannot alter protected literals, permission scope, condition semantics or revision-bound approvals. Version/reset the preference state and retain a fixed regression set covering these invariants. A failed preference adjustment can be discarded without replacing the base model.

**Grounding.** These are already product requirements in the rewrite and confirmation contracts; they do not depend on proving a particular local-learning algorithm. [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675)

[Follow-up — Run the same obligation contrasts before and after later personalization and compare against the robust default task components.]
