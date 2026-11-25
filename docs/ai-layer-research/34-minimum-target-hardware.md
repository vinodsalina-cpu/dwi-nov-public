# 34. What is the actual minimum target machine?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Now

**Primary input** Published hardware evidence and runtime feasibility; native Latitude checks deferred

Establish the supported OS, processor, available memory, and expected VS Code workload. The project’s 3 GiB Linux container is an existing test constraint. Native-device performance is a separate measurement.

## Assumed reference machine

- Dell Latitude 3450 (2025)
- Intel Core i5-1335U, 13th generation
- 16 GB RAM and a 512 GB SSD
- Windows 11 Pro with desktop VS Code

Use this configuration as the design target for the first DWI release. Native Windows memory and performance measurements belong to the deferred device-validation stage below.

## Hardware availability and release sequencing

**User-confirmed constraint — 22 November 2026. We do not have Latitude devices. Native Latitude testing cannot begin until a satisfactory first release is complete and a device becomes available. Latitude measurements are deferred follow-up work, not a prerequisite for completing the first release.**

Until then, use cited reports from comparable hardware and explicit calculations for provisional target feasibility, and conduct all project tests in the required local `codex-vscode-linux` container. Label estimates and container measurements separately; neither establishes native Latitude performance or minimum supported hardware. Keep the existing 3 GiB container ceiling and monitoring.

**Grounded assumptions are acceptable for design and first-release decisions.** Use relevant measurements, comparable implementations and transparent calculations to judge likely target fit. Confidence may be strong for execution feasibility and less precise for latency; weigh that difference against the benefit and cost of proceeding. Apply [question 10's decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence), without treating unavailable Latitude measurements as a veto or repeating caveats that do not change a decision.

This sequencing applies to Latitude validation throughout the research questions. Their research-phase labels still govern the other design, training and validation work; deferring Latitude tests does not defer that work.

## Repository answer

**Coverage** 7/10

The recorded target for the first prototype is a Dell Latitude 3450 (2025), Core i5-1335U, 16 GB RAM, 512 GB SSD, and Windows 11 Pro with desktop VS Code. That is the design assumption. The extension declares VS Code `^1.109.0`, and the Linux test harness enforces a distinct 3 GiB ceiling. [VS Code requirement](../../package.json#L8) · [Headless test helper](../../scripts/headless-vscode.sh#L99)

## Research answer — 22 November 2026

**The selected Latitude is a credible reference target for local inference with a small quantized core and task components. Proceed with CPU execution as the baseline.** This conclusion combines vendor specifications, a nearby laptop measurement, model artifact sizes, and explicit calculations. It establishes feasibility for architecture work. The actual application footprint, speed, and accuracy remain to be measured.

### Hardware facts relevant to the decision

Intel specifies 10 cores, including 2 performance and 8 efficiency cores, 12 threads, 15 W base power, and AVX2 for the i5-1335U. Dell supports DDR5-5200 in this processor configuration and lists both 1 × 16 GB and 2 × 8 GB configurations. The supplied listing establishes 16 GB total, so the module layout is still unknown. [Intel processor specifications](https://www.intel.com/content/www/us/en/products/sku/232153/intel-core-i51335u-processor-12m-cache-up-to-4-60-ghz/specifications.html) · [Dell memory specifications](https://www.dell.com/support/manuals/en-us/latitude-14-3450-laptop/lati_3450_om/memory?guid=guid-e9d2ea83-38a4-431d-803c-96d63c1dbc34&lang=en-us)

CPU kernels with AVX2 are an applicable execution path. RAM channels, power mode, cooling, and competing applications can change sustained performance. Benchmark evidence from a higher-power desktop or a newer Core Ultra system can establish particular capabilities, but it cannot determine this laptop's speed. Use the existing 4,096-token DWI configuration as the initial comparison point. [Current inference options](../../src/core/qwen-rewrite.ts#L28)

### Measured reports and how far they transfer

| Primary report | Observed result | Conclusion for DWI |
| --- | --- | --- |
| HP Pavilion, i5-1235U, 16 GB DDR4, Windows 11, CPU-only llama.cpp | The raw March 2026 Llama 3.2 3B record reports Q4_K_M decode at 8.55 tokens/s and prefill at 22.19 tokens/s, using six threads. | An adjacent U-series laptop demonstrably executes a larger quantized model. This supports CPU feasibility. It provides no direct Qwen3.5 or DWI latency estimate. |
| i5-9400F desktop, 16 GB DDR4, Windows 11, Ollama | A first-person report lists Qwen3.5 0.8B Q8 at 24.2 generated tokens/s, prompt processing at 99 tokens/s, and a 17-second load. It also measured 2B and 4B variants. | The current model family has a reported CPU execution path on a 16 GB Windows machine. Different power and cooling prevent assigning those speeds to the Latitude. |

The laptop study's short reference runs and model differences limit transfer. Its separate Qwen2.5 file uses different metadata and 12 threads, so it is not used here as an exact i5-1235U performance result. The desktop report lacks repeated-trial distributions and raw full logs. These are useful feasibility reports with narrower evidence than a replicated DWI benchmark. [Laptop raw record, pinned revision](https://github.com/KrisDcosta/edge-llm-bench/blob/2d1f24baddd384be921b070eab37661adea860ea/results/x86_tps_results.json) · [Study methods and limitations](https://huggingface.co/datasets/krisdcosta/edge-llm-bench/blob/4f88237b4324797daaa1f6ad67880a59794f689f/README.md) · [Desktop tester's report](https://9blog.in/local-llm-normal-pc/)

At the desktop report's decode rate, 128 output tokens alone take about 5.3 seconds. That arithmetic excludes prompt processing and load. Consequently, a several-second operation is plausible, while an immediate response has no support from these measurements. More compact extraction outputs or a head can reduce generation work, but input processing still has a cost.

### Break memory feasibility into observable components

The 0.8B checkpoint is the existing candidate used for this estimate. Selecting the release model remains question 28.

| Component | Evidence or calculation | What it establishes |
| --- | --- | --- |
| Text-model weights | Published converter artifacts are approximately 0.53 GB for Q4_K_M, 0.81 GB for Q8_0, and 1.52 GB for F16. | The artifact itself occupies a modest part of 16 GB. Loaded copies, transformed weights, and working memory add to it. |
| Full-attention KV cache | The official configuration has six full-attention layers, two KV heads, and head dimension 256. For one sequence, 4,096 cached positions, and F16 K and V, the tensor calculation is 6 × 2 × 2 × 256 × 4,096 × 2 bytes = 48 MiB. | This is one cache component under stated assumptions. Linear-attention state, padding, slots, and backend allocations are additional. |
| Final hidden representations | 4,096 tokens × hidden width 1,024 × 4 bytes = 16 MiB in FP32. | Retaining this particular tensor is modest. Exposing all intermediate layers or vocabulary logits can be much more expensive. |
| Illustrative linear head | A 1,024-to-10 classifier with bias contains 10,250 values, about 40 KiB in FP32. | A simple head can have little weight overhead. Ten labels and a linear classifier are illustrative choices. A relation or span system can cost more. |

These calculations are derived estimates, not process measurements. The checkpoint also has linear-attention layers, which must be accounted for by the actual backend. Quantized artifacts differ by converter, included components, and precision choices. [Converter artifact list](https://huggingface.co/mradermacher/Qwen3.5-0.8B-GGUF/tree/main) · [Official model configuration](https://huggingface.co/Qwen/Qwen3.5-0.8B/blob/main/config.json)

The principal unresolved memory quantities are runtime scratch space, transient loading or conversion copies, adapter tensors, and the real Windows/VS Code working set. There is no basis here for a new fixed DWI RAM allowance or a guarantee of pressure-free operation. A practical first candidate can use one loaded core with its selected task component and measure the full process. The existing 3 GiB test-container ceiling remains a distinct test constraint.

### Decisions supported now

- Keep this Latitude configuration as the reference for the first prototype.
- Use the CPU path to establish functional feasibility. Compare integrated-GPU acceleration only after its driver and exact model path are verified.
- Compare small-core precision variants on quality and end-to-end time. Both Q4 and Q8 artifacts are small enough to enter that comparison without choosing solely from file size.
- Plan for short task outputs and explicit cold-start behavior. Long prose or repeated inference passes multiply waiting time.

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — hardware measurements have a narrow transfer boundary.** Mobile AI Factory profiles four Android phones with different processors and memory sizes. Its protocol uses a 256-token prompt and 256-token output, four CPU threads, one warm-up and three measured runs, with temperature controls and otherwise idle devices. On the same Qwen3-0.6B workload, GPU prefill is reported 5.4× faster than CPU on OnePlus 15 but 7.4× slower on OnePlus 8 Pro. A nominal accelerator or newer specification does not determine the winning execution path. [Li et al., Mobile AI Factory v1 (2026), §3, Figure 3, PDF pp. 4–5](</Users/vi/Downloads/2611.13509v1.pdf#page=4>)

**DWI inference and boundary.** Keep the i5-1335U/16 GB/Windows 11 Latitude as the stated target and CPU execution as the comparison baseline. These ARM/Android numbers cannot be converted into an x86 Windows latency estimate or a memory budget. They strengthen the case for measuring an exact artifact/backend under an active VS Code workload, including cold load and sustained use.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Source-backed feasibility, not device validation.** ModernBERT-base has 149M parameters. Its raw weight payload is approximately 596 MB at FP32, before runtime state and task components; the detailed arithmetic is in [question 36](36-peak-memory.md). This is a reason to investigate CPU deployment on the specified Latitude, not evidence that the complete rewriting system fits a particular working-memory allowance or responds quickly. [ModernBERT-base model card](https://huggingface.co/answerdotai/ModernBERT-base)

**Proposed hardware plan.** Keep the i5-1335U, 16 GB RAM, Windows 11 and active VS Code workload as the target. Begin with a CPU path. Substantive training belongs to a separately measured development setup; the installed application ships the trained task components and does not require the user to perform that training.

## Evidence and next steps

**Next work.** Use the stated Latitude configuration as a design assumption and source-backed feasibility target while development proceeds without that device.

### Evidence awaits — proceed

- [Awaiting — Training: build the trained/exported candidate and use its behavior to refine hardware and task-fit assumptions; weight arithmetic already supports starting the implementation.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q34-d1"></a>

#### Q34-D1 — Adopt a CPU-first memory plan

**Decision.** Target the i5-1335U/16 GB configuration with a compact CPU core, using the ModernBERT FP32 graph as a development reference and dynamic INT8 as the first deployment compression candidate. Keep one resident core per inference worker, selected-position vocabulary output and input-length-aware allocation. Use measured container behavior to refine the plan; retain the 3 GiB test ceiling.

**Grounding.** Rounded base weights are about 596 MB at FP32, while the cited adjacent CPU evidence supports small-model execution. ORT recommends dynamic quantization as a starting route for transformers. [ModernBERT model card](https://huggingface.co/answerdotai/ModernBERT-base) · [ORT quantization guidance](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction)

[Follow-up — Measure full-process overhead as implementation proceeds, and later measure Windows/VS Code available memory on the Latitude.]

<a id="q34-d2"></a>

#### Q34-D2 — Avoid topology-dependent defaults

**Decision.** Choose a CPU runtime that works without an NPU or a particular RAM-channel layout. Start with runtime-default thread scheduling and use the actual workload to guide changes; do not assume all 12 logical threads or the integrated GPU are optimal.

**Grounding.** The hardware section identifies heterogeneous cores and unknown RAM module layout, while documented CPU support avoids making those unknowns an installation dependency. [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [Hardware reasoning and schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing)

[Follow-up — Later compare sustained behavior on battery/mains and the actual module layout; adjust scheduling from observed results.]

<a id="q34-d3"></a>

#### Q34-D3 — Transfer mechanisms and bounds from other devices

**Decision.** Use mobile and adjacent-laptop results to identify relevant mechanisms—duplicate weights, scratch space, prompt processing, output length and backend sensitivity. Combine those with DWI tensor arithmetic for planning, rather than assigning an Android speed or memory multiplier to Windows.

**Grounding.** The cited hardware reports vary by backend and workload. Their useful transferable result is which costs matter; DWI's own graph supplies the dimensions for estimating those costs. [ModernBERT configuration](https://huggingface.co/answerdotai/ModernBERT-base/blob/main/config.json) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction)

[Follow-up — Replace the estimates with matching implementation measurements as available; native Latitude numbers stay after the first release.]

<a id="q34-d4"></a>

#### Q34-D4 — Schedule the native run as confirmation and refinement

**Decision.** Keep a later device matrix covering cold load, short/long admitted requests, no-op, insertion, cancellation and repeated sessions. Native results may change precision, scheduling or model choice in a subsequent iteration; lack of those numbers does not delay completing the first candidate.

**Grounding.** The selected core and CPU runtime have a credible implementation path, and the user has explicitly deferred Latitude access. [ModernBERT model card](https://huggingface.co/answerdotai/ModernBERT-base) · [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [Hardware reasoning and schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing)

[Follow-up — Run that matrix once a satisfactory first release and a Latitude device are available.]
