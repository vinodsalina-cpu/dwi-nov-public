# ModernBERT prototype validation — 22 November 2026

All execution was inside the owned `codex-vscode-linux` container (Linux ARM64 CPU, 2 CPUs, 3 GiB ceiling). NordVPN, Chromium sandbox settings and `/dev/shm` were unchanged. The warning-only memory watcher remained enabled; cgroup low/high/max/OOM counters stayed zero. Its displayed 21 November monitoring-unavailable entry was historical. The claim was released after the work.

## Implementation checks

| Check | Result |
| --- | --- |
| `npm run test:modernbert` | 15 Python tests + 5 Node/worker integration tests passed; 60-step tiny training completed |
| `npm run test:review` | 27 contract/integration tests and all existing review regressions passed, including 120 phase/command cases |
| Actual pinned ModernBERT-base | All 24 examples aligned; forward/backward/optimizer step completed; frozen vocabulary unchanged |
| Saved real checkpoint | Loaded offline through the owned TypeScript/Python worker; all 24 decoded responses passed the actual host contract |
| Source identity | SHA-256 comparison matched all 17 relevant source/test/requirements/package files between host and staged container |

Gold-logit fixtures validate exact decoding, source copies and evidence frames. The trained tiny model validates gradients and artifact/lifecycle behavior. These checks are distinct from learned task accuracy below. No installed-extension GUI or native Latitude test was performed for this prototype.

The real-tokenizer check found that ModernBERT's `[MASK]` token has `lstrip=True`, so its offset can include preceding whitespace. Slot alignment now tracks the inserted occurrence inside the returned token range, while excluding literal `[MASK]` occurrences retained from the source. A regression test reproduces this behavior without requiring a model download.

The short pretrained-base training-step process peaked at **1,229,456 KiB RSS**, approximately **1.17 GiB**, with an 11-token source and 3 insertion slots. This is a Linux ARM64 process measurement, not a full-context memory bound or Latitude benchmark. The actual model has 811,008 shared LoRA parameters and 4,464,891 trainable parameters including the task heads and existing MLM transform/bias.

## First real training run

Fixed base: `answerdotai/ModernBERT-base`, revision `8949b909ec900327062f0ebf497f51aef5e6f0c8`. Seed 17, AdamW learning rate 0.0003, 100 updates over 18 authored training examples; six separate validation examples. The recipe and library versions are saved in the manifest.

| End-to-end measurement | Training seeds | Validation seeds |
| --- | ---: | ---: |
| Host accepts response shape/provenance | 18/18 | 6/6 |
| Correct decoded outcome kind | 14/18 | 3/6 |
| Exact target text | 7/13 | 2/4 |
| Exact question template **and evidence boundaries** | 0/5 | 0/2 |
| Correct nonzero insertion length | 1/5 gaps | 0/1 gaps |

Host acceptance includes explicit `unsupported` responses and does not establish semantic correctness. Validation text successes were the redundant-word deletion and a KEEP case. The typo replacement was missed, and a prohibition KEEP case incorrectly requested clarification without evidence and therefore returned `unsupported`.

Four training clarification cases selected the correct question template, but their evidence included an extra leading space; the fifth missed its evidence. The two validation clarification cases respectively missed evidence and chose the wrong question type. This makes boundary precision and question selection measurable follow-up targets rather than treating all clarification failures as equivalent.

Teacher-forced insertion loss fell substantially, while decoded plans still omitted most nonzero insertion lengths. Some resulting proposals deleted an action without inserting its replacement. The source contract preserved exact operations and protected literals, but could not certify the meaning of these proposals; explicit review remained required. **This checkpoint is an experiment, not a replacement for the application's default backend.**

The next training iteration should address sparse insertion-length supervision and exact source-boundary learning, evaluate outcome/evidence consistency, and expand the adjudicated corpus. Compare nonzero-gap recall, complete decoded edits and question evidence alongside losses. These observations identify concrete training work; they do not establish that a different core is needed.

## Retained artifacts and reproduction

These paths are **inside the container**, outside the restaged workspace:

- Checkpoint: `/home/coder/dwi-models/modernbert-prototype-20261122-01a1f922`
- Training report: the checkpoint path plus `.report.json`
- End-to-end report: the checkpoint path plus `.evaluation.json`
- Dataset: `/home/coder/dwi-models/modernbert-prototype-20261122-seeds.jsonl`

Checkpoint manifest SHA-256: `b314a76f921a6d38d7903920d0e9a4a7ac15096ed8c348c940215aaad6510207`. The adapter/head/tokenizer checkpoint occupies 21,486,020 bytes; the fixed base remains in the container's Hugging Face cache. The final evaluation staging archive was `a97a66a9f27bd64604848851f680f808636ce8286a59c2e117fba9c4455b2947`. Documentation was updated afterward; the 17 code/configuration hashes matched the tested copy.

After acquiring, starting and staging through the project helper, installing dependencies and compiling:

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/evaluate-checkpoint.cjs \
  --checkpoint /home/coder/dwi-models/modernbert-prototype-20261122-01a1f922 \
  --output /tmp/modernbert-evaluation.json
```

The evaluator uses real worker inference and `applyEditResult`; it records both contract validity and exact-result counts. It fails on invalid contract responses, without turning modest seed-corpus accuracy into a test-suite pass/fail claim about general language quality.
