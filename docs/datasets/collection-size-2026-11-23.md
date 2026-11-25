# DWI dataset source and storage inventory

Source sizes checked 23 November 2026 (Asia/Calcutta). The [original inventory](source-inventory-2026-11-23.json) records the upstream file listings used to select the download.

Measured **58 releases**, grouped into **46 named dataset families**, across eight DWI task areas: **37.661 GiB** of listed source files. Family grouping describes related releases; it does not establish independent data provenance.

The **50 releases smaller than 500 MiB each** cover **40 families** and all eight areas, totaling **3.297 GiB**. This illustrates breadth, not a recommendation to select training data by file size.

| DWI area | Releases | Families | Listed GiB |
|---|---:|---:|---:|
| Developer requests and repository context | 10 | 8 | 7.063 |
| Correction and revision | 11 | 6 | 0.465 |
| Clarification and conversational context | 7 | 7 | 3.519 |
| Meaning, obligations and requirements | 10 | 9 | 0.472 |
| Intent and structured dialogue | 4 | 4 | 0.043 |
| Instruction constraints | 5 | 4 | 4.006 |
| Human feedback and real conversations | 9 | 6 | 21.962 |
| Untrusted context and robustness | 2 | 2 | 0.131 |

## Interpretation

- These are source download sizes. Extraction, format conversion, temporary files, training caches and checkpoints require additional space; an expansion factor has not been measured.
- Related versions overlap. For example, WildChat-1M and WildChat-4.8M both appear in the inventory; collecting both does not add a new family. Avoiding WildChat-1M alone saves about 3.13 GiB.
- The two LMSYS releases report automatic access gating. Their sizes are included in the inventory, but access has not been granted or terms accepted in this task.
- Human-origin, synthetic, automatically labelled, and human-annotated material remain distinguishable by source. Collection does not establish suitability for direct DWI training.
- Preserve benchmark evaluation splits. Later adaptation should retain provenance and separate train/evaluation data before model comparison.
- API failures and stale archive links affect particular sources; no VPN or routing settings were changed.
- Existing local DWI detector reports reference 160 real developer prompts; those are separate from the 420 authored examples used for the current ModernBERT prototype. The full private prompt corpus has not been copied into this collection.

## Sources

Source sizes and pinned revisions/file hashes where available are retained in [the machine-readable inventory](source-inventory-2026-11-23.json).

| Dataset release | Family | Listed MiB | Access |
|---|---|---:|---|
| [SWE-bench/SWE-bench](https://huggingface.co/datasets/SWE-bench/SWE-bench) | SWE-bench | 34.90 | Public listing |
| [SWE-bench/SWE-bench_Multilingual](https://huggingface.co/datasets/SWE-bench/SWE-bench_Multilingual) | SWE-bench | 1.79 | Public listing |
| [nebius/SWE-rebench-V2](https://huggingface.co/datasets/nebius/SWE-rebench-V2) | SWE-rebench | 408.97 | Public listing |
| [nebius/SWE-rebench-V2-PRs](https://huggingface.co/datasets/nebius/SWE-rebench-V2-PRs) | SWE-rebench | 2557.78 | Public listing |
| [SWE-Gym/SWE-Gym](https://huggingface.co/datasets/SWE-Gym/SWE-Gym) | SWE-Gym/SWE-Gym | 41.62 | Public listing |
| [SWE-bench/SWE-smith](https://huggingface.co/datasets/SWE-bench/SWE-smith) | SWE-bench/SWE-smith | 264.90 | Public listing |
| [code-search-net/code_search_net](https://huggingface.co/datasets/code-search-net/code_search_net) | code-search-net/code_search_net | 3744.13 | Public listing |
| [neulab/conala](https://huggingface.co/datasets/neulab/conala) | neulab/conala | 153.50 | Public listing |
| [gonglinyuan/CoSQA](https://huggingface.co/datasets/gonglinyuan/CoSQA) | gonglinyuan/CoSQA | 13.35 | Public listing |
| [jhu-clsp/jfleg](https://huggingface.co/datasets/jhu-clsp/jfleg) | jhu-clsp/jfleg | 0.28 | Public listing |
| [grammarly/coedit](https://huggingface.co/datasets/grammarly/coedit) | grammarly/coedit | 19.44 | Public listing |
| [wanyu/IteraTeR_human_sent](https://huggingface.co/datasets/wanyu/IteraTeR_human_sent) | IteraTeR | 2.90 | Public listing |
| [wanyu/IteraTeR_human_doc](https://huggingface.co/datasets/wanyu/IteraTeR_human_doc) | IteraTeR | 2.37 | Public listing |
| [wanyu/IteraTeR_full_sent](https://huggingface.co/datasets/wanyu/IteraTeR_full_sent) | IteraTeR | 158.67 | Public listing |
| [wanyu/IteraTeR_full_doc](https://huggingface.co/datasets/wanyu/IteraTeR_full_doc) | IteraTeR | 119.25 | Public listing |
| [miwytt/arXivEdits_edits](https://huggingface.co/datasets/miwytt/arXivEdits_edits) | arXivEdits | 0.65 | Public listing |
| [miwytt/arXivEdits_alignments](https://huggingface.co/datasets/miwytt/arXivEdits_alignments) | arXivEdits | 65.20 | Public listing |
| [facebook/asset](https://huggingface.co/datasets/facebook/asset) | WikiAuto-ASSET-Turk | 1.05 | Public listing |
| [GEM/wiki_auto_asset_turk](https://huggingface.co/datasets/GEM/wiki_auto_asset_turk) | WikiAuto-ASSET-Turk | 89.46 | Public listing |
| [rayjpro/clarQ](https://huggingface.co/datasets/rayjpro/clarQ) | rayjpro/clarQ | 3227.19 | Public listing |
| [DeepPavlov/qulac](https://huggingface.co/datasets/DeepPavlov/qulac) | DeepPavlov/qulac | 9.84 | Public listing |
| [sewon/ambig_qa](https://huggingface.co/datasets/sewon/ambig_qa) | sewon/ambig_qa | 30.95 | Public listing |
| [DeepPavlov/coqa_abg](https://huggingface.co/datasets/DeepPavlov/coqa_abg) | DeepPavlov/coqa_abg | 7.44 | Public listing |
| [DeepPavlov/canard](https://huggingface.co/datasets/DeepPavlov/canard) | DeepPavlov/canard | 6.19 | Public listing |
| [stanfordnlp/snli](https://huggingface.co/datasets/stanfordnlp/snli) | stanfordnlp/snli | 19.49 | Public listing |
| [nyu-mll/multi_nli](https://huggingface.co/datasets/nyu-mll/multi_nli) | nyu-mll/multi_nli | 213.63 | Public listing |
| [facebook/anli](https://huggingface.co/datasets/facebook/anli) | facebook/anli | 25.07 | Public listing |
| [pietrolesci/conj_nli](https://huggingface.co/datasets/pietrolesci/conj_nli) | pietrolesci/conj_nli | 2.21 | Public listing |
| [joey234/nan-nli](https://huggingface.co/datasets/joey234/nan-nli) | joey234/nan-nli | 0.05 | Public listing |
| [kiddothe2b/contract-nli](https://huggingface.co/datasets/kiddothe2b/contract-nli) | kiddothe2b/contract-nli | 2.47 | Public listing |
| [google-research-datasets/paws](https://huggingface.co/datasets/google-research-datasets/paws) | PAWS | 123.30 | Public listing |
| [google-research-datasets/paws-x](https://huggingface.co/datasets/google-research-datasets/paws-x) | PAWS | 64.71 | Public listing |
| [WillHeld/top_v2](https://huggingface.co/datasets/WillHeld/top_v2) | WillHeld/top_v2 | 9.22 | Public listing |
| [tasksource/mtop](https://huggingface.co/datasets/tasksource/mtop) | tasksource/mtop | 15.04 | Public listing |
| [clinc/clinc_oos](https://huggingface.co/datasets/clinc/clinc_oos) | clinc/clinc_oos | 1.29 | Public listing |
| [iohadrubin/smcalflow](https://huggingface.co/datasets/iohadrubin/smcalflow) | iohadrubin/smcalflow | 18.70 | Public listing |
| [google/IFEval](https://huggingface.co/datasets/google/IFEval) | IFEval and Multi-IF | 0.20 | Public listing |
| [YuxinJiang/FollowBench](https://huggingface.co/datasets/YuxinJiang/FollowBench) | YuxinJiang/FollowBench | 2.68 | Public listing |
| [facebook/Multi-IF](https://huggingface.co/datasets/facebook/Multi-IF) | IFEval and Multi-IF | 7.06 | Public listing |
| [allenai/IFBench_test](https://huggingface.co/datasets/allenai/IFBench_test) | allenai/IFBench_test | 0.09 | Public listing |
| [Muennighoff/natural-instructions](https://huggingface.co/datasets/Muennighoff/natural-instructions) | Muennighoff/natural-instructions | 4091.63 | Public listing |
| [OpenAssistant/oasst1](https://huggingface.co/datasets/OpenAssistant/oasst1) | OpenAssistant | 220.76 | Public listing |
| [OpenAssistant/oasst2](https://huggingface.co/datasets/OpenAssistant/oasst2) | OpenAssistant | 332.25 | Public listing |
| [allenai/WildChat-1M](https://huggingface.co/datasets/allenai/WildChat-1M) | WildChat | 3205.14 | Public listing |
| [allenai/WildChat-4.8M](https://huggingface.co/datasets/allenai/WildChat-4.8M) | WildChat | 14574.33 | Public listing |
| [lmsys/lmsys-chat-1m](https://huggingface.co/datasets/lmsys/lmsys-chat-1m) | lmsys/lmsys-chat-1m | 1419.88 | Gated |
| [nvidia/HelpSteer2](https://huggingface.co/datasets/nvidia/HelpSteer2) | HelpSteer | 38.72 | Public listing |
| [nvidia/HelpSteer3](https://huggingface.co/datasets/nvidia/HelpSteer3) | HelpSteer | 289.43 | Public listing |
| [microsoft/WildFeedback](https://huggingface.co/datasets/microsoft/WildFeedback) | microsoft/WildFeedback | 2368.83 | Public listing |
| [lmsys/chatbot_arena_conversations](https://huggingface.co/datasets/lmsys/chatbot_arena_conversations) | lmsys/chatbot_arena_conversations | 39.65 | Gated |
| [qxcv/tensor-trust](https://huggingface.co/datasets/qxcv/tensor-trust) | qxcv/tensor-trust | 129.78 | Public listing |
| [geodesic-research/bipia](https://huggingface.co/datasets/geodesic-research/bipia) | geodesic-research/bipia | 4.49 | Public listing |
| [CWEB](https://github.com/SimonHFL/CWEB) | CWEB | 16.72 | Public listing |
| [ClariQ](https://github.com/aliannejadi/ClariQ) | ClariQ | 319.93 | Public listing |
| [PROMISE_exp](https://github.com/AleksandarMitrevski/se-requirements-classification/tree/master/0-datasets/PROMISE_exp) | PROMISE_exp | 0.11 | Public listing |
| [CLAMBER](https://github.com/zt991211/CLAMBER) | CLAMBER | 1.81 | Public listing |
| [PURE](https://zenodo.org/records/7118517) | PURE | 32.43 | Public listing |
| [RepoQA](https://github.com/evalplus/repoqa) | RepoQA | 11.95 | Public listing |

## Sources still being resolved

Unmeasured or unresolved source locations are retained in the JSON inventory and excluded from the measured totals. They include W&I+LOCNESS, WikiAuto standalone, HANS, MASSIVE, Schema-Guided Dialogue, GMEG and GitHub Typo Corpus. CiRA has a small combined artifact archive whose dataset contents still need to be identified. Unavailable IteraTeR-plus and a superseded ASSET identifier are recorded as lookup results, not counted as additional independent datasets.

## Selected collection

The selected batch includes all 49 publicly listed releases below 500 MiB each, covering 39 named families. Their listed files total 3.258 GiB.

Downloaded all **259 listed files (3,498,345,406 bytes)** to `~/Downloads/DWI-datasets/2026-11-23/raw/`, preserving upstream file layouts and splits. The adjacent `metadata/collection-3.26GiB.json` records the source URLs, byte counts, upstream digests where available, and a local SHA-256 for every file.

All 258 files with published digests matched. RepoQA supplied a byte count only. Its release archive matched that size and passed gzip integrity verification. A second pass over the saved collection reproduced all 259 SHA-256 hashes and reconciled each release against the inventory. The raw collection includes human, mined and synthetic material for later selection.

| DWI area | Releases | Families | Raw MiB |
|---|---:|---:|---:|
| Developer requests and repository context | 8 | 7 | 930.98 |
| Correction and revision | 11 | 6 | 475.97 |
| Clarification and conversational context | 6 | 6 | 376.15 |
| Meaning, obligations and requirements | 10 | 9 | 483.46 |
| Intent and structured dialogue | 4 | 4 | 44.25 |
| Instruction constraints | 4 | 3 | 10.03 |
| Human feedback and real conversations | 4 | 2 | 881.16 |
| Untrusted context and robustness | 2 | 2 | 134.27 |
