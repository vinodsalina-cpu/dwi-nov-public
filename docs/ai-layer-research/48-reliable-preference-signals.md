# 48. Which user actions are reliable evidence of preference?

Research group 8. What may learn locally, and when is the first candidate done?

**Research phase** After first release

An explicit correction, a reverted suggestion, and a quick acceptance provide different information. Which predicts what the same user wants next time?

## Repository answer

**Coverage** 4/10

The host already distinguishes local replacement choices, explicit validation with occurrence or term scope and an optional reason, keep-original, and confirmation of edited wording. It retains undo and redo history for review decisions. The persisted review log records Markov runs. These actions are observable in the workflow and have no measured predictive value as preference labels. [Host workflow](../../src/core/review-workflow.ts#L47) · [Host workflow](../../src/core/review-workflow.ts#L675) · [Workflow notes](../../REVIEW-WORKFLOW.md#L16) · [Review logs](../../src/core/review-logs.ts#L18)

## Evidence and next steps

**Next work.** When scheduled, compare explicit corrections, reversals and accepts as possible preference signals while developing the feedback design.

### Evidence awaits — proceed

- [Awaiting — Compare whether corrections, reversals and accepts predict later choices by the same user. Prototype the feedback design meanwhile, and use the comparison to refine how each signal influences mild personalization.]

