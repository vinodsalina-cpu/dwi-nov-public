#!/usr/bin/env bash
# Run on the target architecture in the patched Harper source tree.
set -eu
worker_source="$(cd "$(dirname "$0")" && pwd)/dwi-harper.rs"
: "${CARGO_TARGET_DIR:?Set CARGO_TARGET_DIR to an absolute build directory}"
mkdir -p harper-wasm/src/bin
cp "$worker_source" harper-wasm/src/bin/dwi-harper.rs
flags=(--release --locked -p harper-wasm --bin dwi-harper --no-default-features)
cargo build "${flags[@]}" --features context-ranking,export-curated
export HARPER_CURATED_PACK="$CARGO_TARGET_DIR/curated.native.pack"
binary="$CARGO_TARGET_DIR/release/dwi-harper"
if [[ -f "$binary.exe" ]]; then binary="$binary.exe"; fi
"$binary" "$HARPER_CURATED_PACK"
cargo build "${flags[@]}" --features context-ranking,packed-curated
echo "Set DWI_HARPER_WORKER to $binary when packaging."
