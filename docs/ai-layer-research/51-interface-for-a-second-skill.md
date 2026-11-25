# 51. Can the first skill’s interface accommodate a second kind of task on paper?

Research group 8. What may learn locally, and when is the first candidate done?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Check whether the contract can describe a second skill on paper while deciding the first skill’s interface.

Try describing repository-context selection, whose output is ranked source locations, through the same interface. This checks flexibility without building the second skill.

## Repository answer

**Coverage** 3/10

The host injects separate Harper, rewrite, and optional mapping services. A revision-bound worker handoff exposes the reviewed source and confirmed wording. This establishes where inference plugs in, but the service contracts are specific to the current review tasks and have no typed ranked-source-location result. [Host workflow](../../src/core/review-workflow.ts#L12) · [Host workflow](../../src/core/review-workflow.ts#L44) · [Host workflow](../../src/core/review-workflow.ts#L169)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — a second task can return relations rather than prose.** The semantic-relation-graph approach combines semantic predicates/arguments with requirement identifiers and structural links. It proposes a search result consisting of ranked reachable targets and connecting paths. Spreading activation is future work in this paper, and the authors state that its activation values are relative, unbounded scores rather than directly comparable classification probabilities. [Schlutter and Vogelsang (2020), §§3.2–3.3, 6.1, PDF pp. 3–4, 6](</Users/vi/Downloads/3387940.3392162.pdf#page=6>)

**DWI inference.** For the on-paper repository-context skill, allow a result to contain source locations, a ranking and evidence relationships, alongside revision and cancellation identity. Keep score meaning explicit: a ranking value is not calibrated certainty or permission to include unrelated code. This does not require implementing a graph service or using a second model now.

## Evidence and next steps

**Next work.** Sketch a second-skill contract using revision-bound inputs, ranked locations, cancellation and abstention, without building that skill yet.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q51-d1"></a>

#### Q51-D1 — Use a typed, revision-bound skill envelope

**Decision.** Define SkillRequest with job ID, skill/version, model-bundle identity, source snapshot IDs and task-specific payload; carry cancellation in the host transport. Define SkillResult as a discriminated result: proposal, unchanged, needs-context, unsupported or failed, plus typed payload and source evidence. Each skill declares required capabilities rather than requiring every mechanism to look like a LoRA adapter.

**Grounding.** The existing injected services and worker handoff already separate task work from state ownership. Generalizing that boundary supports heads, adapters, decoders and deterministic components without an arbitrary universal prompt format. [Revision-bound worker handoff](../../src/core/review-workflow.ts#L44) · [Injected services](../../src/core/review-workflow.ts#L12)

[Follow-up — Write the first skill against this envelope during implementation; keep later mechanisms as capability-specific additions.]

<a id="q51-d2"></a>

#### Q51-D2 — Check the second skill with a ranked-location payload

**Decision.** On paper, a repository-context result contains URI, document/repository revision, start/end range, relevance score semantics and supporting source references. It uses the same envelope and cancellation/abstention outcomes as rewriting. Stale repository locations require refresh before use. Do not build retrieval or a graph service merely to prove this interface fits.

**Grounding.** Revision-bound evidence and ranked locations need a different payload from prose but the same lifecycle. The supplied semantic-relation paper offers a useful result-shape analogy without requiring its graph algorithm. [Revision-bound worker handoff](../../src/core/review-workflow.ts#L44) · [Second-skill question](51-interface-for-a-second-skill.md)

[Follow-up — Review the contract sketch against the first skill; leave retrieval accuracy and shared-core retrieval work in their later implementation phase.]
