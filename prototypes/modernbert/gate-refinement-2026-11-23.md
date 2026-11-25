# Clarification gate and spacing refinement — 23 November 2026

The three known gate failures are corrected. On the unchanged original validation set, exact rewrites improve from **8/10 to 10/10**, KEEP from **7/8 to 8/8**, and exact clarification questions/evidence from **8/12 to 10/12**. The final candidate preserves **all 285 previously exact results** across the paired development corpus. It remains an explicitly selected prototype; the extension's default backend and explicit approval flow are unchanged.

## Implementation

The earlier outcome classifier independently chose rewrite, unchanged or clarification, allowing it to veto a correct edit plan. The new learned gate decides **missing context or use the edit plan**. A resolved empty plan becomes unchanged; a resolved nonempty plan becomes a proposal. The gate receives pooled contextual/source-aware features and summaries of unresolved-evidence scores. A separate residual adjusts only the unresolved BIO channel. Input and hidden normalization prevent the dominant activations seen in the first experiment.

Both residuals start at zero. Training updates these heads and insertion lengths, while freezing the pretrained core, shared adapter, source projection, deletion sequence, rewrite GRU, generated-word selection, question types, relations, modalities and other BIO roles. The new heads add 600,843 parameters; 614,676 parameters train in this phase, including the existing insertion-length head. The full model has 154,894,779 parameters, including the existing 811,008 adapter parameters.

The decoder still prioritizes predicted unresolved evidence. A request classified as needing context without a source-backed question remains unsupported. No allowlist, text-specific inference rule, evidence trimming or post-generation whitespace cleanup was added. Predictions still compile into exact source-coordinate edits, pass the host contract and enter review for explicit approval.

Saved-weight comparisons confirm that **all 88 adapter tensors and 36 frozen head tensors are bit-identical to v4**. Only insertion-length weights and the new gate heads differ. Frozen weights protect the learned rewrite mechanism; the separate decoded-result comparison checks its resulting behavior.

## Data and training

The current corpus has **288 training and 42 validation examples**. All 234 previous rows, including all 30 original validation prompts and gold results, remain byte-for-byte unchanged. Their digest is still `6ffce5439278df3f7fc834ef9fd77f6dcfd9c2d3e9c62f319619fbe741b43468`.

The gate corpus adds 84 training cases and 12 validation cases. It contrasts named targets with unresolved references, joined words with correct spacing, duplicated courtesy words with clean requests, and explicit prohibitions with actual missing context. Additional training rehearses quantities, protected literals and multiword ambiguity. Six repeated scope prompts were subsequently replaced with full clauses such as “where updates are required” to correct fragmented evidence.

The selected training lineage is:

| Phase | Starting checkpoint | Updates | Learning rate | Corpus |
| --- | --- | ---: | ---: | --- |
| v7: evidence-conditioned binary gate | v4 rewrite checkpoint | 2,000 | 0.0003 | 264 train / 42 validation |
| v8: quantity/literal and multiword rehearsal | v7 | 2,000 | 0.0001 | 288 train / 42 validation |
| **v9: complete scope clauses** | v8 | 2,000 | 0.00005 | 288 train / 42 validation; six training prompts revised |

Each phase used a fresh AdamW optimizer, seed 17, weight decay 0.01 and gradient clipping 1.0. The fixed base remains `answerdotai/ModernBERT-base` at revision `8949b909ec900327062f0ebf497f51aef5e6f0c8`. No checkpoint was overwritten.

The earlier three-way residual experiments and intermediate binary checkpoints were rejected by the success-preservation check: v5 lost three exact results, v6 three, v7 two, and v8 one clarification boundary. Their reports are retained, with hashes and regression IDs in the machine-readable comparison. V9 passes.

These are authored development cases with related templates across splits. Validation informed successive implementation and training-data decisions, but never entered optimizer updates. This is a comparison of the combined change against the requested checkpoint, not a blind benchmark or an equal-update ablation.

## Results

Both checkpoints ran sequentially through the actual offline worker and TypeScript edit contract on the same final 330-case corpus.

| Measurement on the original 30 validation cases | v4 baseline | v9 candidate |
| --- | ---: | ---: |
| Exact complete rewrites | 8/10 | **10/10** |
| Correct KEEP response | 7/8 | **8/8** |
| Exact text, including KEEP | 15/18 | **18/18** |
| Correct result kind | 27/30 | **30/30** |
| Exact clarification question and evidence | 8/12 | **10/12** |
| Exact insertion location and token count | 7/8 | **8/8** |
| Exact deletion plans, including KEEP | 18/18 | **18/18** |
| Generated fragments with the gold plan | 8/8 | **8/8** |
| Host-valid responses | 30/30 | 30/30 |

The three known failures now produce:

- `Please please review the warning.` → `Please review the warning.`
- `Reviewthe serializer.` → `Review the serializer.`
- `Never remove the audit trail.` → unchanged.

The previously incomplete evidence for `Please fix the unspecified handler.` and `Deploy schema.ts when sufficiently stable.` now matches the gold spans. The scope-clause regression found in v8 is also corrected.

| Measurement on the 12 added validation cases | v4 baseline | v9 candidate |
| --- | ---: | ---: |
| Exact rewrites | 2/4 | **4/4** |
| Correct KEEP response | 3/4 | **4/4** |
| Exact question and evidence | 2/4 | **2/4** |
| Exact question evidence boundaries | 4/4 | **4/4** |
| Correct result kind | 9/12 | **12/12** |

Across all 42 validation cases, complete rewrites are **14/14**, KEEP **12/12**, and exact questions with evidence **12/16**. All 330 candidate responses have the correct result kind, but this does not mean every generated word or question type is correct. All 285 baseline-exact text/question results remain exact; all 88 previously correctly routed clarification cases still request context. The original training rewrites, KEEP cases and clarifications remain exact.

Insertion and deletion diagnostics use predicted plans. Generated-fragment diagnostics use the gold plan; final-text scores use fully predicted plans. Each validation insertion fragment occupies one tokenizer token, so this run does not establish broad multi-token generation quality.

## Remaining model errors

Four validation outputs are still inexact:

- `Patch the affected component.` and `Use the previous approach.` include “the” in their evidence, while the original gold excludes it. Other training targets include the article; gold annotations were not changed or trimmed to improve the score.
- `Review that subsystem.` selects the reference question instead of the target question.
- `Run exporter.ts when appropriate.` selects the scope question instead of the condition question. Both added cases have exact evidence boundaries; the question-type head was frozen.

One newly added **training** rewrite also remains wrong: `Updatethe formatter.` produces `Upereviewhe formatter.` instead of `Update the formatter.`. Its insertion-length supervision is correct, but the frozen deletion planner selects a wrong span, which changes the second-pass scaffold. The baseline did not have an exact result for this case. This remains a concrete target for the next rewrite refinement; the current work does not claim universal spacing repair.

Host-contract acceptance verifies structural validity and provenance, not semantic correctness. The model cannot approve these proposals; the existing review and explicit user-confirmation requirements remain in force.

## Tests and operating conditions

All tests, training and inference used the owned `codex-vscode-linux` container. The final source passed:

| Check | Result |
| --- | --- |
| `npm run test:modernbert` | **24 Python + 5 Node/worker tests passed**, including all 330 gold contract examples, frozen-path training/reload, tiny training, cancellation and disposal |
| `npm run test:review` | **27 tests and all existing review regression batches passed**, including 120 mutating phase/command cases |
| `scripts/test_dwi_instance_queue.py` | **5 tests passed** using isolated queue state |
| Actual VS Code 1.109.0 Extension Host | **2 tests passed**, including exact edits and explicit confirmation |
| Source identity | **49 source/configuration/test hashes matched** the staged container |
| Artifact preservation | Baseline manifest unchanged; frozen tensors compared exactly |
| Whitespace check | `git diff --check` passed |

The Extension Host used the pinned local binary, temporary user/extension directories and the test-cli runner with the compiled project tests. Chromium's sandbox stayed enabled. DBus/GPU initialization warnings appeared in this minimal Linux environment; the Extension Host tests completed successfully. This was Linux virtual-display validation, not an installed-VSIX walkthrough or native macOS/Latitude validation.

The explicit 3 GiB ceiling, warning-only watcher and default shared memory remained unchanged. A status sample showed 2.59 GiB usage during training; this is not a measured peak. All cgroup low/high/max/OOM counters stayed zero, with no new memory alerts. The monitoring-unavailable entry dated 21 November was historical. NordVPN and its settings were left unchanged. The owner claim was released after completion.

## Artifacts and reproduction

[Machine-readable comparison](gate-comparison-2026-11-23.json) includes cohort metrics, head diagnostics, all validation predictions/gold expectations, the training failure, rejected experiments and artifact hashes. [Validated source hashes](gate-validated-source-2026-11-23.sha256) identify the final tested implementation. Documentation and result artifacts were written afterward.

These paths are inside the container:

- Selected checkpoint: `/home/coder/dwi-models/modernbert-v9-gates-clauses-01a1f922`
- Baseline: `/home/coder/dwi-models/modernbert-v4-rewrites-01a1f922`
- Training report: selected checkpoint path plus `.report.json`
- Current corpus: `/home/coder/dwi-models/modernbert-gates-v9-20261123-seeds.jsonl`
- Full comparison: `/home/coder/dwi-models/modernbert-v9-comparison.json`
- Training/test log: `/home/coder/dwi-models/modernbert-v9-training-tests.log`
- Runtime test log: `/home/coder/dwi-models/modernbert-gate-runtime-tests.log`

| Evidence | SHA-256 |
| --- | --- |
| Selected manifest | `099217b980a48b8e743a3c9506d1b32e1f373423e5d58ca30c51f488fa00e991` |
| Preserved baseline manifest | `fd6d94095f189fcf63a673013536a6950593bd92b4cff12e23076faa9a55ebb3` |
| Final dataset | `3bb908c17d95c3f6ff9b34d8a76f139885506cd181962c99220166af13c90821` |
| Full comparison | `527b31e54fd1e00fafa2787aea82a0d7a1e207f6dc901cfa1f83b069bee97e97` |
| Training/test log | `a1cd941d58a337c2d7898c173a1822372fc03172ebc7451879388b3c8c17cf47` |
| Final staging archive | `58baed32eac08567903ee7c4b7d4c20960528145da8ead5936c50a6a56d15ac3` |

To reproduce the final phase from its retained precursor, follow the root acquire/start/stage rules, install dependencies and compile in the container, then use new output paths:

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/export-examples.cjs /tmp/dwi-gates.jsonl --through-gates
bash scripts/headless-vscode.sh run "$OWNER" env PYTHONPATH=prototypes/modernbert TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 \
  /home/coder/.dwi-modernbert-venv/bin/python -m dwi_modernbert.train \
  --examples /tmp/dwi-gates.jsonl --initialize-from /home/coder/dwi-models/modernbert-v8-gates-rehearsed-01a1f922 \
  --refine-gates --steps 2000 --learning-rate 0.00005 --output /home/coder/dwi-models/repeat-gate-refinement
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/evaluate-checkpoint.cjs \
  --baseline /home/coder/dwi-models/modernbert-v4-rewrites-01a1f922 \
  --checkpoint /home/coder/dwi-models/repeat-gate-refinement --through-gates --preserve-successes \
  --output /home/coder/dwi-models/repeat-gate-comparison.json
```
