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
| D Video & TikTok | ✅ Ansichten, Video-Studio, Higgsfield-Anzeige; Einrichtung wie Swift (Stil-Kacheln mit GIF-Vorschau, Karten), „Mit KI schärfen“ für Thema und Idee, Regeln für Hook und Schluss, Modell-Tipps mit Abo-Verbrauch; Untertitel-Takt (`align.ts`), Hintergrundmusik (`mixMusic`), Stock-Material (`stock.ts`); HyperFrames-Skills fürs Projekt (`hyperframes.ts`: Untertitel-Stile als zweiter Durchgang über das fertige Video, TikTok-Sicherheitszone, `check` vor dem Rendern, Werkzeuge für eigene Stile) | Echter Lauf mit Untertitel-Stil, Sichttest der neuen Einrichtung, Live-Test mit Higgsfield, echter Lauf bis zum Video |
| E Bibliothek & Automationen | ✅ Workspaces, Skills, Verbindungen/MCP, Automationen, iPhone-Eingang | Marken-Logos, PDFs in Skills |
| F Auslieferung | ✅ electron-builder, GitHub-Workflows, Auto-Update, Einrichtungs-Assistent | x64-Test, Deinstallation, echtes GitHub-Release; Mac-Auto-Update braucht Developer-ID |

## Getestet
- Mac: Start, Datenbank, Hauptagent, Einrichtungs-Assistent, Hauptansicht; echte Claude-Abo-Nachricht bestätigt.
- Windows 11 ARM (UTM): Start, Installation, Startmenü, echtes Update 0.1.0 → 0.1.1.

## Qwen3-TTS und eigene Modelle
- **Weg:** Electron kann MLX nicht selbst. `desktop/native/qwen-tts` ist ein kleines Swift-Programm `piko-qwen` mit genau dem mlx-audio-swift der Swift-App (gleiche Version). Die App startet es bei Bedarf und spricht per JSON-Zeilen mit ihm (`src/main/voice/qwen.ts`). Kein Python, läuft offline. Python/mlx-audio (zu viele Abhängigkeiten) und ONNX (keine fertige Qwen3-Fassung) wurden verworfen.
- **Bauen:** `desktop/scripts/build-qwen-helper.sh` (Xcode nötig, erstes Mal einige Minuten). Legt `piko-qwen`, `mlx.metallib` und die `*.bundle` nach `resources/bin/darwin-arm64/` (nicht im Git). Vor `npm run dist:mac` ausführen, sonst fehlt Qwen im Release (Einstellungen zeigen dann einen Hinweis).
- **Modelle:** „Qwen3-TTS Stimmdesign“ (6 feste Stimmen + „Eigene Stimme“ nach Beschreibung) und „Qwen3-TTS 1.7B“ (7 Sprecher), je ≈ 3,1 GB, Dateiliste und Prüfsummen wie in Swift. Liegen sie schon im Ordner der Swift-App, werden sie mitbenutzt.
- **Stimme beschreiben:** im Voice-Studio, Schlüssel `voiceStudioDescription.<Agent>` wie in Swift, mit den 8 Vorlagen. Sprecheraufnahmen geben ihren Sprechstil als Anweisung weiter, Regieanweisungen wie [lacht] spielt Qwen.
- **Eigenes Modell hinzufügen** (Einstellungen → Piko-Stimmen, nur Mac mit Apple-Chip): Ordner mit `config.json` + `.safetensors` (bleibt, wo er liegt) oder Hugging-Face-Link (Dateiliste über die HF-API, Download wie die anderen). Gespeichert unter `customVoiceModels` (nur Electron). Stimmen: Sprecher aus `talker_config.spk_id`, bei VoiceDesign „Eigene Stimme“, sonst „Standard“. Läuft alles, was mlx-audio-swift kennt.
- **Windows:** kein Qwen. Ein eigener Weg (z. B. ONNX oder GPU) wäre eine eigene Aufgabe.

## Kokoro (Englisch, Mac und Windows)
- **Modell:** Kokoro 82M von hexgrad (Apache 2.0), ONNX-Fassung `onnx-community/Kokoro-82M-v1.0-ONNX`, 8-Bit-Datei `onnx/model_quantized.onnx` (92 MB) + 28 englische Stimmen (US und UK, je 522 KB), zusammen ≈ 107 MB. Nur Electron, die Swift-App hat kein Kokoro.
- **Weg:** `src/main/voice/kokoro.ts` über das vorhandene onnxruntime (CPU). Lautumwandlung mit dem npm-Paket `phonemizer` (eSpeak NG als WebAssembly, nichts Natives, gleich auf Mac und Windows). Textaufbereitung (Zahlen, Jahre, Geld, „Mr.“) und Laut-Korrekturen wie in kokoro-js 1.2.1. Sätze bis ≈ 300 Laut-Zeichen pro Durchgang, Tempo einstellbar.
- **Geprüft (Mac):** Download, Proben Heart und Fable, Whisper erkennt „2026“, „3,50 Dollar“, „Mr. Smith“ richtig. Etwa dreimal schneller als Echtzeit. **Nicht geprüft:** Windows.
- **Lizenz-Hinweis:** eSpeak NG selbst steht unter GPL-3 (wie die ffmpeg-Builds, die Piko schon mitliefert).
- **Kein Deutsch:** Kokoro hat keine deutschen Stimmen. Spanisch, Französisch, Italienisch, Portugiesisch und Hindi gäbe es mit eSpeak auch, sind aber noch nicht eingebaut.
