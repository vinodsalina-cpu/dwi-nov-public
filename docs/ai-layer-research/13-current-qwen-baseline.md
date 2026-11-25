# 13. How much can the current fixed-prompt Qwen path do on those exact examples?

Research group 3. What form should the neural work take?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

Record where it improves clarity, changes meaning, or should have left the wording alone.

## Repository answer

**Coverage** 4/10

The repo supplies a runnable baseline. It sends the reviewed wording as a whole to local Ollama’s `qwen3.5:0.8b` with a fixed rewrite prompt and accepts a complete nonblank response. Checked-in tests assert transport behavior and exact returned text with substituted responses. The workflow report records live inference as unverified in that run. [Host workflow](../../src/core/review-workflow.ts#L562) · [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L2) · [Adapter tests](../../test/review-adapters.cjs#L58) · [Workflow notes](../../REVIEW-WORKFLOW.md#L95)

## Evidence and next steps

**Next work.** Run Qwen as one comparison when the test environment is available; development of another well-supported candidate can proceed in parallel.

### Evidence awaits — proceed

- [Awaiting — Run live Qwen on the held-out examples and score where it improves clarity, changes meaning, or should keep the original.]

