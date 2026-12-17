#!/bin/bash
# Run from any directory, after the portable editor bundle has been built.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -s build/index.html ]]; then
    echo "请先运行 npm run build" >&2
    exit 1
fi

# Build and sign on the local filesystem. The checkout may be on exFAT.
temp="$(mktemp -d "${TMPDIR:-/tmp}/photosuper.XXXXXXXX")"
trap 'rm -r "$temp"' EXIT
app="$temp/PhotoSuper.app"
contents="$app/Contents"
resources="$contents/Resources"
mkdir -p "$contents/MacOS" "$resources/Editor" "$temp/PhotoSuper.iconset"
export COPYFILE_DISABLE=1
cp -X mac/Info.plist "$contents/"
cp -X mac/bridge.js build/filters.json "$resources/"
cp -X build/index.html "$resources/Editor/"
if [[ -f build/landscape.jpg ]]; then
    cp -X build/landscape.jpg "$resources/Editor/"
fi
plutil -lint "$contents/Info.plist"
xcrun swift mac/Icon.swift "$temp/PhotoSuper.iconset"
iconutil -c icns "$temp/PhotoSuper.iconset" -o "$resources/PhotoSuper.icns"
xcrun swiftc -parse-as-library -swift-version 5 -O -target "$(uname -m)-apple-macosx13.0" \
    mac/App.swift mac/ColorCatalog.swift mac/Recovery.swift mac/RecentFiles.swift mac/Clipboard.swift mac/Menus.swift mac/FileTransfer.swift mac/VisionMasks.swift -o "$contents/MacOS/PhotoSuper"
codesign --force --sign - "$app"
codesign --verify --strict "$app"

xcrun swiftc -parse-as-library -swift-version 5 -O -target "$(uname -m)-apple-macosx13.0" \
    mac/FileTransfer.swift mac/VisionMasks.swift mac/VisionRunner.swift -o "$temp/photosuper-vision"
codesign --force --sign - "$temp/photosuper-vision"
cp -X "$temp/photosuper-vision" build/photosuper-vision

destination="build/PhotoSuper.app"
if [[ -e "$destination" ]]; then
    id="$(plutil -extract CFBundleIdentifier raw -o - "$destination/Contents/Info.plist" 2>/dev/null || true)"
    if [[ "$id" != org.photosuper.editor || -L "$destination" ]]; then
        echo "保存位置已被其他文件占用：$destination" >&2
        exit 1
    fi
fi
# Validate the copy on the destination filesystem before swapping builds.
stage="$(mktemp -d 'build/.photosuper.XXXXXXXX')"
cp -RX "$app" "$stage/"
codesign --verify --strict "$stage/PhotoSuper.app"
if [[ -e "$destination" ]]; then mv "$destination" "$stage/previous.app"; fi
if ! mv "$stage/PhotoSuper.app" "$destination"; then
    if [[ -e "$stage/previous.app" ]]; then mv "$stage/previous.app" "$destination"; fi
    exit 1
fi
# macOS can remove AppleDouble entries on exFAT before rm visits them.
if ! rm -r "$stage" 2>/dev/null && [[ -d "$stage" ]]; then
    echo "无法清理上一版应用：$stage" >&2
    exit 1
fi
echo "$PWD/$destination"
