# Piko – Hinweise für KI-Assistenten

Piko ist ein Team aus KI-Agenten. Die Mac-App (Swift, `Piko/`) wird als **eine Electron-App für Mac und Windows** in `desktop/` nachgebaut. Swift ist die Vorlage für Verhalten, deutsche Texte, Prompts, Tool-Namen und Einstellungs-Schlüssel. Erst Mac komplett, Windows-Build ganz am Ende.

## Zuerst lesen (in dieser Reihenfolge)
1. `docs/Piko.md` – Übersicht und Karte (der Ordner `docs/` ist zugleich der Obsidian-Vault des Nutzers)
2. `docs/Regeln und Lehren.md` – Regeln und Vorfälle, **vor dem ersten Test lesen**
3. `docs/Offene Aufgaben.md` – was als Nächstes dran ist
4. `docs/Architektur.md` – wo was liegt, IPC, Tools, Mac→Electron-Ersatz
5. Bei Bedarf: `docs/Module und Stand.md`, `docs/Entwicklung.md`, `docs/Release und Update.md`, ausführliches Protokoll in `desktop/HANDOFF.md`

## Wichtigste Regeln
- Deutsch, kurz, ohne Fachjargon. Der Nutzer arbeitet mit dem Claude-Abo, kein API-Guthaben.
- Nicht ungefragt committen oder pushen. `/Applications/Piko.app` (Swift) nicht anfassen.
- Nichts starten, was gemeinsame Daten ändert (`~/Piko`, iCloud-Eingang), solange die Swift-App parallel läuft.
- Code muss auf Mac und Windows laufen (`isWin`/`isMac` aus `desktop/src/main/platform.ts`).

## Befehle (in `desktop/`)
`npm run dev` · `npm run typecheck` · `npm run build`. Dev-App: `~/Applications/Piko Dev.app` (Bau: `scripts/make-dev-app.sh`).

## Dokumentation pflegen
Nach jeder erledigten Aufgabe, neuen Entscheidung oder neuem Stolperstein: die passende Notiz in `docs/` anpassen (Stand, Aufgaben, Lehren) und eine Zeile in `docs/Protokoll.md` ergänzen. Stabiles Wissen kommt nach `docs/`, der Verlauf nach `desktop/HANDOFF.md`. Nichts doppelt schreiben, lieber verlinken.
