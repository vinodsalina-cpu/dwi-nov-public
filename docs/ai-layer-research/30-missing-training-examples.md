# 30. What training examples are missing after the baseline run?

Research group 5. Which core can we specialize, and how do we train it?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Use the live baseline to identify real errors and decide which examples would help, if the first skill needs training.

Use observed failures to choose between collecting real examples, labeling difficult contrasts, or generating synthetic variations.

## Repository answer

**Coverage** 2/10

The real-prompt detector review documents unresolved word forms, ordinary typos, incomplete requests, and technical or mixed-language text. The existing rewrite tests use supplied responses. This gives concrete input types to sample but no live rewrite failures from which to prioritize training examples. [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L39) · [Adapter tests](../../test/review-adapters.cjs#L58) · [Workflow notes](../../REVIEW-WORKFLOW.md#L95)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — failure-directed data collection.** Mobile AI Factory presents its orchestrator with aggregate task scores and failure categories, such as wrong entity boundaries. It changes either data or training settings in an iteration, adds real or teacher-generated examples, evaluates the exported model, and rolls back regressions. The reported contributions of successive interventions are conditional on earlier choices; they are not independent causal ablations proving which data policy is best. [Li et al., Mobile AI Factory v1 (2026), §§4.3.2–4.3.3, 5.2.1, PDF pp. 7–10](</Users/vi/Downloads/2611.13509v1.pdf#page=7>)

**Domain boundary.** Failure categories come from each benchmark's scorer. DWI does not yet have equivalent live semantic-error labels, and automatic row-validity checks cannot establish correct user intent. The study also relaxed its proposed teacher safeguards, as recorded in [question 25](25-distillation.md).

**DWI inference.** Label observed DWI failures first: missed prohibition, wrong target, omitted late condition, invented permission, unnecessary edit and literal corruption. Then compare new real examples or controlled contrasts against the same fixed selection set. Keep a final evaluation outside this adaptive loop.

## Evidence and next steps

**Next work.** Start targeted examples for known obligation distinctions now; refine their balance and coverage using observed DWI errors.

### Evidence awaits — proceed

- [Awaiting — Collect actual DWI baseline failures and test whether targeted examples repair them without regressions on previously successful request families.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q30-d1"></a>

#### Q30-D1 — Seed training from consequential distinctions

**Decision.** Start the dataset with source-bound obligations, approved rewrites, no-op examples and contrast families for permission, polarity, scope, late restrictions and literal preservation. Derive edit alignments from source/target pairs; label rejected alignments as coverage cases rather than silently dropping them. Use live failures to rebalance and extend this initial set.

**Grounding.** The current prompt already defines these distinctions as important, and tag/insertion training needs explicit edit and insertion targets. This gives a useful starting curriculum before a full baseline error census exists. [Current rewrite contract](../../src/core/qwen-rewrite.ts#L2) · [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/)

[Follow-up — Measure which categories remain weak and whether new examples repair them without regressions.]
