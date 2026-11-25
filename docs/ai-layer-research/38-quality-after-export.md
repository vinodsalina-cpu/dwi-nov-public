# 38. How much quality is lost in the final export?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Screen using a runnable export during candidate selection. Complete the paired export-quality evaluation on the release artifact in the required Linux test container before shipping. The native Latitude rerun is deferred until after a satisfactory first release and device availability, under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing).

Run the held-out requests before and after quantization, adapter merging, or backend conversion. Check the rare meaning-changing errors separately.

## Repository answer

**Coverage** 0/10

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — equal bit width does not mean equal quality.** Table 1 of Mobile AI Factory scores the same tuned SmolLM2-360M weights on CLINC150 under three 4-bit recipes: macro-F1 0.767 with llama.cpp Q4_K_M, 0.659 with MNN's default recipe and 0.747 with MNN HQQ-32. This is a concrete export/quantization sensitivity result, not a general claim that one engine is always more accurate. [Li et al., Mobile AI Factory v1 (2026), §3, Table 1, PDF p. 5](</Users/vi/Downloads/2611.13509v1.pdf#page=5>)

The paper also checks one selected checkpoint per task on OnePlus 15 CPU/GPU against its server scores; the largest reported difference is 0.016 on spam. That verification covers those checkpoints and that device, not every profiled phone, quantization, custom head or Windows backend. [Li et al., Mobile AI Factory v1 (2026), §5.3, Table 4, PDF p. 12](</Users/vi/Downloads/2611.13509v1.pdf#page=12>)

**DWI inference.** Compare the same held-out requests before and after adapter merging, quantization and backend conversion. Preserve the exact recipe and score rare obligation changes separately from aggregate quality.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Implementation evidence and boundary.** ModernBERT's standard ONNX registrations cover feature extraction, fill-mask and classification. They establish an exporter entry point, not numerical equivalence or semantic quality for DWI's shared editing architecture. Custom heads, selected-position logits, task adapters, changed attention masks and caches extend the graph beyond that observation. [ModernBERT ONNX task registrations, pinned source](https://github.com/huggingface/optimum-onnx/blob/46533fb66570021f52a39d77112b703762fdaada/optimum/exporters/onnx/model_configs.py#L270) · [ModernBERT masked-token head, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L468)

**Proposed paired verification.** Compare source-framework and exported outputs on identical tokenized inputs for each stage, then compare complete rewrites and retained obligation extraction. Include multiword insertions, repeated literals, ambiguous references, late prohibitions and unchanged cases. Preserve the association between the original revision and final applied edits. When quantizing or merging adapters, measure semantic regressions separately from malformed outputs and invalid patch coordinates.

## Evidence and next steps

**Next work.** Build the export path and paired evaluation together; investigate observed differences rather than waiting for advance proof of equivalence.

### Evidence awaits — proceed

- [Awaiting — No checked-in before-and-after comparison for a specific quantization, merged adapter, or backend export was found. Score the same held-out requests before and after conversion and report rare meaning-changing errors separately.]
- [Awaiting — Establish a paired quality result for the selected export as part of implementation. Artifact format and successful loading support proceeding with the integration; the paired comparison then identifies any semantic regressions.]
- [Awaiting — Training/export: obtain a trained ModernBERT candidate and run paired tests before and after conversion, adapter merging and quantization. No export-equivalence result exists for this proposal.]
- [Awaiting — Latitude tests after a satisfactory first release, when hardware is available: rerun the held-out task evaluation through the installed Windows CPU artifact, including stage switching and cancellation/reuse. Source-framework results alone do not validate the exported artifact; pre-release paired export tests remain required in the Linux test container, while this native Latitude rerun is deferred.]

