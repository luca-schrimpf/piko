# Otto & Finch, Folge 1: „We Sold the Daycare“

Fertiges Video: `out/otto-finch-01-we-sold-the-daycare.mp4` (1080×1920, 30 fps, 54 s, Untertitel im Bild). Untertitel als Datei: gleicher Name mit `.srt`.

## Neu rendern
```
sh rendern.sh        ganzes Video in voller Größe (etwa 4 Minuten)
sh rendern.sh 0.3    schnelle Probe, landet als out/probe.mp4
```
Braucht Node, ffmpeg, uv (Python) und Google Chrome. Der 3D-Baukasten liegt in `desktop/resources/three-kit/`.

## Was wo liegt
- `skript.json`: Text jeder Zeile, wer spricht, welche Aufnahme gilt, Pausen
- `src/film.js`: alle Einstellungen, Kameras und Bewegungen
- `src/besetzung.js`: die Figuren, für jede weitere Folge wiederverwendbar
- `src/kita.js`: Raum und Requisiten
- `src/kanalbild.js`: Profilbild und Referenzbild
- `ton/`: Geräusche und Musik (alles im Code erzeugt) und die Mischung. `ton/ohne-sprache.wav` ist die Fassung ohne Stimmen
- `stimmen/elevenlabs/`: jede bezahlte Aufnahme, `kosten.json` zählt die Credits (1.062, dazu 16 für einen Test in Piko, höchstens 1.200)

## Eine Zeile ändern
1. Text in `skript.json` und in `stimmen/elevenlabs/zeilen.json` ändern.
2. Nur diese Zeile sprechen: `node stimmen/elevenlabs/sprechen.mjs 07` (bricht ab, bevor die Grenze überschritten wird). Danach die neue Datei in `skript.json` bei `aufnahme` eintragen.
3. Zeiten messen: `sh stimmen/py.sh ton/1-sprache.py`. Verschiebt sich dadurch etwas, die Startzeiten der Einstellungen in `src/film.js` anpassen.
4. `sh rendern.sh`

## Stimmen und Rechte
Die Stimmen kommen aus der ElevenLabs-Bibliothek, keine ist geklont. Der kostenlose Tarif erlaubt keine Einnahmen und verlangt „elevenlabs.io“ im Titel. Ersatz mit freien lokalen Stimmen: `sh stimmen/py.sh ton/1-sprache.py ersatz`. Die Zeiten ändern sich dann, also Schritt 3 beachten.
