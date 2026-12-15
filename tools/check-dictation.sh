#!/bin/zsh
# Checks the smart-dictation rules; with --live also runs typical dictations through Apple Intelligence.

here=${0:A:h}
out=$(mktemp -d)
swiftc -O "$here/../Piko/Services/DictationRules.swift" "$here/dictation-check/main.swift" -o "$out/check" || exit 1
"$out/check" "$@"
