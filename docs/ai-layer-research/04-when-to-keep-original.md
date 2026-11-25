# 04. When is leaving the request untouched the best result?

Research group 1. What exactly is the first skill?

**Research phase** Now

**Primary input** Your product judgment

Include clear prompts, terse but precise prompts, and unconventional phrasing that already conveys the intended meaning.

## Repository answer

**Coverage** 6/10

Qwen is instructed to return already-clear wording verbatim. The workflow also has a keep-draft command that releases the exact reviewed source. During text review, a projection without replacement edits keeps all of the source text. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L2) · [Host workflow](../../src/core/review-workflow.ts#L675) · [Text review](../../src/core/text-review.ts#L139)

## Evidence and next steps

**Next work.** Keep the original when no useful change is apparent, and build unnecessary-edit examples into evaluation.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q04-d1"></a>

#### Q04-D1 — Make unchanged a first-class successful result

**Decision.** Represent an intentional no-op as an empty edit list and retain the original bytes/string. Separate that status from an unsupported request or failed inference. Include already-clear and terse requests as positive KEEP examples; do not reward edit count or fluency alone.

**Grounding.** The existing prompt explicitly permits unchanged output and the host already releases the exact source. [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675)

[Follow-up — Measure unnecessary edits and useful coverage together so an always-KEEP model cannot appear successful.]
