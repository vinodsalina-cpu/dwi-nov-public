# 41. Who owns the loaded model when windows open, cancel, reload, or close?

Research group 6. Can the candidate live comfortably inside the extension?

**Research phase** Before first release

Determine whether work can be shared safely, when memory is released, and how an old result is prevented from appearing against newer wording.

## Repository answer

**Coverage** 6/10

One workflow per extension-host activation owns requests and their visible state. It aborts obsolete work, ignores late results by job or check identity, and cancels when its last observer leaves. The Ollama client requests `keep_alive: 0`; Ollama owns actual model residency. [Activation](../../src/extension.ts#L9) · [Host workflow](../../src/core/review-workflow.ts#L175) · [Host workflow](../../src/core/review-workflow.ts#L199) · [Host workflow](../../src/core/review-workflow.ts#L488) · [Qwen client](../../src/core/qwen-rewrite.ts#L28)

## Evidence and next steps

**Next work.** Implement explicit model ownership, cancellation and cleanup using the current workflow lifecycle as a starting point.

### Conclusions from grounded deduction

*Design decisions — 22 November 2026. Implementation and measurements remain follow-up work; repository coverage and the question's research phase are unchanged.*

<a id="q41-d1"></a>

#### Q41-D1 — Own one lazy inference process per extension host

**Decision.** For the first candidate, each extension host owns a lazy child process and one model session, reused within an active review session. Closing the review session, deactivation, crash or cancellation releases or terminates that child; persisted model files stay installed. Separate VS Code windows are isolated and may have separate loaded copies. Share immutable disk assets with an installation lock, but defer a cross-window inference broker unless measured concurrent-window cost warrants it.

**Grounding.** The current workflow lifetime is already per activation, and explicit process ownership gives a simple cancellation/unload boundary without an always-running service. The small-core memory plan makes this a reasonable first implementation tradeoff. [Activation and disposal](../../src/extension.ts#L9) · [ORT session release](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.html#release) · [Node child-process lifecycle](https://nodejs.org/api/child_process.html#subprocesskillsignal) · [Memory deductions](36-peak-memory.md#conclusions-from-grounded-deduction)

[Follow-up — Test two-window behavior and aggregate footprint as implementation matures; add a broker only if its resource benefit justifies coordination complexity.]
