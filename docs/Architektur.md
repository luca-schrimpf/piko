---
tags: [piko, technik]
---
# Architektur
Zurück: [[Piko]]

**Stack:** Electron 45 (Node 24), electron-vite, React 19, TypeScript strict, lucide-react. Kein Router: `App.tsx` schaltet Bereiche.

| Thema | Wo / Wie |
|---|---|
| Datenbank | `node:sqlite`, `src/main/db.ts`, Modelle `src/shared/models.ts` (1:1 wie SwiftData) |
| Geheimnisse | `src/main/secrets.ts` (safeStorage: Keychain / DPAPI). Konten: `anthropic`, `openai`, `elevenlabs`, `claudeCodeOAuthToken`, `githubUpdateToken` |
| Einstellungen | `settings.get/set`, im Fenster `useSetting(key, fallback)`, gleiche Schlüssel wie Swift |
| IPC | Kanäle je Modul in `src/shared/api/<modul>.ts`, `handle()` in `src/main/<modul>/index.ts`; Fenster: `invoke`/`useQuery`/`useEvent` aus `lib/api.ts` |
| Agenten-Tools | Registry `src/main/tools/registry.ts`, Module rufen `registerTools([...])` |
| Modulübergreifend | nur über `runtime/service.ts` (`runPrompt`, `complete`) und `voice/service.ts` (`speak`, `synthesize`, `transcribe`, `stopSpeaking`) |
| Prozesse | `run()`/`which()` in `platform.ts` (`.cmd`-Shims, PATH-Fix); ffmpeg/yt-dlp: `which(name, { bundled: true })` |
| Design | `theme.css`: Graphit, Amber, keine Glas-Effekte, keine Schatten; Bausteine in `components/ui.tsx` |
| Arbeitsordner Agenten | `~/Piko` bzw. `%USERPROFILE%\Piko` (gleich wie Swift). Löschen: `src/main/removal.ts` legt den Ordner des Agenten bzw. den gemeinsamen Ordner in den Papierkorb (nur den gespeicherten Namen, nie fremde Ordner, nie das Projekt eines Coding-Agenten) |
| App-Daten | Mac: `~/Library/Application Support/Piko Desktop` (getrennt von der Swift-App), Windows: `%APPDATA%\Piko` |

## Ersatz für Mac-APIs
| Mac | Electron |
|---|---|
| SwiftData | SQLite (`db.ts`) |
| Keychain | `secrets.ts` |
| MenuBarExtra | `Tray` + Fenster `#/tray` |
| Carbon-Hotkeys | `globalShortcut` |
| Text einfügen (CGEvent) | Zwischenablage + `osascript` bzw. PowerShell `SendKeys` |
| SFSpeechRecognizer | Aufnahme im Fenster → lokales Whisper (onnxruntime) oder OpenAI |
| FoundationModels | `complete()` mit kleinem Claude-Modell |
| Kokoro (gibt es in Swift nicht) | `voice/kokoro.ts`: ONNX + `phonemizer` (eSpeak als WebAssembly), Mac und Windows |
| Qwen TTS (MLX) | Hilfsprogramm `piko-qwen` (Swift, gleiches mlx-audio-swift, `desktop/native/qwen-tts`), nur Mac mit Apple-Chip; Windows/Intel blenden Qwen aus. Siehe [[Module und Stand#Qwen3-TTS und eigene Modelle]] |
| EventKit | Mac: `osascript`; Windows: vorerst nicht |
| SMAppService | `app.setLoginItemSettings` |
| ZIP (`ditto`) | extract-zip |

## Modul-Zuordnung (Landkarte, kein Swarm mehr)
Fundament · A Runtime & Chat (`src/main/runtime`) · B Shell & Agenten (`shell`) · C Stimme & Diktat (`voice`) · D Video & TikTok (`video`) · E Bibliothek & Automationen (`library`) · F Auslieferung (`delivery`). Details: [[Module und Stand]].
