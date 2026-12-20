# Piko Desktop – Swarm-Plan

Ziel: Die Mac-App (Swift, `../Piko/`) wird 1:1 als **eine** Electron-App für **Windows und Mac** nachgebaut.
Die Swift-Quellen sind die Vorlage: Verhalten, Texte (Deutsch), Prompts, Tool-Namen und Einstellungs-Schlüssel
werden übernommen, nicht neu erfunden. Wo eine Mac-API fehlt, gibt es einen Ersatz (Tabelle unten).
**Nicht übernehmen:** das Snipping-Tool (`ScreenSnip.swift`, `SnipConfirmation.swift`).

## Technik

- Electron 45 (Node 24), electron-vite, React 19, TypeScript strict. Kein Router: `App.tsx` schaltet Bereiche.
- Datenbank: `node:sqlite` (eingebaut, keine nativen Module) in `src/main/db.ts`. Modelle: `src/shared/models.ts`.
- Geheimnisse (API-Keys, Tokens): `src/main/secrets.ts` (`getSecret`/`setSecret`, Kontonamen wie im Swift-`KeychainStore`).
- Einstellungen (UserDefaults/@AppStorage): `settings.get/set` in `db.ts`, im Fenster `useSetting(key, fallback)`. **Gleiche Schlüssel wie in Swift.**
- Prozesse starten: `run()` und `which()` aus `src/main/platform.ts` (kennt `.cmd`-Shims auf Windows, PATH-Fix auf dem Mac).
  Nie `/usr/bin/...` fest verdrahten. Pfade mit `path.join`, nie mit `/` zusammenbauen.
- Arbeitsordner der Agenten: `pikoRoot()` = `~/Piko` (Mac) bzw. `%USERPROFILE%\Piko` (Windows), wie in Swift.
- Icons: `<Icon name="calendar" />` (lucide) statt SF Symbols. Design: `src/renderer/src/theme.css` (Graphit, Amber, keine Glas-Effekte, keine Schatten).
  Bausteine in `components/ui.tsx` (Button, Toggle, ToggleRow, Field, TextArea, Select, Modal, PanelHeader, Empty).
- Schon installiert: react-markdown, remark-gfm, recharts, onnxruntime-node, extract-zip, lucide-react, electron-updater.

### IPC (Fenster ↔ Hauptprozess)

Jedes Modul erklärt seine Kanäle **nur** in `src/shared/api/<modul>.ts` (Muster: `api/db.ts`) und registriert sie
mit `handle()` aus `src/main/ipc.ts` in seinem `src/main/<modul>/index.ts` (`start<Modul>()`).
Events vom Hauptprozess an alle Fenster: `broadcast()`. Im Fenster: `invoke()`, `useEvent()`, `useQuery()` aus `lib/api.ts`.
Kanalnamen: `<modul>.<aktion>`. Nur einfache Daten (structured clone).

### Tools für Agenten

Alle Tools aus allen Modulen kommen in die Registry `src/main/tools/registry.ts` (`registerTools([...])` im eigenen `start…()`).
Das Runtime-Modul entscheidet anhand der Agent-Flags, welche Gruppen ein Agent bekommt, fragt bei `approval` nach und ruft `run` auf.

### Modulübergreifende Aufrufe im Hauptprozess

Nur über die Service-Dateien mit festen Signaturen: `src/main/runtime/service.ts` (`runPrompt`, `complete`) und
`src/main/voice/service.ts` (`speak`, `stopSpeaking`, `synthesize`, `transcribe`). Der Besitzer implementiert sie, die
Signaturen bleiben. Wer etwas anderes von einem fremden Modul braucht: eigene Übergangslösung bauen und im Abschlussbericht nennen.

## Wem gehört was (strikt: fremde Dateien nur lesen)

| Modul | Besitzer | Hauptprozess | Fenster | Swift-Vorlage |
|---|---|---|---|---|
| Fundament | Lead | `src/main/{index,db,ipc,platform,secrets,windows}.ts`, `tools/registry.ts`, `src/preload/*`, `src/shared/{models,ipc}.ts`, `api/{db,app}.ts` | `App.tsx`, `main.tsx`, `theme.css`, `lib/api.ts`, `components/{ui,Icon}.tsx` | Models.swift, Theme.swift, RootView.swift |
| A Runtime & Chat | Agent A | `src/main/runtime/**`, `src/shared/catalog.ts`, `api/runtime.ts` | `views/runtime/**` | AgentRuntime, AnthropicClient, OpenAIClient, ClaudeCodeClient, CodexClient, ToolBridge, AgentTools, CodingTools, CardTools, GalleryTools, MediaTools, ImageAttachments, MacTools, Orchestrator, Team, Budget, SubscriptionUsage, ModelCatalog, AgentTrait; ChatView, MentionEditor, ResultCardGrid, ImageGallery, TeamViews, LimitRings, SettingsView (Anbieter-Abschnitte) |
| B Shell & Agenten | Agent B | `src/main/shell/**`, `api/shell.ts` | `views/shell/**`, `components/Orb.tsx` | SeedData, GlobalHotKeys (Schnellfenster), PikoApp (Menüleiste → Tray), Notifier; RootView/RailView, AgentListView, AgentEditorView, ModelPickerView, OrbView/Mascot, QuickPanel, MenuBarView, StatsView, HistoryView, SettingsView (Allgemein, Kurzbefehle) |
| C Stimme & Diktat | Agent C | `src/main/voice/**`, `api/voice.ts` | `views/voice/**` | Speech, Voice, LocalVoices, Supertonic, PocketTTS, QwenTTS, SpeechScript, VoiceMemo, DictationCleanup, DictationRules, TextInserter, GlobalHotKeys (Diktat); VoiceStudioPanel, VoicePicker, VoiceNoteCard, SettingsView (ElevenLabs, Diktat) |
| D Video & TikTok | Agent D | `src/main/video/**`, `api/video.ts` | `views/video/**` | VideoStudio, VideoTools, VoiceoverTools, TikTokAI, TikTokPipeline, TikTokProject, HiggsfieldBalance; VideoStudioPanel, TikTok*View(s), HiggsfieldPill |
| E Bibliothek & Automationen | Agent E | `src/main/library/**`, `api/library.ts` | `views/library/**` | SkillLibrary, SkillTools, ConnectionLibrary, Connections, Scheduler (+ LoginItem), PhoneInbox, Knowledge; KnowledgeView, SkillsView, ConnectionsView, AutomationsView, SettingsView (iPhone-Eingang, Bei Anmeldung starten) |
| F Auslieferung | Agent F | `src/main/delivery/**`, `api/delivery.ts`, `electron-builder.yml`, `../.github/workflows/**`, `build/**`, `resources/**`, `scripts/**`, `README.md` | `views/delivery/**` | – (Installer, Auto-Update über GitHub Releases, Einrichtungs-Assistent, mitgelieferte ffmpeg/yt-dlp) |

`package.json`: nur der Lead (Agent F darf den Abschnitt `build`/Scripts ergänzen, sonst nichts). Pakete: möglichst ohne neue.
Wenn unvermeidbar: `npm install --no-audit --no-fund <paket>` und im Bericht nennen. **Keine nativen Module** (kein node-gyp), damit der Windows-Build einfach bleibt.

Stub-Views in `views/<modul>/` gibt es schon. Exportname und Props müssen bleiben, weil `App.tsx` und andere sie importieren.
Eingebettete Bausteine (Stubs gibt es schon, A bindet sie im Chat dort ein, wo Swift sie zeigt): `views/voice/VoiceStudioPanel`, `views/voice/ComposerMic` (Diktat im Eingabefeld), `views/voice/SpeakButton` (C); `views/video/VideoStudioPanel`, `views/video/HiggsfieldPill` (D).
Einstellungen: Die SettingsView (B) bindet `ProviderSettings` (A), `VoiceSettings` (C), `LibrarySettings` (E) und `UpdateSettings` (F) ein.

## Ersatz für Mac-APIs

| Mac | Electron (Mac + Windows) |
|---|---|
| SwiftData | `db.ts` (SQLite) |
| Keychain | `secrets.ts` (safeStorage: Keychain/DPAPI) |
| MenuBarExtra | `Tray` + kleines Fenster `#/tray` |
| Carbon-Hotkeys | `globalShortcut` |
| CGEvent (Text einfügen) | Zwischenablage, dann Strg/⌘+V per PowerShell (`SendKeys`) bzw. `osascript` |
| SFSpeechRecognizer | Aufnahme im Fenster (MediaRecorder) → Whisper über OpenAI (`gpt-4o-transcribe`) oder lokal, wenn machbar ohne native Module |
| AVSpeechSynthesizer | `speechSynthesis` im Fenster (System-Stimmen) |
| FoundationModels (Apple Intelligence) | `complete()` mit kleinem Claude-Modell (Abo oder API) |
| MLX Qwen TTS | vorerst nicht (nur Apple Silicon); im UI ausblenden |
| EventKit (Kalender/Erinnerungen) | Mac: `osascript -l JavaScript`; Windows: vorerst nicht (Tool nicht anbieten) |
| AppleScript / Kurzbefehle | Mac: `osascript` / `shortcuts`; Windows: PowerShell (mit Bestätigung wie heute) |
| SMAppService (Login-Item) | `app.setLoginItemSettings` |
| UserNotifications | `new Notification()` im Hauptprozess |
| AVFoundation-Export, Videoschnitt | ffmpeg (`which('ffmpeg', { bundled: true })`) |
| iCloud Drive (iPhone-Eingang) | Mac: `~/Library/Mobile Documents/com~apple~CloudDocs`; Windows: `%USERPROFILE%\iCloudDrive` (iCloud für Windows) |
| `/usr/bin/ditto` (ZIP) | extract-zip |

## Regeln für alle Agenten

1. Erst die Swift-Vorlage lesen, dann bauen. Verhalten, deutsche Texte und Prompts übernehmen.
2. Nur eigene Dateien schreiben (Tabelle oben). Fremde Dateien nur lesen. Wenn am Fundament etwas fehlt: Übergangslösung im eigenen Modul und im Bericht nennen.
3. Nicht committen, keine Branches wechseln, kein `git stash`/`reset`/`checkout`.
4. Prüfen mit `npm run typecheck` im Ordner `desktop/`. Fehler in fremden Dateien ignorieren (dort wird parallel gebaut); die eigenen Dateien müssen am Ende fehlerfrei sein.
5. Die App nicht starten (`npm run dev`), das macht der Lead beim Zusammenführen. Reine Node-Logik darf mit kleinen Skripten im Scratchpad getestet werden.
6. Jeder Code muss auf Windows **und** Mac laufen: `isWin`/`isMac` aus `platform.ts`, keine Unix-Befehle ohne Windows-Gegenstück.
7. Abschlussbericht (kurz): was gebaut ist, was fehlt oder anders ist als auf dem Mac, was vom Lead oder anderen Modulen gebraucht wird.
