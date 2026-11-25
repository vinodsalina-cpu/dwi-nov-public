# DWI AI layer: decisions from 48 grounded deductions

22 November 2026

**Architecture selected for the first prototype.** The 48 deduction items have concrete decisions in their 32 question documents. The original deduction pass established the design; implementation checkpoints follow below. Repository coverage scores still describe implemented evidence. Later-phase questions retain their schedule.

**Implementation checkpoint — step 1, 22 November 2026.** The [shared source, obligation and edit contract](ai-layer-contract.md) now has immutable snapshots, source-bound evidence, explicit outcomes, exact atomic application and seven worked examples. All 18 foundation contract tests and the existing review regression suite passed in the required Linux container.

**Integration checkpoint — 22 November 2026.** The current Qwen service and review workflow now use that contract for source-bound requests, validated operations, retained obligation evidence and exact edit/provenance handoff. Completed wording goes through Harper/Markov again and requires explicit confirmation; human revisions are checked before a separate approval. The sidebar provides confirmation and keep-source controls. All 27 contract/integration tests, the review regressions and two actual Extension Host tests passed in the Linux container (installed VS Code 1.147.0; the pinned 1.109.0 download timed out). This checkpoint established the service boundary used by the ModernBERT prototype below.

**ModernBERT prototype checkpoint — 22 November 2026.** The [executable prototype](../prototypes/modernbert/README.md) implements one shared rank-8 adapter, source-unit extraction/relation heads, modality and clarification heads, KEEP/DELETE and insertion lengths, and a second pass through the same encoder for selected-slot MLM prediction. It includes 24 annotated examples and an owned, offline PyTorch worker that emits the exact shared contract. Fifteen Python tests, five TypeScript/worker tests and the existing review suite pass in the Linux container. The actual pinned ModernBERT-base also aligns all examples and completes an adapter/head training step; the tokenizer's whitespace-consuming mask behavior is covered by a regression test. ONNX/quantized deployment and broader task training/evaluation remain subsequent work; the Python prototype does not change the selected deployment direction or automatically replace the current application backend.

## The architecture to build

| Area | Selected direction | Decision detail |
| --- | --- | --- |
| Core | ModernBERT-base 149M as the first shared extraction/editing prototype | [Q28](ai-layer-research/28-smallest-credible-checkpoint.md#conclusions-from-grounded-deduction) |
| Task components | Source-span roles, directed relations, edit tags and insertion lengths; existing MLM head for inserted wording | [Q2](ai-layer-research/02-request-obligations.md#conclusions-from-grounded-deduction), [Q14](ai-layer-research/14-identify-important-spans.md#conclusions-from-grounded-deduction), [Q20](ai-layer-research/20-span-or-token-head.md#conclusions-from-grounded-deduction) |
| Rewriting | Host-owned source boundaries; KEEP/DELETE and insertion planning, then masked insertion through the same adapted core | [Q15](ai-layer-research/15-source-anchored-edits.md#conclusions-from-grounded-deduction), [Q24](ai-layer-research/24-constrained-decoding-or-source-copying.md#conclusions-from-grounded-deduction) |
| Adaptation | One shared LoRA adapter plus trained task heads; start with rank-8 attention projections and merge for the first fixed deployment | [Q22](ai-layer-research/22-lora-or-weight-adapter.md#conclusions-from-grounded-deduction), [Q31](ai-layer-research/31-training-objective.md#conclusions-from-grounded-deduction) |
| Runtime | Custom ONNX graph on ONNX Runtime CPU in an owned inference child process | [Q35](ai-layer-research/35-runtime-capabilities.md#conclusions-from-grounded-deduction) |
| Memory and responsiveness | One core session per worker; selected-position vocabulary projection; skip unnecessary passes | [Q26](ai-layer-research/26-shared-computation.md#conclusions-from-grounded-deduction), [Q36](ai-layer-research/36-peak-memory.md#conclusions-from-grounded-deduction), [Q37](ai-layer-research/37-developer-visible-latency.md#conclusions-from-grounded-deduction) |
| Delivery | Platform runtime inside the extension; mandatory automatic provisioning of fixed, digest-bound model assets | [Q40](ai-layer-research/40-fixed-model-provisioning.md#conclusions-from-grounded-deduction) |
| Lifecycle | Lazy worker per extension host; explicit cancellation/exit; disk assets persist | [Q41](ai-layer-research/41-loaded-model-ownership.md#conclusions-from-grounded-deduction) |
| Review | Deterministic source checks, semantic comparison when useful, and exact-result human confirmation | [Q17](ai-layer-research/17-compare-original-and-proposal.md#conclusions-from-grounded-deduction), [Q42](ai-layer-research/42-deterministic-checks.md#conclusions-from-grounded-deduction), [Q44](ai-layer-research/44-order-of-interaction.md#conclusions-from-grounded-deduction), [Q47](ai-layer-research/47-when-to-end-revision.md#conclusions-from-grounded-deduction) |
| Later extension | Typed skill payloads; mild preference/ranking personalization before considering local core updates | [Q49](ai-layer-research/49-lightweight-personalization.md#conclusions-from-grounded-deduction), [Q50](ai-layer-research/50-personalization-invariants.md#conclusions-from-grounded-deduction), [Q51](ai-layer-research/51-interface-for-a-second-skill.md#conclusions-from-grounded-deduction) |

The choice is driven by the first skill: understanding obligations and making restrained edits. A bidirectional encoder with a vocabulary head supplies both useful representations and insertion predictions. FELIX demonstrates the tagging/insertion decomposition; its released two-encoder implementation is an analogue for our shared-core integration. Qwen remains a behavior reference and the small LFM candidates remain causal-generation comparisons. If the editing representation misses important useful changes, expand it or choose the better complete system rather than accepting an ineffective no-op model. [ModernBERT](https://huggingface.co/answerdotai/ModernBERT-base) · [FELIX](https://aclanthology.org/2020.findings-emnlp.111/) · [Q28](ai-layer-research/28-smallest-credible-checkpoint.md#conclusions-from-grounded-deduction)

## First editing path

```mermaid
flowchart TD
    S["Exact source snapshot and revision"] --> E["Pass 1: shared core plus role, relation and edit heads"]
    E --> K["No edit needed: retain exact source"]
    E --> P["Host constructs retained source and insertion slots"]
    P --> M["Pass 2 when needed: same core plus selected-position MLM output"]
    M --> A["Host assembles source-anchored edits"]
    E -->|"Delete-only or other no-insertion plan"| A
    A --> V["Source checks and applicable text detectors"]
    V --> C["Optional completed-proposal semantic analysis"]
    V --> U["Human review and exact-result confirmation"]
    C --> U
    U -->|"Correction or clarification"| S
```

This is an initial editing path, not a mandatory ordering of human judgment, deterministic checks and inference for every case. A missing decision may need clarification first; a straightforward typo may use the current detector flow without neural rewriting. Optional semantic analysis of the *completed* proposal is another pass: masked-input states cannot stand in for the resulting wording's states. [Q17](ai-layer-research/17-compare-original-and-proposal.md#conclusions-from-grounded-deduction) · [Q44](ai-layer-research/44-order-of-interaction.md#conclusions-from-grounded-deduction)

The host owns revisions, boundary IDs, original UTF-16 spans, literal-copy references and atomic edit application. Model token positions are mapped to these boundaries; the model does not count JavaScript string offsets. Untouched text is copied from the original, including indentation and newlines. Generated fragments need context-aware token decoding and boundary checks. Repeated identical strings remain distinct source occurrences. [Q15](ai-layer-research/15-source-anchored-edits.md#conclusions-from-grounded-deduction) · [Q42](ai-layer-research/42-deterministic-checks.md#conclusions-from-grounded-deduction)

Multiword generation belongs to the explicit rewrite proposal. It does not expand the current single-word correction input or bypass Harper/Markov rechecking. Intentional KEEP, missing context, unsupported coverage/length and failed execution remain different outcomes. [Q4](ai-layer-research/04-when-to-keep-original.md#conclusions-from-grounded-deduction) · [Q46](ai-layer-research/46-when-to-abstain.md#conclusions-from-grounded-deduction) · [Q47](ai-layer-research/47-when-to-end-revision.md#conclusions-from-grounded-deduction)

## Training and export choices

Use the pretrained core rather than repeating foundation pretraining. Train roles/relations, edit tags, insertion lengths and inserted-token prediction on paired, annotated DWI requests. Mix task batches so a single adapter continues to serve extraction and insertion. Begin insertion training with target-aligned masks and introduce predicted edit contexts to address wrong plans encountered at inference. No instruction-tuning or reinforcement-learning stage is required merely to start this supervised task recipe. [Q30](ai-layer-research/30-missing-training-examples.md#conclusions-from-grounded-deduction) · [Q31](ai-layer-research/31-training-objective.md#conclusions-from-grounded-deduction)

The initial rank-8 adapter targets ModernBERT's attention `Wqkv` and attention `Wo` layers. At 22 layers and hidden width 768, its calculated parameter count is 811,008, before task heads. This is a manageable starting recipe, not a claim that rank 8 is optimal. Keep the tied embedding/vocabulary matrix frozen initially, train the MLM transform/bias and new task heads, and retain the recipe's ability to widen adaptation if needed. [Q22](ai-layer-research/22-lora-or-weight-adapter.md#conclusions-from-grounded-deduction)

Keep the adapter separately for training/reproduction, then merge it for the first installed task and export the shared core plus heads. This avoids requiring dynamic adapter support in the Node runtime. The graph must gather insertion positions *before* the vocabulary projection and have a path that skips it when no insertion output is needed. Merely fetching fewer outputs after computing full logits does not provide that saving. [Q22](ai-layer-research/22-lora-or-weight-adapter.md#conclusions-from-grounded-deduction) · [Q26](ai-layer-research/26-shared-computation.md#conclusions-from-grounded-deduction) · [Q35](ai-layer-research/35-runtime-capabilities.md#conclusions-from-grounded-deduction)

Use an FP32 reference export and dynamic INT8 as the first CPU compression candidate. Compare semantic outcomes after merging and quantization during implementation. Other mechanisms remain possible through the skill capability interface; the selected adapter recipe is a starting implementation, not a permanent restriction. [ORT quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html) · [Q51](ai-layer-research/51-interface-for-a-second-skill.md#conclusions-from-grounded-deduction)

## Hardware conclusions we can use now

The 16 GB i5-1335U Latitude remains the design target; there are no Latitude devices available until after a satisfactory first release. CPU execution avoids depending on an NPU, integrated-GPU backend or unknown RAM-channel layout. Existing comparable-device reports support feasibility, and graph arithmetic guides implementation now. [Q34](ai-layer-research/34-minimum-target-hardware.md#conclusions-from-grounded-deduction)

At 50,368 vocabulary entries, 4,096 FP32 token-logit rows occupy **787 MiB**. Selecting 32 insertion positions instead gives about **6.15 MiB** of logits; the corresponding 4,096 × 768 hidden-state tensor is **12 MiB**. The 32-position example is not an insertion limit. Rounded FP32 base weights are about 596 MB. These quantities identify concrete optimization targets without promising total process memory or a token rate. [Q36](ai-layer-research/36-peak-memory.md#conclusions-from-grounded-deduction)

Use the required Linux container, its existing **3 GiB ceiling**, and its watcher for project tests. Leave runtime thread scheduling at its starting defaults until profiles support a change. Select an admitted request-length budget from implementation behavior, account for inserted slots in the second pass, and never silently drop late clauses. Native Latitude validation follows the established release schedule. [Q34](ai-layer-research/34-minimum-target-hardware.md#conclusions-from-grounded-deduction) · [Q39](ai-layer-research/39-over-budget-requests.md#conclusions-from-grounded-deduction)

## Runtime and installation behavior

Each extension host owns a lazy inference child with one session. Keep it warm through an active review session; close it when the session ends or the extension deactivates. Separate windows are isolated and may hold separate copies; immutable assets can be shared on disk. Measure aggregate concurrent-window cost before adding a cross-window broker. [Q41](ai-layer-research/41-loaded-model-ownership.md#conclusions-from-grounded-deduction)

Use host-owned job IDs and stale-result rejection regardless of backend behavior. The current ORT Node API does not expose the documented `terminate` run option, so an in-flight cancellation can terminate the dedicated child, observe its exit and cold-start only when subsequent work is requested. Normal cleanup releases the session. The child should own inference directly, without shell-launched grandchildren. [ORT run options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html) · [Q35](ai-layer-research/35-runtime-capabilities.md#conclusions-from-grounded-deduction)

A versioned manifest ties runtime, tokenizer, merged model, heads, schema and digests together. The platform VSIX carries native runtime dependencies; required model assets are provisioned automatically with staging, digest verification and atomic promotion. Interrupted setup can retry, and completed setup supports offline inference. A later external provider may disable local compute without deleting the model. Hosting and final package size are implementation details of this selected delivery contract. [Q33](ai-layer-research/33-reproducibility-and-distribution.md#conclusions-from-grounded-deduction) · [Q40](ai-layer-research/40-fixed-model-provisioning.md#conclusions-from-grounded-deduction)

## What remains empirical

Training still supplies the task capability; follow-up comparisons establish useful coverage, obligation retention, review burden, export differences and actual runtime cost. These are work to perform while building the selected candidate. They do not reopen every architecture decision by default. A concrete mismatch—poor edit coverage, harmful multi-task interference, excess allocations or an unsupported export—provides a specific reason to adjust that part of the design.

Native Latitude measurements stay after the first release. Confirming actual asset terms remains a narrowly scoped distribution dependency. Additional shared-computation optimizations, the optional decision/ranking head and mild personalization retain their later research phases. [Q21](ai-layer-research/21-classification-or-ranking-head.md#conclusions-from-grounded-deduction) · [Q26](ai-layer-research/26-shared-computation.md#conclusions-from-grounded-deduction) · [Q33](ai-layer-research/33-reproducibility-and-distribution.md#conclusions-from-grounded-deduction) · [Q49](ai-layer-research/49-lightweight-personalization.md#conclusions-from-grounded-deduction)

## Traceability for all 48 deductions

Each entry links to its decision, grounding and remaining follow-up. An item is answered at the architecture level without claiming its training or benchmark has already run.

| Item | Architecture conclusion |
| --- | --- |
| [Q02-D1](ai-layer-research/02-request-obligations.md#q02-d1) | Represent obligations as source-bound spans and typed relations |
| [Q03-D1](ai-layer-research/03-acceptable-wording-variation.md#q03-d1) | Define equivalence by obligations, with exact literal identity |
| [Q04-D1](ai-layer-research/04-when-to-keep-original.md#q04-d1) | Make unchanged a first-class successful result |
| [Q08-D1](ai-layer-research/08-minimal-pairs.md#q08-d1) | Use obligation-sensitive contrast tests |
| [Q14-D1](ai-layer-research/14-identify-important-spans.md#q14-d1) | Extract linked obligations from the original request |
| [Q15-D1](ai-layer-research/15-source-anchored-edits.md#q15-d1) | Build a shared-core tag-and-insert rewrite prototype |
| [Q15-D2](ai-layer-research/15-source-anchored-edits.md#q15-d2) | Proceed with CPU deployment without a Latitude benchmark |
| [Q17-D1](ai-layer-research/17-compare-original-and-proposal.md#q17-d1) | Compare source obligations with proposal obligations |
| [Q20-D1](ai-layer-research/20-span-or-token-head.md#q20-d1) | Use role heads plus a span-relation head |
| [Q21-D1](ai-layer-research/21-classification-or-ranking-head.md#q21-d1) | Reserve a small decision head for later |
| [Q22-D1](ai-layer-research/22-lora-or-weight-adapter.md#q22-d1) | Start with one shared LoRA adapter and trained task heads |
| [Q22-D2](ai-layer-research/22-lora-or-weight-adapter.md#q22-d2) | Merge the first task adapter for the fixed deployment artifact |
| [Q24-D1](ai-layer-research/24-constrained-decoding-or-source-copying.md#q24-d1) | Enforce source mechanics in code |
| [Q24-D2](ai-layer-research/24-constrained-decoding-or-source-copying.md#q24-d2) | Separate mechanical checks from meaning review |
| [Q26-D1](ai-layer-research/26-shared-computation.md#q26-d1) | Share weights and same-input states, not changed-input states |
| [Q26-D2](ai-layer-research/26-shared-computation.md#q26-d2) | Key reuse by all representation dependencies |
| [Q28-D1](ai-layer-research/28-smallest-credible-checkpoint.md#q28-d1) | Choose ModernBERT-base as the first shared-core prototype |
| [Q28-D2](ai-layer-research/28-smallest-credible-checkpoint.md#q28-d2) | Select the smallest useful complete system, not the fewest parameters |
| [Q28-D3](ai-layer-research/28-smallest-credible-checkpoint.md#q28-d3) | Use the same comparison contract on later hardware |
| [Q30-D1](ai-layer-research/30-missing-training-examples.md#q30-d1) | Seed training from consequential distinctions |
| [Q31-D1](ai-layer-research/31-training-objective.md#q31-d1) | Train direct targets for each output |
| [Q31-D2](ai-layer-research/31-training-objective.md#q31-d2) | Adapt a shared core with mixed task training |
| [Q31-D3](ai-layer-research/31-training-objective.md#q31-d3) | Keep training off the deployment path |
| [Q32-D1](ai-layer-research/32-training-data-learning-curve.md#q32-d1) | Keep learning-curve size separate from deployment size |
| [Q33-D1](ai-layer-research/33-reproducibility-and-distribution.md#q33-d1) | Make one reproducible artifact contract span platforms |
| [Q34-D1](ai-layer-research/34-minimum-target-hardware.md#q34-d1) | Adopt a CPU-first memory plan |
| [Q34-D2](ai-layer-research/34-minimum-target-hardware.md#q34-d2) | Avoid topology-dependent defaults |
| [Q34-D3](ai-layer-research/34-minimum-target-hardware.md#q34-d3) | Transfer mechanisms and bounds from other devices |
| [Q34-D4](ai-layer-research/34-minimum-target-hardware.md#q34-d4) | Schedule the native run as confirmation and refinement |
| [Q35-D1](ai-layer-research/35-runtime-capabilities.md#q35-d1) | Choose ONNX Runtime CPU for the ModernBERT path |
| [Q35-D2](ai-layer-research/35-runtime-capabilities.md#q35-d2) | Use process ownership for cancellation and unloading |
| [Q36-D1](ai-layer-research/36-peak-memory.md#q36-d1) | Eliminate all-token vocabulary output |
| [Q36-D2](ai-layer-research/36-peak-memory.md#q36-d2) | Keep one core allocation and measure compression separately |
| [Q37-D1](ai-layer-research/37-developer-visible-latency.md#q37-d1) | Optimize the actual request path |
| [Q37-D2](ai-layer-research/37-developer-visible-latency.md#q37-d2) | Bound wasted work rather than invent a speed promise |
| [Q39-D1](ai-layer-research/39-over-budget-requests.md#q39-d1) | Admit complete requests and explicit insertion capacity |
| [Q40-D1](ai-layer-research/40-fixed-model-provisioning.md#q40-d1) | Provision one fixed application asset set |
| [Q41-D1](ai-layer-research/41-loaded-model-ownership.md#q41-d1) | Own one lazy inference process per extension host |
| [Q42-D1](ai-layer-research/42-deterministic-checks.md#q42-d1) | Validate complete edit sets against immutable source |
| [Q42-D2](ai-layer-research/42-deterministic-checks.md#q42-d2) | Give validators narrow explicit contracts |
| [Q43-D1](ai-layer-research/43-semantic-judgment.md#q43-d1) | Preserve direction, modality and unresolved references |
| [Q44-D1](ai-layer-research/44-order-of-interaction.md#q44-d1) | Route interaction by the kind of decision |
| [Q46-D1](ai-layer-research/46-when-to-abstain.md#q46-d1) | Use explicit outcomes before calibrated thresholds |
| [Q47-D1](ai-layer-research/47-when-to-end-revision.md#q47-d1) | Invalidate by dependencies and preserve explicit completion |
| [Q49-D1](ai-layer-research/49-lightweight-personalization.md#q49-d1) | Start later personalization outside the core |
| [Q50-D1](ai-layer-research/50-personalization-invariants.md#q50-d1) | Keep task obligations outside personalization control |
| [Q51-D1](ai-layer-research/51-interface-for-a-second-skill.md#q51-d1) | Use a typed, revision-bound skill envelope |
| [Q51-D2](ai-layer-research/51-interface-for-a-second-skill.md#q51-d2) | Check the second skill with a ranked-location payload |

