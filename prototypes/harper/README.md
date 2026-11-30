# Harper dictionary build and verification

DWI uses Harper 3.3.0’s British Markdown linter with the local context-score patch. The packed build creates the spelling index once on wasm32 and embeds it in the same slim WASM module. Building on wasm32 preserves Harper’s target-dependent word IDs. The exporter round-trips every dictionary entry and checks its metadata, iteration order, case-folded table and spelling index. It also compares the prefix lengths for every canonical word against Harper’s original trie. The split-word rule can then read prefix lengths from the spelling index directly.

## Linux ARM64 results

A stage profile of the baseline using VS Code’s Electron binary grew from 88 MB at process start to 96 MB after imports, 165 MB after WASM setup and 303 MB after linter construction. The lazy Rust constructor took 649 ms. Its WASM linear-memory capacity grew from 13 MB to 171 MB. The JS heap used less than 6 MB. The first plain sentence and spelling case exercised additional code and data, reaching 347 MB RSS. RSS and WASM capacity overlap and cannot be added. The packed constructor took 227 ms and ended at 210 MB RSS with 85 MB of WASM capacity. The local slim loader read its binary once, versus twice previously. To reproduce the stage measurements, run `stages.mjs` with an extension directory using Electron in Node mode.

Six alternating fresh-process pairs ran DWI’s coordinator and Harper worker with `Please fix the eror in the configuration.` on two vCPUs. Values below are medians. RSS covers the dedicated Harper child. Response time includes startup of the coordinator and child, IPC and linting.

| Measurement | Original | Packed |
| --- | ---: | ---: |
| First response | 873 ms | 437 ms |
| Warm response | 2.0 ms | 1.8 ms |
| Child RSS after warm request | 374.2 MB | 268.1 MB |
| Child peak RSS through warm request | 374.2 MB | 269.7 MB |

The full review response matched on all 4,969 distinct inputs, covering upstream rule examples, prose, Markdown, British spelling, technical literals and UTF-16 offsets. Both versions produced 3,346 findings and 1,357 suggestions with a context score. A single process linting the entire corpus continuously peaked at 427.0 MB originally and 385.3 MB with the change. This longer test includes the comparison harness and corpus in that process. The vendored package archive grew by 4.9 MB, from 46.3 to 51.2 MB. The Windows comparison below uses the packed WASM baseline and native Rust candidate.

The installed Linux ARM64 extension `dwi-nov.dwi-nov@0.1.0` had VSIX SHA-256 `c3cc42220e85c889eeb557ade6ec998d735544b63b28cc46eb9f05bc7efac2d7`. Three Harper restarts took 433–448 ms including linting, and all three workers reached zero RSS after 3.002–3.008 s idle. Actual two-window reviews of short clean prompts used 222.9–223.3 MB of Harper RSS. Moving to the editor released the workers within 52 ms, and leaving VS Code released them within 113 ms. During window handoff, the other window completed its Candle inference and reused its existing Harper worker. The first UI probe timed out waiting for the initial review. A fresh dedicated profile completed the same assertions with diagnostic state logging.

## Rebuild

Use Harper commit `8ad653e68d1dd4a809b3d1124249cad8573a4731`, Rust 1.100.0 with the wasm32-unknown-unknown target, wasm-bindgen CLI 0.2.129, Node and GNU tar. The archive input is the DWI context-scored distribution from commit `1531299`. Set `DWI` to the DWI worktree and `BUILD` to an empty temporary directory. Run these commands in a clean checkout of the pinned Harper source.

```sh
git apply "$DWI/vendor/harper-context-scores.patch"
git apply "$DWI/vendor/harper-packed-dictionary.patch"
export CARGO_TARGET_DIR="$BUILD/target"
wasm="$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/harper_wasm.wasm"
cargo build --locked --release --target wasm32-unknown-unknown -p harper-wasm \
  --no-default-features --features context-ranking,export-curated
wasm-bindgen --target nodejs --out-dir "$BUILD/export" --out-name export "$wasm"
export HARPER_CURATED_PACK="$BUILD/curated.pack"
node -e 'require("node:fs").writeFileSync(process.env.HARPER_CURATED_PACK, require(process.argv[1]).export_curated_dictionary())' "$BUILD/export/export.js"
cargo build --locked --release --target wasm32-unknown-unknown -p harper-wasm \
  --no-default-features --features context-ranking,packed-curated
wasm-bindgen --target web --remove-name-section --out-dir "$BUILD/packed" --out-name harper_wasm_slim "$wasm"
git -C "$DWI" show 1531299:vendor/harper.js-3.3.0.tgz > "$BUILD/baseline.tgz"
node "$DWI/prototypes/harper/repack.cjs" "$BUILD/baseline.tgz" \
  "$BUILD/packed/harper_wasm_slim_bg.wasm" "$BUILD/harper.js-3.3.0-dwi-packed.tgz"
```

## Compare

Run through the project container helper. Supply baseline and candidate extension directories with their respective dependencies and compiled `out/` trees, followed by the pinned Harper source checkout. The six alternating pairs use fresh processes and a warm OS file cache. The corpus comparison hashes entire DWI review responses, including offsets, messages, suggestion order and numerical context scores.

```sh
ELECTRON_RUN_AS_NODE=1 /usr/share/code/code prototypes/harper/compare.cjs \
  "$BASELINE_EXTENSION" "$CANDIDATE_EXTENSION" "$HARPER_SOURCE"
```

## Native Harper worker

In a checkout of the same pinned Harper revision, apply the two patches from the rebuild instructions above and then `git apply "$DWI/native/harper/sparse-cache.patch"`. This last patch caches empty chunk and sentence results once per input unit, while retaining the full organized result on request. Run the following on the target OS and architecture. The exporter verifies the dictionary on that target before the second build embeds it. The worker calls the same Rust linter API as the slim WASM binding, with British English, Markdown, overlap removal and the context ranker enabled.

```sh
export CARGO_TARGET_DIR="$BUILD/target"
bash "$DWI/native/harper/build.sh"
export DWI_HARPER_WORKER="$CARGO_TARGET_DIR/release/dwi-harper" # .exe on Windows
```

Set this variable alongside the normal model bundle when packaging DWI. Omitting it builds the packed WASM configuration. Each active window’s coordinator launches its dedicated Harper child on demand. The native child communicates over standard input and output and exits on EOF. The coordinator owns the three-second timer, cancellation, focus release and DWI’s existing technical-literal filter. Candle continues to be shared across windows.

### Installed native worker measurements

On Linux ARM64 with two vCPUs, six alternating pairs used a fresh coordinator and worker and a warm file cache. Timings include IPC and the first spelling review. MB are decimal. Proportional set size (PSS) apportions shared pages and excludes the already-running extension host and Candle.

| Measurement | Packed WASM | Native Rust |
| --- | ---: | ---: |
| First response, median | 423 ms | 150 ms |
| Warm response, median | 1.82 ms | 1.30 ms |
| Harper RSS after warm review, median | 269.0 MB | 94.0 MB |
| Harper plus coordinator PSS, median | 249.9 MB | 136.6 MB |
| Harper peak RSS over uninterrupted corpus | 378.3 MB | 165.3 MB |

All 4,970 complete responses matched, including 3,347 findings and 1,360 scored suggestions. This corpus adds an unpaired UTF-16 surrogate to the earlier comparison. The first native version peaked at 286.4 MB over the corpus. Removing per-rule empty vectors and their keys from the chunk and sentence caches saved a further 121 MB. Both caches still retain up to 1,000 input units each, including units on which no rule matched.

The final installed Linux VSIX had SHA-256 `7e8ba9e12133ad4ff37bca28d1e58b9dcf5f8863a90a12175e53cc31d50f372d`. Three idle restarts took 146–163 ms. The worker and coordinator returned to zero RSS after 3.020–3.022 seconds each time.

In the installed two-window test, moving focus to the editor released Harper and its coordinator within 56 ms. Leaving VS Code for another application released them within 111 ms. Switching to another VS Code window released the first window’s workers within 138 ms while the second reused its Harper PID and completed its in-flight Candle request. Cancellation, retry, EOF shutdown and both independent idle timers passed. The final coordinator reaped its Harper child on focus loss. Packaging without a native executable also selected the packed worker and reproduced the native response on a spelling check.

A separate sample after linting and parsing the same spelling prompt measured 92.9 MB Harper PSS, 211.0 MB Candle PSS and 61.0 MB coordinator PSS. Together these used 364.9 MB, excluding the client and VS Code. The 300 MB target is therefore exceeded if applied to all three while resident. These are Linux ARM64 measurements. The Windows x64 measurements follow below. Native macOS measurements remain pending.

### Running the comparison on Windows

Use the architecture-matched Harper and Candle executables when packaging with `pnpm exec vsce package --target win32-x64`. Install the VSIX in an isolated extensions directory. Provide a second extension directory with the same compiled coordinator, review code and packed Harper dependency, and an empty `out/modernbert` directory for the WASM comparison.

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
$code = 'C:\Program Files\Microsoft VS Code\Code.exe'
& $code prototypes/harper/compare.cjs $packed $installed $harperSource
& $code prototypes/harper/windows-lifecycle.cjs $installed
```

The Windows comparison reads process working set, peak working set and private committed bytes after the timed requests. The lifecycle probe samples private working set for the simultaneous Harper, Candle and coordinator processes. It also runs two independent clients under VS Code’s Electron binary and checks peer continuity during focus release.

### Windows Server 2022 x64 results

Six alternating fresh-process pairs on an EC2 m7i-flex.large (two vCPUs) ran the packaged extension code using VS Code's Electron binary. The file cache was warm. Cold time includes coordinator startup, Harper startup, IPC and the first spelling review. All memory values are decimal MB. The corpus peak comes from a separate uninterrupted run.

| Measurement | Packed WASM | Native Rust |
| --- | ---: | ---: |
| First response, median | 999 ms | 361 ms |
| Warm response, median | 3.81 ms | 2.18 ms |
| Harper working set after short review, median | 162.5 MB | 89.2 MB |
| Harper peak working set through short review, median | 217.9 MB | 89.9 MB |
| Harper private committed bytes after short review, median | 194.5 MB | 92.3 MB |
| Harper peak working set over the corpus | 315.0 MB | 161.3 MB |
| Harper private committed bytes at corpus end | 375.3 MB | 174.4 MB |

All 4,970 complete lint responses matched, including 3,347 findings and 1,360 scored suggestions. Native Harper exited after 3.016–3.028 seconds idle in three cycles. The coordinator also exited each time. Restart through first lint took 252–293 ms in that separate lifecycle run. Cancellation stopped the active Harper PID and retry produced the original response. Candle exited 5.033 seconds after its last completed request.

Two independent runtime clients used the same Candle PID and separate Harper PIDs. Releasing focus in the first client stopped its Harper in 30 ms. The second retained its Harper PID and completed an in-flight Candle inference. Closing the final client stopped the shared Candle process. In the installed VS Code extension, moving from DWI to the editor also released Harper and its coordinator within 89 ms. Launching a separate application from the SSM service desktop produced no VS Code blur event. This run establishes editor-focus behavior and client handoff. External-app focus on an interactive Windows desktop remains unverified.

| After a short lint and parse | Working set | Nonshareable resident | Exclusively resident¹ |
| --- | ---: | ---: | ---: |
| Harper | 89.4 MB | 72.7 MB | 87.0 MB |
| Candle | 202.7 MB | 195.9 MB | 199.4 MB |
| Coordinator | 40.3 MB | 16.0 MB | 16.7 MB |
| Sum | 332.3 MB | 284.6 MB | 303.0 MB |

¹ The sampler queried each live working set and counted pages marked private or held by exactly one process. The 303.0 MB sample already exceeds the combined 300 MB target before counting any pages shared between processes, VS Code, or its extension host. Peaks of individual processes can occur at different times. Closing the workers releases their process working sets. Windows can keep files in its standby cache. The installed VSIX hash and individual measurements are in [the Windows run record](results/windows-x64-2026-11-26.json).

### Linux ARM64 handoff and return to editing

The coordinator waits for its completed lint worker to exit before opening Candle for parsing or rewriting. If an edit arrives after inference finishes, it releases the window's idle Candle lease before starting Harper. Other clients retain their leases. Lint-only use keeps its three-second reuse window and inference-only use keeps its five-second reuse window.

Six alternating baseline/candidate pairs ran the same spelling review, parse, immediate edit, repeat edit and rewrite in VS Code's Electron runtime on the two-vCPU Linux container. The largest observed sum of proportional set sizes (PSS) includes each coordinator and native worker in the client tree. The five-millisecond sampler also took a reading at each operation boundary. PSS apportions shared resident pages across their mappings. The figures exclude the extension host and editor. Timings are end-to-end service calls with a warm OS file cache.

| Short-review measurement | Baseline | Handoff |
| --- | ---: | ---: |
| Highest sampled combined PSS | 333.4 MB | 243.5 MB |
| Lint-to-parse response, median | 196 ms | 199 ms |
| First changed lint after parse, median | 1.1 ms | 58.9 ms |
| Next lint on the warm worker, median | 0.53 ms | 0.60 ms |
| Next rewrite after editing, median | 69 ms | 197 ms |

A separate 440-token parse/edit/rewrite cycle reduced the combined peak from 405.4 MB to 313.4 MB. On the candidate, parsing reached 289.6 MB. At the peak of the subsequent rewrite Candle accounted for 238.2 MB and its coordinator for 75.2 MB. Harper had already exited. Both the short and long fixtures returned the same complete outputs as their baselines.

Run `linux-handoff.cjs <extension-root>` with `ELECTRON_RUN_AS_NODE=1` under VS Code's Electron. Append `--long` for the 440-token fixture. The Windows measurements above predate the handoff change.

In two installed VS Code windows, overlapping lint in one window with a Candle lease in the other measured 356.9 MB combined PSS, counting Candle once and both coordinators. Transferring focus released the departing coordinator in 103 ms and the peer completed its in-flight inference on the same PID. Moving to the editor released the remaining workers in 101 ms and switching to another application released them in 114 ms. Three lint-only cycles released Harper and its coordinator after 3.007–3.017 seconds. Three inference-only cycles released Candle after 5.021–5.032 seconds.

The UI fixture initially lost a VS Code renderer when less than 1 MiB remained free in the default 64 MiB shared-memory mount. The passing run launched the dedicated VS Code process with Chromium's `--disable-dev-shm-usage` switch to use the temporary filesystem. The sandbox and 3 GiB container ceiling remained in effect. The [run record](results/linux-arm64-handoff-2026-11-27.json) includes the package hash, measured processes, timings and sample counts.
