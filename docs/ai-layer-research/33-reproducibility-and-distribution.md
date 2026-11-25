# 33. Can we reproduce and distribute the exact candidate?

Research group 5. Which core can we specialize, and how do we train it?

**Research phase** Before first release

Screen redistribution and export feasibility during candidate selection. Finish pinning and reproducing the release artifacts before shipping.

Verify the weights and tokenizer revision, training-data permissions, redistribution terms, export path, and the training resources our team would need.

## Repository answer

**Coverage** 3/10

The repo records its current local model tag and request settings and has an extension build and package command. The Linux test helper verifies the VSIX hash before installing it. That hash identifies the extension tested. The Ollama model is installed separately using a tag. [Qwen client](../../src/core/qwen-rewrite.ts#L28) · [Build commands](../../package.json#L110) · [Headless test helper](../../scripts/headless-vscode.sh#L162) · [Installation](../../README.md#L32)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — training infrastructure differs from deployment.** Mobile AI Factory's experiments use two NVIDIA L40S GPUs, one for training/evaluation and one for a local 35B teacher, plus an API orchestrator. Training restarts from the base for each intervention, and the selected adapter is merged and exported. Individual training configurations are run once; the paper uses approximately 0.015 as an observed run-to-run noise convention rather than presenting repeated independent runs for every configuration. [Li et al., Mobile AI Factory v1 (2026), §§4.3.2–4.4, 5.1–5.2, PDF pp. 7–9](</Users/vi/Downloads/2611.13509v1.pdf#page=8>)

**Domain boundary.** “Runs on a phone” describes the resulting inference artifact, not the resources needed to reproduce its training. These experiments also do not establish redistribution permission for DWI's selected weights, training data or teacher outputs.

**DWI inference.** Record the exact base/tokenizer revision, trainable modules, data provenance, seed, training resources, export recipe and artifact digest as one reproducible candidate. Include training/API costs separately from installed-device costs.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published implementation evidence.** The reference recipes are published research starting points, not a ready DWI training package. LaserTagger converts source/target pairs into edit tags and fine-tunes BERT. FELIX separately trains tagging and insertion checkpoints. s2s-ft provides GPU training examples and distinct attention/decoding code for BERT-like encoders. Porting these to ModernBERT changes architecture-specific assumptions and needs its own recorded recipe. [LaserTagger training instructions, pinned source](https://github.com/google-research/lasertagger/blob/0bfa546e755814b28163dad039ab6d9f53f82bb8/README.md#L1) · [FELIX data conversion and training instructions, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/README.md#L1) · [s2s-ft training recipes, pinned source](https://github.com/microsoft/unilm/blob/31c5b904ca1bf2afb4c234a6675c683a4e5fc7cd/s2s-ft/README.md#L1)

**Proposed DWI practice.** Use a GPU development machine for substantive adaptation and treat the Latitude as the deployment target. This is an engineering plan, not a finding that CPU training is impossible or a verified VRAM requirement. Record the exact core/tokenizer, source/target alignment rules, trainable modules, adapter/head configuration, seed, data split, code revisions and export recipe. Store which weights are shared versus copied; do not describe two separately merged exports as one resident base without measurement.

## Evidence and next steps

**Next work.** Pin the candidate and develop a reproducible training/export recipe; confirm asset-specific terms before distributing the selected package.

### Evidence awaits — proceed

- [Awaiting — Pin model weights, tokenizer, runtime and exports by revision or digest, and develop a reproducible recipe with resource estimates. Asset-specific distribution permission is handled in the narrow blocker below.]
- [Awaiting — Reproduce the selected DWI recipe and repeat consequential comparisons enough to distinguish useful improvements from observed variance.]
- [Awaiting — Training: reproduce a pinned ModernBERT recipe and record actual hardware, time and peak memory as runs become available. Recipe development can proceed before those measurements exist.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q33-d1"></a>

#### Q33-D1 — Make one reproducible artifact contract span platforms

**Decision.** Pin a release manifest covering core/tokenizer revision, merged adapter and head weights, graph/config digest, runtime build and supported input/output schema. Keep per-platform native runtime packages while preserving the same logical model and task contract. Use the Linux build now and the native Windows build in later validation.

**Grounding.** ORT provides CPU bindings for both Windows x64 and Linux, and VS Code supports platform-specific native packages. That supports a common artifact contract without waiting for the target device. [ORT Node platforms](https://onnxruntime.ai/docs/get-started/with-javascript/node.html) · [VS Code platform packages](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#platform-specific-extensions)

[Follow-up — Reproduce the export and compare packaged artifact digests and task output; the existing asset-distribution terms check remains scoped to distribution.]

### Evidence needed — blocker

- [Scope — Distributing the selected model/data assets in the release package. Confirm the exact artifacts' redistribution terms and any permissions needed for included data. General architecture analogies cannot establish those terms. Resolve this by checking the applicable terms or choosing assets with suitable documented permission. This is an asset-specific distribution dependency, not a finding that the proposed assets are prohibited; architecture, recipe development and work with permitted assets continue.]

