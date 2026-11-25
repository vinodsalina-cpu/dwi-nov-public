# 42. What can code establish conclusively?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Examples include whether a quote exists in the source, whether a protected literal changed, and whether a result belongs to the current revision.

## Repository answer

**Coverage** 8/10

Code checks that quoted evidence occurs in the submitted wording, validates label and action counts, and rejects outdated commands or results by revision, version, or job identity. Harper suppresses findings overlapping protected literals, and text review preserves untouched text around explicit replacements. The rewrite path has no comparison that establishes literal preservation in the full proposal. [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Host workflow](../../src/core/review-workflow.ts#L509) · [Host workflow](../../src/core/review-workflow.ts#L488) · [Harper integration](../../src/core/harper-review.ts#L32) · [Text review](../../src/core/text-review.ts#L139)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — deterministic rules can consume fallible semantic inputs.** Fritz et al. extract requirement roles using POS/dependency rules, then attempt a completeness check. The authors say the resulting completeness check is not practical and do not evaluate it further, citing shortcomings in property and comparison extraction, particularly for nonfunctional requirements. Rule execution being deterministic does not make the underlying inferred roles complete or correct. [Fritz et al. (2021), §VI.B–C, Table III, PDF pp. 4–5](</Users/vi/Downloads/134-IJKE-C0002.pdf#page=4>)

**DWI inference.** Distinguish direct checks over known source data—range bounds, exact copied text, revision identity—from checks over model/parser interpretations. The latter can detect inconsistencies but cannot certify that no unextracted obligation exists. This boundary fits DWI's existing quote-membership check: membership proves occurrence in the supplied wording, not completeness relative to the original.

## Evidence and next steps

**Next work.** Implement source revision, range, occurrence and literal checks directly from their contracts, then exercise their edge cases.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q42-d1"></a>

#### Q42-D1 — Validate complete edit sets against immutable source

**Decision.** Create a single validator that checks result schema, job/revision identity, allowed UTF-16 boundaries, source bounds, non-overlap, ordering and occurrence-specific copy references. Apply the accepted set atomically, reconstructing untouched intervals from the original. Reject the malformed proposal as a whole and preserve the source for review.

**Grounding.** The host already has revision guards and an exact-slice projector. Their contracts support extending mechanical validation directly. [Revision and version guard](../../src/core/review-workflow.ts#L510) · [Exact source projection](../../src/core/text-review.ts#L139)

[Follow-up — Exercise surrogate pairs, combining characters, CRLF, repeated quotes, adjacent inserts and stale results in project tests.]

<a id="q42-d2"></a>

#### Q42-D2 — Give validators narrow explicit contracts

**Decision.** Separate validators into source mechanics, literal preservation, and interpretation consistency. Return findings with the affected source/proposal spans and the exact checked property. A schema or quote-membership pass is not an all-clear semantic verdict; feed relevant findings to the human review and obligation-comparison paths.

**Grounding.** The present mapping validator checks shape and quote inclusion, which are useful but narrower than full intent preservation. Keeping that scope explicit prevents UI or later adapters from overusing a pass result. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Revision-bound worker handoff](../../src/core/review-workflow.ts#L44)

[Follow-up — Measure extraction misses separately and check that the UI presents the correct meaning of each validation result.]
