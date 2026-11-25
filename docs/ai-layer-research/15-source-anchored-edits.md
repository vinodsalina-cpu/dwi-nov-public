# 15. Can a model predict a small edit that code applies to the source?

Research group 3. What form should the neural work take?

**Research phase** Now

**Primary input** Runnable reference implementations

Measure which useful rewrites fit that representation and which require changes across sentences.

## Repository answer

**Coverage** 5/10

The text-review stage already applies offset-based edits. It turns localized candidates or user replacements into changes and copies unchanged source around them. It rechecks projected wording with Markov. The neural rewrite path receives the resulting text and returns a whole string. [Text review](../../src/core/text-review.ts#L99) · [Text review](../../src/core/text-review.ts#L139) · [Host workflow](../../src/core/review-workflow.ts#L297) · [Host workflow](../../src/core/review-workflow.ts#L488)

## Research answer — 22 November 2026

**Yes. Predicting edits and applying them with code is an established approach. Use source-anchored edits as the first alternative to DWI's whole-request generation.** The selected first prototype is the shared-core tagging/insertion design in the [grounded decisions below](#conclusions-from-grounded-deduction); published implementations support starting it while DWI-specific training supplies the task behavior.

The useful guarantee is precise: after validation, text outside the selected edit ranges comes directly from the original snapshot. A small edit can still change an obligation, so the representation needs the meaning checks discussed in [question 24](24-constrained-decoding-or-source-copying.md).

### What the implementations establish

| Reference | Mechanism inspected | What DWI can use |
| --- | --- | --- |
| **LaserTagger** | Predicts keep/delete tags with insertable phrases from a learned inventory; its realizer applies those decisions. Its converter checks whether a target can be expressed with that inventory. | Separate prediction from application, and measure representable edits before training. A fixed phrase inventory can limit useful rewrites. |
| **GECToR** | A pretrained encoder predicts token edit labels. Application code converts labels into edits, with bounded iterative correction. | A task head can propose localized corrections without regenerating all text. Its grammatical-error task does not establish preservation of developer intent. |
| **FELIX** | A tagging/pointer model selects and orders source tokens; a masked-language model fills missing material. The source includes preprocessing, training and prediction instructions. | Copying, reordering and generation can be separate learned operations. Flexible editing can require more components than one small classifier. |

These are authors' implementations and published evaluations, not models executed during this research. Their speed comparisons use their own tasks and systems. [LaserTagger paper](https://aclanthology.org/D19-1510/) · [GECToR paper](https://aclanthology.org/2020.bea-1.16/) · [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/)

The code matters here. LaserTagger's `tagging.py` joins tokens with spaces and can change capitalization between realized sources. DWI's literals, indentation and newlines require copying exact source slices. GECToR's `get_token_action`, `postprocess_batch` and bounded `handle_batch` loop are useful reference points for prediction/application separation. FELIX's pointing converter provides a way to study reordering coverage. [LaserTagger realizer, pinned source](https://github.com/google-research/lasertagger/blob/0bfa546e755814b28163dad039ab6d9f53f82bb8/tagging.py#L113) · [GECToR application, pinned source](https://github.com/grammarly/gector/blob/3d41d2841512d2690cffce1b5ac6795fe9a0a5dd/gector/gec_model.py#L127) · [FELIX conversion, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/pointing_converter.py#L64)

### Proposed DWI contract

1. **Own the source snapshot in application code.** Retain the exact text, revision and request/job identity. Associate the model result with that snapshot; the model need not calculate a hash or decide whether an old revision is current. Existing job and revision guards provide part of this foundation. [Workflow guards](../../src/core/review-workflow.ts#L488)
2. **Give source boundaries stable IDs.** For the first experiment, code supplies a table of permitted token/word and punctuation boundaries mapped to UTF-16 offsets. The model selects start/end IDs and replacement content. This avoids asking it to count characters. Repeated wording has different IDs at different positions. Measure the table's context overhead and whether its boundaries exclude useful edits.
3. **Represent replace, delete and insert explicitly.** A replacement has a nonempty source range; deletion has empty replacement content; insertion uses one boundary for both ends. An empty edit list means unchanged. Give uncertainty a separate result that requests review, so an inability to decide is not scored as a successful no-op.
4. **Validate the complete proposal before applying anything.** Resolve IDs only against the retained snapshot. Check range order, permitted boundaries, bounds, overlap and conflicting insertions. Preserve UTF-16 alignment across tokenizers; include surrogate pairs, combining characters, CRLF and repeated quotes in validation. Resolve any ordering ambiguity or reject the proposal.
5. **Construct the result from original coordinates.** Sort validated edits and copy untouched source between them, applying each replacement against the same original snapshot. DWI's `projectText` already follows the copying pattern, but it assumes suitable ordered inputs; it is not a complete validator for untrusted model edits. [Current projector](../../src/core/text-review.ts#L139)
6. **Review the resulting wording.** Newly generated text remains subject to applicable spelling, anomaly and meaning checks, including effects on neighbouring words. A neural edit must not implicitly inherit an earlier human approval. The current text-review loop illustrates rechecking projected changes; this extension to neural edits remains proposed. [Projection checks](../../src/core/review-workflow.ts#L297)

Where a replacement must include a filename, identifier or code literal, a source-copy reference can let code insert the exact original occurrence. Selecting the correct occurrence and preserving its relationship to an action still require assessment. The edit contract can support a generated patch now and a trained edit head later; it does not require choosing that head before comparing representations.

### Where small edits help, and where they become insufficient

| Situation | Expected representation behaviour |
| --- | --- |
| A localized typo or redundant phrase | One edit can preserve the surrounding request exactly. Harper may already handle the typo, so measure the neural layer's additional value. |
| Several independent improvements | Multiple non-overlapping edits can be applied atomically to one snapshot. |
| A clear request | An empty edit list is a valid useful outcome. |
| Reordering clauses or resolving a reference across sentences | Replacement ranges can express the result, but may become large or obscure dependencies. Compare with a pointer/copy representation only if this occurs often enough to matter. |
| A missing decision or ambiguous intention | Source copying cannot supply the missing fact. Preserve the request and surface the uncertainty for the user. |

An unrestricted replacement of the entire document can express any rewrite. That makes representation coverage trivial and removes the benefit of small edits. Report changed-source fraction, edit size and cross-sentence coverage separately; do not silently count whole-document replacements as successful localized editing. Set any maximum edit scope from observed examples and product decisions rather than inventing a word-count restriction here.

### Evaluation to refine the editing design

First, convert author-approved source/target pairs into candidate edits and inspect their alignments, especially repeated phrases and moved clauses. Measure how many useful changes fit the intended local scope. Then compare the same fixed model generating whole text and generating anchored edits; only after that comparison, test a trained edit head or adapter using the objective in [question 31](31-training-objective.md).

Report useful improvements, unnecessary edits, omitted or invented obligations, literal changes, invalid or stale patches, unchanged outcomes and unresolved cases. Include end-to-end latency and generated-token count: patch metadata can outweigh savings on very short requests. Any repeated repair loop needs a stopping condition and a return to user review when it cannot progress.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published implementations and inspected code.** Encoder-based rewriting is established, but “generation head” describes several different constructions. None of the implementations below is a tested ModernBERT/DWI port.

| Reference | What the implementation does | Training and domain boundary |
| --- | --- | --- |
| BERTSum / PreSumm | Uses a pretrained BERT encoder and a newly initialized Transformer decoder; the released defaults use six decoder layers. | Supervised abstractive summarization, with encoder and decoder fine-tuning. This is a substantial generation module, not evidence that a tiny head on a frozen ModernBERT is sufficient. [Text Summarization with Pretrained Encoders](https://aclanthology.org/D19-1387/) · [BERTSum abstractive model, pinned source](https://github.com/nlpyang/PreSumm/blob/70b810e0f06d179022958dd35c1a3385fe87f28c/src/models/model_builder.py#L178) · [BERTSum fine-tuning and decoder defaults, pinned source](https://github.com/nlpyang/PreSumm/blob/70b810e0f06d179022958dd35c1a3385fe87f28c/src/train.py#L52) |
| UniLM / s2s-ft | Uses one Transformer parameter set for source encoding and target generation. Source tokens have bidirectional source context; target tokens see the source and preceding target context. | Supervised sequence-to-sequence fine-tuning of BERT-like encoders for summarization and question generation. A ModernBERT port must preserve the required attention, decoding and training behavior. [s2s-ft, §§2–3 and Appendix A](https://arxiv.org/html/2110.13640v1) · [s2s-ft sequence-to-sequence masks, pinned source](https://github.com/microsoft/unilm/blob/31c5b904ca1bf2afb4c234a6675c683a4e5fc7cd/s2s-ft/s2s_ft/modeling.py#L680) |
| LaserTagger | Predicts keep/delete/insertion tags; its autoregressive variant has a one-layer decoder by default. | The output vocabulary is edit tags and a learned phrase inventory. This supports bounded editing, not unrestricted generation from that small decoder. [LaserTagger decoder configuration, pinned source](https://github.com/google-research/lasertagger/blob/0bfa546e755814b28163dad039ab6d9f53f82bb8/run_lasertagger_utils.py#L31) · [LaserTagger edit-tag prediction, pinned source](https://github.com/google-research/lasertagger/blob/0bfa546e755814b28163dad039ab6d9f53f82bb8/run_lasertagger_utils.py#L99) |
| FELIX | First selects/reorders source tokens and creates insertion slots, then predicts missing wording with a masked-language model. | The released implementation builds separate tagging and insertion encoders and loads separate checkpoints. It does not demonstrate one shared ModernBERT core. [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [FELIX separate insertion/tagging model constructors, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/felix_models.py#L96) · [FELIX two-stage prediction and separate checkpoints, pinned source](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/predict.py#L125) |

**Proposed ModernBERT design.** Investigate the following as an editing alternative to whole-request generation:

```text
Original revision
  -> ModernBERT + obligation/edit heads
  -> host constructs exact retained source slices and insertion slots
  -> same ModernBERT weights + masked-token head on the changed input
  -> proposed wording
  -> applicable deterministic and semantic checks, then human review
```

ModernBERT already has a masked-token head whose vocabulary weights are tied to its input embedding matrix. That supplies a useful starting point for insertion prediction. It does not decide edit locations, insertion length or whether an edit preserves intent. A task head/adapter must learn the missing operations. [ModernBERT masked-token head, pinned source](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L468)

Sharing the encoder between tagging and insertion is our proposed departure from FELIX. It requires training and evaluation for both input forms. It also requires another core pass after the text has changed; it does not reuse the original activations unchanged. This sequence describes this candidate only and does not prescribe one order for every DWI task.

Compare representable edits before selecting it. Measure coordinated multiword insertions, large replacements, cross-sentence changes, literal preservation, unnecessary edits and unchanged/uncertain cases. Do not silently truncate useful rewrites to fit a slot limit. If coverage is inadequate, compare shared-weight UniLM-style generation or an encoder with a decoder module against the existing generative baseline. The published summarization/editing results do not establish DWI obligation preservation or Windows CPU latency.

See [shared computation](26-shared-computation.md), [training objectives](31-training-objective.md) and [runtime compatibility](35-runtime-capabilities.md) for the distinct open questions.

## Evidence and next steps

**Next work.** Implement and train the source-anchored editing candidate, using targeted comparisons to resolve edit coverage and shared-core tradeoffs.

### Evidence awaits — proceed

- [Awaiting — Establish DWI edit-coverage figures, boundary-table cost, semantic accuracy and latency on held-out requests. No reference implementation or DWI model experiment was executed here. The proposed contract is not implemented. Repository coverage remains 5/10.]
- [Awaiting — Training: construct author-approved source/target pairs and edit alignments; train and compare the shared-core tagging/insertion candidate, including head-only versus adapted representations and extraction regressions. No DWI port or training result exists.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q15-d1"></a>

#### Q15-D1 — Build a shared-core tag-and-insert rewrite prototype

**Decision.** Select ModernBERT-base with extraction/relation heads and KEEP/DELETE plus insertion-length heads. Application code constructs the retained source and masked insertion slots; a second pass through the same adapted core fills those slots with its MLM head. Compile the result into atomic source-anchored replace/delete/insert edits, copying untouched text exactly. Start with monotonic editing; make an out-of-coverage result explicit and add reordering or another generation formulation when it improves the intended cases. Multiword insertions belong to this rewrite contract, not the one-word correction input.

**Grounding.** FELIX demonstrates tag-plus-MLM insertion; ModernBERT supplies a bidirectional core and MLM head. FELIX's released code creates separate encoders, so sharing the DWI core is our deliberate integration choice. DWI already projects edits and rechecks changed wording. [FELIX paper](https://aclanthology.org/2020.findings-emnlp.111/) · [FELIX separate model constructors](https://github.com/google-research/google-research/blob/87e25a5ba04d2c4cf0108f0cec96d648fe2b945a/felix/felix_models.py#L96) · [ModernBERT MLM implementation](https://github.com/huggingface/transformers/blob/2f1bc5e321b9a736200a590d6e7743ccdeb60772/src/transformers/models/modernbert/modeling_modernbert.py#L485) · [Exact source projection](../../src/core/text-review.ts#L139) · [Projected text rechecking](../../src/core/review-workflow.ts#L297)

[Follow-up — Train edit alignment and insertion targets; compare useful edit coverage and obligation retention. New wording still passes applicable Harper/Markov and semantic review.]

<a id="q15-d2"></a>

#### Q15-D2 — Proceed with CPU deployment without a Latitude benchmark

**Decision.** Implement the shared editing prototype for CPU execution now. Keep model-sized work inside an owned inference process, avoid all-token vocabulary outputs, and use the existing Linux test environment to refine the implementation. Native Latitude measurements remain after a satisfactory first release and device availability.

**Grounding.** A 149M core plus narrow heads is a plausible CPU candidate, and vocabulary-output arithmetic exposes a concrete avoidable cost before device testing. [ModernBERT model card](https://huggingface.co/answerdotai/ModernBERT-base) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction) · [Hardware reasoning and schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing)

[Follow-up — Later measure the installed Windows flow, including two passes, cancellation, peak memory and repeated use.]
