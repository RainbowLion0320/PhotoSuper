#!/usr/bin/env bash
# The editor ships the compiled Wasm. Only a rebuild needs Rust and source.
set -euo pipefail
: "${CRAFT_LIBS_ROOT:?Set CRAFT_LIBS_ROOT to the craft-libs checkout}"
cd "$(dirname "$0")/.."
upstream=$(cd "$CRAFT_LIBS_ROOT" && pwd -P)
test "$(git -C "$upstream" rev-parse HEAD)" = cf8322aaeb02823818499671955e6b29446b0330
git -C "$upstream" diff --exit-code HEAD -- Cargo.toml crates/psd
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cp scripts/tiff-rs/{Cargo.toml,Cargo.lock,lib.rs} "$staging/"
mkdir -p "$staging/upstream"
git -C "$upstream" archive HEAD Cargo.toml crates/psd/Cargo.toml crates/psd/src | tar -x -C "$staging/upstream"
patch -d "$staging/upstream" -p1 <scripts/tiff-rs/elements.patch
(
 cd "$staging"
 export RUSTFLAGS="-C link-arg=--max-memory=805306368 --remap-path-prefix=$staging=build --remap-path-prefix=$upstream=upstream --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"
 cargo build --target wasm32-unknown-unknown --locked --release
)
out="$staging/target/wasm32-unknown-unknown/release/tiff_order.wasm"
node -e 'const m = new WebAssembly.Module(require("node:fs").readFileSync(process.argv[1])); if(WebAssembly.Module.imports(m).length) process.exit(1)' "$out"
cat "$out" >assets/tiff-order.wasm
