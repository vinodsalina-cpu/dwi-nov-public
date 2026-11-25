# 31. What training objective matches the product decision?

Research group 5. Which core can we specialize, and how do we train it?

**Research phase** Now

**Primary input** Research papers and training methods

Choose a training objective if the first skill needs a trained component.

Span labels, pairwise preferences, edit operations, and next-token prediction reward different behaviors. Which gives the cleanest learning signal?

## Repository answer

**Coverage** 2/10

The two current prompt contracts define different targets. Rewrite emits a complete request string. Mapping emits task labels, quotes, and unresolved points. These specify what the app consumes and provide a starting point for defining training targets. [Qwen client](../../src/core/qwen-rewrite.ts#L2) · [Intent mapper](../../src/core/prompt-mapping.ts#L9)

## Research answer — 22 November 2026

**For the first extraction experiment, supervised span and relationship labels give the most direct learning signal for the desired result.** They can identify which words express an action, target, prohibition, or condition and which spans belong together. This is a provisional experimental choice. DWI has not established which objective produces the best results on its requests or its target machine.

For the existing rewrite path, supervised examples of complete acceptable outputs provide a practical generative baseline. Source-anchored edit labels are a separate candidate when the intended product output is a set of edits. Preference pairs provide evidence for choosing among outputs and may support later preference training. Each objective answers a different part of the task.

## How the objectives compare

| Objective | Training example and learning signal | DWI use and open question |
| --- | --- | --- |
| **Span and relation supervision** | Mark source ranges with roles and label relations such as “this condition limits this action.” Train the model or head to predict the labels and links. A cross-entropy loss is one possible choice. | Directly measures extraction against annotated roles and links. Overlapping spans, references across sentences, absent conditions, and ambiguous targets need a suitable representation. |
| **Supervised output generation** | Provide the original request and an approved rewrite or structured frame. Next-token loss increases the probability of the target output, generally masking the input when using completion-only training. | Fits the current Qwen rewrite and JSON mapping interfaces. A single target may underrepresent multiple acceptable answers. Fluent or valid output does not prove the meaning survived. |
| **Edit operation supervision** | Label source spans with actions such as keep, delete, insert, or replace and the replacement text where needed. | Trains the model to propose localized edits that code can apply. Check whether the operation vocabulary represents cross-sentence changes and whether its edits preserve conditions. |
| **Pairwise preference** | For the same request, label one candidate better than another, including examples where the original is preferable. Train a ranker or a generative model with a preference objective. | Helps teach choices between alternatives. It depends on reliable comparisons and the candidates available. A ranking model and direct preference optimization are different implementations. |

Span extraction and relation extraction are established supervised tasks. The industry-requirements study evaluates sequence labeling for scope, condition, and demand. A relation-extraction model illustrates how supervised span and relationship losses can be combined. Those results are for their own data and labels. [Industry requirements](https://aclanthology.org/2023.ranlp-1.76/) · [Entity and relation extraction](https://aclanthology.org/2021.eacl-main.319/)

GECToR provides a working precedent for training edit labels and including error-free examples. Its grammatical correction task differs from preserving developer instructions. [GECToR paper](https://aclanthology.org/2020.bea-1.16/) · [Implementation](https://github.com/grammarly/gector)

Completion-only supervised fine-tuning can focus loss on the intended output. The training tool and model chat template must actually support the intended masking. [SFT trainer documentation](https://huggingface.co/docs/trl/main/sft_trainer)

Direct Preference Optimization trains from a preferred and rejected response using a reference policy. It is one possible generative preference method. Its published experiments do not establish that it improves DWI's constraint preservation or that it is the best use of the first dataset. [DPO paper](https://arxiv.org/abs/2305.18290)

## Example

For “Inspect the parser. Do not change it until I approve,” a span-and-relation example can mark “Do not change” as the prohibited action, “it” as its target, and “until I approve” as its condition, with a link to “parser” where the author confirms that reference.

A generation example could pair that request with an approved rewrite. An edit example could leave it unchanged if the author considers it clear. A preference example could prefer the original over a rewrite that changes “until I approve” to “after review.” These examples are proposed annotations and require author review.

## Comparison for DWI

1. Establish the fixed-prompt Qwen extraction and rewrite baselines on the same held-out requests.
2. For extraction, compare a trained span-and-relation head on the frozen core with the same head trained with a LoRA adapter. If the output contract remains generated JSON, compare supervised generation of the frame as a separate candidate.
3. For rewriting, compare supervised full-output generation with source-anchored edit training where the edit representation can express the task. Include clear requests whose correct outcome is unchanged.
4. Test a preference ranker or preference training only with a meaningful set of author-reviewed preferred and rejected candidates. Include the original among candidates where relevant.
5. Score exact span and relationship precision and recall, complete obligations recovered, lost or invented requirements, unnecessary changes, useful improvements, and reviewer disagreement. Report latency, peak memory, training data volume, and the exported Windows artifact's behavior.

Split by author or request family where possible, prevent near-duplicate leakage across splits, and reserve an untouched final set. Compare candidates on the same examples, base model where technically possible, and a disclosed training and inference budget. Distinguish a failure to find a required span from an error in attaching it to an action.

The existing Ollama client returns generated text and has no DWI head interface. A head-based choice therefore includes building the representation interface and exercising the exact core/head export in the required test environment. The missing interface is implementation work to account for when selecting the design; it is not evidence that the approach is unsuitable. [Current client](../../src/core/qwen-rewrite.ts#L17)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — training loss and selection metric are separate.** Mobile AI Factory trains LoRA with loss on answer tokens, selects trainer checkpoints with validation data, merges/quantizes each candidate and scores it using the task's evaluator. Its tasks use different measures, including span F1, argument match, exact match and grammatical-correction F0.5. The approach makes a deployable task score the selection criterion; it does not compare all these objectives against span heads, edit-label losses or pairwise preference training. [Li et al., Mobile AI Factory v1 (2026), §§4.3.3–4.4 and Table 3, PDF pp. 8–9](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

**DWI inference.** Answer-only supervision is a plausible objective for a generated obligation frame or anchored-edit object. Span/relationship labels remain a different experiment when using a head. In both cases, select on useful improvement and semantic preservation after export; token loss and valid output format cannot substitute for those measures.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published training evidence.** Encoder-based generation does not necessarily require repeating foundation pretraining. s2s-ft initializes from existing BERT-like checkpoints and fine-tunes with causal, masked or pseudo-masked target prediction under a sequence-to-sequence attention mask. Its training updates the model rather than proving that a frozen encoder plus output projection is enough. BERTSum trains a new decoder alongside an adapted pretrained encoder. [s2s-ft, §§2–3 and Appendix A](https://arxiv.org/html/2110.13640v1) · [s2s-ft optimizer parameter groups, pinned source](https://github.com/microsoft/unilm/blob/31c5b904ca1bf2afb4c234a6675c683a4e5fc7cd/s2s-ft/run_seq2seq.py#L49) · [Text Summarization with Pretrained Encoders](https://aclanthology.org/D19-1387/)

**Proposed ModernBERT objectives.**

| Operation | Supervision proposed for DWI |
| --- | --- |
| Preserve/delete source material | Edit labels derived from reviewed source/target alignments, including correct unchanged outcomes. |
| Decide insertion positions and lengths | Labels for where slots belong and how many tokenizer tokens are needed; quantify cases outside the representation's coverage. |
| Produce inserted wording | Masked-token loss on the intended inserted tokens in the constructed context. Evaluate coherence across multiple slots. |
| Identify obligations and relationships | Source-span and relation labels; retain these evaluations during rewrite training. |
| Generate a whole rewrite through a shared core | Source-conditioned target-token prediction with a verified sequence-to-sequence attention mask and stopping convention. |

These combine mechanisms from separate precedents into a proposed shared ModernBERT experiment. FELIX provides preprocessing and training for tag/pointer labels and masked insertion, but its two encoders are trained as separate models. The grounded decision below selects mixed-task training with one shared adapter and per-task normalized losses. Training outcomes will refine their relative weighting and reveal whether additional task separation is useful. [FELIX data conversion and training instructions, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/README.md#L1) · [FELIX separate insertion/tagging model constructors, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/felix_models.py#L96)

Keep permission, negation, conditions, exact literals, ambiguity and unnecessary-edit cases in the evaluation. A low token loss or accurate insertion length does not establish preservation of the complete request. Compare head-only adaptation, adapters plus heads and a fuller fine-tuning control with disclosed data and compute budgets; the papers do not select the winner for DWI.

## Evidence and next steps

**Next work.** Implement the objective matching the selected output representation and begin task training; compare alternatives where they could change the decision.

### Evidence awaits — proceed

- [Awaiting — No objective comparison or training run has been performed on DWI data. The earlier shared-container status check returned an XPC connection error when listing containers. No Latitude devices are available; native measurements are deferred until after a satisfactory first release and device availability. The repository coverage score remains 2/10 because the material above is external research and a proposed experiment. Proceed with objective, data and implementation work; recheck the test environment when ready to run.]
- [Awaiting — Training: build the paired/annotated data and execute the objective comparison, with independent evaluation of rewrite improvement and retained obligation extraction. No sample count, GPU time or quality threshold is established by this design.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q31-d1"></a>

#### Q31-D1 — Train direct targets for each output

**Decision.** Use supervised span-role loss, directed relation loss, KEEP/DELETE tagging loss, insertion-length loss and masked-token cross-entropy at insertion positions. Normalize losses by their active supervised elements so long insertions do not automatically dominate. Preserve unchanged and unresolved examples as distinct outcomes. Optimize useful edits and obligation retention in model selection.

**Grounding.** The architecture exposes these outputs directly, and the inspected MLM already supports token-label training. A whole-request next-token objective is needed only for the autoregressive comparison. [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485) · [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9)

[Follow-up — Run the recipe, inspect per-task learning and adjust loss balance where measured gradients or task outcomes warrant it.]

<a id="q31-d2"></a>

#### Q31-D2 — Adapt a shared core with mixed task training

**Decision.** Use PyTorch/Transformers plus PEFT as the development recipe. Freeze base weights, train the shared attention adapter and task heads, and mix extraction, tagging and insertion batches so the same adapter serves all stages. Train insertion initially on target-aligned masked contexts, then include predicted edit contexts to reduce the training/inference mismatch. Keep a head-only control and fuller fine-tuning as diagnostic comparisons, not prerequisites to beginning.

**Grounding.** Adapter training can change representations without retraining all base weights; FELIX's decomposition supplies separate labels for editing stages. Sharing the adapter requires explicitly maintaining both tasks during training. [PEFT LoRA configuration and merging](https://huggingface.co/docs/peft/main/package_reference/lora) · [FELIX separate model constructors](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/felix_models.py#L96)

[Follow-up — Check extraction regressions, wrong-slot sensitivity and useful edit coverage; separate adapters only if shared training produces consequential interference.]

<a id="q31-d3"></a>

#### Q31-D3 — Keep training off the deployment path

**Decision.** Produce the task-trained release artifact in the development workflow; installed DWI performs inference rather than mandatory user-side training. Export and task-score that artifact during development, then run the same evaluation on native Latitude hardware after the satisfactory first release.

**Grounding.** The user requires robust out-of-box task components, and the inference platform path is separate from the training recipe. This separates training-resource decisions from the unavailable target laptop. [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [Hardware reasoning and schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing)

[Follow-up — Record actual training resources when runs occur and retain identical evaluation cases across source framework, export and later device runs.]
