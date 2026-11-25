# 06. Which real requests represent the intended users?

Research group 2. How will we recognize a good answer?

**Research phase** Now

**Primary input** Your product judgment

Include fragments, typos, shorthand, mixed code and prose, multiple instructions, and requests whose last clause reverses or limits an earlier one.

## Repository answer

**Coverage** 5/10

There is an existing source of detector examples. The eligibility review describes 160 real developer prompts and gives examples involving typos, incomplete requests, logs, identifiers, and mixed languages. The checked-in warning ledger records flagged excerpts and dispositions. The full frozen case ledger is referenced at a path outside the repository. [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L33) · [Markov eligibility review](../../MARKOV-ELIGIBILITY-REVIEW.md#L39) · [Warning ledger](../../MARKOV-WARNING-REVIEW.csv#L1) · [Workflow notes](../../REVIEW-WORKFLOW.md#L38)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — requirements-document corpus.** CiRA annotates 14,983 sentences from 53 requirements documents spanning 18 domains. These include surrounding document material, not only imperative requirements. The authors report that 9,724 sentences come from just three domains: aerospace, data analytics and smart cities. The corpus therefore offers varied requirements examples, but neither equal domain representation nor evidence that it represents interactive developer requests. [Fischbach et al., CiRA (2021), §§3.2, 3.6, PDF pp. 4–5, 10](</Users/vi/Downloads/2101.10766v1.pdf#page=5>)

**DWI inference.** Use this corpus to identify missing categories, such as conditional and cross-sentence instructions. Keep evaluation on permissioned DWI requests with typos, code, corrections and late constraints. A large number of sentences cannot substitute for checking who wrote them and which request families dominate.

## Evidence and next steps

**Next work.** Assemble a working corpus from available permitted material and authored examples; expand coverage as real requests become accessible.

### Evidence awaits — proceed

- [Awaiting — Assemble an accessible and appropriately permissioned rewrite and mapping corpus. Check coverage by author, request type, ordering, and late constraints before calling it representative.]
- [Awaiting — Establish DWI author/repository/request-family coverage and split boundaries. Do not assign CiRA's causal frequencies or performance to the DWI population.]

