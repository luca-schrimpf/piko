---
tags: [piko, dev]
---
# Entwicklung
Zurück: [[Piko]]

## Starten
- **Piko Dev** im Dock (`~/Applications/Piko Dev.app`): ein Klick startet `npm run dev`. Log: `~/Library/Logs/PikoDev.log`.
- Neu bauen (nach Electron-Update): `desktop/scripts/make-dev-app.sh`.
- Terminal: `cd desktop && npm run dev`. `npm run typecheck`, `npm run build`.
- Die Dev-App teilt Daten (`Piko Desktop`) mit einer installierten Electron-Piko. Die Swift-App in `/Applications/Piko.app` ist getrennt.

## Testen per Skript
`npx electron-vite dev -- --remote-debugging-port=9222`, dann `node scripts/cdp.mjs shot bild.png` / `eval "<JS>"` / `click "<Text>"`.

Abgeschottet testen (eigene Daten, eigenes `~/Piko`, läuft neben einer offenen Piko Dev): `HOME=<Testordner>/home PIKO_TEST_DATA=<Testordner>/data npx electron-vite dev -- --remote-debugging-port=9222`. Mit `app.info` prüfen, dass `pikoRoot` und `userData` im Testordner liegen. Der Haupt-Prozess merkt sich TikTok-Projekte: Änderungen über `video.tiktok.save`, nicht in der Datei.

## Befehle
`npm run fetch:bin` (ffmpeg/yt-dlp laden), `scripts/build-qwen-helper.sh` (Qwen-Hilfsprogramm, nur Mac mit Apple-Chip), `npm run pack` (Test-Build), `npm run dist:mac`, `npm run dist:win`.

## Aufgeräumt (21.12.2026)
Test-Builds in `desktop/dist/` und der Xcode-Ordner `build/` wurden gelöscht (ca. 10 GB). Neu erzeugbar.
