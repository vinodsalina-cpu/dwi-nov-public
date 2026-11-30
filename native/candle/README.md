# Native Candle inference for DWI v13

The extension opens a local Rust worker on its first model request. VS Code windows under the same OS user share one model and one tokenizer when their packaged assets and worker binary match. Each window holds its own connection. An OS file lock elects the worker before loading weights. Inference stages run one at a time, so concurrent windows can add queueing latency. Closing a request socket cancels the operation at the next computation checkpoint. Each focused review holds a lease until five seconds after its last completed Candle operation. Leaving the DWI review releases an idle window’s lease immediately. An accepted request can finish across a focus change, then the coordinator releases the lease. Editing or closing the workflow can still cancel an outstanding request. The native worker exits after the last lease disconnects. An unclaimed worker listens for up to three seconds. Its model and tokenizer load on the first authenticated operation that needs them, so an abandoned startup does not allocate the weights.

Each window starts its coordinator on demand. The coordinator also runs Harper in a separate process and stops it three seconds after its last completed lint. Pending or running work keeps its own runtime active. Once both runtimes have been released the coordinator exits. Returning focus alone does not start a worker.

The production weights occupy 161,002,304 bytes for the GGUF backbone and 17,718,596 bytes for the trained FP32 heads. The embedding and vocabulary decoder share a single Q8_0 matrix. The worker expands individual embedding rows and projects only requested insertion positions, four at a time. Norms, biases and the trained heads use FP32. Long-input attention, span pairs and rewrite heads run in tiles to bound intermediate allocations. The tokenizer stays in the worker.

## Build

Use the prototype Python environment with `gguf==0.19.0`, the original v13 checkpoint and its base model. Run the following from the repository root, setting `CHECKPOINT`, `BASE` and `BUNDLE` to absolute paths. The export creates a fresh directory. Build the worker for the CPU and OS the VSIX will run on. On Windows the executable is named `dwi-candle.exe`.

```sh
python prototypes/modernbert/export_candle.py --checkpoint "$CHECKPOINT" --base "$BASE" --output "$BUNDLE"
python prototypes/modernbert/q8_probe.py export "$BUNDLE" "$BUNDLE/dwi-backbone-q8.gguf"
pnpm install --frozen-lockfile --ignore-scripts
DWI_CANDLE_BUNDLE="$BUNDLE" pnpm exec vsce package --target linux-arm64 --allow-missing-repository --no-rewrite-relative-links
```

Select the matching VSCE target for each build. Packaging builds the locked Rust worker from the current checkout using Cargo. The bundler verifies the checkpoint assets, includes the worker and records a runtime identity for cross-window discovery. The Candle package contains no ONNX graphs, ONNX Runtime libraries or Node tokenizer binding.

### Optional Qwen formal rewrite

Set `DWI_QWEN_BUNDLE` to an absolute directory containing the Q8_0 Qwen 3.5 0.8B text GGUF named `qwen.gguf` and its tokenizer named `qwen-tokenizer.json`. The existing packaging command verifies both SHA-256 digests and includes the native Qwen worker. Use the [pinned GGUF](https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:889ea3b9143cdc32146c7d530ce5f3d452ec18069086f6f4167ce9ae72a9691f) and the [pinned Qwen tokenizer](https://huggingface.co/Qwen/Qwen3.5-0.8B/resolve/2fc06364715b967f1860aea9cf38778875588b17/tokenizer.json).

Select `dwiNov.formalRewrite: candle-qwen` in VS Code. An existing `ollama` setting also selects Candle Qwen. The worker reads the local files on its first request and shares the weights between up to two sentence requests. It releases the model after the full rewrite settles or is cancelled. The grammar, formality, concision, coherence and meaning checks still run in order.

## Verification

Run the project tests in the claimed Linux test container. Compile and stage the Candle bundle through the package command above. The parity harness consumes the example JSONL and matching rewrite/mapping reference outputs produced by the existing FP32 parity workflow.

```sh
pnpm run test:review
node prototypes/modernbert/test-candle.cjs out/modernbert "$EXAMPLES" "$TORCH_VALIDATION" "$TORCH_TRAIN"
```

To include length-boundary coverage, concatenate the boundary examples with the corpus and pass the boundary reference JSONL as an additional argument. The harness compares full responses in both modes, scores predictions against authored labels, reports timing, probes active cancellation, disconnects each client in turn and asserts a worker high-water RSS below 300,000,000 bytes. Stress cases exercise a 512-token sequence, 2,048 source units, 64 spans and 512 insertion positions. The synthetic maxima are separate operations.

After installing the exact VSIX in the dedicated profile, run these commands through the container helper. Set `INSTALLED_EXTENSION` to the installed DWI directory. The idle probe records three fresh-process cycles per runtime and checks that each timer fires independently. The window probe drives two installed VS Code windows and uses an additional client in the second extension host to keep an inference in flight across a real keyboard-focus transfer. The test uses the default 64 MiB shared-memory mount and Chromium sandbox. Use `--disable-dev-shm-usage` when starting the dedicated QA profile for the two-renderer run.

```sh
node prototypes/modernbert/test-runtime-idle.cjs "$INSTALLED_EXTENSION"
node prototypes/modernbert/candle-window-probe.cjs
```

### Idle release and restart on Linux ARM64

These measurements cover the original three-second lifecycle with Harper 3.3.0 at commit `1531299`. See the [packed Harper comparison](../../prototypes/harper/README.md) for current Harper memory, latency and lint parity.

The test container had two vCPUs and a 3 GiB ceiling. RSS uses decimal MB and comes from each PID’s Linux `/proc` status. Each trial ran the same short request twice and waited for the worker and its coordinator to exit before the next trial. First-response times include process startup and inference with the OS file cache available.

| Runtime | Resident after warm request | Resident after idle | Observed idle release | First response | Warm response |
| --- | ---: | ---: | ---: | ---: | ---: |
| Harper | 341.7–353.7 MB | 0 MB | 3.003–3.016 s | 853–866 ms | 5–6 ms |
| Q8_0 Candle | 210.1–214.5 MB | 0 MB | 5.023–5.038 s | 476–490 ms | 224–231 ms |

The standalone client's coordinator occupied 52.6–52.7 MB with Harper or 62.0–62.2 MB with Candle and exited after its last runtime. Cold and warm responses were identical for each input. The 300 MB budget applies to the native Candle process. Harper alone exceeded 300 MB while active in this test.

In the installed VS Code test, switching from window A to B released A’s Harper process (330.6 MB) and coordinator (96.9 MB) within 108 ms. B finished its in-flight 440-word inference on the same Candle PID, which measured 235.5 MB during the handoff. A fixture client in B scheduled this overlap while A still held keyboard focus. In a second handoff with Harper active in both windows, A released its workers within 119 ms. B finished the inference and returned the same lint result from its original Harper PID. Editor and external-app focus changes in that run released all three workers within 73 ms and 111 ms respectively.

Moving from DWI to a text editor in the same window released Harper, Candle and the coordinator within 61 ms. Switching from DWI to another X11 application released all three within 112 ms. The corresponding editor-focus snapshots were 333.2, 212.3 and 99.3 MB before release and zero for all three afterwards. The extension host itself remained at 199.6 MB, compared with 167.0 MB before its first review. Per-process RSS can include shared pages. The Linux fixture runs `sleep` as PID 1 and retained some exited children as zero-RSS zombies. The probes treat these as released and check that subsequent requests start fresh worker PIDs.

An abandoned cold launch previously occupied 210.5 MB without receiving any request. With deferred loading the unclaimed process used 3.6 MB and exited in 3.016 seconds. The installed Linux ARM64 package was `dwi-nov.dwi-nov@0.1.0`, SHA-256 `e08963fe246390a5a6e1bfafa78013df7689e0f55b65f89bcab9071dfb821028`.

The native regression run matched both FP32 responses exactly on 51 of 54 held-out examples, 357 of 366 training examples and all three token-boundary cases, the same counts recorded before the lifecycle change. Against the authored held-out labels both runtimes scored 53/54 outcome kinds, 31/32 exact edits and 21/22 exact question sets with ranges. A mid-request cancellation rejected in 1.03 ms and the surviving client completed a subsequent rewrite in 476 ms. The kernel recorded 247.52 MB peak RSS across the corpus and shape stress tests, leaving 52.48 MB under the native worker budget.

### Measurements before the idle and focus changes

The shared Linux test container had two vCPUs and a 3 GiB ceiling. All memory figures below use decimal MB. The full run started two simultaneous clients, scored 420 authored examples in both modes, exercised three token-boundary cases and then ran the shape-limit stress cases in the same worker.

| Measurement | Result |
| --- | --- |
| Cold completion of both clients' first rewrite requests | 414 ms |
| Worker RSS after the two cold requests | 213.2 MB |
| Warm rewrite latency across 423 requests | 81 ms median, 195 ms p95 |
| 512 tokens and 2,048 units, planning | 3.42 s |
| 64 spans, relation and classification heads | 176 ms |
| 512 insertion positions, including the second encoder pass | 3.98 s |
| Kernel high-water RSS across the full run | 248.46 MB |
| Cancelled request rejected / surviving client finished a subsequent rewrite | 0.65 ms / 224 ms |
| Process exit after final client disposal | 3.07 s |

A separate comparison ran the same 54 held-out rewrite requests sequentially against each real worker, on the same container with two compute threads. The table reports process high-water RSS for this shorter workload.

| Worker | First rewrite | Warm median | Warm p95 | Peak RSS |
| --- | ---: | ---: | ---: | ---: |
| FP32 ONNX | 877 ms | 19 ms | 37 ms | 998.57 MB |
| Q8_0 Candle | 245 ms | 87 ms | 198 ms | 212.28 MB |

The first-request timings include native process and model initialization. The ordinary ONNX worker reads requests via stdio. The Candle client uses the same discovery and authenticated socket path as the extension. The measured difference combines runtime, precision, IPC and process architecture. A separate timing pass on the same 54 requests spent 3.62 of 5.32 seconds in the planning call, including encoder, trained heads and transport. Insertion calls used 0.76 seconds. Profiling the encoder and rewrite head within the planning call is the next latency experiment.

A repeat stress run peaked at 248.57 MB, leaving 51.43 MB under the 300 MB worker budget. The kernel high-water mark includes model loading and temporary native allocations. Editor, extension-host and other tool memory is accounted for separately.

On 54 held-out authored examples, Q8_0 and FP32 each produced 53 correct outcome kinds, 31 of 32 exact expected texts and 21 of 22 exact clarification question sets with their source ranges. All 54 had identical edit operations and outcome kinds between runtimes. Both rewrite and mapping responses matched in full on 51 of 54 held-out and 357 of 366 training examples. One held-out clarification gained the correct question type, one gained a duplicate question, and another changed the obligation frame. The three near-limit reference cases matched in full.

In the installed extension, two extension hosts used the same worker PID. Closing the first left the other able to finish another review. Closing the last stopped the worker. Each extension host's RSS rose during the complete review workflow, from 171.8 to 360.8 MB and from 166.5 to 348.5 MB. These snapshots include VS Code and other components. In a separate Node process, loading and exercising Harper increased RSS from about 43 to 326 MB. Further optimization of whole-extension memory should measure Harper's per-window lifecycle and the size of temporary tensor transfers between the worker and the client. Future heads should be stress-tested at their maximum input shape alongside existing heads.

Verification used the Linux ARM64 VSIX with SHA-256 `44f9d22956459a84a5ffc7b2f946a4320eb2a4424108d94f56b0e8758c0dce8b`. Native Windows and macOS process memory and latency require platform-specific measurements.

### Windows x64, installed VSIX, 2026-11-26

The Windows Server 2022 m7i-flex.large had two vCPUs. The native Q8_0 worker served both clients from one PID. On startup, the two concurrent first rewrites completed in 2.80 seconds together. On the 54 authored held-out rewrites, warm latency was 581 ms median and 1,233 ms p95. The run scored 53/54 outcome kinds, 31/32 exact edits and 21/22 exact question sets with source ranges. These counts equal the recorded FP32 held-out scores. Per-example FP32 outputs were not supplied for this Windows run.

| Stress request | Elapsed |
| --- | ---: |
| Planning, 512 tokens and 2,048 units | 30.17 s |
| Relation and classification, 64 spans | 0.42 s |
| Insertion, 512 positions | 38.51 s |

Windows recorded a peak Candle working set of 240.52 MB across startup, held-out scoring, cancellation and all three shape-limit requests. An in-flight request rejected 1.36 ms after cancellation. The peer completed its subsequent rewrite in 2.53 seconds on the same PID. After final disposal the test observed worker exit in 108 ms, polling at 100 ms intervals. The independent idle test observed exit after 5.033 seconds. The accompanying Harper and coordinator bring the combined resident memory above 300 MB even on a short prompt.

To reproduce held-out scoring, export the authored examples with `prototypes/modernbert/export-examples.cjs` and pass the resulting JSONL after the bundle path to `prototypes/modernbert/test-candle.cjs`. Supply the two PyTorch reference files as additional arguments for per-example cross-runtime comparison. The [Windows run record](../../prototypes/harper/results/windows-x64-2026-11-26.json) contains the raw measurements and package SHA-256.
