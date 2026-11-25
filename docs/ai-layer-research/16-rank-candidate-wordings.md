# 16. When DWI already has candidate wordings, can the model simply rank them?

Research group 3. What form should the neural work take?

**Research phase** After first release

Include the original among the candidates and measure how often the best choice was available at all.

## Repository answer

**Coverage** 3/10

The text-review stage keeps ordered Harper candidates and can choose the first eligible one by default. The workflow also distinguishes the reviewed source from Qwen’s single proposed wording and lets the user keep the source. These supply candidate and choice precedents at different scopes. [Text review](../../src/core/text-review.ts#L99) · [Host workflow](../../src/core/review-workflow.ts#L488) · [Host workflow](../../src/core/review-workflow.ts#L675)

## Evidence and next steps

**Next work.** When scheduled, prototype ranking over the original and available complete proposals; measure whether the extra stage is useful.

### Evidence awaits — proceed

- [Awaiting — Compare a neural ranker on complete wording candidates including the original. Measure candidate availability, top-choice agreement, and the value of ranking over the current flow.]

