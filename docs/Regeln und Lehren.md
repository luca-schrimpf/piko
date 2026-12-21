---
tags: [piko, regeln]
---
# Regeln und Lehren
Zurück: [[Piko]]

## Regeln
- Nicht ungefragt committen oder pushen.
- `/Applications/Piko.app` (Swift) nicht ersetzen, ohne zu fragen.
- Claude-Abo, kein API-Guthaben: Modellaufrufe brauchen einen Abo-Weg über Claude Code.
- Kommunikation: Deutsch, kurz, ohne Fachjargon.
- Auf dem Mac nichts starten, was gemeinsame Daten (iCloud-Eingang, `~/Piko`) ungefragt ändert, solange die Swift-App parallel läuft.
- Kein Swarm mehr: eine KI arbeitet der Reihe nach. `HANDOFF.md` nach jedem Schritt aktuell halten.
- Nicht übernehmen: Snipping-Tool.

## Lehren
- **Vorfall iPhone-Eingang:** Die Electron-App verarbeitete einen echten Auftrag und überschrieb `Ordner.txt`. Jetzt ist `phoneInboxEnabled` standardmäßig aus.
- Einsprechen schreibt nach `~/Piko/<Agent>/Sprecher`, das nutzt auch die Swift-App: vorher fragen.
- Die Bildschirmsteuerung kennt die Dev-App nicht: Test per DevTools-Protokoll (siehe [[Entwicklung]]).
