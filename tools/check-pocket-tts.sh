#!/bin/bash
# Builds a small command line check of Piko's Pocket TTS (tokenizer + speaking) and runs it on the German model.
# Needs Vendor/onnxruntime (tools/fetch-onnxruntime.sh). Downloads the model (~165 MB) into /tmp/piko-pocket-check.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK=/tmp/piko-pocket-check
REV=58a6d00cf13d239b6748cb0769f35c580a8f606c
BASE="https://huggingface.co/KevinAHM/pocket-tts-onnx/resolve/$REV/onnx/german"
mkdir -p "$WORK/model"
for f in bundle.json tokenizer.model bos_before_voice.npy text_conditioner.onnx flow_lm_main_int8.onnx \
         flow_lm_flow_int8.onnx mimi_decoder_int8.onnx mimi_encoder.onnx; do
    [ -s "$WORK/model/$f" ] || curl -sfL "$BASE/$f" -o "$WORK/model/$f"
done
[ -s "$WORK/alba.wav" ] || curl -sfL "https://huggingface.co/kyutai/tts-voices/resolve/323332d33f997de8394f24a193e1a76df720e01a/alba-mackenna/casual.wav" -o "$WORK/alba.wav"

swiftc -O -o "$WORK/check" \
    -I "$ROOT/Vendor/onnxruntime/include" -L "$ROOT/Vendor/onnxruntime/lib" -lonnxruntime \
    -Xlinker -rpath -Xlinker "$ROOT/Vendor/onnxruntime/lib" \
    "$ROOT/Piko/Services/Supertonic.swift" "$ROOT/Piko/Services/PocketTTS.swift" \
    "$ROOT/tools/pocket-tts-check/main.swift" 2>&1 | grep -v "^$" || true
"$WORK/check" "$WORK/model" "$WORK/alba.wav" "$WORK/pocket.wav"
