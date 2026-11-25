# 24. Constrained decoding or source copying

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** Now

**Primary input** Runnable reference implementations

Which errors disappear when outputs must cite valid spans, copy literals, or follow an edit grammar? Which meaning errors remain possible inside that valid structure?

## Repository answer

**Coverage** 6/10

Mapping requests JSON and rejects frames with invalid labels, inconsistent action counts, or quotes absent from the submitted wording. Step 2 copies untouched text around localized changes. The neural rewrite itself returns free-form text, so a valid frame can still describe wording that lost an earlier obligation. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L28) · [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Text review](../../src/core/text-review.ts#L139) · [Host workflow](../../src/core/review-workflow.ts#L542)

## Research answer — 22 November 2026

**Use constrained decoding and exact source copying together for the first edit experiment.** Decoding constraints restrict the structures the model can emit. Source copying preserves material that code retains or explicitly copies. Application validation checks whether a particular proposal can be applied to its source revision. Meaning preservation remains a separate question.

For example, changing “Do not modify the parser until I approve” to “Modify the parser after review” can be a perfectly valid edit with valid JSON and legitimate source coordinates. The edit changes both prohibition and authorization. Neither valid syntax nor exact copying elsewhere makes that acceptable.

### Which mechanism addresses which error?

| Failure | Mechanism that can address it | Remaining limitation |
| --- | --- | --- |
| Malformed JSON, unknown operation or missing required field | A tested grammar/schema during generation, followed by strict parsing and validation. | Cancellation or token exhaustion can still leave an incomplete result; reject it. |
| A reference to a source boundary that does not exist | Per-request enumerated boundary IDs, plus host lookup. | An existing ID can identify the wrong occurrence. |
| Shifted offsets after another edit or a user revision | Immutable source coordinates, job/revision binding, and atomic application. | A grammar alone has no knowledge of current editor state. |
| Overlapping edits, duplicate/conflicting insertions | Host validation of the complete edit set. | Independent valid fields do not establish valid relationships between edits. |
| Misspelled or reformatted copied code and identifiers | Copy exact source slices; use occurrence-specific copy references inside replacements where needed. | Correctly copied literals can still be attached to the wrong action or condition. |
| Omitted conditions, changed negation, invented permission | Compare source and result obligations, use trained semantic checks where justified, and expose uncertainty for human review. | These are semantic assessments; a JSON grammar supplies no proof of correctness. |

The source is the retained pre-edit request. Checking only the rewritten wording cannot reveal an obligation that has already disappeared. DWI currently checks membership of extracted quotes in the wording submitted to the mapper; that is useful evidence validation but does not establish complete preservation. [Current mapping validator](../../src/core/prompt-mapping.ts#L40) · [Mapping call site](../../src/core/review-workflow.ts#L542)

### Available implementation paths

**Start with llama.cpp's existing grammar support for the small edit contract.** It can convert a subset of JSON Schema to GBNF. Describe the expected fields in the model prompt too: the documentation says the schema constrains decoding but is not automatically inserted into the prompt. Use explicitly permitted operations and boundary IDs, with ordinary application validation after generation. [Pinned grammar documentation](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/grammars/README.md#L141)

The inspected implementation's limitations are consequential: unsupported schema features can be skipped silently, and features such as `uniqueItems` and conditional schemas are not supported by that converter. Therefore inspect the compiled grammar and test representative accepted and rejected outputs. Keep cross-edit relationships and stale-source checks in code. A schema containing a keyword is insufficient evidence that the runtime enforces it. [Supported subset and limitations](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/grammars/README.md#L203)

**LLGuidance is an alternative if the chosen schema or measured grammar overhead warrants it.** Its implementation computes a mask of possible next tokens from the tokenizer, prefix and grammar. llama.cpp has an optional build integration, including Windows instructions and a Rust dependency. Its documentation describes wider schema coverage, but also warns that integration errors can be printed while generation continues. DWI would need to detect compilation/runtime failure and reject the result instead of assuming a constraint remained active. No switch is justified solely by a vendor microbenchmark. [LLGuidance mechanism](https://github.com/guidance-ai/llguidance) · [Pinned llama.cpp integration and error handling](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/docs/llguidance.md)

For source copying, [question 15](15-source-anchored-edits.md) supplies the proposed contract. Unchanged text is copied by the application. A copy reference in replacement content resolves to a particular source occurrence. This does not require training a pointer network for the first experiment. A pointer/copy head becomes a candidate if experiments show that it improves selection or cost.

### Proposed first design

- Generate a small edit object with permitted boundary IDs, replacement content, and explicit unchanged/unresolved outcomes. Keep the original request and revision outside the model's authority.
- Permit new wording only within explicit edits. For protected literal occurrences, either preserve them untouched or copy them through validated references. The product must define which literal changes a user may approve; a blanket string-presence check does not preserve their role.
- Parse and validate all edits before constructing a result. Reject unsupported grammar configurations, incomplete responses, stale jobs and invalid edit sets. Present the source when the proposal cannot be used.
- Apply applicable deterministic checks to the projected wording. Use a source/result comparison for prohibitions, targets and conditions when that task component is available. Track uncertainty when extraction is incomplete.
- Keep human approval attached to the exact reviewed result. An edit, retry or new proposal that changes relevant text cannot borrow approval from an older result.

This defines responsibilities without imposing one fixed sequence for every task. Human clarification can come first; deterministic findings can trigger inference; semantic uncertainty can return the proposal for review. Choose the current mapper, a head or a second pass from its expected contribution and cost, then use measured error reduction and runtime behavior to refine or replace that choice.

### How to measure the contribution

Use the same model and held-out inputs for: whole-text generation; unconstrained anchored edits with host validation; the same edits with grammar constraints; and grammar-constrained edits with source-copy references. Keep host validation in every applicable condition. This separates generation-format improvements from copying and from the model's semantic ability.

Count valid complete outputs, rejected patches, literal/formatting changes, omitted or invented requirements, useful improvements and unchanged results. Include repeated identifiers, negation, nested conditions, quoted instructions, multiple tasks, Unicode and edits made while inference is pending. Report time spent compiling/sampling the grammar and total request time. A candidate that emits no edits for everything needs its missed-improvement rate reported alongside its low corruption rate.

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — structural validity is narrower than task success.** Mobile AI Factory uses programmatic checks where available, such as requiring an extracted entity to occur verbatim in its source. In its data-scarcity experiments, 99% of generated emotion examples pass quality control, yet the resulting task score remains about 16% below the full-data result. Conversely, low synthetic-row acceptance occurs for entity extraction. Passing a checker and supplying enough useful supervision are different outcomes. [Li et al., Mobile AI Factory v1 (2026), §4.3.2 and Appendix B, PDF pp. 7, 16–17](</Users/vi/Downloads/2611.13509v1.pdf#page=17>)

**Domain boundary.** This paper evaluates synthetic training-data checks and task scores; it does not benchmark DWI's source-coordinate edit contract or establish that constrained decoding preserves meaning.

**DWI inference.** Retain separate measurements for valid syntax, source membership, applicable edits and preserved obligations. A valid copied span can still be the wrong span or have the wrong role. Treat the cited results as a reason to measure those layers separately, not as a measured failure rate for DWI's grammar.

## Evidence and next steps

**Next work.** Build the edit grammar and exact source-copying contract, then test mechanical correctness and semantic behavior separately.

### Evidence awaits — proceed

- [Awaiting — Evaluate source-copying and grammar constraints on DWI edits while independently scoring semantic harm and useful improvement.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q24-d1"></a>

#### Q24-D1 — Enforce source mechanics in code

**Decision.** Use a host-owned boundary table and revision ID. Let the model select allowed boundaries and text/copy pieces; validate bounds, alignment, overlap, insertion order and literal occurrences before one atomic application against the original snapshot. Grammar constrains the output shape; source checks establish which edits can be applied.

**Grounding.** These are exact relations over source data and output structure, extending the existing projection and version guard. They do not require probabilistic confidence to implement. [Exact source projection](../../src/core/text-review.ts#L139) · [Revision and version guard](../../src/core/review-workflow.ts#L510)

[Follow-up — Exercise Unicode, repeated literals, adjacent edits, stale jobs and malformed plans; retain semantic review for valid but harmful edits.]

<a id="q24-d2"></a>

#### Q24-D2 — Separate mechanical checks from meaning review

**Decision.** Return a structured edit result plus source evidence. Keep literal/revision validation deterministic and compare obligation relations semantically; allow the user to resolve an ambiguous target before rewriting. Train generated wording as suggestions, without allowing a valid schema or an earlier approval to authorize changed meaning.

**Grounding.** The current exact quote validator and explicit confirmation already have distinct responsibilities. Combining them with source-bound edits preserves that separation. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675)

[Follow-up — Measure semantic harm and useful improvement after mechanical validation; adapt the interaction order to each case.]
