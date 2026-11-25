# 26. Shared computation

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** After first release

This phase covers additional reuse and caching optimizations. The initial architecture already uses one shared core and same-input task heads; choosing that structure does not require implementing the later optimizations.

Can two useful heads read the same pass through the core, and does the shipping runtime expose the required representations without duplicating the model?

## Repository answer

**Coverage** 2/10

The current extension calls the same Ollama model tag for rewrite and mapping in separate requests. The client passes only prompts and consumes returned text. It has no path that exposes core representations to multiple heads. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L17) · [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Host workflow](../../src/core/review-workflow.ts#L199)

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published implementation evidence.** UniLM/s2s-ft shares the Transformer parameters between source encoding and target decoding, using an attention mask to control information flow. This demonstrates shared weights, not one forward pass that completes both tasks. FELIX's released predictor instead runs a tagging model and then an insertion model with separately loaded checkpoints. [s2s-ft sequence-to-sequence masks, pinned source](https://github.com/microsoft/unilm/blob/31c5b904ca1bf2afb4c234a6675c683a4e5fc7cd/s2s-ft/s2s_ft/modeling.py#L680) · [s2s-ft, §§2–3 and Appendix A](https://arxiv.org/html/2110.13640v1) · [FELIX two-stage prediction and separate checkpoints, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/predict.py#L125)

**Proposed ModernBERT design.** Keep these three claims separate:

| Claim | What must be true |
| --- | --- |
| One resident core | The runtime actually retains one base-weight allocation across the task paths. Two exported sessions with identical weights do not by themselves establish this. |
| Multiple heads on one pass | The heads consume the same input, attention pattern, adapted weights and compatible hidden representation. |
| Reuse across an edit or generation step | The cached states must still be valid for the changed input, mask, positions and adapter. Weight sharing alone does not establish that. |

Obligation and edit-location heads could read compatible hidden states from the original request. The masked-insertion stage operates on changed text, so the proposed design runs the same weights again. An autoregressive route requires sequential target computation and a correct cache implementation. The inspected encoder and causal-decoder implementations expose different forward/cache paths; neither establishes a combined DWI runtime. [ModernBERT attention and forward path, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L399) · [Causal decoder and cache path, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert_decoder/modeling_modernbert_decoder.py#L420)

## Evidence and next steps

**Next work.** Develop shared-computation interfaces when scheduled; separate reusable states from weight reuse and measure whether the integration saves work.

### Evidence awaits — proceed

- [Awaiting — Training: demonstrate that the shared backbone and selected task components support both extraction and rewriting without harmful interference.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q26-d1"></a>

#### Q26-D1 — Share weights and same-input states, not changed-input states

**Decision.** Expose extraction, relation and edit heads over one source encoding. Design a reusable core graph whose insertion path gathers only selected hidden positions before the vocabulary head. A changed masked sequence requires another core pass. Retain a single model session per worker; additional cross-request caching remains later-phase optimization.

**Grounding.** ModernBERT's ordinary MLM projects returned token states and ties vocabulary weights to input embeddings. Its bidirectional attention means a changed input can change earlier representations too. [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485) · [ModernBERT attention projections](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L234)

[Follow-up — Verify graph allocation and selected-position export while implementing; measure optional caching and multi-skill sharing in this question's later phase.]

<a id="q26-d2"></a>

#### Q26-D2 — Key reuse by all representation dependencies

**Decision.** Key any retained states by source revision/content, tokenizer/model/adapter digest, attention configuration and task input. Reuse a state only when those dependencies are unchanged; changing wording or adapter reruns the core. Start with request-local reuse so cancellation and revision replacement discard the state naturally.

**Grounding.** The host already rejects stale revisions, while model representations also depend on weights and masks. Identical checkpoint filenames or text alone are insufficient cache identities. [Revision and version guard](../../src/core/review-workflow.ts#L510) · [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485)

[Follow-up — Inspect actual session duplication and retained buffers; native Latitude timings follow the agreed schedule.]
