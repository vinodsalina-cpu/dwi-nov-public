# 03. Which wording can safely vary?

Research group 1. What exactly is the first skill?

**Research phase** Now

**Primary input** Your product judgment

Two phrasings may be equivalent even when their words differ. Where would the original author draw the line?

## Repository answer

**Coverage** 4/10

The rewrite prompt allows clearer wording while asking for the original meaning and literal code to survive. Harper suppresses lints overlapping recognized technical literals. The host can release either edited wording or the reviewed source according to the person’s choice. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L2) · [Harper integration](../../src/core/harper-review.ts#L14) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Evidence and next steps

**Next work.** Draft acceptable paraphrases and protected-literal examples, including cases where several rewrites are valid.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q03-d1"></a>

#### Q03-D1 — Define equivalence by obligations, with exact literal identity

**Decision.** Permit wording and clause structure to vary when action, target, authority, condition, order and quantities retain their meaning. Protect identifiers, paths and code by source occurrence; a deliberate user change creates a new reviewed result. Keep several acceptable target rewrites in training/evaluation, and compare semantic roles instead of requiring one reference string.

**Grounding.** Clarity and concision already coexist with literal and intent preservation in the product contract; source copying supplies exactness where word identity matters. [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2) · [Exact source projection](../../src/core/text-review.ts#L139) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675)

[Follow-up — Score useful variation and harmful changes separately; use author judgment for genuinely ambiguous equivalences.]
