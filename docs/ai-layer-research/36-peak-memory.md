# 36. What determines peak memory with VS Code open?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Screen memory feasibility using published evidence, explicit calculations and measurements in the required Linux test container. Verify the complete installed extension there before shipping. Native Latitude measurements follow a satisfactory first release and device availability, under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

Measure cold load, long-input processing, generation, and repeated requests. Separate weights, working buffers, context cache, and any second model copy.

For the deferred device-validation stage, measure peak memory on the [16 GB reference machine](34-minimum-target-hardware.md) with Windows and desktop VS Code running. Record the baseline before starting DWI inference.

## Repository answer

**Coverage** 2/10

The Linux helper enforces a 3 GiB cgroup ceiling and reports memory events. The Qwen client requests a 4,096-token context and `keep_alive: 0`, two settings relevant to the footprint. The repo gives no installed Qwen peak-memory measurement for the Latitude. [Headless test helper](../../scripts/headless-vscode.sh#L55) · [Headless test helper](../../scripts/headless-vscode.sh#L99) · [Qwen client](../../src/core/qwen-rewrite.ts#L28)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — weight size underestimates some runtime footprints.** On the Galaxy S23, Mobile AI Factory reports that llama.cpp's GPU backend holds a median 2.8× the model's file size and up to 8.1× for the smallest model. The explanation includes GPU weight/KV/work buffers plus a CPU weight copy. Ten tested configurations swap even though their weights fit RAM. These are measurements of particular phone/backend combinations, not a universal overhead multiplier. [Li et al., Mobile AI Factory v1 (2026), §3, PDF p. 5](</Users/vi/Downloads/2611.13509v1.pdf#page=5>)

**DWI inference.** Separate file size from measured peak process/device memory. Inspect duplicate weight copies, context/state and working buffers on the actual runtime, with VS Code and Windows present. Do not multiply the Latitude's artifact size by 2.8 or 8.1 and call the result a measured or guaranteed budget.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Calculated weight payload — not measured process memory.** Using the model card's rounded 149M parameter count:

| Storage precision | Arithmetic | Approximate decimal payload |
| --- | --- | ---: |
| FP32 | 149M × 4 bytes | 596 MB |
| FP16 | 149M × 2 bytes | 298 MB |
| Idealized INT8 | 149M × 1 byte | 149 MB |

The INT8 row assumes one byte per parameter and excludes scales, unquantized tensors and format metadata; it is not a verified artifact size. None of the rows includes runtime libraries, activations, temporary buffers, heads/decoder modules, caches or duplicate sessions. FP16 storage is not a CPU speed guarantee. [ModernBERT-base model card](https://huggingface.co/answerdotai/ModernBERT-base)

**Implementation boundary.** ModernBERT's masked-token output weights are tied to its input embedding matrix. Preserve and verify that relationship rather than budgeting an unnecessary second vocabulary matrix. Its inspected inference head normally projects all returned token states to vocabulary logits; a memory-efficient insertion path that projects only selected positions would need its own implementation/export validation. [ModernBERT masked-token head, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L468)

**Proposed DWI measurement.** Measure the complete process, including the second tagging/insertion pass and any duplicate model allocations. Sharing a checkpoint filename does not prove that two runtime sessions share resident weights.

## Evidence and next steps

**Next work.** Budget weights and expected working tensors, instrument the complete process, and refine the estimate from the required test environment.

### Evidence awaits — proceed

- [Awaiting — Measure DWI cold load, long input, generation and repeated-use peaks in the required Linux test container. Repeat on the Latitude only after a satisfactory first release and device availability. Keep the existing container ceiling and memory-pressure monitoring; this paper alone does not justify raising limits or adding speculative mitigations.]
- [Awaiting — Training/export: produce the candidate and verify actual tensor precision, tied weights and selected head outputs.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q36-d1"></a>

#### Q36-D1 — Eliminate all-token vocabulary output

**Decision.** Gather insertion positions before the MLM projection and skip that branch for extraction-only or no-insertion passes. With vocabulary 50,368, a 4,096-position FP32 logits tensor is 787 MiB; 32 selected positions need about 6.15 MiB. The 4,096 × 768 hidden-state tensor is 12 MiB. These dimensions make selected-position projection a design priority, not a speculative resource cap; 32 positions is an illustration, not a product limit.

**Grounding.** The config supplies vocabulary/hidden widths and the source normally projects all returned states unless its label-dependent sparse training path applies. [ModernBERT configuration](https://huggingface.co/answerdotai/ModernBERT-base/blob/main/config.json) · [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485)

[Follow-up — Verify gather-before-projection in the exported graph and measure whole-process peaks, including attention and allocator buffers.]

<a id="q36-d2"></a>

#### Q36-D2 — Keep one core allocation and measure compression separately

**Decision.** Preserve tied embedding/vocabulary weights and reuse one model session across source and insertion passes. Do not create two complete merged model sessions to simulate two heads. Use FP32 for the source-equivalence reference and test INT8 for deployment; report weights, activations, temporary buffers and retained sessions separately.

**Grounding.** Weight tying is explicit in the source. Shared parameters reduce duplication only if the exported graph and runtime allocation preserve them, which the one-session design makes an implementation objective. [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485) · [ORT quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html)

[Follow-up — Inspect initializer duplication and loading peaks. Keep the existing container ceiling and watcher; native Windows peaks follow the agreed schedule.]
