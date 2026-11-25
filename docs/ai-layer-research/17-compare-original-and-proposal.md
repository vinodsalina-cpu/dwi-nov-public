# 17. Does comparing the original and proposal uncover omissions that mapping the proposal alone misses?

Research group 3. What form should the neural work take?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Test both deliberate omissions and harmless paraphrases.

## Repository answer

**Coverage** 4/10

The host retains the exact reviewed source and the proposal. Its mapping check sends only the selected editor wording, then validates quotes against that same wording. An obligation omitted before mapping can therefore escape the quote check. Both texts are available to build a direct comparison. [Host workflow](../../src/core/review-workflow.ts#L488) · [Host workflow](../../src/core/review-workflow.ts#L542) · [Intent mapper](../../src/core/prompt-mapping.ts#L40)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — relational representation.** The semantic-relation-graph approach links predicates to their arguments and can represent nested conditions. It also connects requirements through normalized concepts and coreference. The authors evaluate graph characteristics and connectivity on seven requirements datasets; they do not evaluate original-versus-rewrite equivalence or omission detection. A connected graph is not proof that its semantic edges are correct. [Schlutter and Vogelsang (2020), §§3–5, Table 1, PDF pp. 2–6](</Users/vi/Downloads/3387940.3392162.pdf#page=3>)

**DWI inference.** A paired comparison could check whether the same action retains its target, restriction and condition after rewriting. This is a proposed use of relational structure, not an evaluated capability of that paper. Both source and proposal must retain evidence links, and differences caused by extraction errors must be distinguished from real semantic changes.

## Evidence and next steps

**Next work.** Prototype comparison of original obligations with the proposed wording, including omissions and harmless paraphrases.

### Evidence awaits — proceed

- [Awaiting — Test paired obligation comparison against mapping the proposal alone, with omitted conditions, swapped targets and harmless paraphrases. Measure errors introduced by each extraction stage.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q17-d1"></a>

#### Q17-D1 — Compare source obligations with proposal obligations

**Decision.** Keep the source frame alongside each proposal and compare directed action-target-condition relations, modality, scope and quantities. Mechanical checks handle literal copies and revision identity; learned comparison handles equivalent wording. Use changed-obligation evidence to focus review rather than treating either extracted frame as authoritative. If the inserted wording needs neural semantic comparison, analyze the completed proposal in an additional pass; hidden states from a masked insertion input are not the completed proposal's representations.

**Grounding.** A proposal-only mapper cannot observe a condition deleted before mapping. Retaining the source provides the missing comparison input without needing a second base model. [Current mapping call](../../src/core/review-workflow.ts#L199) · [Revision-bound worker handoff](../../src/core/review-workflow.ts#L44)

[Follow-up — Measure complete omission detection, equivalent-paraphrase false alarms and correlated extraction misses. Use selective re-analysis when it adds information.]
