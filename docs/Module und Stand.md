---
tags: [piko, status]
---
# Module und Stand
Zurück: [[Piko]] · Stand nach `HANDOFF.md` (20.12.2026)

| Modul | Stand | Offen |
|---|---|---|
| Fundament | ✅ fertig | – |
| A Runtime & Chat | ✅ weitgehend: Anthropic, OpenAI, Claude (Abo) über Claude Code, Codex, Tool-Schleife, Freigaben, Orchestrierung | Antworten nicht wortweise zur Stimme; Tool-Freigabe und Stopp im echten Chat ungetestet |
| B Shell & Agenten | Seed, Tray, Schnellfenster, Orb, Agentenliste/-Editor, Statistik, Verlauf, Modellauswahl, Mac-Einstellungen, Icon | Windows-Kürzel (Alt+Leertaste öffnet dort Systemmenü) |
| C Stimme & Diktat | ✅ TTS (OpenAI/ElevenLabs/Supertonic/Pocket/Kokoro, Qwen3-TTS und eigene Modelle auf dem Mac mit Apple-Chip), Diktat, lokales Whisper (Small 251 MB, Large v3 Turbo 761 MB) | Mikrofon/Diktat mit echter Stimme ungetestet; Windows nur Drücken-Drücken |
| D Video & TikTok | ✅ Ansichten, Video-Studio, Higgsfield-Anzeige; Einrichtung wie Swift (Stil-Kacheln mit GIF-Vorschau, Karten; Stil-Schritt in drei Teilen Look/Untertitel/Extras mit mitlaufender Leiste, Sammlungen als Reiter), „Mit KI schärfen“ für Thema und Idee, Regeln für Hook und Schluss, Modell-Tipps mit Abo-Verbrauch; Untertitel-Takt (`align.ts`), Hintergrundmusik (`mixMusic`), Stock-Material (`stock.ts`); HyperFrames-Skills fürs Projekt (`hyperframes.ts`: Untertitel-Stile als zweiter Durchgang über das fertige Video, TikTok-Sicherheitszone, `check` vor dem Rendern, Werkzeuge für eigene Stile); Feedback-Schritt nach dem fertigen Video (umsetzen oder fertigstellen, Punkte in `Wissen/Video-Feedback.md` für die nächsten Parts), Galerie mit Optionen-Menü und Löschen; KI-Modelle wie im Chat mit allen Versionen, OpenAI auch über das ChatGPT-Abo (Codex) | Echter Lauf mit Untertitel-Stil, Feedback umsetzen, Video über ChatGPT-Abo, Sichttest der neuen Einrichtung, Live-Test mit Higgsfield, echter Lauf bis zum Video |
| E Bibliothek & Automationen | ✅ Workspaces, Skills, Verbindungen/MCP, Automationen, iPhone-Eingang | Marken-Logos, PDFs in Skills |
| F Auslieferung | ✅ electron-builder, GitHub-Workflows, Auto-Update, Einrichtungs-Assistent | x64-Test, Deinstallation, echtes GitHub-Release; Mac-Auto-Update braucht Developer-ID |

## Getestet
- Mac: Start, Datenbank, Hauptagent, Einrichtungs-Assistent, Hauptansicht; echte Claude-Abo-Nachricht bestätigt.
- Windows 11 ARM (UTM): Start, Installation, Startmenü, echtes Update 0.1.0 → 0.1.1.

## Qwen3-TTS und eigene Modelle
- **Weg:** Electron kann MLX nicht selbst. `desktop/native/qwen-tts` ist ein kleines Swift-Programm `piko-qwen` mit genau dem mlx-audio-swift der Swift-App (gleiche Version). Die App startet es bei Bedarf und spricht per JSON-Zeilen mit ihm (`src/main/voice/qwen.ts`). Kein Python, läuft offline. Python/mlx-audio (zu viele Abhängigkeiten) und ONNX (keine fertige Qwen3-Fassung) wurden verworfen.
- **Bauen:** `desktop/scripts/build-qwen-helper.sh` (Xcode nötig, erstes Mal einige Minuten). Legt `piko-qwen`, `mlx.metallib` und die `*.bundle` nach `resources/bin/darwin-arm64/` (nicht im Git). Vor `npm run dist:mac` ausführen, sonst fehlt Qwen im Release (Einstellungen zeigen dann einen Hinweis).
- **Modelle:** „Qwen3-TTS Stimmdesign“ (6 feste Stimmen + „Eigene Stimme“ nach Beschreibung) und „Qwen3-TTS 1.7B“ (7 Sprecher), je ≈ 3,1 GB, Dateiliste und Prüfsummen wie in Swift. Sie liegen in `Piko Desktop/Stimmen` (am 21.12.2026 aus dem Ordner der gelöschten Swift-App dorthin verschoben). Der Code sucht noch zusätzlich in `Application Support/Piko/Stimmen`, den Ordner gibt es aber nicht mehr.
- **Stimme beschreiben:** im Voice-Studio, Schlüssel `voiceStudioDescription.<Agent>` wie in Swift, mit den 8 Vorlagen. Sprecheraufnahmen geben ihren Sprechstil als Anweisung weiter, Regieanweisungen wie [lacht] spielt Qwen.
- **Eigenes Modell hinzufügen** (Einstellungen → Piko-Stimmen, nur Mac mit Apple-Chip): Ordner mit `config.json` + `.safetensors` (bleibt, wo er liegt) oder Hugging-Face-Link (Dateiliste über die HF-API, Download wie die anderen). Gespeichert unter `customVoiceModels` (nur Electron). Stimmen: Sprecher aus `talker_config.spk_id`, bei VoiceDesign „Eigene Stimme“, sonst „Standard“. Läuft alles, was mlx-audio-swift kennt.
- **Windows:** kein Qwen. Ein eigener Weg (z. B. ONNX oder GPU) wäre eine eigene Aufgabe.

## Neue TikTok-Videos

Über „Alle Videos“ → „Neues Video erstellen“ kann man eine Fortsetzung, eine eigene Idee oder „Neue Video-Idee von Piko“ wählen. Piko schlägt in diesem Fall drei Themen vor. „Drei andere Ideen“ berücksichtigt die bisherigen Videos und die zuletzt angezeigten Vorschläge. Die Skripterstellung startet nach Auswahl und Bestätigung einer Idee. Bei „Eigene Idee“ (und beim ersten Video unter „Ich gebe den Anfang vor“) kann man statt Tippen auch eine Skript-Datei (.md/.txt) hochladen; ihr Text landet im Eingabefeld und lässt sich dort noch ändern.

Pikos Vorschläge enthalten eine Bildidee für den Einstieg. Das neue Skript enthält pro Szene **Bild**, **Bewegung**, **Einblendung** und **Sprechertext**. Der Bildplan wird mit dem Skript geprüft. Der Animator erhält ihn mit den einzelnen Aufnahmedauern. Wenn eine automatische Verlängerung den Bildplan ändert, kommt das Skript zur erneuten Prüfung zurück. Ältere Skripte mit den Feldern „Bild“ und „Sprecher“ lassen sich weiterhin öffnen und verwenden.

## Figuren (Referenz-Characters)

- Im Stil-Schritt, Teil 3 „Figuren“ (optional, für Vorlagen und eigene Stile gleich): „Figur hinzufügen“ mit Name, Beschreibung, mehreren Bildern (Auswahl oder hineinziehen) und Haken „Hauptcharakter – muss in jedem Video vorkommen“ (nur eine Figur zur Zeit). Projektfeld `characters` in `TikTok-Projekt.json`, Bilder in `Figuren/` im Projektordner; alte Projekte öffnen weiter.
- `characterRules` (`shared/api/video.ts`) geht in die Ideen-Vorschläge, den Skript-Auftrag (feste Rolle im Bildplan) und den Video-Auftrag (Bilder ansehen, gleich aussehen lassen, Hauptcharakter in Hook und Schluss) sowie in `Projekt-Einstellungen.md`.
- Offen: live in der Dev-App ansehen und einen Part mit Hauptcharakter bauen lassen.

## Blender (3D mit Blender)

- Im Stil-Schritt der Einrichtung gibt es „Render-Art“: „Animation (Standard)“ oder „3D mit Blender“. Projektfeld `renderer` (`'animation' | 'blender'`, Standard `animation`) in `TikTok-Projekt.json`; die Swift-App kennt es nicht.
- `main/video/blender.ts`: sucht Blender (Mac `/Applications` und `~/Applications`, Windows `Program Files\Blender Foundation\Blender x.y\blender.exe`, Steam, sonst `PATH`) und liefert die Regeln für den Animator. Fehlt Blender, zeigt die Einrichtung „Blender fehlt“ mit Link zu blender.org, und der Bau bricht mit einem deutschen Hinweis ab.
- Der Animator schreibt bpy-Skripte in `Arbeitsdateien/Blender/` und rendert mit `Blender -b --factory-startup -P …`: Eevee (`BLENDER_EEVEE`, in 4.2–4.4 `BLENDER_EEVEE_NEXT`), 1080×1920 bzw. 1920×1080, 30 fps, Szenenlänge = Aufnahme, eigene Kamera und Licht, keine fremden Assets. Ausgabe als PNG-Bilder, dann ffmpeg zu H.264. Stimme, Untertitel (HyperFrames-Durchgang; „wie der Stil“ wird bei Blender zum ersten Untertitel-Stil) und Musik legt Piko wie bisher darüber. Ein Stil-Skill dient nur als Look-Vorlage.
- Getestet (Mac, Blender 5.3.1, isolierter Ordner im Scratchpad): zwei Szenen mit 2,0 s und 1,5 s nach diesen Regeln gerendert (105 Bilder in etwa 1,5 Minuten, also gut 0,8 s pro Bild in 1080×1920), MP4 mit 1080×1920, 30 fps und 3,5 s, Testton per ffmpeg darunter. Die Auswahl in der Einrichtung in einer abgeschotteten Dev-App angesehen (`PIKO_TEST_DATA`, siehe [[Entwicklung]]). Noch kein echter Animator-Lauf.

## TikTok-Stimme

- Piko nimmt pro Szene direkt mit der gespeicherten Modell- und Stimmen-ID auf. Für ein nicht verfügbares Modell erscheint ein Fehler mit Hinweis auf den Schritt „Stimme“.
- Bei Qwen speichert „Diese Stimme verwenden“ die abgespielte WAV-Datei und den gesprochenen Text unter `Stimmvorlagen/`. Sprache, ausgewählte Stimme und bei „Eigene Stimme“ die Beschreibung bestimmen, welche Vorlage zum Projekt passt. Die Probe bleibt nach dem Leeren des temporären Caches abspielbar. Für Aufnahmen lädt Piko auf Wunsch das Qwen3-TTS-Base-Referenzmodell (ca. 2 GB). [Qwen3-TTS – Voice Design then Clone](https://github.com/QwenLM/Qwen3-TTS#voice-design-then-clone)
- Beim Export fügt Piko die freigegebenen Szenenaufnahmen selbst zum gerenderten Bild hinzu. Der Animator kann separate Geräusche in `Arbeitsdateien/Geräusche.wav` abgeben. Piko fügt danach die gewählte Hintergrundmusik hinzu.
- Im isolierten Mac-Testprojekt die Qwen-Hörprobe bestätigt, aus der gespeicherten Kopie erneut abgespielt und drei Szenen nach einem Neustart des Qwen-Helpers erneut aufgenommen. Im MP4 waren die drei freigegebenen Takes anhand der Wellenform wiederzuerkennen. WeSpeaker bewertete jede Szene als näher an der Projektvorlage als an den beiden anderen Qwen-Proben im Vergleich. Das Bild kam aus einem lokalen Test-Renderer. Der reguläre Animator-Lauf steht in [[Offene Aufgaben#TikTok-Stimme an die Hörprobe binden]].
- Bei der festen Kokoro-Stimme Heart waren Hörprobe und Aufnahme für denselben Text bytegleich. Die Auswahl von Emma erzeugte eine andere Aufnahme, eine fehlende Modell-ID führte zum vorgesehenen Fehler.

## Kokoro (Englisch, Mac und Windows)
- **Modell:** Kokoro 82M von hexgrad (Apache 2.0), ONNX-Fassung `onnx-community/Kokoro-82M-v1.0-ONNX`, 8-Bit-Datei `onnx/model_quantized.onnx` (92 MB) + 28 englische Stimmen (US und UK, je 522 KB), zusammen ≈ 107 MB. Nur Electron, die Swift-App hat kein Kokoro.
- **Weg:** `src/main/voice/kokoro.ts` über das vorhandene onnxruntime (CPU). Lautumwandlung mit dem npm-Paket `phonemizer` (eSpeak NG als WebAssembly, nichts Natives, gleich auf Mac und Windows). Textaufbereitung (Zahlen, Jahre, Geld, „Mr.“) und Laut-Korrekturen wie in kokoro-js 1.2.1. Sätze bis ≈ 300 Laut-Zeichen pro Durchgang, Tempo einstellbar.
- **Geprüft (Mac):** Download, Proben Heart und Fable, Whisper erkennt „2026“, „3,50 Dollar“, „Mr. Smith“ richtig. Etwa dreimal schneller als Echtzeit. **Nicht geprüft:** Windows.
- **Lizenz-Hinweis:** eSpeak NG selbst steht unter GPL-3 (wie die ffmpeg-Builds, die Piko schon mitliefert).
- **Kein Deutsch:** Kokoro hat keine deutschen Stimmen. Spanisch, Französisch, Italienisch, Portugiesisch und Hindi gäbe es mit eSpeak auch, sind aber noch nicht eingebaut.

- TikTok: Längenspannen verwenden beide Grenzen. Erkannte Sprechfassungen sind vor automatischen Längenrunden geschützt. Regiecheck vor der Aufnahme, Szenenprobe mit bestätigter Qwen-Vorlage. Tempo und Lautstärke über ffmpeg, keine echte Lach- oder Flüstersynthese.
