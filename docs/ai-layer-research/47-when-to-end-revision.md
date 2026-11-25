# 47. What ends a revision loop?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Before first release

When a person corrects a proposal, what needs checking again, what earlier judgment still applies, and when is another model pass simply repeating work?

## Repository answer

**Coverage** 8/10

The workflow has no automatic retry cycle. It rechecks source changes, discards obsolete work, and cancels the mapping check when the person goes back. Back retains the checked wording for editing. The mapping result applies to its submitted wording, while the separate confirmation command releases the exact wording a person approves or the reviewed source they keep. [Workflow notes](../../REVIEW-WORKFLOW.md#L62) · [Workflow notes](../../REVIEW-WORKFLOW.md#L68) · [Workflow notes](../../REVIEW-WORKFLOW.md#L79) · [Host workflow](../../src/core/review-workflow.ts#L542) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Evidence and next steps

**Next work.** Define dependency-based invalidation for revised proposals and preserve the current explicit user control of completion.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q47-d1"></a>

#### Q47-D1 — Invalidate by dependencies and preserve explicit completion

**Decision.** Bind semantic results to the complete analyzed wording, model/adapter identity and job. A meaningful text change reruns contextual semantic analysis; exact local checks can survive only when their inputs and mapped ranges remain valid. Recheck altered words and affected neighbours through Harper/Markov. Reset approval for changed wording, and run another neural revision only on a new user action or a specific unresolved finding.

**Grounding.** Revision/version guards and exact-wording confirmation already define the ownership boundary. Bidirectional representations explain why unchanged local characters do not guarantee unchanged semantic context. [Revision and version guard](../../src/core/review-workflow.ts#L510) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675) · [Projected text rechecking](../../src/core/review-workflow.ts#L297) · [ModernBERT attention projections](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L234)

[Follow-up — Test corrections, undo/redo, stale completions and no-progress repetition; refine purely mechanical reuse without weakening contextual invalidation.]
