# 35. Which runtime can execute the complete candidate?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Now

**Primary input** Target hardware and runtime checks

Verify its tokenizer, quantization, adapter or custom head, access to hidden states if needed, cancellation, and CPU path. Loading the base model alone proves too little.

Evaluate documented runtime support for Windows 11 Pro and the Intel Core i5-1335U [reference configuration](34-minimum-target-hardware.md), with runnable project checks in the required Linux test container. We have no Latitude devices; native target validation follows a satisfactory first release and device availability under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

## Repository answer

**Coverage** 4/10

The existing path uses an Ollama HTTP endpoint for generation and JSON responses and supplies an abort signal. Harper is a separate local WASM module. DWI’s Ollama client consumes completed text and does not expose tokenizer control, embeddings, or hidden states to a task head. [Qwen client](../../src/core/qwen-rewrite.ts#L17) · [Harper integration](../../src/core/harper-review.ts#L17)

## Research answer — 22 November 2026

**Selected path for the ModernBERT prototype: ONNX Runtime CPU in an extension-owned inference process.** The [grounded decisions below](#conclusions-from-grounded-deduction) specify export, cancellation and unloading. The following llama.cpp/OpenVINO research remains relevant to the causal-model alternatives.

**Use a Windows x64 CPU build of llama.cpp as the leading implementation candidate for the fixed generative core. Compare OpenVINO if the selected task needs a custom graph or Intel-specific acceleration.** This is an evidence-based shortlist for the next implementation experiment. The complete DWI model-plus-adapter-plus-head combination has not been executed in this research.

The choice of CPU is supported by the processor's AVX2 capability and the comparable Windows laptop report in question 34. Windows CPU releases, model code, adapters, cancellation interfaces, and representation access provide a concrete path to investigate. DWI can own the runtime as part of extension installation and lifecycle, consistent with the fixed-model requirement. [Hardware and measured evidence](34-minimum-target-hardware.md) · [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases)

### Check each needed capability

| Need | Current evidence | Decision or remaining gap |
| --- | --- | --- |
| **Windows CPU generation** | llama.cpp distributes Windows x64 CPU builds and implements the Qwen3.5 model graph. The existing app uses Ollama separately. | A native helper owned by the extension is a concrete packaging candidate. Its integration remains work. |
| **Tokenizer and text contract** | GGUF carries model metadata and llama.cpp provides tokenization and detokenization APIs. | Pin the exact converter and tokenizer, chat template, special tokens, and non-thinking behavior. Validate the same input/output contract after conversion. |
| **Quantized weights** | Qwen3.5 0.8B GGUF artifacts exist in multiple precisions. | Run the chosen file with a pinned build, then compare quality and memory rather than treating the format name as proof. |
| **LoRA task adapter** | llama.cpp has adapter loading and application APIs. Its Qwen3.5 graph uses LoRA-aware matrix operations. | Verify the trained adapter's exact target tensors and conversion. General LoRA support alone does not certify every target module. |
| **Per-token head input** | Native APIs expose token representations. The inspected Qwen3.5 graph stores a final hidden representation and also constructs the LM output. | There is a feasible integration point. The head, its training/runtime representation agreement, and memory-efficient extraction still need implementation. |
| **Cancellation and cleanup** | Native APIs provide an abort callback, freeing a context and model, and adapter cleanup. The header documents CPU-only support for the decode abort callback. | Use the CPU callback in an owned worker and verify interruption of prefill, generation, and subsequent reuse. The current HTTP AbortSignal does not prove the underlying computation has stopped. |

Source inspection used llama.cpp revision `8d60873dfb8619f2b5ed31adfbab07cccb40db5c`, committed on 22 November 2026. These are source/API observations. [Native API](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/include/llama.h) · [Qwen3.5 graph](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/src/models/qwen35.cpp) · [Current DWI HTTP client](../../src/core/qwen-rewrite.ts#L17)

### Break the custom-head gap into smaller decisions

1. **What representation does the head require?** A head trained on final normalized token states can target the inspected final hidden tensor. A head trained on another layer, pooled vector, changed attention mask, or repeated input needs that exact computation at inference.
2. **Can the runtime expose it without a large unnecessary output?** The inspected generative Qwen graph constructs vocabulary logits alongside hidden output. Requesting logits at every one of 4,096 positions for 248,320 vocabulary entries would require about 3.79 GiB for one FP32 output buffer. A 512-position batch would still be about 485 MiB. These are conditional tensor calculations. Typical text generation requests fewer logit rows.
3. **How can a head avoid that overhead?** Investigate a graph that outputs the hidden tensor or the classifier result without the vocabulary projection, or extraction in suitably sized batches. The chosen path must preserve any whole-request context the trained head expects. Reading the published embedding API alone does not establish the complete memory footprint.
4. **Can one core serve generation and extraction?** A custom native helper could own the model and select the appropriate output path. Confirm that switching adapters or contexts preserves correct state and that the implementation avoids a duplicate resident base. This is a design inference from the APIs.
5. **Does the export preserve behavior?** Compare source-framework and shipped-runtime predictions for identical tokens and examples, then evaluate semantic quality after quantization. Causal token representations still require a solution for later context where the trained task depends on it.

The large-logit observation is grounded in the graph and output allocator. It is a specific reason to measure the head path before claiming the head adds only its own weight size. [Output allocation, pinned source](https://github.com/ggml-org/llama.cpp/blob/8d60873dfb8619f2b5ed31adfbab07cccb40db5c/src/llama-context.cpp#L2615) · [Configuration used for the calculation](https://huggingface.co/Qwen/Qwen3.5-0.8B/blob/main/config.json)

### How the alternatives compare

| Runtime path | Supported reason to consider it | What needs resolution for DWI |
| --- | --- | --- |
| **llama.cpp native CPU helper** | Windows builds, GGUF generation, LoRA interfaces, native representation access and CPU cancellation. | Build the head path, check precise tensor support, avoid excessive output allocation, verify all lifecycle behavior. |
| **OpenVINO Runtime / GenAI** | Vendor support covers 6th–14th generation Intel Core and Windows 11. GenAI lists Qwen3.5 0.8B and language-part LoRA support. Generic Runtime exposes graph outputs and cancellation. | A custom extraction graph must expose or include the head. Confirm exact export, adapter modules, tokenizer, quantization, memory, and device performance. |
| **ONNX Runtime for a custom model graph** | Node bindings support Windows x64 CPU and sessions return named graph outputs and release resources. | Export the exact core and head with supported operators. The JavaScript API's documented terminate option applies to WASM, so native Node cancellation needs its own verified path or owned-process recovery. |
| **Existing Ollama integration** | Already supplies the DWI generation and mapping transport. | It remains the comparison baseline. DWI has no adapter or per-token-head interface in that client and currently relies on separately installed runtime/model assets. |

OpenVINO's published llama.cpp-backend validation includes Qwen3.5 0.8B, but that system is a Core Ultra 7 258V with 32 GB RAM under Ubuntu. Its pass does not establish performance or every adapter/head combination on this Latitude. GenAI pipelines and the llama.cpp OpenVINO backend are separate integration paths with their own format and execution restrictions. [OpenVINO hardware support](https://docs.openvino.ai/2026/about-openvino/release-notes-openvino/system-requirements.html) · [GenAI model and LoRA support](https://openvinotoolkit.github.io/openvino.genai/docs/supported-models/) · [Runtime outputs and cancellation](https://docs.openvino.ai/2026/api/c_cpp_api/classov_1_1_infer_request.html) · [Backend validation details](https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENVINO.md)

The ONNX path is relevant if the selected model can be exported, especially an encoder with an integrated head. Its Node package's availability alone cannot establish Qwen3.5 graph compatibility. [Node platform support](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [Graph outputs and release](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.html) · [JavaScript termination restriction](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html)

### Provisional conclusion and remaining evidence

The available evidence supports a fixed local core deployed through an extension-owned native worker on Windows CPU. llama.cpp is the first generative implementation candidate; a focused custom-head integration experiment can resolve its main open task-interface question. Account for that work when choosing between it and the alternatives, without making existing integration an automatic preference. OpenVINO is a supported comparison if an integrated graph yields a cleaner or faster head path. Both decisions can proceed to an implementation experiment without assuming an NPU or assigning Apple Silicon timings to the Latitude.

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — model support is a configuration-level property.** Mobile AI Factory reports 288 completed profiles out of 364 model/precision/engine/backend/phone configurations. Of 76 unsuccessful configurations, weight-size screening explains 35; the remainder include 20 MNN 16-bit GPU crashes, 10 swapping cases despite weights fitting RAM, eight GPU-driver gaps and three loading failures. The comparison uses llama.cpp and MNN on Android, and the preferred CPU/GPU path varies by model and phone. [Li et al., Mobile AI Factory v1 (2026), §3, PDF pp. 4–5](</Users/vi/Downloads/2611.13509v1.pdf#page=5>)

**Domain boundary.** The paper's profiling uses llama.cpp Q4_0 where OpenCL lacks Q4_K_M support, while its accuracy experiments use Q4_K_M; MNN quantization recipes also differ. These cost profiles are not measurements of every final export. Neither runtime's success here proves Windows custom-head execution, hidden-state access, cancellation or reliable unloading for DWI. [Li et al., Mobile AI Factory v1 (2026), §3 and §4.3.3, PDF pp. 4–5, 8](</Users/vi/Downloads/2611.13509v1.pdf#page=4>)

**DWI inference.** Verify the exact core, trained component, quantization recipe and backend together. Treat unsupported or failed configurations as such, without relying on family-level compatibility claims.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Implementation evidence — standard ModernBERT path.** At the inspected Optimum ONNX revision, ModernBERT is registered for feature extraction, fill-mask, text classification and token classification. ONNX Runtime's Node package lists Windows x64 CPU support. Together these provide a concrete export/runtime path to investigate for an encoder with task heads; they do not certify a custom DWI graph, adapter, cancellation mechanism or autoregressive decoder. [ModernBERT ONNX task registrations, pinned source](https://github.com/huggingface/optimum-onnx/blob/46533fb66570021f52a39d77112b703762fdaada/optimum/exporters/onnx/model_configs.py#L270) · [ONNX Runtime Node platform support](https://onnxruntime.ai/docs/get-started/with-javascript/node.html)

ModernBERT's encoder forward path constructs bidirectional full/local attention masks by default. Its masked-token head is distinct from the separately implemented causal decoder, which has causal masks, generation integration and a key/value cache. A UniLM-style port must enforce source/target visibility consistently across layers and prevent target leakage during training; adding a linear head does not perform that conversion. [ModernBERT attention and forward path, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L399) · [ModernBERT masked-token head, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L468) · [Causal decoder and cache path, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert_decoder/modeling_modernbert_decoder.py#L420)

**Proposed runtime work.** First verify the ordinary encoder plus edit/insertion outputs, using a source-framework reference. Then verify one resident core across the stages. If sequence generation is needed, explicitly validate the custom attention masks, position handling, stopping rule, cache and export. Standard ModernBERT export registration is not evidence that those additions already work.

The earlier generative-runtime shortlist remains scoped to its Qwen/LFM-style candidates. Do not assume their llama.cpp path automatically serves this ModernBERT design, or that general Intel/OpenVINO support proves this exact export.

## Evidence and next steps

**Next work.** Implement the selected ONNX Runtime CPU path for the ModernBERT prototype and exercise its graph, task interfaces and child-process lifecycle.

### Evidence awaits — proceed

- [Awaiting — Exercise the exact model, adapter, tokenizer and head in the required Linux test container, checking source/runtime equivalence, useful task accuracy, cancellation during prefill and generation, reuse after interruption, cold load, memory release and end-to-end time with VS Code active. Use documented Windows support and comparable implementations to inform the target-runtime choice now. Native Latitude/Windows measurements follow a satisfactory first release and device availability. Repository coverage remains 4/10; it measures existing repo evidence, not confidence in this runtime choice.]
- [Awaiting — Validate the complete artifact's task output, cancellation and cleanup in the required Linux test container, and inspect documented support for the chosen Windows CPU runtime. Native Latitude execution is deferred until after a satisfactory first release and device availability; Linux results do not validate Windows behavior.]
- [Awaiting — Training/export: produce and export the selected ModernBERT task components with exact tokenizer and weight-sharing semantics; compare outputs with the source framework.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q35-d1"></a>

#### Q35-D1 — Choose ONNX Runtime CPU for the ModernBERT path

**Decision.** Use a custom ModernBERT export on ONNX Runtime CPU in an extension-owned child process. Export the shared core with the task heads and stage-selective selected-position MLM output. Keep a PyTorch reference export first, then compare dynamic INT8. Retain llama.cpp as the runtime for causal-model comparisons rather than forcing the encoder design into it.

**Grounding.** Optimum registers ModernBERT encoder/MLM tasks and ORT supplies Windows/Linux CPU bindings. The custom task heads extend a concrete supported path. [ModernBERT ONNX registrations](https://github.com/huggingface/optimum-onnx/blob/46533fb66570021f52a39d77112b703762fdaada/optimum/exporters/onnx/model_configs.py#L270) · [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [ORT quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html)

[Follow-up — Implement the wrapper and verify stage outputs, tokenizer alignment and export behavior in the required container.]

<a id="q35-d2"></a>

#### Q35-D2 — Use process ownership for cancellation and unloading

**Decision.** Give each inference request a job ID and cancel queued work before it starts. For an in-flight native run that must stop, terminate the dedicated inference child, wait for its exit and create a new one only for subsequent work. Release the session on normal shutdown; reject stale results in the host independently. Keep inference in that direct child without a shell or detached grandchildren.

**Grounding.** The Node run-options API currently documents terminate as WebAssembly-only. Session release and OS child-process lifetime provide concrete control boundaries; sending an AbortSignal alone does not establish native compute termination. [ORT JavaScript run options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html) · [ORT session release](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.html#release) · [Node child-process lifecycle](https://nodejs.org/api/child_process.html#subprocesskillsignal) · [Revision and version guard](../../src/core/review-workflow.ts#L510)

[Follow-up — Exercise cancellation, exit detection, cold restart and cleanup in the container; later repeat on native Windows.]
