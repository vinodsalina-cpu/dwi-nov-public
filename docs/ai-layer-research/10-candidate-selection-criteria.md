# 10. How much evidence would justify selecting a candidate?

Research group 2. How will we recognize a good answer?

**Research phase** Now

**Primary input** Your product judgment

Use an initial judgment of acceptable error and review burden to begin comparisons, then refine it with observed outcomes and reviewer input. Hold out authors, request families or repositories for meaningful evaluation.

**Current architecture synthesis:** [Decisions from all 48 grounded deductions](../ai-layer-architecture-decisions.md), with links to each question's conclusion and follow-up.

## Deciding with incomplete evidence

**User-directed decision principle — 22 November 2026. Confidence is graded. Choose the strongest supported path toward a useful first release; local verification is one source of evidence, not a binary admission test.**

Relevant published results, inspected implementations, comparable hardware and sound calculations can justify an architecture choice and its implementation. Assess how well each source transfers to the claim at hand. For example, the BERT-based editing implementations support exploring ModernBERT rewriting even while its exact DWI quality and Latitude latency remain open.

- Compare expected task benefit, resource cost, implementation effort and the consequences of a wrong assumption. Judge the current baseline and alternatives on the same basis. Keeping a weaker option also has a cost; existing code has no automatic preference.
- Separate a missing measurement from a demonstrated defect or architectural incompatibility. “Unverified,” “proposed,” and “pending” describe evidence or work status; they are not rejection reasons by themselves.
- Use the next experiment when its result could materially change the decision. A reversible prototype can proceed on a convincing rationale without waiting for exhaustive tests. Preserve the agreed product criteria and required project checks.
- Explain consequential uncertainty once, with its effect on the choice and what would change that choice. Do not repeat generic warnings or require confidence percentages without a basis.
- Treat repository coverage scores as an inventory of implemented answers, not a ranking of candidate merit. Native Latitude tests follow [the agreed release schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

### Evidence-status groups used throughout these questions

| Group | How to act |
| --- | --- |
| **Evidence awaits — proceed** | Continue the named design, implementation or data work. Collect the follow-up evidence as that work develops; it can refine the choice without being a prerequisite to starting. |
| **Evidence awaits — proceed by deduction** | Use the stated premises, analogous implementations or calculations to make the next decision. Each group gives its working deduction; later evidence can revise it. |
| **Evidence needed — blocker** | Pause only the named dependent action where a concrete missing input cannot reasonably be inferred or bypassed with a suitable alternative. State what resolves it and which work continues. |

“Proceed” follows the question's research phase; it does not move a later feature into the first release. Implementation, training and required checks still need doing, but they do not require advance research proof before they can begin. A deduction supports a decision under uncertainty; it need not predict an exact benchmark result. Avoid creating a blocker merely because an experiment, full comparison or native Latitude measurement is absent.

## Repository answer

**Coverage** 2/10

The detector study records a concrete comparison and why added authored hits did not justify additional alarms on real prompts. The workflow review defines behavior and tests for handoff, history, and cancellation. These are precedents for evaluating a change. [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L3) · [Workflow notes](../../REVIEW-WORKFLOW.md#L16) · [Workflow notes](../../REVIEW-WORKFLOW.md#L91)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — adaptive model selection.** Mobile AI Factory's frozen held-out set is scored throughout model search and guides subsequent decisions. The trainer has a separate validation split, and Appendix A supplies a further unseen test. On that final test, five evaluated configurations beat both five-shot comparison models, three tie within the authors' 0.015 noise convention, and two lose. The ten configurations include two CLINC settings; spam lacks a usable fresh test because only five spam examples remained. These are author-reported task comparisons, not a universal small-model ranking. [Li et al., Mobile AI Factory v1 (2026), §4.2.3 and Appendix A, Table 5, PDF pp. 6, 16](</Users/vi/Downloads/2611.13509v1.pdf#page=16>)

**DWI inference.** Keep training/checkpoint validation, adaptive candidate selection and a final untouched evaluation distinct. Exact normalized deduplication, as used in the paper, cannot establish that related paraphrases or request families are independent. Record failed runs as missing/failed rather than inventing a zero baseline; the authors describe an inflated gain caused by that mistake. [Li et al., Mobile AI Factory v1 (2026), §§4.2.3, 4.3.3, PDF pp. 6, 8](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

## Evidence and next steps

**Next work.** Choose an initial rubric and development split, compare promising candidates, and refine decision thresholds without turning that refinement into a prerequisite for all experiments.

### Evidence awaits — proceed

- [Awaiting — Use initial rewrite-quality and review-burden criteria and a development split across authors, request families or repositories. Refine thresholds as comparisons accumulate; the initial candidate and experiments can be selected on the current rationale.]
- [Awaiting — Define the evaluation split and initial criteria alongside candidate search. Use DWI measurements to refine uncertainty estimates rather than importing the paper's 0.015 tie threshold.]

