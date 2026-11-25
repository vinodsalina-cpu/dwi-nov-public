# 39. What happens when the complete request exceeds the input budget?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Which behavior preserves a constraint in the final sentence or a dependency across two distant clauses?

## Repository answer

**Coverage** 7/10

The current client requests 4,096 context tokens and up to 1,024 predicted tokens, disables truncation and shifting, and reports a length or options error for an HTTP 400. It also rejects incomplete responses such as an output ending with a length reason. A mocked test exercises the options and failure paths. [Qwen client](../../src/core/qwen-rewrite.ts#L28) · [Qwen client](../../src/core/qwen-rewrite.ts#L45) · [Adapter tests](../../test/review-adapters.cjs#L58) · [Adapter tests](../../test/review-adapters.cjs#L87)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — a classifier's truncation policy.** CiRA chooses a 128-token BERT input because it covers more than 97% of its requirements sentences and shortens longer inputs. Adding POS or dependency tags expands the configured length to 384. This is an explicit tradeoff for sentence-level causal classification, not evidence that discarded text is semantically unimportant or that whole developer requests fit that budget. [Fischbach et al., CiRA (2021), §4.1, PDF pp. 11–12](</Users/vi/Downloads/2101.10766v1.pdf#page=11>)

**DWI inference.** Count the complete selected representation with its exact tokenizer, including boundary IDs or other annotations. A short final approval condition can be consequential even if few examples exceed the budget. Any segmentation/recovery policy must preserve relationships across segments and make incomplete analysis visible.

## Evidence and next steps

**Next work.** Implement explicit length handling and recovery that retains late constraints, then exercise actual tokenizer/runtime boundaries.

### Evidence awaits — proceed

- [Awaiting — Test real runtime rejection and recovery with late constraints and cross-sentence references. Do not copy CiRA's truncation threshold or silently discard the remaining input.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q39-d1"></a>

#### Q39-D1 — Admit complete requests and explicit insertion capacity

**Decision.** Count actual tokenizer tokens, including special tokens and planned insertion slots. Use a configured admitted-length budget within the model's architectural maximum; derive its operational value through container profiling. If either pass would exceed it, preserve the full source and return an explicit length/coverage result. Do not silently remove late clauses or split clauses across unknown dependencies.

**Grounding.** The current client already refuses truncation, and ModernBERT has a finite position limit. A two-pass editor must budget both the source and constructed insertion input. [Current no-truncation contract](../../src/core/qwen-rewrite.ts#L28) · [ModernBERT configuration](https://huggingface.co/answerdotai/ModernBERT-base/blob/main/config.json)

[Follow-up — Exercise exact boundaries, late constraints and Unicode alignment. Add context-aware segmentation only if the intended request distribution warrants it.]
