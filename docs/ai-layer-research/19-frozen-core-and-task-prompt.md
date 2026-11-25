# 19. Frozen core and ordinary task prompt

Research group 4. Which adapters, heads, or other components earn their place?

**Research phase** Now

**Primary input** DWI code, examples, and experiments

How far does the fixed pretrained or instruction-tuned checkpoint get without any new learned weights?

## Repository answer

**Coverage** 4/10

DWI can run the fixed `qwen3.5:0.8b` Ollama tag with ordinary system prompts for rewrite and mapping. The requests carry no DWI adapter or custom head. This establishes the baseline configuration, with checked-in validation based on controlled Qwen responses. [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L1) · [Qwen transport and prompt](../../src/core/qwen-rewrite.ts#L17) · [Intent mapper](../../src/core/prompt-mapping.ts#L21) · [Workflow notes](../../REVIEW-WORKFLOW.md#L95)

## Evidence and next steps

**Next work.** Treat fixed-prompt inference as a useful control while preparing learned components; lack of a completed control run does not prevent their design.

### Evidence awaits — proceed

- [Awaiting — Measure live fixed-prompt quality, coverage, and error types on the held-out set before attributing any improvement to learned components.]

