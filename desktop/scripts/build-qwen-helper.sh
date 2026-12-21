#!/bin/bash
# Builds piko-qwen (native/qwen-tts: Qwen3-TTS and own models on MLX, Mac with Apple chip only) and copies it with
# MLX's Metal shaders into resources/bin/darwin-arm64, where bundledBin() and electron-builder find it.
# Needs Xcode (xcodebuild: plain `swift build` can't compile MLX's Metal shaders). First run takes several minutes.
set -euo pipefail
cd "$(dirname "$0")/../native/qwen-tts"
if [ "$(uname -m)" != "arm64" ]; then echo "piko-qwen braucht einen Mac mit Apple-Chip (arm64)." >&2; exit 1; fi
xcodebuild -scheme piko-qwen -configuration Release -destination 'platform=macOS,arch=arm64' \
  -derivedDataPath build -skipPackagePluginValidation -skipMacroValidation build -quiet
products=build/Build/Products/Release
target=../../resources/bin/darwin-arm64
mkdir -p "$target"
cp "$products/piko-qwen" "$target/piko-qwen"
# Resource bundles of the packages (MLX's shaders, tokenizer data …): Bundle.module stops the program if one is missing.
for b in "$products"/*.bundle; do rm -rf "$target/$(basename "$b")"; cp -R "$b" "$target/"; done
# MLX also looks for mlx.metallib next to the program.
metallib=$(find "$products/mlx-swift_Cmlx.bundle" -name '*.metallib' | head -1)
[ -n "$metallib" ] && cp "$metallib" "$target/mlx.metallib"
codesign --force --sign - "$target/piko-qwen"
echo "piko-qwen → $target ($(du -sh "$target/piko-qwen" | cut -f1))"
