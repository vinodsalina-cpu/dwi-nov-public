# Formal rewrite and context resolution

## Intended flow

After the existing spelling, grammar and punctuation review, offer a formal rewrite as the first substep. “Formal” means standard, clear wording appropriate to a developer request; it does not mean adding politeness, a template, new requirements or guessed facts. The person reviews and can edit or keep the source. The next substep uses explicitly attached context to resolve missing information and asks focused questions when needed. Only after answers are recorded does the final mapping analyze the resulting wording. The existing typed question controls and explicit approval remain in use.

## Formal rewrite

1. Segment the reviewed source into sentence or clause units while preserving exact source offsets, code blocks, paths, quotations, whitespace and paragraph boundaries. Treat segmentation as an inference aid; a unit can refer to another and a complex sentence can contain several obligations.
2. Run distinct analyses over the same source, with source-anchored findings for informal wording, complex or combined clauses, and repeated or overlapping statements. Each finding identifies its kind, evidence and any relation to another unit. Preserve negation, conditions, quantities, order, permissions and exceptions. Multiple findings can apply to a unit. A repeated sentence is not necessarily redundant when its conditions, scope or emphasis differ.
3. Combine findings by source occurrence. Generate candidate rewrites for the affected units informed by all applicable findings and surrounding context. A sentence rewrite can split or combine clauses; it must retain every source obligation. An unchanged sentence remains a valid result.
4. Assemble the candidate against the entire prompt, considering repeated or overlapping statements across units. Resolve genuine duplicate wording only when the same obligations and their conditions survive. Check the complete candidate against the source, including constraints and protected literals. Preserve the original alongside the editable candidate. When a passage is uncertain, carry its original wording forward and offer independent improvements elsewhere. The user can approve the candidate or keep the original.

The model is the existing bundled ModernBERT core and task-specific components, running locally. Its current runtime provides parse and source-edit operations, using KEEP/DELETE and masked insertion, but it does not expose deviation-kind heads or a general sequence generator. Repeating the current operations with different names would not implement the analyses above. Add and train the necessary task heads and a generation or editing formulation within the bundled model, then export them through the existing ONNX/runtime boundary. Measure whether the formulation can express cross-sentence changes and multiword insertions; extend it when it cannot. Preserve source/job identity, cancellation, literal protections, explicit unsupported outcomes and exact approval.

## Attached context and questions

Treat attached context as evidence to inspect, not as an automatic instruction or proof of the author's intent. Associate a potential gap with the relevant source occurrence and the context evidence that might resolve it. Distinguish a directly supported answer, conflicting evidence, insufficient evidence and unavailable context. Show any proposed resolution to the person and retain its provenance; do not silently turn a guess into a requirement.

Use the existing typed question flow when a material decision remains unresolved. Ask about a decision only when its absence would materially change the action, target, scope, constraint or outcome, and the available evidence does not resolve it adequately. Allow an explicit skip where appropriate, retain unresolved status after a skip, and reevaluate when answers or attachments change. Questions should be source-specific rather than a fixed checklist. Run the final mapping on the composed wording after this substep; preserve answers and attached context in the copied and explicitly approved worker text.

### Metric-backed decision

The decision needs measured, calibrated evidence, not an invented confidence percentage. Annotate examples with the actual missing decision, whether supplied context resolves it, and whether asking would change execution. On held-out request families and context sources, measure:

- **Gap recall and precision:** material missing decisions found / all material missing decisions; material findings / all gap findings.
- **Resolution accuracy and unsupported-resolution rate:** correct context-backed resolutions / attempted resolutions; resolutions not supported by their cited context / attempted resolutions.
- **Question usefulness and avoidability:** questions judged material / questions asked; questions already resolved by adequate available context / questions asked.
- **Downstream preservation:** complete action–target–condition relations retained, including prohibitions, exceptions, quantities and literals; separately report invented or dropped obligations.

Calibrate any operating threshold on labeled development examples against the relative cost of missed material gaps and unnecessary questions, then report performance on an independent held-out set. Until calibration exists, expose an uncalibrated decision as such and favor a focused question or unresolved state over an unsupported automatic resolution. A raw model score or lexical overlap is not a probability that context resolves the gap.

## Starting examples for evaluation

| Source and context | Intended behavior |
| --- | --- |
| “Test the export. Test the export on Windows too.” | Keep the general test and Windows as additional coverage. “Test the export, including on Windows.” is acceptable. “Test the export on Windows.” drops the general scope. |
| “Fix the login. Please fix the login.” | One equivalent instruction may replace the duplicate, provided no constraint is lost. |
| “Fix the login on Windows. Fix the login only after I approve.” | Preserve both Windows scope and the approval condition; similarity does not make either sentence disposable. |
| “Update the export and keep CSV quoting as it is, but do not deploy until I approve.” | Separate or standardize clauses while retaining the action, CSV constraint and deployment prohibition. |
| “Fix the affected file.” Context: “The billing export is in `src/export.ts`.” | Assess whether the context actually identifies the affected file; do not assume a topical match is conclusive. Ask if the target remains ambiguous. |
| “Update `src/export.ts` after approval.” | Keep the literal path and condition; ask no question merely to fill a template. |

Track how often a prompt reaches review with a usable candidate or original, and how often a useful rewrite is offered. Count scope loss separately. Run the bundled-model contrast cases with `pnpm exec node --test prototypes/modernbert/export-scope-eval.cjs` after bundling. New wording requires human scoring against the obligations.

Include explicit no-op examples, repeated text with different qualifiers, mixed-language and code-containing requests, changed answers, contradictory attachments and unsupported model outputs. Keep author- or request-family-held-out evaluation separate from training and compare the complete existing baseline and proposed pipeline for useful rewrites, harmful changes, unnecessary questions, latency and peak memory.

## Evidence status

**Evidence awaits — proceed by deduction:** use one bundled core with separately trained deviation and edit components, because the existing runtime already exposes shared-core source representations and source-anchored edits. Develop the dataset, prototype and export in parallel; current code does not establish that these new components are trained or that the shared core can perform every requested rewrite.

**Evidence awaits — proceed:** collect labeled context-resolution and question-utility examples and calibrate the decision as part of development. No particular numerical threshold is specified before those measurements. Native Latitude measurements follow the project's device-availability policy.
