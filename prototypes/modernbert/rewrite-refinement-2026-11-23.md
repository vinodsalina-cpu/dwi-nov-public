# Rewrite refinement — 23 November 2026

Complete rewrites on the unchanged validation set improved from **1/10 to 8/10**, while exact clarification stayed **8/12**. This checkpoint addresses incorrect deletion spans and loss of original-word information during insertion. It remains an explicitly selected prototype; the extension's default backend, exact-edit contract and human approval flow are unchanged.

## Implementation

The earlier second pass saw a scaffold with the source word removed. Different misspellings could therefore yield identical masked inputs despite requiring different replacement words. The new insertion head receives a learned projection of the original replaced span's features alongside the masked-slot state. Pure insertions use the neighboring source units. This reuses the first pass and the same pretrained core; it adds no second model and does not copy a gold answer into inference.

A small bidirectional GRU consumes contextual source features and UTF-8 byte embeddings pooled within each host-selected source unit. Its residual feeds the deletion and insertion-length heads. Deletion uses a learned binary KEEP/DELETE sequence, ordinary per-unit cross-entropy and sequence likelihood. This replaces the previous balanced independent deletion objective, which over-deleted spaces, neighboring letters and emoji. Predictions are compiled into exact original-coordinate edits; no word snapping, whitespace cleanup or whole-text diff is applied.

**The learned interpretation path is frozen in this phase:** the shared LoRA adapter, source projection, BIO transitions, role/relation/modality/question heads and outcome classifier retain their saved weights. Rewrite heads and the MLM transform/bias train around them. This is a deliberate training phase, not a new external model or a claim that the adapter was retrained here. Save/load now persists all learned heads, including those frozen for this phase.

The new heads add 808,548 parameters. The full candidate contains 154,293,936 parameters; **1,464,879 were trainable** in this run. The existing 811,008 shared-adapter parameters and the pretrained tied vocabulary stayed frozen.

## Data and training

Added 90 authored training cases: 36 typo corrections, 36 corresponding clean-word cases, and 18 redundant-word deletions. Different verbs share the same surrounding scaffold; prefixes include emoji, tabs and CRLF. This directly trains use of the original word and preservation of neighboring source units.

The full corpus now contains **204 training and 30 validation cases**. Rewrite refinement trains on the 169 edit/KEEP rows. The 35 training clarification cases remain evaluation checks. The previous 144-case corpus is byte-for-byte reproducible with `--previous`; its digest still matches the prior report. All 30 validation prompts and gold answers were retained.

Training started from `modernbert-v3-structured-01a1f922` and used **1,600 additional updates**, seed 17, AdamW learning rate 0.0003, weight decay 0.01 and gradient clipping 1.0. The frozen base is still `answerdotai/ModernBERT-base` at revision `8949b909ec900327062f0ebf497f51aef5e6f0c8`. No checkpoint was overwritten.

## Results

Both checkpoints ran sequentially through the real offline worker and TypeScript host contract on identical requests.

| Measurement on the same validation cases | Previous checkpoint | Refined checkpoint |
| --- | ---: | ---: |
| Exact complete rewrites | 1/10 | **8/10** |
| Exact text including KEEP | 8/18 | **15/18** |
| Exact deletion plans, including KEEP | 10/18 | **18/18** |
| Generated fragments with the gold plan | 3/8 | **8/8** |
| Exact insertion location and token count | 8/8 | **7/8** |
| Exact clarification question and evidence | 8/12 | **8/12** |
| Correct KEEP response | 7/8 | **7/8** |
| Host-valid responses | 30/30 | 30/30 |

Deletion previously selected 75 source units where the gold plans deleted 46. The refined planner selects exactly those 46 units, with no additional deletions in these validation cases. Fragment generation is teacher-forced in its diagnostic row; complete-rewrite scores use fully predicted plans. The eight validation insertion fragments each occupy one tokenizer token, so these results do not establish broad multi-token generation quality.

The insertion regression is one missed space in `Reviewthe serializer.`. Its existing interpretation gate already returns unsupported because it predicts clarification without source evidence. The refined model preserves that response. The regression remains recorded; it does not affect the eight successful complete rewrites.

| Cohort | Previous exact rewrites | Refined exact rewrites | Exact clarifications, both |
| --- | ---: | ---: | ---: |
| Original six validation cases | 0/2 | 1/2 | 0/2 |
| Expanded 24 validation cases | 1/8 | 7/8 | 8/10 |

All 97 training rewrites and 72 training KEEP cases now match their targets. All 35 training clarification cases retain exact questions and evidence. Training fit is reported separately from validation.

Concrete corrected outputs include:

- `Reviw database.ts.` → `Review database.ts.` (previously `Ver database.ts.`).
- `Please verfy session.ts after approval.` → `Please verify session.ts after approval.`.
- `Inspect schema.ts prior to release.` → `Inspect schema.ts before release.`, preserving the separating space.
- `😀 Reviw café.ts.` → `😀 Review café.ts.`, preserving the emoji and combining accent.
- `Please\r\nupdat schema.ts.` → `Please\r\nupdate schema.ts.`, preserving CRLF.

Two rewrite failures remain in the frozen interpretation gate: `Please please review the warning.` asks an unnecessary target question, and `Reviewthe serializer.` returns unsupported. The existing KEEP failure on `Never remove the audit trail.` also remains unsupported. The four inexact clarification cases from the prior checkpoint are unchanged.

A saved-weight comparison verified **all 88 adapter tensors and 16 interpretation-head tensors are identical** to the previous checkpoint. The end-to-end parity check covered **48 expected or previously emitted clarification cases with zero changes**. All 234 responses from each model passed the host contract, including valid unsupported outcomes; contract acceptance is not a semantic-quality score.

These are development results on authored cases with related templates across splits. Validation informed the implementation choices but never entered optimizer updates. This run compares the combined implementation/data/training change against the requested checkpoint; it is not an equal-update ablation isolating each new component.

## Validation and operating conditions

Every test and training run used the owned `codex-vscode-linux` container, Linux ARM64 CPU with two threads. No host tests or native Latitude measurements were used.

| Check | Result |
| --- | --- |
| `npm run test:modernbert` | **22 Python + 5 Node/worker tests passed**, including 234 exact gold contract examples, sequence decoding versus exhaustive paths, source conditioning, frozen-path training/reload, tiny training and cancellation/disposal |
| `npm run test:review` | **27 tests and all existing review regressions passed**, including 120 mutating phase/command cases |
| `scripts/test_dwi_instance_queue.py` | **5 tests passed**, using isolated test state |
| VS Code 1.109.0 actual Extension Host | **2 tests passed**, including exact edits and explicit confirmation |
| Source identity | **48 source/configuration/test file hashes matched** the staged container |
| Previous artifacts | Original manifest unchanged; frozen learned weights compared exactly |

The Extension Host used the pinned local binary, isolated temporary user/extension directories and the test-cli runner with the project's compiled tests and Mocha settings. Chromium's sandbox remained enabled; the default launcher that adds `--no-sandbox` was not used. No installed-VSIX GUI walkthrough is claimed.

The 3 GiB ceiling, warning-only memory watcher and default shared memory remained in place. A training status sample showed 2.57 GiB container usage; it is not a measured peak or a Latitude estimate. Cgroup low/high/max/OOM counters stayed zero, with no new memory alerts. The displayed 21 November monitoring-unavailable entry was historical. NordVPN and its settings were left unchanged.

## Retained artifacts

[Machine-readable comparison](comparison-2026-11-23.json) includes cohort metrics, diagnostic heads and every validation output with gold expectations. [Validated source hashes](validated-source-2026-11-23.sha256) identify the tested implementation.

These runtime paths are inside the container:

- Candidate: `/home/coder/dwi-models/modernbert-v4-rewrites-01a1f922`
- Previous checkpoint: `/home/coder/dwi-models/modernbert-v3-structured-01a1f922`
- Training report: candidate path plus `.report.json`
- Corpus: `/home/coder/dwi-models/modernbert-rewrite-20261123-seeds.jsonl`
- Full 234-case comparison: `/home/coder/dwi-models/modernbert-v4-comparison.json`
- Weight-preservation check: `/home/coder/dwi-models/modernbert-v4-preservation.json`
- Complete test log: `/home/coder/dwi-models/modernbert-v4-tests.log`

| Evidence | SHA-256 |
| --- | --- |
| Candidate manifest | `fd6d94095f189fcf63a673013536a6950593bd92b4cff12e23076faa9a55ebb3` |
| Preserved previous manifest | `cec106c5fc88fa5df30c5177274df0ffbb87b27987216cc7fb9fb1d570b3b4db` |
| Expanded dataset | `6ffce5439278df3f7fc834ef9fd77f6dcfd9c2d3e9c62f319619fbe741b43468` |
| Full comparison | `6f9ab160306536bd4d205c839a1149e6ec349e061ba5398b5bc96be51b30e659` |
| Test log | `ef7856451400089031cc2d74d7ffed05b0f0fa80e9408349775b0ad827459450` |
| Final tested staging archive | `4237a0d03594f93f89d557808402023c5d5046ba8ad8c9f2d0f5d1c248db3c77` |

Documentation and result artifacts were written afterward; the code/configuration hashes identify the tested source independently.

## Reproduce

Follow the [README](README.md) and root ownership/start/stage rules first, then install dependencies and compile inside the container. Use a new output directory:

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/export-examples.cjs /tmp/dwi-rewrite.jsonl --through-rewrites
bash scripts/headless-vscode.sh run "$OWNER" env PYTHONPATH=prototypes/modernbert TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 \
  /home/coder/.dwi-modernbert-venv/bin/python -m dwi_modernbert.train \
  --examples /tmp/dwi-rewrite.jsonl --initialize-from /home/coder/dwi-models/modernbert-v3-structured-01a1f922 \
  --refine-rewrites --steps 1600 --output /home/coder/dwi-models/repeat-rewrite-refinement
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/evaluate-checkpoint.cjs \
  --baseline /home/coder/dwi-models/modernbert-v3-structured-01a1f922 \
  --checkpoint /home/coder/dwi-models/repeat-rewrite-refinement --through-rewrites --preserve-clarification \
  --output /home/coder/dwi-models/repeat-rewrite-comparison.json
```

The next focused work is the remaining interpretation/clarification gate errors and a broader independently authored rewrite evaluation, including multi-token replacements. The current result supports keeping the source-conditioned rewrite heads and learned deletion sequence.
