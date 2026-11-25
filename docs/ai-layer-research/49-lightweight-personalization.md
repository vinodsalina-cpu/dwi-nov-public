# 49. What is the lightest useful form of personalization?

Research group 8. What may learn locally, and when is the first candidate done?

**Research phase** After first release

Compare a local preference or ranking adjustment with updating learned weights. Establish whether either improves repeated decisions beyond the out-of-box baseline.

## Repository answer

**Coverage** 0/10

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — off-device specialization, not user-side adaptation.** Mobile AI Factory trains and evaluates on two L40S GPUs with a teacher and API orchestrator, then deploys the resulting specialized models to phones. Its loop grows task datasets and retrains adapters from the base; it is not an experiment in learning a user's preferences from acceptance clicks on the phone. [Li et al., Mobile AI Factory v1 (2026), §§4.3.2–4.4, 5.1, PDF pp. 7–8](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

**DWI inference and boundary.** The useful analogy is preparing robust task components before release. It provides no evidence that continual local LoRA training is affordable or necessary on the Latitude, and no method for distinguishing a user's stylistic preference from acceptance of a mistaken interpretation. Keep mild personalization as the separate later question already defined here.

## Evidence and next steps

**Next work.** When scheduled, start with a small preference/ranking adjustment and compare weight updates where expected gains justify their cost.

### Evidence awaits — proceed

- [Awaiting — If personalization is introduced, compare a small preference/ranking update with weight updates using consented signals, measured device cost and regression checks against the out-of-box task baseline.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q49-d1"></a>

#### Q49-D1 — Start later personalization outside the core

**Decision.** Keep first-release task adapters robust out of the box. For later mild personalization, start with a small local preference/ranking layer over otherwise admissible wording choices. Store explicit preference corrections separately from one-off approvals. Compare weight updates only if the narrower adjustment leaves useful repeated preferences unserved.

**Grounding.** This limits the learned change to style/choice while preserving the fixed task contract and avoids making every user train the core. It follows the stated mild-personalization requirement and existing explicit review actions. [Exact wording confirmation](../../src/core/review-workflow.ts#L675) · [Observed preference signals](48-reliable-preference-signals.md)

[Follow-up — Measure repeated-choice benefit, reversals and regressions; decide update strength from those outcomes rather than assuming every accept is a training label.]
