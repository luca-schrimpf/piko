---
tags: [piko, regeln]
---
# Regeln und Lehren
Zurück: [[Piko]]

## Regeln
- Nicht ungefragt committen oder pushen.
- Claude-Abo, kein API-Guthaben: Modellaufrufe brauchen einen Abo-Weg über Claude Code.
- Kommunikation: Deutsch, kurz, ohne Fachjargon.
- `~/Piko` und der iCloud-Eingang sind echte Nutzerdaten: nichts darin ungefragt ändern.
- Kein Swarm mehr: eine KI arbeitet der Reihe nach. `HANDOFF.md` nach jedem Schritt aktuell halten.
- Nicht übernehmen: Snipping-Tool.

## Lehren
- Codex CLI 0.179 lehnt `-c force_login_method="chatgpt"` ab. Beim ChatGPT-Abo prüft Piko die vorhandene Anmeldung, verwendet den OpenAI-Anbieter und entfernt API-Key-Variablen nur aus der Umgebung des Unterprozesses. Fehler über veraltete CLI-Optionen sind getrennt von Anmeldefehlern zu melden.
- **Vorfall iPhone-Eingang:** Die Electron-App verarbeitete einen echten Auftrag und überschrieb `Ordner.txt`. Jetzt ist `phoneInboxEnabled` standardmäßig aus.
- Einsprechen schreibt nach `~/Piko/<Agent>/Sprecher`, das sind echte Nutzerdaten: vorher fragen.
- Qwen3-TTS Stimmdesign baut die Stimme bei jeder Aufnahme neu aus dem Beschreibungstext: Jede Abweichung (Regieanweisung pro Satz, andere Sprechweise pro Part) klingt wie eine andere Person. Der Design-Text bleibt pro Stimme fest.
- HyperFrames-CLI: `add` kopiert ohne `--no-clipboard` in die Zwischenablage des Nutzers; Bezahl-Teile (style-sampling, reverse-any-video, cloud, templates) und Meldebefehle (events, usage, feedback) nicht nutzen. Nutzungsdaten schaltet `HYPERFRAMES_NO_TELEMETRY=1` ab (setzt `quietHyperframes()`).
- Lokale Dateien im Fenster immer über `app.fileURL` (gibt `piko-file://…`), nie selbst `file://` bauen: In der Dev-App kommt das Fenster von `http://localhost`, dort blockt Chromium `file://`.
- Feedback-Render ersetzen die MP4 am selben Pfad. Video-Adressen in `piko-file` brauchen deshalb die Dateiversion, damit Chromium beim Abspielen keine alten und neuen Byte-Bereiche vermischt.
- Neue Felder in `TikTok-Projekt.json` (`musicTracks`, `musicVolume`, `stockMedia`, `voiceDescription`, `captionStyle`, `renderer`, Part-Feld `finished`) kennt die Swift-App nicht: Speichert sie das Projekt, sind diese Einstellungen weg.
- Löschen ließ früher die Ordner in `~/Piko` liegen; neue Agenten hießen dann „Animator 2“, „Autor 3“. Jetzt räumt `removal.ts` auf. Ein Ordner löschen löscht auch seine Agenten (anders als Swift, dort bleiben sie). In `~/Piko` liegen auch Ordner der Swift-App (z. B. Piko, Video, Mira, App Entwicklung): nie pauschal aufräumen.
- Die Bildschirmsteuerung kennt die Dev-App nicht: Test per DevTools-Protokoll (siehe [[Entwicklung]]).
- `scripts/cdp.mjs eval` führt den Ausdruck ein zweites Mal aus, wenn das Ergebnis `null` ist. Aktionen mit Wirkung (z. B. Modell hinzufügen) also mit `.then(() => 'ok')` abschließen.
- Qwen3-TTS in Electron braucht das Hilfsprogramm in `resources/bin/darwin-arm64` (nicht im Git). Fehlt es, zeigen die Einstellungen einen Hinweis, Qwen-Proben schlagen fehl.
- Eine Sprecherzeile nur aus Regieanweisungen (`[atmet aus] [leises Lachen]`) hat keinen Text. Früher brach die Stimme dort mit „keinen Ton erzeugt“ ab; jetzt gibt es eine stille Aufnahme. Geräusche wie Atmen oder Lachen kann keine der Stimmen wirklich sprechen.
