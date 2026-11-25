# 43. What remains a semantic judgment?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

For example, both *“after review”* and *“after approval”* can be well-formed, source-related phrases. Which distinctions require inference or the author’s judgment?

## Repository answer

**Coverage** 7/10

A valid intent frame establishes the shape and quoted support of an interpretation of the submitted wording. It can report missing context. It cannot establish whether an omitted condition survives a rewrite or whether a substituted condition carries the same meaning. The workflow lets a person edit, confirm, or keep the source. [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Host workflow](../../src/core/review-workflow.ts#L199) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — domain semantics must not silently become product logic.** CiRA uses a study-specific formalization involving cause/effect equivalence and an annotation criterion that treats the cause as necessary for the effect. That is the paper's framing for causal requirements; it is not a sound general rule for interpreting every “if” in developer instructions as “if and only if,” or for treating permission as an obligation. [Fischbach et al., CiRA (2021), §2 and §3.3, PDF pp. 3, 6](</Users/vi/Downloads/2101.10766v1.pdf#page=3>)

The semantic-relation-graph paper warns that merging noun phrases without their adjectives can change meaning, illustrated by “Pacific Ocean” versus “ocean.” It also discusses why distributional similarity can relate opposites. These are limitations/discussion points, not a measured DWI contradiction-detection result. [Schlutter and Vogelsang (2020), §5, PDF pp. 5–6](</Users/vi/Downloads/3387940.3392162.pdf#page=6>)

**DWI inference.** Preserve qualifiers, polarity and the direction of conditions in any normalized frame. Similar wording, a shared embedding neighbourhood or a connected graph cannot establish equivalent authority. Source-supported interpretations still need uncertainty and author review when meaning is unresolved.

## Evidence and next steps

**Next work.** Represent polarity, conditions and authority explicitly, and evaluate the semantic distinctions that require inference or author input.

### Evidence awaits — proceed

- [Awaiting — Test necessary versus sufficient conditions, review versus approval, permission versus command, qualifiers and negated relations using independently checked DWI examples.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q43-d1"></a>

#### Q43-D1 — Preserve direction, modality and unresolved references

**Decision.** Represent required/permitted/prohibited separately, retain condition direction and explicit exceptions, and distinguish review from approval. Avoid converting every 'if' into 'if and only if'. Where the source leaves a reference unresolved, retain candidates or ask a focused question rather than choosing an intended action from general plausibility.

**Grounding.** The source contract forbids adding facts, and the supplied requirement studies use narrower formalizations than everyday developer language. Typed relations allow those distinctions without importing a study's semantics wholesale. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2)

[Follow-up — Evaluate author-checked contrasts and improve relation recognition; use learned inference for equivalence rather than a keyword-only semantic checker.]
