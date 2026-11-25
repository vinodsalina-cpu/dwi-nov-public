# 20. Span or token head

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** Now

**Primary input** Research papers and training methods

Evaluate a span head if the first comparison shows that locating obligations limits rewrite quality.

Can a small head on frozen representations identify obligations and their exact source positions accurately enough to help the user?

## Repository answer

**Coverage** 2/10

The checked-in mapper defines useful label categories and validates exact quotes. Harper provides a separate example of source spans with start and end offsets. These are useful output contracts for designing a comparison. [Intent mapper](../../src/core/prompt-mapping.ts#L9) · [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Harper integration](../../src/core/harper-review.ts#L3)

## Research answer — 22 November 2026

**A token or span head is a plausible way to locate obligations. Its accuracy on DWI requests remains unmeasured.** A head reads the model's internal representation of the request and predicts labels or spans. For “Do not change it until I approve,” it could identify “Do not change,” “it,” and “until I approve.” An additional relationship prediction or other method would still be needed to establish which action, target, and condition belong together.

The most relevant evidence is complementary:

- A requirements study used sequence labeling and few-shot baselines to identify scope, condition, and demand in industrial requirements. It supports a task-shaped extraction design, with its own domain and annotation scheme. [Requirements extraction study](https://aclanthology.org/2023.ranlp-1.76/)
- NegBERT used BERT for negation cues and scope, with code and results on several public corpora. Its results do not establish accuracy for informal DWI requests, conditions, or the Latitude. [NegBERT](https://aclanthology.org/2020.lrec-1.704/) · [Authors' code](https://github.com/adityak6798/Transformers-For-Negation-and-Speculation)
- The 2026 Just Pass Twice paper classifies entities using a causal language model. It repeats the input so a token in the second copy can attend to later words from the first copy. Its reported benchmark results are for entity recognition. Its detailed configuration uses Qwen3 4B or 8B, **trained LoRA adapters as well as projection and classification components**, and an additional text encoder. It does not establish that a head trained alone on a frozen Qwen3.5 0.8B core can handle DWI obligations. Repeating input also increases prefill work and context use, which need measurement. [Just Pass Twice paper](https://aclanthology.org/2026.acl-long.526.pdf)

## Practical design candidates

1. **Fixed core plus trained head.** Train a token or span classifier on labeled DWI examples while keeping the core weights frozen. Use tokenizer-to-source alignment to obtain source positions and validate them against the original UTF-16 text.
2. **Fixed core plus task adapter and head.** Use the selected shared LoRA adapter and task heads for the first prototype. A head-only run on the same base and held-out inputs remains a useful control; its completion is not a prerequisite to starting adaptation.
3. **Generated structured extraction.** Use the existing Qwen prompt path on the original request as the reference. This can express linked objects in JSON, but its quotes and relationships still require validation and evaluation.

The current Ollama client returns generated text and has no interface for a DWI token head to consume per-token hidden states. A candidate runtime must expose the necessary representations and run the exact checkpoint, tokenizer, head, and optional adapter on Windows. The head's own weight size is only one part of cost. Measure the shared core, intermediate activations, peak memory, and any repeated forward pass. [Qwen client](../../src/core/qwen-rewrite.ts#L17) · [Tokenizer offsets](https://huggingface.co/docs/tokenizers/en/api/encoding)

A simple mutually exclusive token label scheme may lose overlapping, nested, or discontinuous obligations. Evaluate a representation that can preserve separate spans and their links. Compare exact-span precision and recall, complete obligation-with-target-and-condition recall, false findings, and abstentions. Use author-reviewed DWI requests with repeated text, pronouns, conditions after the action, and Unicode. Check source offsets and relationship accuracy independently.

## Evidence and next steps

**Next work.** Prototype a span/relationship head and the runtime interface it needs; let early failures refine representation and adaptation choices.

### Evidence awaits — proceed

- [Awaiting — No head has been trained or tested on DWI data. The shared Linux test instance status returned an XPC connection error when listing containers on 22 November 2026. No Latitude devices are available; native measurements are deferred until after a satisfactory first release and device availability under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). The repository coverage score remains 2/10 because this section adds external research. Continue the head and interface design; recheck container availability when ready to execute the experiment.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q20-d1"></a>

#### Q20-D1 — Use role heads plus a span-relation head

**Decision.** Use per-role token/span outputs so an action can also lie inside a condition; pool candidate span representations for directed relation classification. Keep token offsets mapped to original UTF-16 boundaries by the host. Train these heads with the shared task adapter, retaining a frozen-core head run as a useful control.

**Grounding.** The desired output is localized evidence with relationships. A contextual encoder provides the representation, and the existing source-coordinate contract supplies exact locations; a sentence classifier alone cannot express those relationships. [ModernBERT model card](https://huggingface.co/answerdotai/ModernBERT-base) · [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Revision and version guard](../../src/core/review-workflow.ts#L510)

[Follow-up — Implement the head export and alignment, then score roles, edges and complete obligations, including overlapping and discontinuous evidence.]
