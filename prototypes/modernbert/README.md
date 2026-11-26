# ModernBERT task-skill prototype

One frozen `answerdotai/ModernBERT-base` core, one rank-8 attention LoRA adapter shared by every task and both passes, and supervised task heads. This is an executable candidate for DWI's local AI layer. It plugs into the existing source/obligation/edit contract and review service; selecting it is explicit while the adapter is being trained.

The [first container validation and training report](validation-2026-11-22.md) records the passing implementation tests, saved 100-step pretrained-base checkpoint, and measured gaps in insertion planning and clarification boundaries.

The [expanded-corpus comparison](insertion-boundaries-2026-11-22.md) records the next iteration against that preserved checkpoint and an equal-update training control.

The [rewrite-refinement comparison](rewrite-refinement-2026-11-23.md) records the next checkpoint: 8/10 exact validation rewrites, up from 1/10, with clarification predictions preserved.

The [gate and spacing comparison](gate-refinement-2026-11-23.md) records the preceding checkpoint: **10/10 original validation rewrites, 8/8 KEEP and 10/12 exact clarifications**, preserving all 285 previously exact results in its paired corpus. It fixes the known false clarification/unsupported responses and missed space while retaining the earlier rewrite weights.

The latest [task-head comparison](task-head-refinement-2026-11-23.md) fixes both remaining evidence boundaries, both question-type errors and `Updatethe formatter.`. Across the unchanged 42 validation cases, it achieves **14/14 exact rewrites, 12/12 KEEP and 16/16 exact clarifications**. All 374 baseline-exact results in the expanded 420-case corpus are preserved. The 12 new validation cases expose two further errors, reported separately. The selected v13 checkpoint finalizes three training phases with an arithmetic midpoint of the last two evidence heads; the shared adapter, insertion lengths and word generator retain their prior weights.

The subsequent rewrite-refinement phase adds a byte-aware bidirectional GRU over exact source units, a learned KEEP/DELETE sequence, and source-conditioned insertion slots. Replacement slots retain features from the deleted source instead of inferring its intended word from the masked scaffold alone. These features affect rewriting only. `--refine-rewrites` freezes the existing shared adapter, source projection, BIO, relation, question and outcome heads; it trains rewrite heads and the MLM transform/bias. Clarification gains are retained by preserving that learned path, with checkpoint and prediction-parity checks.

`--refine-gates` adds zero-initialized residual heads for missing-context decisions and the unresolved-evidence BIO channel. They read the existing contextual and source-aware rewrite features; the request gate also receives summaries of the evidence scores. It decides **ask for context or use the edit plan**. A resolved request with an empty plan becomes unchanged; a nonempty plan becomes a proposal. This avoids a second classifier separately vetoing a valid rewrite. This phase trains those residuals and insertion lengths while freezing deletion, generated-word selection, the shared adapter, and all other obligation roles. The decoder still prioritizes predicted unresolved evidence and refuses clarification without source-backed questions. `--preserve-successes` checks that previously exact text and clarification results remain exact, allowing earlier false alarms to be corrected.

New gate heads normalize their input and hidden activations. The first unnormalized experiment developed dominant hidden activations and nearly constant corrections across different requests. A normalized three-way gate still lost previously correct KEEP results. Those failed comparisons are retained separately. The recipe records normalization and binary gating explicitly so earlier checkpoints still load with their original behavior.

`--refine-task-heads` continues a binary-gate checkpoint by training only the unresolved-evidence residual, question-type classifier and deletion classifier/sequence. Add `--evidence-only` to keep repaired question/deletion heads fixed while refining evidence. These phases preserve the encoder, shared adapter, source features, insertion lengths, word generator and remaining interpretation heads. They add no inference modules or decoding rules; the phase and frozen-path checks are recorded in the training report. The existing full-corpus success check still decides whether to retain the result.

```mermaid
flowchart LR
  S[Host source snapshot] --> E[ModernBERT + shared LoRA]
  E --> O[Obligation spans and relations]
  E --> P[KEEP / DELETE and insertion lengths]
  E --> Q[Outcome and clarification heads]
  P --> M[Copy scaffold + masked insertion slots]
  M --> E2[Same ModernBERT + same LoRA]
  E2 --> V[MLM transform + frozen tied vocabulary]
  V --> C[Exact contract operations]
  O --> C
  Q --> C
  C --> H[Host validation and review]
  H --> A[Explicit human approval]
```

## Implemented design

| Component | Prototype |
| --- | --- |
| Base | ModernBERT-base, pinned revision `8949b909ec900327062f0ebf497f51aef5e6f0c8`; CPU PyTorch SDPA, reference compilation disabled |
| Shared adapter | LoRA rank 8, alpha 16, on each attention `Wqkv` and `Wo`; 811,008 parameters on the base model |
| Source alignment | Pool tokenizer states onto host-selected UTF-16/grapheme intervals; retain exact source units. Version 2 adds whitespace, character-category, token/word-boundary and protected-occurrence features |
| Extraction | Separate BIO role channels with optional trainable linear-chain transitions and Viterbi decoding; role-aware span features; directional multi-label edges; symmetric links join discontinuous evidence |
| Other heads | Action modality, clarification type, outcome, KEEP/DELETE and gap insertion length |
| Insertion | Second encoder pass on kept source plus mask slots; select slot states **before** the vocabulary projection; train the MLM transform and decoder bias, freeze the tied embedding/vocabulary matrix |
| Loss | Mean loss per supervised head, summed; version 2 balances observed classes for edits, insertion lengths and each BIO role channel. Structured spans add sequence likelihood. Clarification examples have no invented edit supervision |
| Artifacts | Adapter + heads + tokenizer + recipe/base revision, labels, dataset digest and file hashes; no second copy of pretrained base weights |
| Lifecycle | Local-only JSON-lines child; retained for repeated requests; cancellation, timeout and dispose wait for owned process exit; no provider service or model download during inference |

The [upstream ModernBERT implementation](https://github.com/huggingface/transformers/blob/v4.57.3/src/transformers/models/modernbert/modeling_modernbert.py) supplies the encoder, MLM transform and tied vocabulary projection. [PEFT](https://huggingface.co/docs/peft/v0.18.0/en/developer_guides/low_level_api) supplies adapter injection/serialization/merge. The source-unit alignment, task heads, monotonic edit lowering and contract decoder are **DWI's proposed design**, implemented here; upstream does not provide a trained DWI rewriting system.

The default recipe admits 512 complete tokens per pass, 2,048 host units, 64 span candidates and up to 8 insertion tokens per gap. These are explicit, configurable prototype representation budgets, not measured Latitude hardware limits. Input is never truncated. Moved/duplicated copies and nested evidence within the same BIO role need a richer representation; the prototype rejects those training cases. Cross-role overlap and discontinuous evidence are supported. The fixed question templates and 0.5 relation decision threshold are initial supervised decoding choices, not calibrated confidence scores.

Protected occurrences must remain intact: the planner cannot delete them or insert inside them. The decoder constructs operations from the predicted plan, without a whole-string diff. The TypeScript host still validates source/job identity, boundary references, literal provenance and operation conflicts. Neither the neural outcome nor its obligation frame approves anything or certifies preserved meaning. Harper/Markov review and explicit user approval remain in the existing flow.

## Training examples and tests

`export-examples.cjs` retains the original 24 seeds, 120 expanded cases, 90 rewrite-training cases and 96 gate cases. `task-head-seeds.cjs` adds 78 training contrasts and 12 validation requests: **366 training and 54 validation examples** in total. Use `--legacy` for the original 24, `--previous` for 144, `--through-rewrites` for 234, or `--through-gates` for the unchanged v9 corpus of 330. The same options are available on the evaluator. It builds source snapshots with the actual TypeScript contract and verifies gold edits before exporting JSONL. The cases include conditions, exceptions, negation, modality, quantities, ordering, ambiguity, overlapping/discontinuous evidence, protected code, emoji, CRLF, tabs and combining characters. Gate contrasts distinguish ordinary named targets from unresolved references, duplicated courtesy words from missing context, and joined words from already separated words. Task-head contrasts add minimal evidence boundaries alongside retained inclusive examples, target/reference and condition/scope distinctions, and joined `Update` forms alongside real misspellings and clean requests. Paired noun phrases rehearse both existing evidence conventions without changing earlier gold or adding trimming rules. Splits reject shared source text or group IDs; related templates exist across this instructional dataset. All previous validation prompts and answers remain unchanged and are reported separately from each new cohort. Validation informs development but never enters optimizer updates.

`test_prototype.py` uses the real ModernBERT implementation with a tiny random core and a byte-level fixture tokenizer to test gradients, frozen weights, two-pass sharing, exact decoding, coverage outcomes and checkpoint reload/merge. `test/modernbert-contract.cjs` sends its decoded results through the actual host contract/review flow and tests the trained tiny worker's lifecycle. Gold-logit tests isolate decoding; the 60-step tiny training run checks learning mechanics. Neither is evidence of pretrained-base rewrite quality.

`evaluate-checkpoint.cjs` evaluates actual decoded responses through the TypeScript host contract and reports exact rewrites, KEEP behavior, question types/boundaries and nonzero insertion precision/recall counts. `--baseline` and optional `--control` compare checkpoints sequentially on identical cases, with original/expanded cohorts separated. All workers unload between runs. Losses using different objectives are not directly comparable; decoded outcomes and head counts are. The evaluator never trims evidence or changes proposed text to improve scores.

The original checkpoint loads with version-1 features and its original objective. `--initialize-from` continues adapter/head training with a fresh optimizer; version-2 training expands the source projection with zero-initialized columns, preserving the initial predictions before training. `--legacy-objective` retains the old features/loss for the matched training control. No checkpoint is overwritten. Class balancing prevents numerous ordinary gaps or outside-span labels from diluting sparse insertion/boundary supervision; negative examples still teach KEEP and zero insertion.

Rewrite refinement retains balanced insertion-length supervision but uses ordinary per-unit edit loss plus a binary sequence loss to reduce over-deletion. A zero-initialized residual preserves the initial edit features. A learned source projection conditions each insertion slot on the original replaced span, or its neighbors for pure insertions; the frozen core and tied vocabulary are reused. All learned heads are serialized, including frozen heads. Rewrite training selects only edit/KEEP rows (169 in its recorded 234-case corpus); gate training uses all training rows, including actual clarifications. `--preserve-clarification` requires literal question parity, while `--preserve-successes` allows improvements to old mistakes and rejects losses of previously exact results.

`--structured-spans` adds 81 trainable BIO transition scores, initialized from smoothed **training-only** transition counts. Its sequence loss and Viterbi decoder make neighboring span decisions jointly; impossible BIO transitions are masked. This addresses observed fragmented clarification evidence without trimming whitespace, snapping boundaries or altering gold answers. Existing checkpoints retain their original greedy decoding unless upgraded and retrained. Validation examples are excluded from optimizer updates, but both validation cohorts informed this development iteration; neither is a final blind benchmark.

All commands below run **inside the owned `codex-vscode-linux` container**. Acquire/start/stage through `scripts/headless-vscode.sh` as specified in the root AGENTS.md. The existing 3 GiB ceiling, watcher and VPN settings apply. Python 3.11 and the venv are installed outside the staged workspace; restaging must not reuse old source or build output.

```sh
# After status, acquire, start, stage; OWNER is the returned owner token.
bash scripts/headless-vscode.sh run "$OWNER" pnpm install --frozen-lockfile
bash scripts/headless-vscode.sh run "$OWNER" /home/coder/.local/bin/uv pip install \
  --python /home/coder/.dwi-modernbert-venv/bin/python -r prototypes/modernbert/requirements.txt
bash scripts/headless-vscode.sh run "$OWNER" pnpm run test:modernbert
bash scripts/headless-vscode.sh run "$OWNER" pnpm run test:review
```

If Python is absent, [uv managed Python](https://docs.astral.sh/uv/guides/install-python/) can create the container-local Python 3.11 venv without system Python. Do not install or test on the host as a fallback. For other CPU platforms, select the appropriate CPU PyTorch wheel; this container uses the Linux aarch64 wheel.

For training with the actual pinned pretrained core (first load fetches that fixed base; worker inference is offline):

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/export-examples.cjs /tmp/dwi-modernbert-examples.jsonl
bash scripts/headless-vscode.sh run "$OWNER" env PYTHONPATH=prototypes/modernbert \
  /home/coder/.dwi-modernbert-venv/bin/python -m dwi_modernbert.train \
  --examples /tmp/dwi-modernbert-examples.jsonl --output /home/coder/dwi-models/experiment-001 --steps 1000 --structured-spans
```

For the exact staged experiment, see the comparison report: both branches continued the original checkpoint for 1,000 updates, then another 400 updates with fresh optimizers. Only the candidate enabled structured spans in the second stage. Use distinct output directories throughout. After training:

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/evaluate-checkpoint.cjs \
  --baseline /home/coder/dwi-models/modernbert-prototype-20261122-01a1f922 \
  --control /home/coder/dwi-models/modernbert-v3-control-01a1f922 \
  --checkpoint /home/coder/dwi-models/modernbert-v3-structured-01a1f922 \
  --previous --output /home/coder/dwi-models/modernbert-v3-comparison.json
```

Choose a new output directory; checkpoints are immutable and hash-checked. Hashes detect corruption and mismatched files, not malicious replacement of the entire manifest. The pretrained base is pinned separately. Adapter merge is supported and parity-tested in memory.

## FP32 ONNX parity

`onnx_parity.py` exports the v13 encoder with its insertion projection, the planning heads, and the span heads. Both encoder passes use the same graph. The existing tokenizer, source preparation, and deterministic decoder run unchanged on either side of the comparison.

Run from the repository root in the claimed Linux test container. Use a fresh scratch directory outside the VSIX and checkpoint directories. The proof used the existing Python environment with `onnx==1.20.1`, `onnxscript==0.5.6`, and `onnxruntime==1.24.3` installed on an isolated `PYTHONPATH`. For Node parity, install `onnxruntime-node@1.24.3` in a scratch prefix with optional provider installation scripts disabled and point `NODE_PATH` at that prefix's `node_modules`.

```sh
# Set PYTHON to the test interpreter and BASE and CHECKPOINT to the fixed local v13 inputs.
work=$(mktemp -d)
pnpm run compile
node prototypes/modernbert/export-examples.cjs "$work/examples.jsonl"
"$PYTHON" prototypes/modernbert/onnx_parity.py export --base "$BASE" --checkpoint "$CHECKPOINT" \
  --examples "$work/examples.jsonl" --graphs "$work/graphs"
for mode in torch onnx node; do
  "$PYTHON" prototypes/modernbert/onnx_parity.py "$mode" --base "$BASE" --checkpoint "$CHECKPOINT" \
    --examples "$work/examples.jsonl" --graphs "$work/graphs" --output "$work/$mode.jsonl"
done
for mode in onnx node; do
  "$PYTHON" prototypes/modernbert/onnx_parity.py compare --baseline "$work/torch.jsonl" --output "$work/$mode.jsonl"
done
```

The Linux ARM64 run matched complete rewrite and mapping responses for **54/54 validation fixtures and 366/366 training fixtures** in both ONNX runtimes. This checks equivalence to PyTorch on authored cases, including the existing candidate edits, questions, and mapping evidence. The Node probe invokes the native CPU binding while Python supplies and decodes the reference tensors.

The standalone worker in `src/core/modernbert` uses the native Hugging Face tokenizer and applies the same source-boundary, span, clarification, and exact-edit rules. It matched all 420 PyTorch fixtures and three probes at the 511, 512, and 513-token boundary on Linux ARM64. The 513-token probe returned explicit unsupported results for both operations.

Build the target VSIX from the verified partitioned graph directory with `DWI_ONNX_GRAPHS` and the v13 checkpoint with `DWI_BUILD_CHECKPOINT`. Keep the export tools in the isolated Python environment. Install the pinned Node dependencies inside the build environment with `pnpm install --frozen-lockfile --ignore-scripts` for the CPU-only package. The bundler verifies the graph, external weight and tokenizer hashes and stages only the target's native libraries. Use a native build environment for each target.

```sh
"$PYTHON" prototypes/modernbert/partition_onnx.py "$work/graphs" "$work/vsix-graphs"
export DWI_ONNX_GRAPHS="$work/vsix-graphs" DWI_BUILD_CHECKPOINT="$CHECKPOINT"
pnpm run vscode:prepublish
node prototypes/modernbert/compare-onnx-worker.cjs out/modernbert "$work/examples.jsonl" "$work/torch.jsonl"
```

The prototype service can be injected without changing the application's default backend:

```ts
const model = new ModernBertWorker({ python: absolutePythonPath,
  workingDirectory: absolutePrototypeDirectory, checkpoint: absoluteCheckpointPath });
const workflow = new ReviewWorkflow({ rewrite: model.rewrite });
// On owning extension/test lifecycle exit:
workflow.cancel();
await model.dispose();
```

The next efficacy targets are the new `Review that translator.` question-type error, the missed `Updat the auditor.` correction, and five new training rewrite failures listed in the task-head report, alongside broader independently authored evaluation and multi-token replacements. The five previously tracked errors are fixed. Insertion placement, question boundaries and final text are measured separately; success on one does not imply success on the others. CPU quantization/ONNX export, application packaging of fixed weights and native Latitude measurements follow; unavailable Latitude hardware does not block the architecture work.
