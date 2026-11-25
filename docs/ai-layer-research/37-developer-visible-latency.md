# 37. Where does the developer experience delay?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Screen latency using published evidence and measurements in the required Linux test container. Verify cold, repeated, and cancelled requests there before shipping. Native Latitude timings follow a satisfactory first release and device availability, under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

Measure time to the first *usable* result, completion time for slower requests, cancellation latency, and repeated-use behavior.

In the deferred device-validation stage, compare latency on the [reference machine](34-minimum-target-hardware.md) using the same VS Code workload across candidates.

## Repository answer

**Coverage** 3/10

The workflow records a 200 ms input pause, a 30-second deadline for asynchronous Harper work, and a 60-second Qwen transport deadline. The Qwen request is nonstreaming, so the interface waits for a complete result. Tests simulate interrupted requests. These timings are configuration and control behavior. [Workflow notes](../../REVIEW-WORKFLOW.md#L26) · [Workflow notes](../../REVIEW-WORKFLOW.md#L79) · [Qwen client](../../src/core/qwen-rewrite.ts#L17) · [Adapter tests](../../test/review-adapters.cjs#L81)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — throughput estimates have assumptions.** Mobile AI Factory profiles prefill and decode separately and estimates request latency from their throughputs and task-specific input/output lengths. Its deployment estimates assume the fixed prompt prefix can be cached. The underlying measurements use a warm-up, fixed sequence lengths, controlled temperature and otherwise idle phones; the limitations section does not claim sustained concurrent-workload performance. [Li et al., Mobile AI Factory v1 (2026), §§3, 4.2.1, 6 and Appendix C, PDF pp. 4, 6, 13, 17–19](</Users/vi/Downloads/2611.13509v1.pdf#page=6>)

**DWI inference.** Separate cold loading, input processing, task prediction, validation and first usable UI result. Source-anchored edits may reduce output tokens, but metadata and extra extraction passes can offset that gain. Use measured request distributions and include cancellation rather than transferring a tokens/second figure into a promised UX delay.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published execution patterns.** FELIX runs tagging followed by masked insertion; source-preserving editing can avoid generating every unchanged token. BERTSum encodes the source and conditions an autoregressive decoder on that representation. s2s-ft instead uses shared Transformer parameters for source encoding and sequential target generation. These are different computation patterns, so neither model count nor parameter count alone ranks their latency. [FELIX two-stage prediction and separate checkpoints, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/predict.py#L125) · [BERTSum abstractive model, pinned source](https://github.com/nlpyang/PreSumm/blob/70b810e0f06d179022958dd35c1a3385fe87f28c/src/models/model_builder.py#L178) · [s2s-ft, §§2–3 and Appendix A](https://arxiv.org/html/2110.13640v1)

**Proposed ModernBERT measurement.** In the shared editing candidate, the insertion pass sees changed text and runs the core again. Predicting slots together may reduce sequential decoding, but longer insertions, extra passes, logits and validation can offset that benefit. A smaller separate decoder may execute less work per output token than rerunning the whole core; only a matched implementation comparison can establish the net result.

Measure source tokenization, core/head time, patch construction, insertion/generation, validation and the first usable UI result. Keep cold load separate and include cancellations and longer/cross-sentence requests. The existing papers supply no i5-1335U/Windows/VS Code timing for this design.

## Evidence and next steps

**Next work.** Use model execution structure and available profiles to plan responsiveness; run early timing probes while quality work proceeds.

### Evidence awaits — proceed

- [Awaiting — Measure cold and warm time to a usable result, slower requests, repeated-use behavior, and actual cancellation latency in the required Linux test container. Native Latitude measurements are deferred until after a satisfactory first release and device availability.]
- [Awaiting — Training/export: use early timing probes to screen execution cost while training proceeds. Compare final candidates at the agreed held-out quality level so a faster but materially less useful result does not win on speed alone.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q37-d1"></a>

#### Q37-D1 — Optimize the actual request path

**Decision.** Use one source pass for extraction and edit planning, skip insertion when the plan contains no slots, and run a second pass only for changed masked input. Return KEEP immediately after a completed no-op plan; do not perform a pointless rewrite or unconditional verification loop. Cache the loaded model during an active review session rather than reloading per pass. A selective semantic re-analysis of completed wording is an additional pass, not a hidden part of the two-pass editing cost.

**Grounding.** The chosen decomposition makes the pass count explicit. Existing confirmation and source-retention states allow completion without generated prose. [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [Exact wording confirmation](../../src/core/review-workflow.ts#L675) · [Editing design](15-source-anchored-edits.md#conclusions-from-grounded-deduction)

[Follow-up — Time tokenization, each pass, validation and the first usable UI result; use later Latitude measurements to tune the same path.]

<a id="q37-d2"></a>

#### Q37-D2 — Bound wasted work rather than invent a speed promise

**Decision.** Serialize active model work per inference worker, replace obsolete queued requests and make cancellation invalidate results immediately. Use request-local state and cold restart after an interrupted native run. Defer deeper caching or accelerator work until profiles show which stage matters.

**Grounding.** Current job identity already prevents stale effects; process-owned cancellation supplies the missing compute boundary. Known pass and output costs justify this scheduling before a specific latency number exists. [Revision and version guard](../../src/core/review-workflow.ts#L510) · [ORT JavaScript run options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.RunOptions.html) · [Node child-process lifecycle](https://nodejs.org/api/child_process.html#subprocesskillsignal)

[Follow-up — Measure cancellation/restart cost and repeated interaction latency; retain the simpler path unless the profile supports added complexity.]
