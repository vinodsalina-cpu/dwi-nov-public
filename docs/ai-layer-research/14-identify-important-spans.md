# 14. Can the model identify important spans before attempting a rewrite?

Research group 3. What form should the neural work take?

**Research phase** Now

**Primary input** Research papers and training methods

Test whether it can locate a prohibition, its target, and its condition in the original request.

## Repository answer

**Coverage** 3/10

The mapper can request exact quotes for actions, scope, and constraints. Its code verifies that each reported quote occurs in the submitted wording. The existing sidebar applies that after the proposal is available and returns strings without source positions. [Intent mapper](../../src/core/prompt-mapping.ts#L21) · [Intent mapper](../../src/core/prompt-mapping.ts#L40) · [Host workflow](../../src/core/review-workflow.ts#L542)

## Research answer — 22 November 2026

**The general approach is feasible. DWI's existing Qwen model has not yet been evaluated for this task.** Models have been trained to identify negation cues and their scope, and requirements research has used sequence labeling to identify scope, condition, and demand. These results support investigating the approach for DWI. The published tasks, data, and hardware differ from DWI's developer requests and the Latitude target.

- NegBERT reports token-level scope F1 on Sherlock, BioScope, and SFU review data. The authors' repository provides cue and scope detection code using transformer models. Its published results do not measure DWI requests or the selected Qwen model. [NegBERT paper](https://aclanthology.org/2020.lrec-1.704/) · [Authors' implementation](https://github.com/adityak6798/Transformers-For-Negation-and-Speculation)
- A requirements-extraction study identifies scope, condition, and demand using sequence labeling and few-shot methods. Its task is close enough to inform annotation, while its requirements sentences differ from informal developer requests. [Industry requirements study](https://aclanthology.org/2023.ranlp-1.76/)
- A semantic role labeling model scores labeled spans for a predicate, illustrating that relationships between an action and its arguments can be modeled explicitly. Its benchmark results do not establish DWI accuracy. [Span selection research](https://aclanthology.org/D18-1191/)
- ScoNe uses contrast sets to examine how negation changes meaning. Its evaluation suggests using closely matched DWI examples as a diagnostic for meaning, alongside span-boundary measurements. [ScoNe benchmark](https://aclanthology.org/2023.acl-short.154/)
- The Mobile AI Factory preprint measured task-specialized models on several phones and found that preferred configurations can depend on the device. DWI's own native Windows/Latitude measurements remain deferred until after a satisfactory first release and device availability, under [hardware availability and release sequencing](34-minimum-target-hardware.md#hardware-availability-and-release-sequencing). [Mobile AI Factory](https://arxiv.org/abs/2611.13509)

## Proposed first experiment

Use the existing fixed Qwen checkpoint as a comparison on the original, pre-rewrite request, asking for source-backed actions, prohibitions, targets and conditions. A trained head or adapter can be selected from the task structure and published implementations while that comparison is prepared. Compare the candidates with independently annotated examples to refine the choice. The current Ollama client returns generated text and does not expose hidden representations to a DWI head.

For example, with “Inspect the parser. Do not change it until I approve.” an annotation could identify:

| Role | Source wording | Interpretation |
| --- | --- | --- |
| Action | “Inspect” | Inspect the parser |
| Prohibition | “Do not change” | Changing is prohibited under the stated condition |
| Target | “it” | Refers to the parser, subject to the author's intended meaning |
| Condition | “until I approve” | The prohibition lasts until approval |

The references between these spans are part of the proposed output. Capturing the word “not” alone would leave the affected action and target unresolved. An ambiguous reference must remain unresolved when the source does not establish it.

The existing mapper can serve as an initial control if called on the original text. Its schema has actions, scope, and constraints but no explicit prohibition-target-condition links, and it checks quote membership with `wording.includes(quote)`. The normal sidebar currently maps submitted rewrite wording. A valid quote therefore establishes only that the text exists in the mapped input. [Current mapper](../../src/core/prompt-mapping.ts#L21) · [Current call path](../../src/core/review-workflow.ts#L542)

## Evidence representation and validation

- Bind each finding to the exact original revision and store source offsets using the extension's UTF-16 convention. Include role, exact source text, and explicit links among action, target, prohibition, and condition where those links are supported.
- Check that each range is in bounds and slices to the claimed quote. Reject or flag a generated quote with multiple possible occurrences unless its occurrence is identified. Preserve overlapping or separate ranges where an annotation requires them.
- Tokenizer offset mappings can help map token classifications back to input. Check the tokenizer's offset unit and normalization behavior, then convert to UTF-16 without splitting surrogate pairs. [Tokenizer encoding documentation](https://huggingface.co/docs/tokenizers/en/api/encoding) · [Current Harper spans](../../src/core/harper-review.ts#L29)
- A valid range proves where the cited words came from. Measure separately whether the span was the right one, whether an obligation was omitted, and whether its relationships were understood.

## Evaluation to refine the extraction design

Create a small author-reviewed set of real and authored requests, then hold out authors or request families. Include no-constraint controls, multiple prohibitions, repeated identifiers, Unicode and emoji, mixed code, pronouns, and conditions at different positions. Include contrast pairs such as “Do not change it until I approve” and “Change it after review.” The latter carries a different condition.

Report exact-span precision and recall by role, end-to-end recall of each prohibition with its correct target and condition, false or invented findings, unresolved or abstained cases, and Unicode or repeated-quote offset failures. Evaluate both conditional presence of a gold cue and the full pipeline, so missed cues are counted. Keep evidence of reviewer disagreement. Measure current cold and warm latency and peak memory in the required Linux test container. Repeat on a Windows Latitude with VS Code open only after a satisfactory first release and device availability.

**Status of live validation.** No DWI model inference was run for this question. The required shared Linux test instance status initially encountered sandbox denial. An elevated retry showed an empty queue, but the container system returned an XPC connection error and could not list containers. No Latitude devices are available; native measurements are deferred until after a satisfactory first release and device availability. The repository coverage score above continues to describe the repo evidence, while this section records external research. Until the live evaluation is completed, the specific model's recall and suitability remain open.

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — extraction versus detection.** Fritz et al. implement sentence-level role extraction with hand-written POS/dependency rules and domain word lists. Their 0.830 average role F1 coexists with comparison-operator F1 0.400. Neural named-entity extraction is discussed as future work, not a tested replacement. This supports a concrete rule-based extraction baseline, not proof of a trained span head on DWI. [Fritz et al. (2021), §§V–VII, Table III, PDF pp. 3–5](</Users/vi/Downloads/134-IJKE-C0002.pdf#page=4>)

CiRA's trained BERT classifier answers whether a sentence contains causality; extracting the exact cause/effect spans and their relations is a subsequent task. Its classifier score therefore cannot answer whether DWI can locate a prohibition, target and condition. [Fischbach et al., CiRA (2021), §§4–5, PDF pp. 10–14](</Users/vi/Downloads/2101.10766v1.pdf#page=14>)

The semantic-relation-graph paper does represent predicates and arguments, including a condition expressed as a relation between two predicates. Its English requirements pipeline combines CoreNLP with a semantic-role labeler; it does not report DWI obligation recall or exact editor-offset accuracy. [Schlutter and Vogelsang (2020), §§3.1–3.3, Figures 2–3, PDF pp. 2–3](</Users/vi/Downloads/3387940.3392162.pdf#page=3>)

**DWI inference.** Compare sentence detection, span extraction and linked-role extraction as different tasks. A successful first stage must not hide misses or wrong attachments in the next.

## Evidence and next steps

**Next work.** Prototype source-bound span and relation extraction with a supported candidate; use Qwen as a comparator rather than requiring its failure before trying a head.

### Evidence awaits — proceed

- [Awaiting — Evaluate complete source-bound obligation relations on DWI, including repeated occurrences and cross-sentence references, to refine the extraction candidate supported by the cited implementations.]

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q14-d1"></a>

#### Q14-D1 — Extract linked obligations from the original request

**Decision.** Use contextual span-role predictions followed by a directed relation head over candidate spans. Read the full admitted request, including late restrictions, and retain an explicit unresolved relation when the target is missing. Extract from the original snapshot before judging a proposal; the same core may later analyze the proposal.

**Grounding.** The existing mapper checks exact quote membership but receives only its submitted wording. Source-bound roles and relations repair that information boundary, while published cue/scope work in this question supplies a trainable pattern. [Current intent frame and quote checks](../../src/core/prompt-mapping.ts#L9) · [Current mapping call](../../src/core/review-workflow.ts#L199)

[Follow-up — Train linked roles and compare complete obligation recovery; include repeated quotes, cross-sentence references and late constraints.]
