# 22. LoRA or another weight adapter

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** Now

**Primary input** Research papers and training methods

Evaluate a weight adapter if a recurring baseline failure calls for learned specialization.

Which recurring failure improves when the core’s internal representations can change? How much improvement remains after export?

## Repository answer

**Coverage** 0/10

## Research answer — 22 November 2026

**LoRA is a credible way to specialize the fixed core for DWI. Which failure it improves, and the improvement that survives export, remain DWI measurement questions.** LoRA keeps pretrained weights fixed during training and learns small low-rank updates to selected matrices. At inference, those updates influence the core's computations. A head can read the resulting representations, while a generative task can use the adapted core to produce text. [Original LoRA paper](https://arxiv.org/abs/2106.09685)

Google documents task-specific LoRA adapters on a shared Gemini Nano base for on-device text and image features, including rewriting and proofreading. This is a relevant product precedent for a shared base with task-specific specialization. Google does not report DWI's accuracy or latency. [Google ML Kit guide](https://developers.google.com/ml-kit/genai/prompt/android)

The 2026 Just Pass Twice paper combines a frozen Qwen3 4B or 8B backbone, trained LoRA adapters, projection layers, and token classifiers for named entity recognition. This is a concrete precedent for using an adapter and heads together. Its entity benchmarks and larger models do not answer how well DWI's Qwen3.5 0.8B detects obligations. [Just Pass Twice paper](https://aclanthology.org/2026.acl-long.526.pdf)

## What to train and compare

Use question 14's original-request examples to identify an observed failure, such as attaching an approval condition to the wrong action. Prepare labeled examples with correct spans and links, plus contrast pairs and no-constraint controls. Keep an independently reviewed, author- or request-family-held-out set. A second training target can cover rewrite preservation if that is the error being investigated.

For extraction, compare the same core and data across a frozen-core head and a LoRA-adapted core with a head. Keep a fixed-prompt structured extraction baseline alongside them. For rewriting, compare the base model with the task adapter under the same generation and evaluation conditions. Record the exact base revision, targeted modules, rank, training examples, tokenizer, and runtime. Check retained general behavior and unchanged-input cases as well as the targeted failure.

Measure per-role and complete obligation recall, false findings, missed or changed constraints, review burden, artifact size, peak memory, and cold and warm latency. Report results on the trained artifact and on the actual exported and quantized runtime artifact. QLoRA trains adapters through a frozen 4-bit base, but that training method does not guarantee identical behavior in a different inference format. [QLoRA](https://arxiv.org/abs/2305.14314)

## Integration implications

- The current extension invokes the Ollama model tag `qwen3.5:0.8b` and supplies no DWI LoRA artifact. The task-specific prompt and transport wrapper are application code, not trained LoRA weights. [Qwen client](../../src/core/qwen-rewrite.ts#L1)
- llama.cpp documents loading GGUF LoRA adapters and converting adapters from a supported Hugging Face format. Exact model architecture, adapter target modules, converter version, and deployed backend still need an end-to-end test. A reported Qwen3.5 conversion issue is now closed, so check the chosen version rather than treating the old report as a current universal failure. [llama.cpp LoRA guide](https://github.com/ggml-org/llama.cpp/blob/master/tools/completion/README.md) · [Qwen3.5 conversion issue](https://github.com/ggml-org/llama.cpp/issues/21125)
- An adapter's storage size does not determine total inference memory or latency. Measure it with the fixed base, tokenizer, context, and any head loaded in the required Linux test container. Repeat on the Latitude after a satisfactory first release and device availability under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Separately loading an adapter and merging it into a deployment artifact are implementation options whose quality and cost need measurement.
- LoRA may improve a targeted task and can also change other behavior. One study found lower forgetting than full fine-tuning in its evaluated settings, alongside lower task learning. DWI needs its own regression set. [LoRA Learns Less and Forgets Less](https://arxiv.org/abs/2405.09673)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — task specialization through LoRA.** Mobile AI Factory trains LoRA adapters on 4-bit base weights, uses answer-token-only loss, then merges and exports the model for scoring in its deployment format. On the final unseen BC5CDR biomedical extraction test, the selected Qwen3.5-0.8B configuration scores span F1 0.828 versus 0.000 for its untrained baseline under that task's output/scoring setup. This is evidence that task training can substantially change a small model's measured behavior; the zero does not mean the base model has no language knowledge. [Li et al., Mobile AI Factory v1 (2026), §§4.3.3–4.4, Table 3 and Appendix A/Table 5, PDF pp. 8–9, 16](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

**Domain boundary.** These author-reported experiments train off-device and merge the adapter. They do not establish separately hot-swappable adapters, a custom head on a frozen Qwen core, mild on-device learning, or preservation of developer obligations. Some evaluated tasks select 4B models. There is no DWI-specific head-versus-LoRA comparison.

**DWI inference.** Keep the untrained/frozen baseline, first supervised adapter and exported adapter result separately measurable. Attribute improvements to the complete training/export recipe unless an ablation isolates their cause.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published implementation evidence.** The s2s-ft training script puts the model's named parameters into its optimizer, including the backbone; its reported encoder-to-generator results are not head-only results. BERTSum's released configuration also enables BERT fine-tuning alongside its new decoder. These precedents show that existing encoder knowledge can be adapted for generation, without establishing that a frozen ModernBERT plus a small new head will suffice. [s2s-ft optimizer parameter groups, pinned source](https://github.com/microsoft/unilm/blob/31c5b904ca1bf2afb4c234a6675c683a4e5fc7cd/s2s-ft/run_seq2seq.py#L49) · [BERTSum fine-tuning and decoder defaults, pinned source](https://github.com/nlpyang/PreSumm/blob/70b810e0f06d179022958dd35c1a3385fe87f28c/src/train.py#L52) · [Text Summarization with Pretrained Encoders](https://aclanthology.org/D19-1387/)

**Proposed ModernBERT experiment.** For [question 15's shared editing design](15-source-anchored-edits.md), compare a frozen-core head baseline with adapters plus the edit/insertion heads. Use fuller fine-tuning as a control where needed to distinguish an inadequate adaptation method from an inadequate task representation. Retain extraction and obligation-relation evaluation while training rewriting, because shared representations may change.

A shared adapter trained for both tagging and insertion, and separate task adapters on one base, are alternative designs. Neither is demonstrated by FELIX's separate full encoders. Separate adapters also require a verified switch/load path; merging each adapter into a different exported core could duplicate the very weights we intend to share. [FELIX separate insertion/tagging model constructors, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/felix_models.py#L96) · [FELIX two-stage prediction and separate checkpoints, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/predict.py#L125)

## Evidence and next steps

**Next work.** Prepare a focused adapter/head experiment from known task distinctions and plausible weaknesses, then use live failures to refine the training set.

### Evidence awaits — proceed

- [Awaiting — No DWI LoRA or head has been trained, exported, or evaluated in this work. The shared Linux test instance status returned an XPC connection error when listing containers on 22 November 2026. The repository coverage score remains 0/10 because this section adds external research. Continue recipe and data preparation; recheck the test environment when execution is ready.]
- [Awaiting — Train a DWI task component on consequential distinctions and observed failures, then score the final export to refine the chosen rank, core and adapter configuration.]
- [Awaiting — Training: establish whether head-only, shared-adapter or separate-adapter training meets DWI quality without degrading extraction. The grounded decision below starts with rank-8 attention targets; the comparison will refine that recipe.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q22-d1"></a>

#### Q22-D1 — Start with one shared LoRA adapter and trained task heads

**Decision.** Use one DWI adapter across extraction, edit tagging and masked insertion, with separate output heads. A rank-8 attention adapter is a concrete initial recipe: target the actual fused Wqkv and attention Wo modules, not names copied from a different architecture. With 22 layers and width 768, this adds 22 × 8 × ((768 + 2304) + (768 + 768)) = 811,008 adapter parameters, before task heads. Keep rank adjustable through the recipe. Freeze the tied embedding/vocabulary matrix in this first adapter recipe; train the MLM transform/bias with the task heads.

**Grounding.** The inspected ModernBERT projections are ordinary linear layers; PEFT supports explicit target modules and uses rank 8 as a default starting value. The parameter calculation makes its adaptation cost concrete without claiming an optimal rank. [ModernBERT attention projections](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L234) · [ModernBERT configuration](https://huggingface.co/answerdotai/ModernBERT-base/blob/main/config.json) · [PEFT LoRA configuration and merging](https://huggingface.co/docs/peft/main/package_reference/lora)

[Follow-up — Train against extraction and editing together; widen rank/targets or separate task adapters if observed task interference or underfitting warrants it.]

<a id="q22-d2"></a>

#### Q22-D2 — Merge the first task adapter for the fixed deployment artifact

**Decision.** Retain base, adapter and head checkpoints in the training recipe, but export a merged shared core for the first installed skill. This removes a runtime hot-swapping dependency while preserving the ability to retrain task components. Keep only one merged core resident per inference worker; future task-specific switching can be introduced when needed.

**Grounding.** PEFT exposes adapter merging, while the current ORT JavaScript active-adapter option is documented for the WebAssembly backend. A fixed first skill does not need dynamic adapter selection to benefit from adapter training. [PEFT LoRA configuration and merging](https://huggingface.co/docs/peft/main/package_reference/lora) · [ORT JavaScript run options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html)

[Follow-up — Check merged/exported task behavior during implementation; perform native Latitude residency and switching follow-up later.]
