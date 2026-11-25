# 07. How should examples be annotated when several rewrites are equally good?

Research group 2. How will we recognize a good answer?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Can reviewers mark the obligations that must survive, the changes they permit, and the ambiguities that should remain open?

## Repository answer

**Coverage** 2/10

The mapper’s actions, scope, constraints, and supporting quotes give reviewers existing fields to start from. The detector review documents contextual decisions made from frozen text with author intent unavailable. Those decisions label corruption rather than acceptable rewrites. [Intent mapper](../../src/core/prompt-mapping.ts#L9) · [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L33)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — annotation of causality.** CiRA defines relation types, explicit/implicit and marked/unmarked causality, and single/multiple causes and effects. Annotators received definitions and examples, discussed the task in a workshop, and could see the preceding and following sentence. This is a practical example of documenting both a label's meaning and the context available to the reviewer. It labels causality, not acceptable alternative rewrites or author-approved obligations. [Fischbach et al., CiRA (2021), §§2, 3.3, PDF pp. 2–6](</Users/vi/Downloads/2101.10766v1.pdf#page=3>)

**DWI inference.** Give reviewers source context and explicit instructions for obligation boundaries, linked targets, uncertainty and permitted paraphrases. Separate agreement about what the source says from preferences about how to phrase it. Keep multiple acceptable rewrites instead of treating one reference string as the sole correct answer.

## Evidence and next steps

**Next work.** Draft the annotation guide and label a small initial set; resolve disagreements while the guide develops.

### Evidence awaits — proceed

- [Awaiting — Define author-confirmed obligation labels, permitted variations, acceptable unchanged cases, and a way to record multiple valid rewrites.]
- [Awaiting — Produce a DWI annotation guide with worked ambiguous cases and independently label a shared sample before expanding the corpus.]

