# 08. Which minimal pairs expose semantic errors?

Research group 2. How will we recognize a good answer?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

For example, *“change only A”* versus *“only inspect A”*, or *“unless approved”* versus *“once approved.”* Can the evaluation detect each change in meaning?

## Repository answer

**Coverage** 0/10

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — causal language distinctions.** CiRA distinguishes cause, enable and prevent; before, overlap and during; ambiguous cues; conjunction/disjunction; and dependencies across sentences. In its annotated causal subset, 15.4% is unmarked and 7.19% spans two sentences. These percentages describe that requirements corpus. They are not failure rates or permission to drop uncommon developer instructions. [Fischbach et al., CiRA (2021), §2 and §3.4, Figure 2, PDF pp. 2–4, 7–9](</Users/vi/Downloads/2101.10766v1.pdf#page=7>)

**DWI inference.** Build controlled pairs for “A and B”/“A or B,” before/after, prevention/permission, and a condition moved into a later sentence. Include causal wording without “if” and noncausal uses of ambiguous words such as “since.” Record the specific changed obligation, rather than only whether a sentence looks causal.

## Evidence and next steps

**Next work.** Create minimal pairs for polarity, authority, scope, order and conditions, then add independently reviewed examples.

### Evidence awaits — proceed

- [Awaiting — Author and validate DWI minimal pairs, including rare but consequential approval and prohibition cases. CiRA supplies categories, not a validated DWI contrast set.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q08-d1"></a>

#### Q08-D1 — Use obligation-sensitive contrast tests

**Decision.** Build contrast families for negation, action versus review, permission versus instruction, until/unless/after approval, only/scope, ordering, quantities and swapped targets. Each pair names the obligation that changes; add harmless paraphrase pairs as controls. Split entire contrast families across training and final evaluation to limit wording leakage.

**Grounding.** These differences change the downstream action without requiring a population estimate. The explicit obligation frame gives each pair a checkable expected difference. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Obligation-frame decision](02-request-obligations.md#conclusions-from-grounded-deduction)

[Follow-up — Have authors review ambiguous pairs and measure missed differences plus false alarms on equivalent controls.]
