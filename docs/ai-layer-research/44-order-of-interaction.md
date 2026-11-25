# 44. For which cases should the person, code, or model act first?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Now

**Primary input** Your product judgment

Compare concrete flows for an obvious typo, a protected identifier, an ambiguous reference, and a substantive rewrite. Let each case produce its own ordering.

## Repository answer

**Coverage** 7/10

The current app already combines different orders. Code and Harper screen initial wording, then a person can review typo or anomaly spans before requesting a rewrite. Harper filters recognized technical literals before suggesting edits. For ambiguous or substantial rewrites, the model proposes wording, the person can edit it, and an optional mapping step displays unresolved points. [Workflow notes](../../REVIEW-WORKFLOW.md#L26) · [Workflow notes](../../REVIEW-WORKFLOW.md#L42) · [Harper integration](../../src/core/harper-review.ts#L32) · [Workflow notes](../../REVIEW-WORKFLOW.md#L66)

## Evidence and next steps

**Next work.** Prototype interaction orders suited to the case, using the current mixed workflow and product assumptions as the starting point.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q44-d1"></a>

#### Q44-D1 — Route interaction by the kind of decision

**Decision.** Let obvious supported typos use the existing deterministic suggestion path; preserve protected literals; use neural editing for substantive wording improvements; let missing intent lead to clarification first. Present the exact proposed result for user confirmation, and recheck user-entered corrections through the applicable detectors. Implement these as transitions over shared revision-bound state, not one compulsory AI-code-human order.

**Grounding.** The current flow already combines multiple orders and exposes exact confirmation. Reusing those contracts matches the stated three-part design philosophy. [Projected text rechecking](../../src/core/review-workflow.ts#L297) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675) · [Revision and version guard](../../src/core/review-workflow.ts#L510)

[Follow-up — Compare interruption and missed-error rates by case, then refine routing and review detail.]
