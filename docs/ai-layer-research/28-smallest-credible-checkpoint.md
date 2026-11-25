# 28. Which fixed checkpoint is the smallest credible starting point for the winning task representation?

Research group 5. Which core can we specialize, and how do we train it?

**Research phase** Now

**Primary input** Runnable reference implementations

An encoder can be a useful comparison for extraction or ranking. A causal language model can also generate wording. Compare them on the operation DWI needs.

## Repository answer

**Coverage** 3/10

The implementation fixes `qwen3.5:0.8b` for both generation and mapping. This is the repo’s existing checkpoint reference and supports running the current workflow against Ollama. No checked-in comparison establishes the smallest viable checkpoint. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L1) · [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Installation](../../README.md#L32)

## Research answer — 22 November 2026

**Select ModernBERT-base 149M with trained extraction/editing heads as the first shared-core editing prototype. Keep Qwen3.5 0.8B as the existing reference and LFM2.5-230M/350M as compact generative comparisons.** The [grounded decisions below](#conclusions-from-grounded-deduction) establish this implementation priority from the chosen task representation. These are starting points supported by available artifacts and implementations. Use their expected task fit and complete-system cost to choose the next implementation under [question 10's decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence). Qwen's existing integration is useful as a comparison, not a reason to prefer it over a stronger candidate. Establishing the smallest sufficient DWI system remains the aim.

This selection follows the operation established in [question 15](15-source-anchored-edits.md). A model that chooses edit labels has a different job from one that invents replacement wording. Requiring both extraction and generation from one core also differs from selecting an extraction-only model. Keep one fixed shipped core as the product objective while comparing these alternatives during development.

### Candidates and their specific purpose

| Candidate | Evidence available | Role in the comparison |
| --- | --- | --- |
| **Qwen3.5-0.8B** | The current code uses this family. The official post-trained checkpoint is explicitly intended for prototyping and task-specific fine-tuning. A separate Base artifact also exists. | Preserve the current generation/mapping reference and compare task adapters or heads against it. Its presence in the repo does not establish sufficient quality. |
| **LFM2.5-230M** | Official base and instruction-tuned weights, GGUF and ONNX artifacts, and published extraction/tool-use evaluations. | First small candidate for generated extraction frames and anchored edits. It still needs DWI specialization and evaluation. |
| **LFM2.5-350M** | Same family with base and instruction-tuned weights, official deployment artifacts and published task results. | Determine whether a modest capacity increase repairs the 230M candidate's consequential errors. |
| **ModernBERT-base, 149M** | A bidirectional masked-language encoder trained on text and code, with 8,192-token support and downstream fine-tuning guidance. | Compare a trained span/relation or edit-label head. It can inspect later words when labeling earlier ones; it is not a drop-in generator of arbitrary rewrites. |
| **LFM2.5-Encoder-230M** | An explicitly bidirectional encoder with task-head guidance and an author-provided classification training example. | A conditional encoder comparison if measured CPU cost, multilingual requirements or extraction quality justify expanding the first experiment. |

[Qwen model and intended use](https://huggingface.co/Qwen/Qwen3.5-0.8B) · [Qwen Base artifact](https://huggingface.co/Qwen/Qwen3.5-0.8B-Base) · [LFM230 model](https://huggingface.co/LiquidAI/LFM2.5-230M) · [LFM350 model](https://huggingface.co/LiquidAI/LFM2.5-350M) · [ModernBERT model](https://huggingface.co/answerdotai/ModernBERT-base) · [LFM encoder model](https://huggingface.co/LiquidAI/LFM2.5-Encoder-230M) · [Encoder training example](https://github.com/Liquid4All/cookbook/tree/main/examples/lfm-encoder-classification)

An encoder's general representations still need a trained task component. Published downstream encoder results often fine-tune the backbone as well as a head; they do not prove a frozen head alone will recover DWI obligations. The causal-core head comparison must also address access to later context, as explained in [question 20](20-span-or-token-head.md).

### Why the smaller LFM candidate deserves examination

Liquid AI's own evaluation reports instruction-following and extraction results for 230M and 350M alongside Qwen3.5 0.8B. For example, its IFEval values are 71.71, 76.96 and 59.94 respectively, while MMLU-Pro favours Qwen at 37.42 against 20.25 and 20.01. Those are task-dependent, vendor-reported comparisons; they do not define a universal ranking or measure DWI's constraint-preserving edits. Qwen's own card reports different IFEval settings/results, another reason to avoid mixing leaderboard numbers. [Liquid's evaluation table](https://www.liquid.ai/blog/lfm2-5-230m) · [Qwen's benchmark settings](https://huggingface.co/Qwen/Qwen3.5-0.8B#benchmark-results)

The stronger practical evidence is the availability of small deployable artifacts and an actual CPU implementation. At the inspected official GGUF revisions, the files have these decimal sizes:

| Artifact | Q4_K_M file | Q8_0 file |
| --- | ---: | ---: |
| LFM2.5-230M | 153.4 MB | 246.6 MB |
| LFM2.5-350M | 229.3 MB | 379.2 MB |

These are file sizes, not total process memory. The 230M repository revision is `03502067c64ce32ac4fe87b0cec0310a1a13d3e9`; the 350M revision is `657e078c94084481950a2d555a941481f715536b`. Quantization quality, cache/state, scratch allocations and adapters still need measurement. [230M artifact files](https://huggingface.co/LiquidAI/LFM2.5-230M-GGUF/tree/03502067c64ce32ac4fe87b0cec0310a1a13d3e9) · [350M artifact files](https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF/tree/657e078c94084481950a2d555a941481f715536b)

Source inspection adds a useful distinction for task heads. In llama.cpp revision `8d60873dfb8619f2b5ed31adfbab07cccb40db5c`, the LFM2 generative graph exposes its final hidden representation and skips the vocabulary projection when embedding mode is selected. That is a promising route to avoid the all-token vocabulary-output overhead described for the inspected Qwen graph in [question 35](35-runtime-capabilities.md). It still requires verifying returned token positions, allocator behaviour, causal context and the exported head/adapter. It does not establish that a DWI head already works. [Pinned LFM2 graph](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/src/models/lfm2.cpp#L246)

The vendor's CPU demonstrations use devices including a Raspberry Pi 5 and Snapdragon hardware. They support execution feasibility, but their throughput cannot be assigned to the i5-1335U Latitude. Plan the later native Windows checks under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). The existence of ONNX files similarly does not verify DWI's custom-head export or its cancellation behaviour. [Published CPU comparison](https://www.liquid.ai/blog/lfm2-5-230m) · [Official ONNX export](https://huggingface.co/LiquidAI/LFM2.5-230M-ONNX)

### Pretrained core, post-training and task components

Both a base checkpoint and a post-trained checkpoint contain pretrained language representations. A post-trained starting point can still be frozen and equipped with DWI adapters and heads. Compare that choice against the corresponding Base checkpoint when supervised task training is available; do not assume either automatically yields better task accuracy.

Liquid publishes distinct 230M and 350M Base checkpoints. Its Base cards recommend them for substantial domain adaptation or post-training experiments. The current fine-tuning documentation has moved to LFM3 examples while linking older LFM2.5 recipes, so merely replacing a model name in the latest recipe would not verify compatibility. Pin a model-specific recipe, exact trainable modules, tokenizer and inference export. [230M Base guidance](https://huggingface.co/LiquidAI/LFM2.5-230M-Base) · [350M Base guidance](https://huggingface.co/LiquidAI/LFM2.5-350M-Base) · [Current training documentation](https://docs.liquid.ai/lfm/fine-tuning/trl)

Qwen and ModernBERT identify Apache-2.0 licensing, while the Liquid artifacts use the LFM Open License. Record the exact selected artifact's terms for the intended organizational redistribution decision; this research does not establish that those terms are interchangeable. [Liquid license text](https://huggingface.co/LiquidAI/LFM2.5-350M/blob/9921cd4d82c0e3986887aa4b376f9446729ef8a3/LICENSE)

### How to establish the smallest sufficient candidate

1. **Compare the representation first.** On the same author-reviewed requests, run current whole-text generation and the anchored-edit/structured-extraction contract. An encoder enters only for operations its head can express. Include already-clear requests and cases requiring clarification.
2. **Use shared quality gates.** Measure preserved prohibitions, targets and conditions, useful improvements, invented requirements, literal fidelity and unresolved cases. Separate abstention from correctness. An unchanged output on every request cannot win through low corruption alone. Use initial acceptance criteria to select the next candidate and refine them with product judgment and measured outcomes.
3. **Train the required task components.** Compare a frozen head, adapter-plus-head, or supervised edit generation as appropriate under [question 31](31-training-objective.md). Use held-out authors/request families and disclose data and training budgets. Zero-shot failure alone does not prove a pretrained core cannot be specialized.
4. **Evaluate the shipped precision and runtime.** Compare appropriate higher-precision and quantized artifacts; test the exact trained component after export. Measure cold/warm request time, peak memory, cancellation and cleanup with VS Code active. Use the required 3 GiB Linux test container for current project measurements. Native Latitude comparison follows a satisfactory first release and device availability; keep its eventual results separate.
5. **Explore smaller or larger candidates when the expected tradeoff warrants it.** SmolLM2 provides 135M and 360M base/instruction variants, so 230M is not an absolute lower bound. They can test whether a narrower trained edit task works with less capacity. Qwen3-0.6B is another intermediate causal comparison. If all small candidates miss critical distinctions, investigate the failure and a larger control before accepting reduced efficacy. [SmolLM2-135M](https://huggingface.co/HuggingFaceTB/SmolLM2-135M) · [SmolLM2-360M](https://huggingface.co/HuggingFaceTB/SmolLM2-360M) · [Qwen3-0.6B-Base](https://huggingface.co/Qwen/Qwen3-0.6B-Base)

The first-release decision is the smallest complete system that passes the agreed task criteria, supported by measurements in the required test environment and provisional feasibility evidence for the target. Native Latitude validation is deferred under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Count the core, heads/adapters, tokenizer, runtime and working memory. Keep its shipped task components robust out of the box; mild user personalization cannot serve as the remedy for a weak baseline. This comparison does not introduce a user model picker or optional model installation.

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — the smallest sufficient core is task-dependent.** Mobile AI Factory searches nine models from 135M to 4B across 4/8/16-bit variants, grouped by artifact size. It selects a 517 MB Qwen3.5-0.8B Q4 artifact for biomedical extraction and calendar JSON; final unseen scores are respectively span F1 0.828 and argument-match 0.818. Other tasks select 4B models. These results support comparing specialized small candidates, not asserting that one size suffices for every task. [Li et al., Mobile AI Factory v1 (2026), §3, Table 3 and Appendix A/Table 5, PDF pp. 4, 9, 16](</Users/vi/Downloads/2611.13509v1.pdf#page=9>)

**Domain boundary.** The search is limited to the authors' selected model families, tasks, budgets and training recipe. It includes neither the LFM challengers nor the encoder/head alternatives in this document. File size is not peak RAM, and Android deployment evidence does not establish Latitude latency. The preprint's comparisons are author-reported, not independent DWI validation.

**DWI inference.** Begin with small runnable candidates but promote one only after task-specific training, export and held-out evaluation. A failed zero-shot format is not enough to reject a core that can be specialized.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Established starting point and boundary.** ModernBERT-base is a 149M-parameter bidirectional encoder with a masked-token prediction head. That head can supply token candidates for an insertion task after suitable specialization. It does not provide an already trained DWI edit planner or unrestricted rewrite procedure. [ModernBERT-base model card](https://huggingface.co/answerdotai/ModernBERT-base) · [ModernBERT masked-token head, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L468)

The official ModernBERT Decoder is a distinct causal-language-model checkpoint family trained from scratch under the Ettin work. It is evidence that decoder machinery exists for the architecture, not that attaching its output head converts the original ModernBERT encoder weights. Starting with its weights would be a different checkpoint comparison. [ModernBERT Decoder documentation, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/docs/source/en/model_doc/modernbert-decoder.md#L25)

**Selected first prototype.** Use ModernBERT as a single core for extraction plus task-trained editing, following [question 15's design](15-source-anchored-edits.md#conclusions-from-grounded-deduction). The BERT-based implementations give a credible basis for this specialization. We can choose to build it when the expected benefits justify the adaptation effort; comparative DWI quality and cost are questions for that work, rather than reasons to default to Qwen.

## Evidence and next steps

**Next work.** Build the selected ModernBERT shared editing prototype and compare it with the existing Qwen reference; use the compact generative alternatives where coverage or cost makes that comparison useful.

### Evidence awaits — proceed

- [Awaiting — Develop and compare the selected trained/exported task artifact using current licensing information, runtime documentation and the required test environment. Final redistribution-term confirmation is scoped to question 33. Native Latitude measurements follow a satisfactory first release and device availability. Repository coverage remains 3/10; no winner has yet been measured here.]
- [Awaiting — Training: compare bounded editing, shared-weight sequence generation and an encoder/decoder module where the intended edit cases or observed coverage justify them; measure retained extraction quality.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q28-d1"></a>

#### Q28-D1 — Choose ModernBERT-base as the first shared-core prototype

**Decision.** Prioritize ModernBERT-base 149M with the extraction/editing heads and shared adapter above. Its bidirectional encoding serves the source-understanding task directly, while its existing MLM projection supplies insertion vocabulary. Keep Qwen3.5-0.8B as the current behavior reference and LFM2.5-230M as the compact autoregressive challenger if generation coverage justifies that route. The application still ships one selected fixed core.

**Grounding.** This choice follows the selected edit representation and known encoder/MLM components, not a generic model leaderboard. FELIX supplies the editing analogue; the earlier generative shortlist remains a comparison. [ModernBERT model card](https://huggingface.co/answerdotai/ModernBERT-base) · [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [Editing design](15-source-anchored-edits.md#conclusions-from-grounded-deduction)

[Follow-up — Build this candidate and compare task quality and complete-system cost; change the core if the comparison gives a better supported result.]

<a id="q28-d2"></a>

#### Q28-D2 — Select the smallest useful complete system, not the fewest parameters

**Decision.** Compare the whole trained system: core, task components, source-copy machinery, tokenizer, runtime and all required passes. Use obligation preservation, useful coverage and responsiveness together. A smaller model that cannot express useful edits is not efficient, and an existing integration has no automatic preference.

**Grounding.** Tagging/insertion and autoregressive rewriting perform different work; parameter count omits output projection, working state and repeated passes. [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction)

[Follow-up — Use the same held-out requests and task criteria across complete candidates as they become runnable.]

<a id="q28-d3"></a>

#### Q28-D3 — Use the same comparison contract on later hardware

**Decision.** Fix the comparison artifact identities and request set during development. Reuse them for the later native Windows/Latitude run rather than reopening candidate selection merely because that device is absent now.

**Grounding.** Runtime registration and adjacent CPU evidence support proceeding, while a fixed benchmark contract makes later measurements comparable. [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [Hardware reasoning and schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing)

[Follow-up — After first release, add installed Windows cost and lifecycle observations to the same quality/cost comparison.]
