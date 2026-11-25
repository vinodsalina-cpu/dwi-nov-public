# 21. Classification or ranking head

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** After first release

Can a small head reliably choose among *keep*, *propose an edit*, or *seek clarification*, or rank a finite set of wordings?

## Repository answer

**Coverage** 2/10

The mapper’s output already includes task categories, contextual uncertainty, and unresolved items. The workflow maps these to Mapped or Needs revision and exposes a separate manual keep-original choice. This provides a starting vocabulary for labels and decisions. [Intent mapper](../../src/core/prompt-mapping.ts#L3) · [Host workflow](../../src/core/review-workflow.ts#L199) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — a task classifier on pretrained representations.** CiRA fine-tunes BERT and sends its pooled [CLS] representation to a single-layer softmax classifier for causal/noncausal sentences. Table 3 reports accuracy 0.81 for plain BERT, 0.82 with dependency tags and 0.78 with POS tags. The dependency variant has causal recall 0.85 and precision 0.81. Tag-enriched inputs use 384 tokens rather than the base variant's 128. [Fischbach et al., CiRA (2021), §4.1–4.3, Table 3, PDF pp. 11–13](</Users/vi/Downloads/2101.10766v1.pdf#page=13>)

**Domain boundary.** This is binary causality detection with BERT fine-tuning, not a head-only experiment on a frozen core, candidate ranking, or DWI's keep/edit/clarify decision. Evaluation balances classes by undersampling; it does not establish performance under DWI's natural class frequencies or a held-out author/repository split. Syntax enrichment is not uniformly beneficial even in this study. [Fischbach et al., CiRA (2021), §§4.1–4.3, PDF pp. 11–13](</Users/vi/Downloads/2101.10766v1.pdf#page=12>)

**DWI inference.** A small decision head is worth comparing when labels exist, but distinguish frozen-head, adapted-core and input-enrichment conditions.

## Evidence and next steps

**Next work.** When scheduled, prototype the finite keep/edit/clarify or ranking outputs and refine their decision behavior with examples.

### Evidence awaits — proceed

- [Awaiting — Establish DWI decision labels, calibration, abstention and review burden; measure the head and any added input-processing cost on the chosen core/runtime.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q21-d1"></a>

#### Q21-D1 — Reserve a small decision head for later

**Decision.** When this later-phase task is introduced, predict KEEP, PROPOSE_EDIT or NEEDS_CONTEXT from the contextual representation and evidence features. Rank only actual candidates and always include the original. Keep raw rank scores distinct from calibrated probabilities; the initial editing prototype can use structural no-op and unresolved outcomes without this extra learned head.

**Grounding.** The current workflow already distinguishes source retention, proposals and missing context. Those finite outcomes support a compact head without another language model. [Exact wording confirmation](../../src/core/review-workflow.ts#L675) · [Current mapping call](../../src/core/review-workflow.ts#L199)

[Follow-up — Evaluate coverage, harmful edits and review burden to decide whether the extra head improves the initial flow.]
