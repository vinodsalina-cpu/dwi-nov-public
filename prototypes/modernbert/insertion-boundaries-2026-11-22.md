# Insertion planning and clarification boundaries — 22 November 2026

The shared ModernBERT adapter and task heads were retrained on an expanded corpus, starting from the preserved first checkpoint. The improved candidate learns insertion locations/lengths and contiguous clarification evidence substantially better. Complete rewrites remain weak: incorrect deletion spans and inserted tokens prevent most validation rewrites from matching their targets. The application's default backend and explicit approval flow are unchanged.

## Changes and experiment

- Expanded authored data from 24 to **144 examples: 114 training, 30 validation**. Cases include typo replacement, missing spaces, terminal punctuation, redundant words, protected paths, Unicode, CRLF/tab boundaries, five clarification types, and resolved-vs-ambiguous contrasts.
- Added eight source-unit features for whitespace, character categories, tokenizer/word boundaries and protected occurrences. The original source projection is expanded with zero-initialized columns, preserving its predictions before further training.
- Balanced observed classes independently in edit, insertion-length and BIO role losses, so ordinary empty gaps do not overwhelm sparse insertions.
- Added **81 trainable BIO transition scores** with sequence likelihood and Viterbi decoding after observing fragmented clarification evidence. Transition initialization uses training labels only. There is no whitespace trimming, boundary snapping or gold-answer modification.
- Kept the same frozen ModernBERT-base revision, rank-8 shared LoRA and frozen tied vocabulary. The candidate has **811,008 adapter parameters and 4,471,116 trainable parameters total**; the control has 4,464,891 trainable parameters.

Both branches start from the original 100-update checkpoint. Each then receives **1,000 + 400 updates** on the same expanded training split, with seed 17, AdamW learning rate 0.0003, weight decay 0.01, gradient clipping 1.0 and fresh optimizers at both continuation stages. The candidate uses feature version 2 and balanced losses for both stages, enabling structured BIO in the final 400 updates. The control retains feature version 1 and the original objective/greedy decoding throughout. The comparison controls for additional data and update count; it does not isolate the causal contribution of each individual feature.

All training and inference ran sequentially on the container's Linux ARM64 CPU, with two threads. No second pretrained core was added.

## Validation comparison

All three checkpoints were evaluated on the **same 30 authored validation examples**, through the actual offline worker and TypeScript host edit contract.

| Measurement | Original checkpoint | Matched expanded-data control | Improved candidate |
| --- | ---: | ---: | ---: |
| Correct nonzero insertion location **and token count** | 0/8 | 5/8 | **8/8** |
| Predicted nonzero gaps on supervised edit/KEEP examples | 0 | 9 | 8 |
| Exact question template **and all evidence boundaries** | 0/12 | 3/12 | **8/12** |
| Exact complete rewrites | 2/10 | 1/10 | **1/10** |
| Correct KEEP responses | 6/8 | 6/8 | **7/8** |
| Correct decoded outcome kind | 11/30 | 25/30 | **27/30** |
| Responses accepted by the host contract | 30/30 | 30/30 | 30/30 |

The eight candidate insertion predictions are all at the gold positions with the gold token counts. This measures the planner head, independently of the outcome gate, deletion decisions and inserted-token selection. It does **not** mean eight correct rewritten sentences. Host acceptance includes valid `unsupported` responses; it verifies contract structure/provenance, not meaning.

The original six validation cases and new 24 cases are also reported separately:

| Cohort / measurement | Original | Control | Candidate |
| --- | ---: | ---: | ---: |
| Original: exact text, including KEEP | 2/4 | 0/4 | 1/4 |
| Original: exact clarification | 0/2 | 0/2 | 0/2 |
| Expanded: exact text, including KEEP | 6/14 | 7/14 | 7/14 |
| Expanded: exact clarification | 0/10 | 3/10 | **8/10** |

Training-set exact clarification improved from 0/35 to **35/35**, versus 13/35 for the control. Candidate training insertion lengths are correct at 34/35 gold gaps, with 37 predicted nonzero gaps. Candidate training rewrites match 19/43 targets, versus 27/43 for the control: **the candidate is not an across-the-board quality improvement**.

The first candidate stage already reached 8/8 validation insertion lengths but only 3/12 exact clarifications. After the sequence-head stage, exact clarifications reached 8/12. That is consistent with better boundary modeling; the extra 400 updates also contributed, so this is not a pure sequence-head ablation.

Related templates occur across splits, although exact source text and group overlap are rejected. Validation rows never entered optimizer updates or transition-count initialization. Both validation cohorts informed this development iteration, including the decision to address fragmented BIO spans. These are development results on authored cases, not a blind general-language benchmark.

## Concrete behavior and remaining work

- `Verify events.ts` now produces exactly `Verify events.ts.`.
- `Choose the most appropriate policy.` now selects the complete `the most appropriate policy` span and the decision question. The control emitted an additional whitespace-only question.
- `Follow\tthat earlier suggestion.` now selects one exact reference span; the control fragmented it.
- Two expanded clarification cases still select only `unspecified` instead of `the unspecified handler`, and only `sufficiently` instead of `sufficiently stable`.
- Both original clarification cases now choose the right question type but include the leading article (`the affected component` / `the previous approach`), while their gold spans omit it. Expanded annotations include articles in several comparable cases. This exposes an annotation-convention inconsistency; the original gold and strict scores were preserved.
- Correct insertion lengths do not fix generation: `Reviw database.ts.` becomes `Ver database.ts.`. Incorrect deletion also remains: `Inspect schema.ts prior to release.` becomes `Inspect schema.tsbefore release.`; a Unicode example loses its emoji. The contract preserves actual operations and protected literals but cannot infer the intended meaning.
- `Never remove the audit trail.` still returns unsupported because clarification was predicted without evidence. No KEEP example was rewritten, but unsupported/clarification responses still count as failures.

The next focused training experiment should address deletion-boundary consistency and inserted-token selection jointly, using the existing copy/edit contract, while adjudicating a consistent article policy for clarification evidence. Retain the stronger sequence head and compare changes against both saved branches. These findings do not require changing the pretrained core.

## Container checks

| Check | Result |
| --- | --- |
| `npm run test:modernbert` | **19 Python + 5 Node/worker tests passed**, including tiny training, all 144 gold contract cases, structured decoding versus exhaustive paths, gradients, legacy upgrade parity and checkpoint reload |
| `npm run test:review` | **27 contract/integration tests plus all review regressions passed**, including 120 phase/command cases |
| `scripts/test_dwi_instance_queue.py` | **5 tests passed** using isolated test state |
| Pinned VS Code 1.109.0 Extension Host | **2 tests passed**, including exact contract edits gated by explicit confirmation |
| Source identity | **47 code/configuration/test file SHA-256 values matched** between the host worktree and staged container after final evaluation |
| All real checkpoint responses | **144/144 per checkpoint accepted by the host contract**; workers unloaded between checkpoints |

The Extension Host used the actual pinned VS Code binary, a temporary profile/extensions directory and the test-cli runner, with Chromium's sandbox enabled. The default test-electron launcher adds a sandbox-disabling flag, so the binary was launched directly with the same compiled test files, workspace and Mocha settings. A Node-only address-family selection adjustment allowed the official binary downloader to connect; no VPN, OS routing or DNS settings changed.

The container retained its **3 GiB ceiling**, warning-only memory watcher and default shared memory. Cgroup low/high/max/OOM/OOM-kill counters remained zero. A status sample during evaluation showed 2.43 GiB container usage; this is a sample, not a measured peak or a Latitude bound. The displayed 21 November monitoring-unavailable alert was historical, with no new alert during this run. No native macOS UI, installed-VSIX walkthrough or Latitude test is claimed. NordVPN settings and connection were not altered.

## Artifacts and reproduction

The [machine-readable comparison](comparison-2026-11-22.json) contains cohort totals, head metrics, manifest hashes, and all three models' validation outputs with the unchanged gold expectations. The full 144-case comparison remains inside the container at `/home/coder/dwi-models/modernbert-v3-comparison.json`.

| Artifact inside container | Manifest SHA-256 |
| --- | --- |
| `/home/coder/dwi-models/modernbert-prototype-20261122-01a1f922` | `b314a76f921a6d38d7903920d0e9a4a7ac15096ed8c348c940215aaad6510207` |
| `/home/coder/dwi-models/modernbert-v3-control-01a1f922` | `93af9d2a401ea8d50e628128257a2294d16929549aabcc7768dea85ac82adc14` |
| `/home/coder/dwi-models/modernbert-v3-structured-01a1f922` | `cec106c5fc88fa5df30c5177274df0ffbb87b27987216cc7fb9fb1d570b3b4db` |

Expanded dataset SHA-256: `ffd42907b2b3d66b47b7eba63f0c39bcd734d5d351f5f34b4ac9543028852e09`.
Full comparison SHA-256: `1c3f1fee46fd12f69801030c979dff80de54d00e9332577088e525b725b8875c`.
Final tested staging archive SHA-256: `9f0074a0d0cf6a11b0f068a93d934c949bc05b54388625713e659de158f19678`; documentation/results were added afterward, with source hashes checked independently.

Training reports sit next to each checkpoint as `<checkpoint>.report.json`. Intermediate immutable checkpoints are `modernbert-v2-balanced-01a1f922` and `modernbert-v2-control-01a1f922`, under the same model directory. The original checkpoint manifest remained unchanged.

After following the ownership/start/stage/dependency steps in the [README](README.md), use new checkpoint directory names:

```sh
# Every line executes inside the owned container through the helper.
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/export-examples.cjs /tmp/dwi-expanded.jsonl --previous
bash scripts/headless-vscode.sh run "$OWNER" env PYTHONPATH=prototypes/modernbert TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 \
  /home/coder/.dwi-modernbert-venv/bin/python -m dwi_modernbert.train \
  --examples /tmp/dwi-expanded.jsonl --initialize-from /home/coder/dwi-models/modernbert-prototype-20261122-01a1f922 \
  --steps 1000 --output /home/coder/dwi-models/repeat-candidate-stage1
bash scripts/headless-vscode.sh run "$OWNER" env PYTHONPATH=prototypes/modernbert TOKENIZERS_PARALLELISM=false HF_HUB_OFFLINE=1 \
  /home/coder/.dwi-modernbert-venv/bin/python -m dwi_modernbert.train \
  --examples /tmp/dwi-expanded.jsonl --initialize-from /home/coder/dwi-models/repeat-candidate-stage1 \
  --steps 400 --structured-spans --output /home/coder/dwi-models/repeat-candidate-stage2
```

Repeat both stages from the original checkpoint for the control with `--legacy-objective` on both commands, no `--structured-spans`, and separate output names. Both branches use seed 17 by default. Compare with the README's sequential evaluator command, supplying the repeated checkpoints. Saved manifests retain the immediate parent digest; do not overwrite earlier checkpoints.
