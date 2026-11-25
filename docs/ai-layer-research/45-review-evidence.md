# 45. What evidence helps a developer catch a bad proposal quickly?

Research group 7. How do human judgment, code, and inference cooperate in each case?

**Research phase** Before first release

Compare showing the changed span, the original constraint beside the rewrite, or one focused question. Measure whether reviewers actually catch the error.

## Repository answer

**Coverage** 6/10

Step 2 shows a struck-through source span and its suggested replacement, or highlights an unresolved word. Step 4 displays ordered actions, scope, constraints, supporting wording, and unresolved points extracted from the submitted text. The documented harness checks workflow behavior with controlled model output. [Sidebar](../../media/review-editor.js#L150) · [Sidebar](../../media/review-editor.js#L466) · [Workflow notes](../../REVIEW-WORKFLOW.md#L95)

## Extracted evidence from supplied papers — 22 November 2026

*Locators use PDF page numbers. DWI implications below are proposals; repository coverage is unchanged.*

**Reported evidence — an explanation mechanism, not a proven review interface.** The semantic-relation-graph paper proposes showing paths connecting requirements and using spreading activation to rank related information. Its evaluation examines graph structure; semantic search and result explanations are proposed applications. It does not measure whether reviewers catch incorrect rewrites, how quickly they do so, or whether a displayed path persuades them of an incorrect relation. [Schlutter and Vogelsang (2020), §§4–6, PDF pp. 4–6](</Users/vi/Downloads/3387940.3392162.pdf#page=6>)

**DWI inference.** A compact original condition → affected action → proposed change view is a candidate review aid. Keep links to exact source evidence and expose uncertain relations instead of presenting an inferred graph as authoritative. Compare it with a plain diff and a focused question before adding UI complexity.

## Evidence and next steps

**Next work.** Prototype the simplest useful review aid around the original text and changed spans; refine it with reviewer results as they become available.

### Evidence awaits — proceed

- [Awaiting — Test whether reviewers catch actual neural rewrite failures faster with a changed span, the original constraint beside the proposal, or a focused clarification.]
- [Awaiting — Measure reviewer error detection and review time on real DWI failures. The paper does not establish that a graph display improves the current review UI.]

