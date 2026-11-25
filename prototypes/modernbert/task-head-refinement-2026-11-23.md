# Evidence boundaries, question types and formatter rewrite — 23 November 2026

The selected **v13** fixes all five errors tracked in v9, preserves all **374 baseline-exact results** in the expanded corpus, and passes every project test suite in the Linux container. The original 42 validation cases now have **14/14 exact rewrites, 12/12 KEEP and 16/16 exact clarification questions/evidence**. The 12 added validation cases expose two further errors, detailed below.

## Implementation

`--refine-task-heads` updates the existing unresolved-evidence residual, question classifier, KEEP/DELETE classifier and deletion transitions. It freezes the pretrained core, shared LoRA adapter, source projection, rewrite GRU, insertion lengths, generated-word selection, other BIO roles, relations, modalities and outcome head. No inference module or decoding rule is added. `--evidence-only` subsequently freezes the repaired question/deletion heads and updates only evidence.

The first phase trains 205,838 parameters; evidence-only training updates 200,451. The full model still has 154,894,779 parameters, including the unchanged 811,008 shared-adapter parameters. The outcome head reads evidence summaries, so freezing its weights alone does not guarantee identical routing; decoded comparisons also check behavior.

The `Updatethe formatter.` failure came from four incorrect DELETE decisions, at source-unit indices 2, 3, 4 and 6. The insertion gap was already correct. Those deletions corrupted the masked scaffold and caused the frozen generator to choose `review`. Correcting the deletion plan allows the existing generator to produce the single missing space. The repaired result is compiled directly into an insertion at `b6`; the host preserves every source character.

The two old question-type errors had competing classifier scores: `Review that subsystem.` favored reference over target, and `Run exporter.ts when appropriate.` favored scope over condition. Contrastive examples train these distinctions on fixed contextual features. Evidence training retains both existing annotation conventions: some gold spans include the article and others begin at the adjective. There is no global article trimming or prompt-specific inference rule.

The source/obligation/edit contract and explicit approval requirements remain in force. Contract acceptance establishes structural validity and provenance, not semantic correctness or permission to apply a proposal.

## Data and training

All **330 previous examples and gold answers remain byte-for-byte unchanged**, including all 42 previous validation cases. Their SHA-256 is `3bb908c17d95c3f6ff9b34d8a76f139885506cd181962c99220166af13c90821`.

`task-head-seeds.cjs` adds 78 training contrasts and 12 validation requests: **366 training / 54 validation** in total. The first 60 training cases contrast target/reference questions, condition/scope questions, minimal evidence, joined words, actual misspellings, clean requests and duplicated courtesy words. Another 18 pair the same noun phrases across the existing minimal and inclusive evidence conventions.

These are authored development examples with related templates across splits. Validation results informed the iterative training/data decisions but validation rows never entered optimizer updates. Scores describe this development corpus, not a blind generalization benchmark. Exact text and question/evidence scores do not establish exact accuracy for every node and relation in the obligation frame.

| Phase | Start | Updates | Learning rate | Training rows | Updated heads |
| --- | --- | ---: | ---: | ---: | --- |
| v10 | v9 | 3,000 | 0.0001 | 348 | Evidence, question type, deletion |
| v11 | v10 | 3,000 | 0.00005 | 366 | Evidence only |
| v12 | v11 | 3,000 | 0.00003 | 366 | Evidence only |
| v13 finalization | v11 + v12 | 0 | — | Same corpus | Arithmetic midpoint of eight evidence tensors |

Each phase uses a fresh AdamW optimizer, seed 17, weight decay 0.01 and gradient clipping at 1.0. All training rows rehearse earlier behaviors. Saved checkpoints are immutable and retained separately.

v10 fixed the formatter, both original question types and the reference boundary, but lost three previously correct inclusive spans; it was rejected. v11 restored those spans and preserved all 374 baseline-exact results in the expanded corpus, but still included the article in `Patch the affected component.`. Its training prediction for `Patch the affected resolver.` also ended early. v12 continued evidence-only training at a lower learning rate on the same data. It fixed all five requested cases, but incorrectly asked about the suffix `iler` in `Please please inspect the profiler.`, losing one earlier correct rewrite; it was also rejected.

The v13 finalization takes `(v11 + v12) / 2` for the eight evidence-head tensors. All other tensors are identical between those endpoints and are copied unchanged. The finalizer verifies both inventories, hashes, base/recipe/labels, dataset identity and equality of all non-evidence weights; it then verifies the saved arithmetic and unchanged tensors. This is one saved model with the same inference cost, not two models run together. Midpoint selection was informed by the development failures. It is evaluated through the same complete worker/host comparison and preservation guard as the trained endpoints, rather than accepted from the six-case probe alone.

## Measured results

| Unchanged 42 validation cases | v9 baseline | Selected v13 |
| --- | ---: | ---: |
| Complete exact rewrites | 14/14 | **14/14** |
| Correct KEEP response | 12/12 | **12/12** |
| Exact question and evidence | 12/16 | **16/16** |
| Exact evidence boundaries | 14/16 | **16/16** |
| Correct response kind | 42/42 | **42/42** |

All five tracked errors are fixed:

| Request | Selected behavior |
| --- | --- |
| `Patch the affected component.` | Target question; evidence `affected component`, `b10..b28` |
| `Use the previous approach.` | Reference question; evidence `previous approach`, `b8..b25` |
| `Review that subsystem.` | Target question; evidence `that subsystem` |
| `Run exporter.ts when appropriate.` | Condition question; evidence `appropriate` |
| `Updatethe formatter.` (training case) | `Update the formatter.`; exactly one space insertion at `b6` |

All **330 original corpus responses** now have exact text or exact clarification question/evidence, up from 325. Across the expanded 420-case comparison, all **374 baseline-exact results** remain exact and all **153 correctly routed clarification requests** still ask for context. All 420 candidate responses pass the host contract. The previously regressed profiler rewrite is restored.

| Twelve added validation cases | v9 baseline | Selected v13 |
| --- | ---: | ---: |
| Complete exact rewrites | 2/4 | **3/4** |
| Correct KEEP response | 2/2 | **2/2** |
| Exact question and evidence | 3/6 | **5/6** |
| Exact evidence boundaries | 4/6 | **6/6** |

Across all 54 validation cases: **17/18 exact rewrites, 14/14 KEEP, 21/22 exact clarifications**, with all 22 clarification boundaries exact. Two new validation failures remain: `Review that translator.` selects reference instead of target; `Updat the auditor.` stays unchanged instead of becoming `Update the auditor.`.

Five new training rewrites remain inexact:

| Source | Actual output |
| --- | --- |
| `Updat the dispatcher.` | Unchanged |
| `Updat the resolver.` | ` the resolver.` |
| `Updat the watcher.` | `at the watcher.` |
| `Updatethe allocator.` | `Updae the allocator.` |
| `Updat the validator.` | ` the validator.` |

These seven new-corpus errors were also inexact under v9; none discards a baseline-exact result. New training clarifications are 54/54 exact. These remaining rewrite failures involve the interaction of deletion and insertion planning; the frozen insertion/generation paths were intentionally outside this refinement. The full report retains every failure, including destructive-looking partial-word proposals, which still require normal review and explicit approval.

Saved-weight checks confirm **88 adapter tensors and 41 frozen head tensors are bit-identical to v9**. Only evidence, question type and deletion parameters differ. All 46 non-evidence head tensors also match v10, proving the later evidence phases and finalization retained its question/rewrite repairs.

## Tests and operating conditions

All tests, training, inference and checkpoint finalization ran through the owned `codex-vscode-linux` helper.

| Check | Result |
| --- | --- |
| `npm run test:modernbert` | **25 Python + 5 Node/worker tests passed**, including all 420 gold contract examples, training freeze masks, reload, cancellation, timeout and disposal |
| `npm run test:review` | **27 tests and all review regression batches passed**, including 120 mutating phase/command cases |
| Isolated queue tests | **5 passed** |
| Actual VS Code 1.109.0 Extension Host | **2 passed**, including exact contract edits and explicit confirmation |
| Real pretrained worker probe | All five requested cases checked; formatter operation asserted to be a single space insertion at `b6` |
| Source identity | **50 source/configuration/test hashes matched** the staged container |
| Weight and artifact integrity | Baseline preserved; frozen tensors and finalization arithmetic checked exactly |
| Final host source/whitespace check | All 50 hashes still match; `git diff --check` passed |

That is **64 individually counted tests**, plus the review regression batches and real-checkpoint comparisons. The tiny random model tests verify implementation; the pretrained-base comparisons above measure task behavior. Documentation/result artifacts were written afterward.

The Extension Host used the pinned local binary, temporary profile/extension directories and the compiled tests. Chromium's sandbox remained enabled. DBus/GPU initialization warnings and an unavailable Git integration were logged by the minimal Linux environment; both Extension Host tests passed. This is Linux virtual-display validation, not an installed-VSIX walkthrough or native macOS/Latitude validation.

The container retained its explicit **3 GiB** ceiling, enabled warning-only memory watcher and default shared memory. The largest observed status sample was **2.40 GiB**, not a measured peak. All cgroup memory/OOM counters stayed zero and no new memory alerts appeared; the monitoring-unavailable entry from 21 November was historical. NordVPN and its settings were untouched.

There was no network-connectivity blocker. At the start, acquisition failed because the local launchd service `local.dwi.instance-monitor` was disabled. Re-enabling that specific user service restored normal helper acquisition. Dependencies and model weights were available locally; no VPN/network changes were needed.

The final status showed 2.18 GiB usage, a running watcher and zero cgroup memory/OOM events. The instance monitor was confirmed running, and the shared owner claim was released after completion.

## Artifacts and reproduction

[Machine-readable comparison](task-head-comparison-2026-11-23.json) contains cohort metrics, head diagnostics, all validation predictions/gold, training failures, raw outputs for the five repaired cases, rejected experiments, training/finalization lineage, tests and artifact hashes. [Validated source hashes](task-head-validated-source-2026-11-23.sha256) identify the tested implementation.

Container paths:

- Selected checkpoint: `/home/coder/dwi-models/modernbert-v13-evidence-midpoint-01a1f922`
- Baseline: `/home/coder/dwi-models/modernbert-v9-gates-clauses-01a1f922`
- Corpus: `/home/coder/dwi-models/modernbert-task-heads-v11-20261123-seeds.jsonl`
- Full comparison: `/home/coder/dwi-models/modernbert-v13-comparison.json`
- Finalization source: `/home/coder/dwi-models/modernbert-v13-finalize.py`
- Each training/finalization report: checkpoint directory name plus `.report.json`
- ModernBERT implementation-test log: `/home/coder/dwi-models/modernbert-v11-training-tests.log`
- Runtime test log: `/home/coder/dwi-models/modernbert-task-head-runtime-tests.log`
- Final comparison/test log: `/home/coder/dwi-models/modernbert-v13-comparison-tests.log`

| Evidence | SHA-256 |
| --- | --- |
| Selected manifest | `7170e3e40b7cebc34b3c5f3cf43057b38f459d20db923432d3feb9855838e369` |
| Preserved v9 manifest | `099217b980a48b8e743a3c9506d1b32e1f373423e5d58ca30c51f488fa00e991` |
| Expanded corpus | `7482d8d639299cb73176b3b289972f7a6ff738b0c76083bc9c4bf5af55172394` |
| Full comparison | `929213ffc5a5902e9321eab3e8ba72e9845ae752a7e845fb2df919c48bffa27c` |
| Finalization script | `199f7563ccd66f7a5ddd1b178bbf62b811d49db02fcf6c029c2d0b31d93855f2` |
| Final staging archive | `4a9a90ac4a81cd85c7172fc48dfb47d22003689b2d5339a198e6155ecc374688` |

Follow the root acquire/start/stage rules, install dependencies and compile inside the container, then compare the retained checkpoints with a fresh report path:

```sh
bash scripts/headless-vscode.sh run "$OWNER" node prototypes/modernbert/evaluate-checkpoint.cjs \\
  --baseline /home/coder/dwi-models/modernbert-v9-gates-clauses-01a1f922 \\
  --checkpoint /home/coder/dwi-models/modernbert-v13-evidence-midpoint-01a1f922 \\
  --preserve-successes --output /home/coder/dwi-models/repeat-task-head-comparison.json
```

The training phases use `python -m dwi_modernbert.train --refine-task-heads`, with `--evidence-only` for v11/v12, the datasets and starting checkpoints recorded in the reports, and the tabled steps/rates. The retained finalizer contains the complete inventory-checked midpoint operation; choose a fresh `out` directory when repeating it. Existing checkpoints are never overwritten. The extension's default backend remains unchanged; the selected prototype worker must be explicitly configured with the selected checkpoint.

