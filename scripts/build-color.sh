#!/usr/bin/env bash
# Rebuild the offline color engine with wasi-sdk 35 and Little CMS 2.19.1.
set -euo pipefail
: "${WASI_SDK_PATH:?Set WASI_SDK_PATH to the unpacked WASI SDK directory}"
: "${LCMS_ROOT:?Set LCMS_ROOT to the Little-CMS source checkout}"
cd "$(dirname "$0")/.."
test "$(git -C "$LCMS_ROOT" rev-parse HEAD)" = 21c582a594fe5279f90c0b93437c398f93bf62b0
export LC_ALL=C
# Keep the linker's mmap output on a local volume. Stream final bytes to
# the repo so that removable volumes do not need writable mmap support.
staging=$(mktemp -d)
trap 'rm -f "$staging/color.wasm" && rmdir "$staging"' EXIT
"$WASI_SDK_PATH/bin/clang" -mexec-model=reactor -std=c11 -O3 -flto -DNDEBUG \
  -DCMS_NO_PTHREADS -DCMS_NO_HALF_SUPPORT -DCMS_DONT_USE_FAST_FLOOR \
  -Wl,--strip-all -Wl,--max-memory=201326592 -Wl,-z,stack-size=1048576 \
  -Wl,--export=malloc -Wl,--export=free -Wl,--export=last_error -Wl,--export=mark_gamut \
  -Wl,--export=open_profile -Wl,--export=cmsCloseProfile -Wl,--export=cmsGetEncodedCMMversion \
  -Wl,--export=make_lookup -Wl,--export=make_transform -Wl,--export=cmsDeleteTransform -Wl,--export=cmsDoTransform \
  -I"$LCMS_ROOT/include" scripts/color-engine.c "$LCMS_ROOT"/src/cms*.c -o "$staging/color.wasm"
node -e 'new WebAssembly.Module(require("node:fs").readFileSync(process.argv[1]))' "$staging/color.wasm"
cat "$staging/color.wasm" >assets/color-engine.wasm
cmp "$staging/color.wasm" assets/color-engine.wasm
shasum -a 256 assets/color-engine.wasm
