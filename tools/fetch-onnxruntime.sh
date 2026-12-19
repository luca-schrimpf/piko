#!/bin/sh
# Fetches ONNX Runtime (Microsoft's official macOS arm64 release) into Vendor/onnxruntime, where the Xcode
# project links and embeds it. Piko's own text to speech (Supertonic) runs on it. Run once after cloning.
set -eu

VERSION=1.29.1
SHA256=c845ad2f4340669dc454c0ae092ccef7270d5bf858281890aef3c9bbf7da41e9
URL="https://github.com/microsoft/onnxruntime/releases/download/v$VERSION/onnxruntime-osx-arm64-$VERSION.tgz"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/Vendor/onnxruntime"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Lade ONNX Runtime $VERSION …"
curl -fL --progress-bar "$URL" -o "$TMP/ort.tgz"
echo "$SHA256  $TMP/ort.tgz" | shasum -a 256 -c -

mkdir -p "$TMP/x"
tar -xzf "$TMP/ort.tgz" -C "$TMP/x"
SRC="$TMP/x/onnxruntime-osx-arm64-$VERSION"

rm -rf "$DEST"
mkdir -p "$DEST/include" "$DEST/lib"
cp "$SRC"/include/*.h "$DEST/include/"
# Its install name is @rpath/libonnxruntime.1.dylib: Piko embeds it under that name in Contents/Frameworks.
cp "$SRC/lib/libonnxruntime.$VERSION.dylib" "$DEST/lib/libonnxruntime.1.dylib"
ln -s "libonnxruntime.1.dylib" "$DEST/lib/libonnxruntime.dylib"
cp "$SRC/LICENSE" "$DEST/LICENSE" 2>/dev/null || true
cat > "$DEST/include/module.modulemap" <<'EOF'
module COnnxRuntime {
    header "onnxruntime_c_api.h"
    link "onnxruntime"
    export *
}
EOF
echo "Fertig: $DEST"
