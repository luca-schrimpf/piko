#!/bin/sh
# Rechnet die ganze Folge neu: sh rendern.sh   (Probe: sh rendern.sh 0.4)
set -e; cd "$(dirname "$0")"; KIT="${PIKO3D:-../../desktop/resources/three-kit}"; G="${1:-1}"
NAME=otto-finch-01-we-sold-the-daycare; [ "$G" = 1 ] || NAME=probe
sh stimmen/py.sh ton/2-geraeusche.py; sh stimmen/py.sh ton/3-mischen.py; node src/untertitel.mjs "out/$NAME.srt"
node "$KIT/render.mjs" --film src/film.js --wurzel . --groesse "$G" --proben 18 --crf 16 --out out/bild.mp4
ffmpeg -y -v error -i out/bild.mp4 -i ton/mischung.wav -c:v copy -c:a aac -b:a 192k -ar 48000 -shortest -movflags +faststart "out/$NAME.mp4"
echo "Fertig: out/$NAME.mp4"
