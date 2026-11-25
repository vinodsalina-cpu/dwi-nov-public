# 18. Would a second pass catch a different class of errors?

Research group 3. What form should the neural work take?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Measure how often the same core repeats its first mistake, what extra time the check costs, and when the original evidence should go directly to the person.

## Repository answer

**Coverage** 5/10

Two operations already use the same local core. A rewrite produces prose, and the optional mapping call uses JSON to extract tasks and unresolved points from the wording the person submits. This can surface uncertain task structure. It checks the wording’s mappability and has no original-source comparison in that call. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L17) · [Host workflow](../../src/core/review-workflow.ts#L199) · [Workflow notes](../../REVIEW-WORKFLOW.md#L66)

## Evidence and next steps

**Next work.** Try a selective second pass where it has a plausible role; use observed extra detections and cost to decide whether to retain it.

### Evidence awaits — proceed

- [Awaiting — Measure what new errors a second pass catches, correlated misses from the same core, added time, and which cases are better sent directly to the reviewer.]

