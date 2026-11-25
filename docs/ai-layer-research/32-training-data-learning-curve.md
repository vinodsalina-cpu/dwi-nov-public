# 32. How much labeled data changes the result?

Research group 5. Which core can we specialize, and how do we train it?

**Research phase** After first release

Measure the learning curve. This tells us whether the next investment should be better examples, a different head, or a more capable core.

## Repository answer

**Coverage** 0/10

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — data needs vary by task.** Mobile AI Factory compares scarce-data training with and without synthesis. For spam classification, a 360M model rises from 0.637 using 100 real rows to 0.935 after adding 362 generated rows, close to 0.944 with 4,045 mostly real rows. The authors explicitly note that size tiers share a growing dataset and are not independent comparisons. Wider scarce-data experiments show substantially larger losses on some entity and emotion tasks. [Li et al., Mobile AI Factory v1 (2026), Appendix B, Figure 10, PDF pp. 16–17](</Users/vi/Downloads/2611.13509v1.pdf#page=16>)

**Domain boundary.** This is not evidence that 100 DWI examples are sufficient. The tasks, metrics and label ambiguity differ; synthetic validity does not ensure coverage. Spam's fresh-test limitation is described in [question 10](10-candidate-selection-criteria.md). Calendar extraction retains much of its full-data score with a 4B model while the 0.8B model falls behind, showing a data/capacity interaction.

**DWI inference.** Measure a learning curve with nested real-data samples and a fixed independent evaluation. Compare synthetic additions separately and record their human-verified semantic accuracy.

## ModernBERT rewriting: implementation evidence and proposal — 22 November 2026

*ModernBERT candidate informed by published implementations; DWI adaptation and training remain next steps. See [decision guidance](10-candidate-selection-criteria.md#deciding-with-incomplete-evidence) and [Latitude testing schedule](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). Repository coverage is unchanged.*

**Published data scale and boundary.** s2s-ft reports 76,000 training examples for SQuAD question generation, 204,000 for XSum and 287,000 for CNN/DailyMail summarization. Its appendix explores task-specific training settings, including 10–30 epochs. These are experimental settings for those datasets and BERT-like models, not minimum data requirements or prescribed epochs for ModernBERT/DWI. [s2s-ft, §§2–3 and Appendix A](https://arxiv.org/html/2110.13640v1)

**Proposed DWI measurement.** Measure learning curves for edit selection, insertion wording and complete obligation preservation separately. Use nested training samples with an independent held-out set, record how many approved rewrites the edit representation can express, and distinguish data scarcity from unsupported operations. Teacher-generated examples remain separately identifiable and subject to independent semantic checks.

## Evidence and next steps

**Next work.** When scheduled, build a learning curve from feasible training increments and use it to choose between more data, better labels and architectural changes.

### Evidence awaits — proceed

- [Awaiting — No checked-in training runs at different labeled-data sizes were found. Measure the same held-out metrics across increasing training sets and compare against a head or core change.]
- [Awaiting — Determine whether DWI's next gain comes from coverage, better labels, a different head or more core capacity; this paper supplies no portable sample-count threshold.]
- [Awaiting — Training: establish DWI's data/quality curve and measured training cost. No claim that hundreds of examples will suffice, or that hundreds of thousands are necessary, follows from the cited benchmarks.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q32-d1"></a>

#### Q32-D1 — Keep learning-curve size separate from deployment size

**Decision.** Hold the architecture and export format fixed while varying training data in the later learning-curve study. More examples do not inherently add inference weights; they change learned parameter values. Plan inference from the exported graph, input length and selected outputs, while choosing dataset growth from quality gains.

**Grounding.** ModernBERT's dimensions and runtime graph determine its parameter/tensor shapes, independent of the number of examples used to fit them. [ModernBERT configuration](https://huggingface.co/answerdotai/ModernBERT-base/blob/main/config.json) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction)

[Follow-up — Compare actual exports if the study changes heads or core size; measure the data/quality curve without inventing a universal sample-count threshold.]
