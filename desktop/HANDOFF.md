# Übergabe: Piko Windows-Port (Stand 20.12.2026)

Für die nächste KI, die am Port weiterarbeitet. **Stabiles Wissen (Architektur, Regeln, Aufgaben) steht in `../docs/`, siehe `../CLAUDE.md`; diese Datei ist das ausführliche Protokoll.** Lies danach `SWARM.md` (Architektur, Dateibesitz, Mac→Windows-Ersatz) und `README.md` (Installation, Release).

**22.12.2026 · Otto & Finch** – Three.js-Baukasten, ElevenLabs-Stimmen und englischer Kanal. Der Kanal wurde direkt in die echte Datenbank eingefügt (ein Ordner, ein Agent), Sicherung davor: `Application Support/Piko Desktop/Sicherung/`. Details in `docs/Module und Stand.md`.

**22.12.2026 · 3D-Probe** – [Milo und Dexter](../Shorts/Milo-Dexter/) separat erstellt. Details in `docs/Module und Stand.md` unter Video-Shorts.

**21.12.2026 · Shorts:** [Plan für den Neuaufbau](../docs/Neubearbeitung%20der%20Video-Shorts.md) mit Referenzanalyse und Pilotfolge hinterlegt. Etappe 1 (Profile) gebaut am 22.12.2026, siehe `../docs/Module und Stand.md`.

**22.12.2026 · Modelle:** Opus 5.6 und Sonnet 5.6 eingebaut, Rückfall auf 5.5 bei Claude Code vor 2.1.354, siehe `../docs/Module und Stand.md` (Claude-Modelle).

## Ziel

Die Mac-App **Piko** (Swift/SwiftUI, Quellen in `../Piko/`) wird als **eine Electron-App für Windows und Mac** nachgebaut, in diesem Ordner `desktop/`.

- Kollegen mit Windows laden Piko über **GitHub Releases** (Repo `luca-schrimpf/piko`), installieren es und richten es mit **ihren eigenen** Zugängen ein (Claude-Abo über Claude Code, optional API-Keys, Codex).
- Verhalten, deutsche Texte, Prompts, Tool-Namen und Einstellungs-Schlüssel werden 1:1 aus Swift übernommen. Die Swift-Dateien sind die Vorlage.
- **Nicht übernehmen:** das Snipping-Tool (`ScreenSnip.swift`, `SnipConfirmation.swift`).
- Die Swift-App bleibt, bis die Electron-App gleichwertig ist. Danach soll es nur noch die Electron-Version geben.
- **Arbeitsweise ab jetzt (Wunsch des Nutzers, 20.12. abends):** **kein Swarm mehr**, eine KI arbeitet die Aufgaben der Reihe nach ab. Die Aufteilung in `SWARM.md` gilt nur noch als Landkarte, wem welche Dateien gehörten.
- **Reihenfolge:** Erst muss auf dem **Mac** alles wieder so laufen wie im Original-Piko. Der **Windows-Build kommt ganz am Ende**.
- **Diese Datei immer aktuell halten**, nach jedem erledigten Schritt, damit im Notfall eine andere KI weitermachen kann. Der Abschnitt „Laufendes Protokoll“ unten ist für die Einträge da.

## Technik in Kürze

- **Framework:** Electron 45 (Node 24), electron-vite, React 19, TypeScript strict, lucide-react für Icons.
- **Datenbank:** `node:sqlite` (eingebaut, keine nativen Module), `src/main/db.ts`. Modelle stehen in `src/shared/models.ts` und entsprechen 1:1 den SwiftData-Modellen.
- **Secrets:** `src/main/secrets.ts` nutzt safeStorage (Mac: Keychain, Windows: DPAPI). Kontonamen wie in Swift: `anthropic`, `openai`, `elevenlabs`, `claudeCodeOAuthToken`, `githubUpdateToken`.
- **IPC:** Kanäle je Modul in `src/shared/api/<modul>.ts`, registriert mit `handle()` in `src/main/<modul>/index.ts`. Im Fenster: `invoke`/`useQuery`/`useEvent`/`useSetting` aus `src/renderer/src/lib/api.ts`.
- **Agenten-Tools:** Registry in `src/main/tools/registry.ts`, jedes Modul ruft `registerTools([...])` auf.
- **Modulübergreifend:** nur über `src/main/runtime/service.ts` (`runPrompt`, `complete`) und `src/main/voice/service.ts` (`speak`, `synthesize`, `transcribe`, `stopSpeaking`).
- **Prozesse:** `run()`/`which()` aus `src/main/platform.ts`. Sie kennen `.cmd`-Shims auf Windows und reparieren PATH auf dem Mac. ffmpeg/yt-dlp kommen über `which(name, { bundled: true })`.
- **Daten-Orte:**
  - Arbeitsordner der Agenten: `~/Piko` bzw. `%USERPROFILE%\Piko`, dieselben Ordner wie bei der Swift-App.
  - App-Daten: userData, auf dem Mac bewusst getrennt als `~/Library/Application Support/Piko Desktop`, damit die Swift-App nicht berührt wird. Auf Windows `%APPDATA%\Piko`.
- **Befehle** (alle in `desktop/`):
  - `npm run typecheck`: ist aktuell fehlerfrei.
  - `npm run build`: läuft.
  - `npm run dev`: App mit Hot Reload.
  - `node scripts/fetch-binaries.mjs <platform-arch>`: lädt ffmpeg/yt-dlp.
  - `npm run dist:win`: Windows-Installer.

## Stand je Modul

| Modul | Stand | Offen |
|---|---|---|
| **Fundament** (Lead) | ✅ fertig | – |
| **A Runtime & Chat** | ✅ weitgehend fertig: Kern (`runtime/engine.ts`) mit Anthropic, OpenAI, Claude (Abo) über Claude Code, Codex, Tool-Schleife, Freigaben, Orchestrierung, Team/Kette, Zusammenfassen, `service.ts`. `ChatView` und `ProviderSettings` sind gebaut. | Modellauswahl im Chat-Kopf ist nur ein einfaches Menü (ModelPickerView von B fehlt). Antworten werden nicht wortweise synchron zur Stimme aufgedeckt. Sprachnotizen sind ein einfaches `<audio>` statt VoiceNoteCard. **Nie mit echtem Login getestet** (siehe Probleme). |
| **B Shell & Agenten** | Seed, Tray, Schnellfenster, Mitteilungen, Orb, Agentenliste und -Editor, Statistik und Verlauf. Modellauswahl, Mac-Einstellungen und Original-Icon sind eingebunden. | Ordner-Wissensansicht und Anzeige laufender Automationen auf dem Mac geprüft. Das passende Windows-Kürzel folgt beim Windows-Feinschliff. |
| **C Stimme & Diktat** | ✅ fertig (20.12.): Hauptprozess (TTS OpenAI/ElevenLabs/Supertonic/Pocket TTS über onnxruntime-node, Diktat per Kürzel, Text einfügen, Regieanweisungen, unsichtbares Audio-Fenster `voice-host`, Sprachstudio) und alle Views: `VoiceSettings`, `ComposerMic` (Mikrofon im Chat, ⇧⌘D/Strg+Umschalt+D, Pegel, Stopp nach 2,5 s Stille), `VoiceStudioPanel`, `VoiceNoteCard` (im Chat statt `<audio>`), `SpeakButton`, `VoicePicker`. | Spracherkennung läuft jetzt lokal mit Whisper (siehe Protokoll 20.12. nachts). Das Sprachstudio sitzt über dem Chat-Eingabefeld mit eigenem Textfeld statt Moduswechsel „Einsprechen/Chat“. Qwen (MLX) wird nicht angeboten. Auf Windows ist Diktat-Kürzel nur Drücken-Drücken (kein Halten). Nicht getestet: Modell-Download, Einsprechen, echtes Diktat. |
| **D Video & TikTok** | ✅ Ansichten umgesetzt. TikTok-Einrichtung, Übersicht, Regie-Chat, Parts und Galerie. Das Video-Studio und die Higgsfield-Anzeige sind im Chat eingebunden. | Echte Higgsfield-Videogenerierung und Guthabenabfrage mit einem angemeldeten Konto stehen noch aus. Die Tests auf dem Mac nutzten Beispieldateien und simulierte Antworten. |
| **E Bibliothek & Automationen** | ✅ fertig: Workspaces (`library/workspace.ts`), Skills (Import Ordner/ZIP/GitHub), Verbindungen/MCP über `claude` CLI, Automationen + Nachholen nach dem Aufwachen, Login-Item, iPhone-Eingang, alle Views. | Marken-Logos bei Verbindungen (jetzt Lucide-Icons); PDFs in Skills werden nicht als Text gelesen. |
| **F Auslieferung** | ✅ fertig: `electron-builder.yml` (NSIS x64+arm64 in einem Installer, ohne Admin; Mac dmg/zip ad-hoc signiert), `scripts/fetch-binaries.mjs`, Workflows `.github/workflows/desktop-release.yml` (Tag `v*`) und `desktop-ci.yml`, Auto-Update (electron-updater, GitHub, optional Token), Einrichtungs-Assistent, `README.md`. | Auf Windows 11 ARM64 in UTM sind Installation, Startmenü und echter Versionswechsel mit Banner und automatischem Neustart geprüft. Installation und Update auf x64, Deinstallation und GitHub-Auslieferung bleiben offen. Mac-Auto-Update braucht eine Developer-ID. |

## Was schon getestet ist (Mac, `npm run dev`)

- Die App startet, die Datenbank wird angelegt, der Hauptagent wird beim ersten Start angelegt.
- Der Einrichtungs-Assistent erscheint beim ersten Start. Er erkennt Claude Code, und alle Schritte lassen sich durchklicken.
- Die Hauptansicht (Rail, Agentenliste, Chat-Kopf mit Modell, Kontext und Abo-Limits, Eingabe) wird korrekt dargestellt.
- **Nicht getestet:** eine echte Chat-Antwort. In der Test-Umgebung meldete `claude auth status` „nicht angemeldet“, weil die Sandbox keinen Keychain-Zugriff hat. Zum Testen braucht es ein Token aus `claude setup-token`, gespeichert unter Einstellungen → KI-Anbieter. Das gibt der Nutzer selbst ein.

## Bekannte Probleme und Lehren

1. **Vorfall iPhone-Eingang (behoben):** Beim ersten Test auf dem Mac hat die Electron-App einen echten Auftrag aus `iCloud Drive/Piko/Eingang` verarbeitet, als Fehler nach `Fehlgeschlagen` verschoben und `Ordner.txt` mit „Ohne Ordner“ überschrieben.
   - Der Auftrag ist zurück im Eingang, und die Fehler-Notiz liegt im Papierkorb.
   - `Ordner.txt` schreibt die Swift-App beim nächsten Start wieder richtig.
   - **Fix:** Der iPhone-Eingang ist in der Electron-App jetzt **standardmäßig aus** (`phoneInboxEnabled` = false, in `library/phoneInbox.ts` und `views/library/LibrarySettings.tsx`).
   - **Regel:** Auf dem Mac des Nutzers nichts starten, was gemeinsame Daten (iCloud-Eingang, `~/Piko`) ungefragt verändert, solange die Swift-App parallel läuft.
2. **Testen der Dev-App:** Die Bildschirmsteuerung kennt die Electron-Dev-App nicht. Was funktioniert hat:
   - App mit `npx electron-vite dev -- --remote-debugging-port=9222` starten.
   - Dann per Chrome DevTools Protocol (`http://127.0.0.1:9222/json`, `Page.captureScreenshot`, `Runtime.evaluate`) Screenshots machen und klicken.
3. **Schnellfenster-Kürzel `Alt+Leertaste`** öffnet auf Windows das System-Fenstermenü. Für Windows einen anderen Standard wählen (z. B. `Strg+Umschalt+Leertaste`). Datei: `src/shared/api/shell.ts`.
4. **Repo privat?** Dann können Kollegen Installer und Updates nur mit Zugriff oder Token (`githubUpdateToken`) laden. Empfehlung von F: ein öffentliches Releases-Repo. Das entscheidet der Nutzer.
5. **Unsigniert:**
   - Windows zeigt die SmartScreen-Warnung (im README erklärt).
   - Mac: Auto-Update braucht eine Apple-Developer-ID.
6. **Noch offen auf Windows:**
   - `run()` mit `.cmd`-Shims und Quoting
   - `claude.exe`/`claude.cmd` finden
   - Text einfügen per PowerShell `SendKeys`
   - Physische Betätigung des globalen Kurzbefehls. Die Registrierung von Strg+Umschalt+Leertaste ist geprüft.
   - Mikrofon und Diktat Ende zu Ende. Die ARM64-ONNX-Bibliothek lässt sich laden.
   - Optische Prüfung des Tray-Icons. Der Tray-Renderer startet.
   - `titleBarOverlay`: Platz rechts oben für die Fensterknöpfe in Rail und Kopfzeilen

7. ✅ **Erledigt (20.12. nachts), lokales Whisper ist eingebaut.** Früher: Das Original nutzt Apples Spracherkennung (gratis, offline). Die Electron-App schickt Aufnahmen an OpenAI (`gpt-4o-transcribe`), das braucht einen OpenAI-API-Key. Der Nutzer arbeitet mit dem Claude-Abo ohne API-Guthaben, also geht Diktat bei ihm so nicht. Lösungsidee: lokales Whisper über das schon eingebaute onnxruntime-node (z. B. ein Whisper-ONNX-Modell von Hugging Face, wie die Piko-Stimmen einmal laden), OpenAI nur als Option. Datei: `src/main/voice/dictation.ts` (`transcribeBytes`).
8. **Gemeinsame Daten beim Testen:** Einsprechen schreibt nach `~/Piko/<Agent>/Sprecher`. Diese Ordner nutzt auch die Swift-App. Vor so einem Test den Nutzer fragen.

## Testen mit dem Werkzeug `scripts/cdp.mjs`

App mit `npx electron-vite dev -- --remote-debugging-port=9222` starten (im Hintergrund), dann:
- `node scripts/cdp.mjs shot bild.png`: Screenshot des Hauptfensters
- `node scripts/cdp.mjs eval "<JS>"`: JavaScript im Fenster ausführen (z. B. `window.piko.invoke(...)`)
- `node scripts/cdp.mjs click "<Buttontext>"`: Button mit genau diesem Text klicken

## Nächste Aufgaben (Reihenfolge)

1. **Chat echt testen (Mac):** Nutzer speichert das Token, dann Nachricht senden, Tool-Freigaben, Stopp und Coding-Agent prüfen. Fehler in `runtime/` beheben. Der aktuelle lokale Apple-Silicon-Testbuild liegt unter `desktop/dist/mac-test/mac-arm64/Piko.app`. Token in Einstellungen → KI-Anbieter → Claude (Abo) eintragen.
2. **Windows 11 ARM (UTM): Start, Funktionstest, Installation und Startmenü bestanden** für Git-Stand `018765f` plus lokaler NSIS-Konfiguration (siehe Protokoll).
   - Offen sind der Installationsablauf mit Dialogen, Installation und Start auf x64, Deinstallation, echte KI-Anmeldungen und Diktat mit Mikrofon.
   - Den Installer über den GitHub-Workflow als Artefakt bauen und die Auslieferung prüfen. Der derzeit installierte Testbuild lässt sich in UTM über Start → Piko öffnen.
   - Das Ein-Klick-Update von 0.1.0 auf 0.1.1 lief in einer separaten UTM-Testinstallation mit echten NSIS-Paketen über einen lokalen Update-Server. Offen sind der Test mit einem veröffentlichten GitHub-Release und der Windows-x64-Updatepfad.
3. ~~Fehlende Views von C~~ ✅ und ~~lokale Spracherkennung~~ ✅ erledigt. Video-Studio und Higgsfield-Anzeige aus Aufgabe 4 sind ebenfalls umgesetzt.
4. **Video & TikTok:** Ansichten umgesetzt und mit Testdaten auf dem Mac geprüft. Live-Test mit Higgsfield, manuelle Dateiauswahl und Drag-and-drop mit echten Dateien sind zurückgestellt.
5. **Rest von B:**
   - **Modellauswahl erledigt:** Gemeinsame Kartenansicht in Chat und Agenten-Editor nach der Swift-Vorlage. Auf dem Mac geprüft.
   - **Mac-Einstellungen erledigt:** Allgemein, Kurzbefehle, Standardmodell für neue Agenten und Claude-Preise nach der Swift-Vorlage. Die offenen Mac-Funktionstests sind unten erfasst.
   - **Mac-Funktionstest erledigt:** Ordner-Wissensansicht und laufende Automationen im Menüleistenfenster.
   - **Mac-App-Icon erledigt:** Originalgrößen im App-Paket, Original-PNG im Dock beim Entwickeln und Vorlagen-Symbol in der Menüleiste geprüft.
   - Windows-Kürzel aus Problem 3
6. **Windows-Feinschliff:** alles aus Problem 6, Titelleiste und Abstände, Schriften (Segoe UI Variable).
7. **Erstes Release:**
   - Vorher klären: Repo privat oder öffentlich, Releases-Repo (Problem 4).
   - `package-lock.json` committen (Workflows nutzen `npm ci`), dann Tag `v0.1.0` setzen.
   - Download und Auto-Update bei einem Kollegen prüfen.
8. **Später:** Import der Swift-Daten (Agenten, Chats aus dem SwiftData-Store) für den Umstieg auf dem Mac. Kalender und Erinnerungen auf Windows (Outlook/Microsoft 365?) mit dem Nutzer klären. Qwen-Stimme ist auf Windows nicht möglich.

## Regeln

- Nicht ungefragt committen oder pushen. Der Nutzer entscheidet über Commits, PRs und Releases.
- Die installierte `/Applications/Piko.app` (Swift) nicht ersetzen oder anfassen, ohne zu fragen.
- Der Nutzer nutzt das **Claude-Abo**, kein API-Guthaben. Modellaufrufe brauchen einen Abo-Weg (Claude Code).
- Kommunikation mit dem Nutzer: Deutsch, kurz, ohne Fachjargon.

## Laufendes Protokoll (neueste oben)

- **22.12.2026 – Video-Shorts, Etappe 3 (Fakten und Geschichten).** Neu: `main/shorts/research.ts`, Schritt `researching`, Felder `research` und `follows` am Video, `facts` an der Szene. Beschreibung: `../docs/Module und Stand.md`, Abschnitt „Video-Shorts“.
  - Isoliert geprüft (Texte von ChatGPT, keine Videos): Oktopus-Folge von der Suche bis zum Skript, Prüfer meldet Unbelegtes, erfundenes Thema wird gestoppt, Upload-Text mit Quellen, fünf Fakten-Ideen, Geschichte bis zum Skript, Fortsetzung bis zu den Einstiegen, eigenes Skript mit einer falschen Aussage (Warnung), Comedy bis zu den Einstiegen. Für das Upload-Paket wurde der Stand in der Testdatei von Hand gesetzt.
  - Nicht geprüft: Suche über das Claude-Abo oder API-Schlüssel, Stimme und Animation dieser Kanalarten, Windows.
- **22.12.2026 – Referenzbilder der Hauptfigur (Video-Shorts).** `main/shorts/figure.ts`, `views/shorts/References.tsx`, Feld `Figure.images`. Neue Bilder bleiben bis zum Speichern, wo sie sind; Speichern kopiert sie, nicht mehr benutzte Kopien kommen in den Papierkorb. Stand: `../docs/Module und Stand.md`, Abschnitt „Video-Shorts“.
  - Isoliert geprüft: PNG und HEIC, kaputte und fehlende Datei, drei Vorschläge mit Bildern, Anlegen, Entfernen, leeres Aussehen, Avatar über ChatGPT, Anweisungen an Animator und Prüfer, altes Profil ohne Bilder. Nicht geprüft: Dateiauswahl und Ziehen von Hand, Banner mit Vorlage, echte Animation, Windows.
- **22.12.2026 – Video-Shorts, Etappe 2 (Ablauf).** Neu: `main/video/production.ts` (Aufnahme und Videobau aus `pipeline.ts` herausgelöst), `main/shorts/{videos,script,check,captions,flow}.ts`, `shared/api/shortsVideo.ts`, `views/shorts/{Videos,NewVideo,Video}.tsx`. Beschreibung: `../docs/Module und Stand.md`, Abschnitt „Video-Shorts“.
  - Getestet mit eigenem `HOME` und `PIKO_TEST_DATA`, echter Qwen-Stimme und echtem ffmpeg. Texte und Prüfungen kamen von ChatGPT statt Claude, der Animator war ein Ersatz, der nur Farbflächen baut.
  - Pilot „Pip und der Punkt“ mit eigenem Skript: zehn Szenen, Wortlaut unverändert, 32,3 s. Einen Satz neu gesprochen: nur diese Datei änderte sich, spätere Ereignisse rückten 0,34 s mit. Nur das Bild geändert: alle Aufnahmen gleich. Der Prüfer meldete das fehlende Bild und ließ genau einmal nachbessern.
  - Zweites Video aus einer Idee mit drei Einstiegen; die gleiche Geschichte noch einmal hielt der Wiederholungsschutz auf. Anhalten, Neustart und Weitermachen geprüft. Kopie von „Pip denkt zu viel“ geöffnet, Export geprüft: 21,1 s, keine Warnungen.
  - Dabei behoben: Rückfragen des Animators kamen auf der Videoseite nicht an; Untertitel lagen unterhalb der Sicherheitszone; der Entwurf „Neues Video“ merkte sich eine fehlende Stimme.
  - Nicht geprüft: echte Animation, Rückfragen im echten Lauf, Hören der Aufnahmen, Wissensvideo im alten Ablauf, Windows.
- **21.12.2026:** Szenenplanung in TikTok erweitert. Der Autor ergänzt fehlende Bildplan-Felder vor der Skriptfreigabe. Der Animator erhält die freigegebenen Vorgaben mit den Sprecherdateien und ihren Längen. Isolierter Test mit kontrollierten Agentenantworten: fehlende Felder ergänzt, Tontext getrennt geparst, altes Skript gelesen, Bildplan im Animator-Auftrag geprüft und Test-MP4 exportiert.
- **21.12.2026:** Die TikTok-Galerie nennt neue Einträge „Video“. Die Vorschläge für ein eigenständiges neues Video nutzen denselben gespeicherten Ablauf wie beim ersten Video. Getestet in isoliertem Electron mit kontrollierten Autor-Antworten: drei Vorschläge, Wiederholung bei Duplikaten, vorheriges Set bei Fehler behalten, getroffene Wahl im Skriptauftrag.
- **21.12.2026:** Die Vorschau für „The Bubble That Snaps“ blieb nach einem Feedback-Render im offenen Piko-Fenster stehen. Die MP4 dekodiert vollständig. `piko-file` adressiert Videos jetzt pro Dateiversion. In isoliertem Electron die vorherige Datei geöffnet, am selben Pfad atomar ersetzt, alte Range-Adresse abgewiesen, neue Range geprüft und die neue MP4 bis 30,23 s abgespielt.
- **21.12.2026:** Die korrekte ChatGPT-Anmeldung wurde als Loginfehler angezeigt, weil Codex CLI 0.179 die Option `force_login_method` ablehnte. Die Option wurde entfernt und die Fehlermeldung eingegrenzt. Mit dem Piko-Client und dem angemeldeten Abo ein zweiszeniges Terra-Skript und ein Sol-Test-MP4 erzeugt.
- **21.12.2026:** Desktop-Version in `package.json` und `package-lock.json` auf 0.1.4 gesetzt.
- **21.12.2026:** TikTok-Stimme direkt verdrahtet. `voice/reference.ts` speichert die bestätigte Probe projektlokal, Qwen3-TTS Base verarbeitet sie über den Swift-Helper und `video/ffmpeg.ts` setzt beim Export die freigegebenen Dateien unter das gerenderte Bild. Der isolierte Mac-Test nutzt das echte Qwen-Modell, Pikos Pipeline und FFmpeg mit festem Testbild. Der reguläre Animator-Lauf ist offen. Siehe `../docs/Module und Stand.md`, Abschnitt „TikTok-Stimme“.
- **21.12.2026:** Stimmenpfad in TikTok geprüft. `voice.preview` nutzt die vollständige Stimme; `voiceTask` gibt den Namen über den Sprecher-Agenten an `make_voiceover`, das ihn erneut auflöst. Qwen hat bereits einen festen Seed und der Swift-Helper nimmt `refAudio` und `refText` an. Der Electron-Aufruf nutzt die Referenz bisher nicht. Umsetzung und Live-Hörtest stehen aus, siehe `../docs/Offene Aufgaben.md`, Abschnitt „TikTok-Stimme an die Hörprobe binden“.

- **21.12.2026 – Kokoro English.** `voice/kokoro.ts`: Text aufbereiten und Laute wie kokoro-js 1.2.1 (Satzzeichen bleiben, der Rest über `phonemizer` `en-us`/`en` je nach Stimme a…/b…), Tokens über `tokenizer.json`-Vokabular, Eingaben `input_ids` (int64, mit 0 am Anfang und Ende), `style` (Zeile `Länge` × 256 aus `voices/<id>.bin`), `speed`; Ausgabe `waveform` 24 kHz. `library.ts`: Modell `kokoro-en` (Revision 1939ad2, alle Dateien mit SHA-256), Art `kokoro`; `local.ts` hält die Sitzung geladen. Neue Abhängigkeit `phonemizer@1.2.1` (wird von electron-vite nicht gebündelt, kommt aus `node_modules`). Katalog in `shared/api/video.ts` ergänzt (TikTok-Anzeige), Werkzeugtext von `make_voiceover` nennt Kokoro.
  - Geprüft: Typecheck, `npm run build`, Download und Proben in der Dev-App, Whisper-Gegenprobe. Nicht geprüft: Windows, gepacktes Release.
- **21.12.2026 – Qwen3-TTS und eigene Stimmen-Modelle.** `native/qwen-tts` (SwiftPM, mlx-audio-swift @8d86630 wie die Swift-App) baut `piko-qwen`: JSON-Zeilen über stdin/stdout (`speak`/`unload`/`ping`), Samples als float32-Datei, Seed als Text (UInt64). `scripts/build-qwen-helper.sh` (xcodebuild wegen Metal-Shadern) kopiert Programm, `mlx.metallib` und alle `*.bundle` nach `resources/bin/darwin-arm64`. `voice/qwen.ts` = QwenTTS.swift (Stimmen, Vorlagen, Sätze bis 300 Zeichen, gleicher Seed pro Stimme, Absturz/Speicher-Meldung). `library.ts`: `allModels()` statt `models` (Qwen nur bei `qwenSupported` = Mac arm64), eigene Modelle unter `customVoiceModels` (Ordner an Ort und Stelle oder HF-Repo mit Dateiliste aus der API). `local.ts` reicht `instruction` und Regieanweisungen an Qwen; `synthesize()` nimmt jetzt `style`/`language`/`expressive` (Sprecheraufnahmen). Voice-Studio: „Stimme beschreiben“ (`voiceStudioDescription.<Agent>`). Einstellungen: Probe-Knopf pro Modell, „Eigenes Modell hinzufügen“.
  - Geprüft: Typecheck; Helper direkt (5 s Audio in 16 s mit Laden); in der Dev-App Proben Lena, Ryan, Eigene Stimme und ein von HF geladenes `Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` (liegt jetzt in `Piko Desktop/Stimmen`, ~2 GB). Nicht geprüft: TikTok-Schritt in einem echten Projekt, Ordner-Dialog, Einsprechen ins Studio, gepacktes Release.
- **21.12.2026 – Ideen aus MoneyPrinterTurbo.** Im Bau-Schritt (`pipeline.ts`) vor dem Animator: `subtitles.ts` + `align.ts` messen die Sprechpausen jeder Szenen-Aufnahme (Energie in 10-ms-Schritten) und legen die Skript-Wörter darauf, Satzenden rasten an Pausen ein → `Parts/Part NN/Untertitel.json` und `.srt`; der Animator soll diese Zeiten nehmen. Mit `stockMedia` und Schlüssel holt `stock.ts` Suchbegriffe (Haiku, Abo) und je Szene bis 2 Clips + 1 Foto von Pexels/Pixabay nach `Stock/Szene NN/` samt `Quellen.md`. Nach dem Bau mischt `mixMusic` (ffmpeg, Sidechain-Ducking, 1 s Ein-, 3 s Ausblenden) den Titel `musicTracks[(Part-1) % n]` unter; das Original liegt in `Arbeitsdateien/Video ohne Musik.mp4`. Fehler bei Musik/Stock/Untertitel brechen den Part nicht ab.
  - Geprüft: Typecheck, Build, Ausrichtung an einer echten Sprachaufnahme (`say`), ffmpeg-Mischung an Testdateien. Nicht geprüft: Stock-Abfrage mit echtem Schlüssel, ganzer Part in der App.
- **21.12.2026 – TikTok-Feinschliff.** `views/video/TikTokSetup.tsx` neu nach `TikTokSetupView.swift`: Schrittleiste, Fragen mit Untertitel und Hinweis, Themen-Chips, Sprachwahl mit Suche, Stimmen-Karten mit Download und Probe, Stil-Raster in drei Abschnitten mit GIF (Standbild per Canvas, spielt bei Hover/Auswahl), eigene Referenzbilder sofort kopiert (wie Swift), Längen-Karten mit eigener Spanne und „Genau“, KI-Schritt mit Empfehlungskarte, Anbieter-Karten, Zugang Abo/API und Modellzeilen mit Verbrauchsbalken.
  - Neu: `video.tiktok.refine` (`main/video/refine.ts`, `complete()` mit Sonnet, Abo zuerst) und `views/video/Refine.tsx` für Thema (Einrichtung) und eigene Idee (erster Part, Folgeparts). Speichert nichts.
  - `pipeline.ts`: `ARC_RULES` (Szene 1 „Hook“, letzte „Schluss“, Selbstprüfung), Anfänge mit Hook und Schluss, Kürzen/Verlängern nur in der Mitte, Animator: erstes Bild sofort Inhalt, Schlussbild ~1 s halten, möglichst loopen. Skript-Ansicht zeigt ersten und letzten Satz.
  - Empfehlungen (`shared/api/video.ts`): Skripte Sonnet (Opus nur bei Geschichten ab 60 s), Gründe nennen den Abo-Verbrauch; `usageLevel`/`usageText`. Weicht bewusst von Swift ab.
  - Geprüft: Typecheck, Build. Nicht geprüft: Ansicht in der laufenden Dev-App (kein CDP-Port), echter KI-Aufruf.

- **Echtes Update in Windows 11 ARM64 (UTM) von 0.1.0 auf 0.1.1.** Beide Versionen wurden als NSIS-Pakete gebaut. Die separat installierte Variante „Piko Update Test“ hatte ein eigenes Profil und erhielt die Update-Metadaten vom lokalen Server. Nach dem Start erschien automatisch „Update auf Piko 0.1.1 verfügbar“. Der Klick im sichtbaren Fenster startete den Download über electron-updater. Windows installierte 0.1.1 und startete die neue EXE selbst mit `--updated`. Das Prüfprotokoll und der Screenshot des Banners liegen unter `C:/Users/Public/Documents/Piko-UTM-RealUpdate/run`. Die normale Piko-Installation lag weiterhin bei 0.1.0. Der Test verwendete eigens gebaute Pakete. Die Auslieferung über einen veröffentlichten GitHub-Release steht noch aus.
  - Das neue Piko-Fenster war in der Windows-Benutzersitzung sichtbar. Das gesetzte Budget von 12,34 USD und der Abschluss der Einrichtung blieben im Testprofil erhalten. Der Debug-Port öffnete sich beim Neustart nicht erneut. Fenster, Prozess und installierte Version wurden direkt in Windows abgeglichen, die gespeicherten Werte per SQLite gelesen. Die Test-App wurde geschlossen, der lokale Server beendet und die temporären Testaufgaben entfernt.

- **Update-Banner für Electron-Piko eingebaut.** Der Hauptprozess prüft GitHub-Releases kurz nach dem Start, alle vier Stunden und auf Wunsch in den Einstellungen. Auf Windows und auf Developer-ID-signierten Macs startet „Aktualisieren & neu starten“ den Download und danach die Installation mit Neustart. Auf den derzeit ad hoc signierten Macs öffnet der Banner das gefundene GitHub-Release für die manuelle Installation per Finder. Einstellungen für Repository, privates Token und Stabil/Beta werden weiterverwendet.
  - Der Tag-Workflow sammelt zuerst Windows- und Mac-Pakete und veröffentlicht den GitHub-Release erst nach vollständigem Upload in einen Entwurf. Die optionalen GitHub-Secrets für die Mac-Signatur und Notarisierung stehen in `README.md`. Eine ad-hoc-Installation braucht für den Wechsel zur ersten Developer-ID-Version einmal den Finder.
  - Auf dem Mac mit isoliertem Profil und simuliertem Release geprüft. Banner, GitHub-Ziel, Download-Fortschritt, Fehler und Wiederholung sowie Aufruf zur Installation mit Neustart funktionieren im Test. Typecheck und Build bestanden. Der ARM64-ZIP-Paketbau erzeugte `latest-mac.yml` mit passender Prüfsumme. Der Veröffentlichungsablauf ist mit simuliertem `gh` geprüft. Echte Updates zwischen zwei Developer-ID-signierten Mac-Versionen stehen noch aus.

- **Universeller Windows-Installer gebaut.** Basis ist Git-Stand `018765f`. `electron-builder.yml` verwendet jetzt NSIS-Toolset `1.2.1` (NSIS 3.12), weil der ältere Intel-Compiler auf dem Apple-Silicon-Mac nicht startet. Der lokale, unsignierte Installer enthält x64 und ARM64 und liegt unter `desktop/dist/windows-installer-utm/Piko-Setup-0.1.0.exe`. Die Kopie in der UTM-VM unter `C:/Users/Public/Documents/Piko-UTM-Installer-018765f/Piko-Setup-0.1.0.exe` wurde per SHA-256 verifiziert.
  - **Installation bestanden.** Der NSIS-Installer lief in Windows 11 (ARM64, UTM) im angemeldeten Benutzerkonto ohne erhöhte Rechte und mit `/S` erfolgreich durch (Exitcode 0). Er installierte die native ARM64-EXE unter `%LOCALAPPDATA%/Programs/piko/Piko.exe` und erzeugte im persönlichen Startmenü `Piko.lnk` mit diesem Ziel.
  - **Startmenü-Start bestanden.** Der erste automatisierte Start mit `Start-Process` zeigte kein Fenster. Nach dem Schließen der früheren entpackten Testinstanz öffnete Windows Explorer über die erzeugte Startmenü-Verknüpfung ein sichtbares Fenster der installierten App. Piko blieb geöffnet. Der temporäre Testtask wurde entfernt und der lokale Übertragungsserver beendet. Der Test öffnete die tatsächliche Verknüpfung programmgesteuert. Der normale Setup-Dialog und SmartScreen wurden dabei nicht geprüft.

- **Erster Windows-Starttest bestanden.** Git-Stand `018765f` als entpackte Windows-ARM64-App auf dem Mac gebaut und in der laufenden Windows-11-UTM-VM im angemeldeten Benutzerkonto gestartet. Die gestartete App meldete `win32 / arm64`. Geprüft wurden Chatoberfläche, gespeicherte Codex-Auswahl, der verständliche Hinweis ohne Windows-Codex-Anmeldung, SQLite-Einstellungen einschließlich Monatsbudget, die Registrierung des Schnellfenster-Kürzels, Tray- und Schnellfenster-Renderer sowie das Laden des nativen ARM64-ONNX-Moduls. ffmpeg, ffprobe und yt-dlp meldeten ihre Versionen in Windows.
  - Verifiziertes Testpaket auf dem Mac unter `desktop/dist/windows-utm/piko-win-arm64.zip` und in der VM unter `C:\Users\Public\Documents\Piko-UTM-018765f\piko-verified.zip`. Das entpackte `Piko.exe` liegt im gleichen Windows-Ordner. Der temporäre Starttask wurde entfernt. Der Debug-Port ist geschlossen. Windows hielt die unvollständige Erstkopie `piko-win-arm64.zip` noch gesperrt.
  - Der Testbuild ist entpackt und wurde ohne Bearbeitung der Windows-EXE-Ressourcen erstellt. Offen bleiben der Installationstest mit NSIS, x64, echtes Claude/Codex unter Windows und Mikrofon-Diktat. Die GitHub-API lieferte für den neuesten öffentlich abrufbaren Release HTTP 404. Der lokale Test stand davon unabhängig zur Verfügung.


- **Codex für den normalen Chat:** In der Modellauswahl unter OpenAI → „Mit ChatGPT-Abo“ → „Codex · ChatGPT-Abo“. Die gespeicherte Wahl `codex:default` nutzt das Standardmodell der Codex-CLI und setzt einen ChatGPT-Login voraus. Normale Chats starten Codex mit schreibgeschützter Shell im Agenten-Arbeitsordner und nutzen Pikos Freigaben für seine MCP-Werkzeuge. Die OpenAI-API-Auswahl und bestehende Coding-Agenten mit explizitem OpenAI-Modell behalten ihre bisherigen Wege.
  - Mac-Test im isolierten Profil mit lokal simulierter Codex-CLI. Auswahl, Start aus einem normalen Chat, Ausgabe im Chat, Aufruf ohne API-Key und ohne gebuchte API-Kosten, Umschalten zurück zur API-Auswahl geprüft. Typecheck, Build und Mac-Testpaket unter `desktop/dist/mac-codex-test/mac-arm64/Piko.app` geprüft. Ein echter Codex-Chat mit dem ChatGPT-Konto steht noch aus.
  - Der Nutzer hat eine erfolgreiche echte Claude-Abo-Testnachricht bestätigt. Tool-Freigabe und Stopp im echten Chat bleiben offen.


- **Ordnerwissen und laufende Automationen auf dem Mac geprüft.** In einem getrennten Profil das Ordner-Kontextmenü „Wissen anzeigen“ geöffnet, ein Mitglied angezeigt, eine Testdatei importiert, das gemeinsame Gedächtnis gespeichert und nach erneutem Öffnen gelesen. Dieselbe Datei erscheint in der gemeinsamen Wissensansicht des Agenten. Dateidialog und Finder-Aufruf wurden im Test abgefangen. Kopieren und Speichern liefen über die echten Piko-Funktionen im Testordner.
  - In `KnowledgeView.tsx` den Gedächtnisentwurf von den geladenen Ordnerdaten getrennt. Beim Aktualisieren der Mitgliederliste bleibt die laufende Eingabe erhalten. Vorher verlor die Ansicht diese Eingabe beim erneuten Laden.
  - In `TrayView.tsx` zeigt „Läuft gerade“ aktive Automationen unabhängig von den drei nächsten Terminen. Getestet über das Menüleistenfenster mit drei echten Scheduler-Läufen und einem lokalen Testprogramm statt Claude. Ein normaler Lauf, einer außerhalb der drei nächsten und eine manuell gestartete deaktivierte Automation erschienen während des Laufs und verschwanden danach aus dem aktiven Abschnitt. Die geplanten Termine blieben sichtbar.
  - Typecheck und Build bestanden. Der iCloud-Eingang blieb im Test aus, und die Testdaten lagen im separaten Profil. Der Windows-Build bleibt am Ende.


- **Mac-App-Icon aus der Swift-App übernommen.** `desktop/resources/Piko.icns` enthält die Größen aus `Piko/Assets.xcassets/AppIcon.appiconset`. Electron Builder trägt die Datei im Mac-Paket als `icon.icns` ein. Im Entwicklungsmodus setzt Electron das vorhandene Original-PNG im Dock. Das Menüleisten-Symbol nutzt wie in Swift eine monochrome Systemvorlage mit schmaleren Augen bei Aktivität.
  - **Auf macOS ARM geprüft:** Electron-Build und signiertes, entpacktes `Piko.app` in einem temporären Ordner gebaut. Den Verweis in `Info.plist`, die identische eingebettete ICNS-Datei, die Mac-Signatur und das von AppKit gelesene Paket-Icon geprüft. Im gestarteten Electron-Testprofil stimmten die Dock-Pixel mit dem Swift-Original überein. Das Menüleisten-Symbol lieferte im Ruhezustand und bei Aktivität die richtige 18-Punkt-Retina-Vorlage.
  - Wenn sich das Swift-Icon ändert, die PNGs aus dem AppIcon-Asset-Katalog in einen temporären Ordner `Piko.iconset` kopieren. Mit `iconutil -c icns Piko.iconset -o desktop/resources/Piko.icns` neu erzeugen und `desktop/resources/icon.png` mit `icon_512x512@2x.png` aktualisieren. Windows-Build bleibt am Ende.


- **Mac-Einstellungen vervollständigt.** „Allgemein“ bündelt Menüleiste, Mitteilungen, Anmeldestart, iPhone-Eingang, monatliches Gesamtbudget, das Standardmodell für neue Agenten und die Claude-API-Preise aus dem Modellkatalog. Der Agenten-Editor wartet bei neuen Agenten auf das gespeicherte Standardmodell. Video- und Voice-Vorlagen behalten ihre voreingestellten Modelle.
  - „Kurzbefehle“ zeigt das Schnellfenster-Kürzel, das Diktat-Kürzel, Bedienungshilfen und intelligentes Diktat. Kürzel werden nach dem Speichern sofort neu registriert. Konflikte erscheinen in der Ansicht. „Stimme & Diktat“ enthält Stimmen, Spracherkennung und einen Link zu den Diktat-Kurzbefehlen. Das globale Diktat verwendet weiterhin zweimaliges Drücken.
  - **Auf macOS ARM im getrennten Testprofil geprüft:** Menüleisten-Symbol aus- und eingeblendet, Mitteilungseinstellung gespeichert, Kurzbefehle registriert und deaktiviert, absichtlich belegtes Kürzel gemeldet, Monatslimit mit Komma gespeichert und eine neue Anfrage bei erreichtem Limit gestoppt. Standardmodell mit einem neu angelegten Agenten verifiziert. Typecheck und Build bestanden.
  - Die Anmeldestart-Schnittstelle wurde simuliert. Eine echte Anmeldung als Betriebssystemtest, physisches Drücken der Kurzbefehle und Mikrofonaufnahme bleiben offen. Der iPhone-Eingang blieb im Test aus. Windows-Build bleibt am Ende.


- **Modellauswahl eingebaut.** `src/renderer/src/components/ModelPicker.tsx` verwendet den gemeinsamen Modellkatalog für Anbieter, API/Abo, Familien, Versionen, Bewertungen und Preisangaben. Auto und Gründlichkeit sind wie im Swift-Original verfügbar. Die Karten öffnen sich in Electron als scrollbarer Dialog.
  - Im Chat werden Modell und Gründlichkeit sofort gespeichert. Im Agenten-Editor landen Änderungen erst mit „Sichern“ in der Datenbank. Escape schließt dort zuerst den Modell-Dialog, sodass der Editorentwurf erhalten bleibt.
  - Auf macOS ARM mit getrenntem Electron-Profil geprüft. Anbieterwechsel, API-Preise und Abo-Hinweis, Versionswahl, Auto, Gründlichkeit, Escape und Fokus-Rückgabe im Chat sowie Abbrechen und Speichern im Editor funktionieren. Modell und Gründlichkeit nach dem Speichern in SQLite geprüft. Typecheck und Build bestanden. Der Test hat keine Chat-Nachrichten an Anbieter gesendet.


- **Video-Studio und Higgsfield-Anzeige umgesetzt.** `views/video/VideoStudioPanel.tsx` verbindet die drei Swift-Modi mit dem Chat-Eingabefeld. Es übernimmt Referenzvideos und Bilder, bietet Modell, Dauer und Format an, zeigt die geschätzten Credits und kürzt Referenzvideos für Personenmodelle mit ffmpeg. Studio-Referenzen lassen sich im Chat über ihre Namen einfügen. Vorhandene Videos sind als Liste wählbar. Aus einem Chat-Ergebnis heraus öffnen „Als Referenz“ und „Verlängern“ das Studio mit diesem Video.
  - `main/video/studio.ts` schreibt den Auftrag samt strukturierter Karte in den gewählten Chat und startet die Antwort. `StudioOrderCard.tsx` zeigt Modell, Referenzen und Wünsche. Der Fortschrittsbalken nutzt die Job-Ereignisse des Video-Moduls.
  - `HiggsfieldPill.tsx` zeigt Credits, Warnungen bei niedrigem Stand, Zeitpunkt und Details zur Abfrage. Die Anzeige liest beim Öffnen des verbundenen Chats den gespeicherten Stand oder aktualisiert ihn, wenn er älter als fünf Minuten ist. Es gibt auch eine manuelle Aktualisierung.
  - **Auf macOS ARM geprüft.** Typecheck und Build bestanden. In einem getrennten Profil wurden die drei Modi, die Preisanzeige, Auswahl von Testdateien, Referenz-Erwähnung, echtes Kürzen von acht auf fünf Sekunden, gespeicherte Auftragskarte, Jobfortschritt, Wiederverwendung aus dem Chat und Aktualisierung des Credit-Stands geprüft. Der Dateidialog lieferte festgelegte Beispieldateien. Claude und Higgsfield wurden lokal simuliert.
  - Offen sind der native Dateidialog mit manueller Auswahl, Drag-and-drop mit echten Dateien und die Live-Tests mit Higgsfield-Konto. Danach die restlichen Shell-Aufgaben aus Punkt 5 auf dem Mac fortsetzen. Windows-Build bleibt am Ende.


- **TikTok-Projektansicht in Electron umgesetzt.** `views/video/TikTokSetup.tsx` enthält die sieben Schritte aus Swift und verwendet die vorhandenen Projekt-, Stimmen- und Modell-Schnittstellen. Stilvorlagen haben eine GIF-Vorschau. Neue eigene Stil-Referenzen werden beim Abschließen der Einrichtung kopiert.
  - `views/video/TikTokProjectPane.tsx` verbindet Projektübersicht, Regie-Chat, Auswahl des ersten Anfangs, Skript- und Stimmprüfung, Videowiedergabe, Galerie und Dialog für Folgeparts. Das Kontextmenü der Regie öffnet Übersicht und Projekteinstellungen.
  - `usePane` liefert einen stabilen Snapshot für neue Projekte. Beim Speichern der Einrichtung behält der Hauptprozess den aktuellen Stand der Parts und Pipeline bei. Dateischreibfehler werden an die Ansicht weitergegeben.
  - Auf macOS ARM im gebauten Electron-Renderer mit isoliertem Profil und Test-Arbeitsordner geprüft. Projekt angelegt, alle sieben Schritte durchlaufen, JSON auf der Platte bestätigt, Stil-GIF geladen und zwischen Übersicht, Regie-Chat und Projekteinstellungen gewechselt. Mit Beispieldateien die Galerie samt Vorschaubild, Skript und Änderungsfeld, das Laden eines WAV, MP4-Wiedergabe und den Folgepart-Dialog geprüft. Typecheck und Build bestanden.
  - Modellwahl mit Testdaten geprüft. Echte Stimmen-Downloads und Hörproben, Dateiauswahl für eigene Referenzen sowie ein vollständiger KI-Lauf vom Anfang bis zum gerenderten Video sind noch zu testen. Das Regie-Chatfenster wurde geöffnet, ohne eine Nachricht an einen Anbieter zu senden. Windows-Build bleibt am Ende.

- **20.12. nachts:** Lokale Spracherkennung (Whisper) statt Pflicht-OpenAI-Key:
  - `src/main/voice/whisper.ts`: Log-Mel, Tokenizer (Byte-BPE), Encoder/Decoder über onnxruntime-node; Stücke ≤ 30 s an leisen Stellen; Schutz gegen Schleifen und typische Whisper-Erfindungen („Untertitel im Auftrag des ZDF“).
  - `src/main/voice/listen.ts`: Wahl der Erkennung (lokal, sonst OpenAI mit Key), Sprache (Systemsprache/auto/fest), Audio per ffmpeg nach 16 kHz, Modell bleibt 10 min geladen, `voice.warmListen` lädt beim Start der Aufnahme vor.
  - Modelle in `library.ts` (`listenModels`, gleicher Download wie die Stimmen): Whisper Small (int8, 251 MB, empfohlen) und Large v3 Turbo (q4, 761 MB). Settings-Keys `listenEngine`, `listenModel`, `listenLanguage`. `DictationStatus.hasOpenAIKey` → `engine`.
  - Einstellungen → Stimme & Diktat hat den neuen Bereich „Spracherkennung“.
  - Getestet in der Dev-App: Download über die App ok, webm-Aufnahme → „Hallo Piko, kannst du mir morgen um 3 Uhr …“ in 2,1 s (erstes Mal) bzw. 1,2 s. Turbo im Skripttest: ~5 s pro Satz. 56-s-Aufnahme ok.
  - `Icon.tsx`: Fallback für umbenannte lucide-Icons (`trash-2`, `triangle-alert` zeigten nur Kreise).
  - Nicht getestet: echtes Mikrofon und Diktat-Kürzel mit gesprochener Stimme (nur per Datei).

- **20.12. spät:** Stimmen-Ansichten gebaut und in der App angesehen: Einstellungen → Stimme & Diktat, Mikrofon im Chat, Sprachstudio-Panel (Erst-Download-Angebot), Sprachnotiz-Karte. Außerdem:
  - „Aufräumen mit“ (Abo/API) wirkt jetzt wirklich: `complete()` hat einen optionalen Parameter `prefer`.
  - Das Sprachstudio nutzt den gemeinsamen `workspaceOf` aus `library/workspace.ts` statt einer eigenen Kopie.
  - `scripts/cdp.mjs` für Tests.
  - Typecheck ist fehlerfrei.
  - Gefunden: Diktat braucht einen OpenAI-Key (Problem 7), das ist die nächste Aufgabe.

- **20.12. abends:** Swarm beendet, ab jetzt eine KI. Nächster Schritt: fehlende Stimmen-Ansichten (Aufgabe 3), weil der echte Chat-Test (Aufgabe 1) ein Token braucht, das der Nutzer selbst eingibt.

- TikTok: siehe Module und Stand. Bei Änderungen des Hauptprozesses Piko Dev neu starten.

**22.12.2026** · [Englische Pilotfolge](../Shorts/Briefing-Milo-Dexter/PROMPT.md) als Auftrag für eine andere KI vorbereitet.

**22.12.2026** · [Fourteen Seconds](../Shorts/Briefing-Milo-Dexter/Part-02-Fourteen-Seconds.md) als Drehbuch abgelegt. Noch keine Aufnahmen oder Render.


**22.12.2026** · Skript-Import (`shorts/scriptImport.ts`), Besetzung (`VideoSettings.cast`, `Wissen/Stimmen.json`) und Abgleich von Plan und Skript (`planDeviations`) gebaut. Stand in `docs/Module und Stand.md`.

**22.12.2026** · Figuren pro Profil (`ProfileFields.figures`), Stil-Bibliothek (`shorts/styles.ts`, `views/shorts/Styles.tsx`, `Figures.tsx`). Echtes Profil Otto & Finch umgestellt, Sicherung in `userData/Sicherung/Otto-Finch vor Figuren`. Stand in `docs/Module und Stand.md`.

**22.12.2026** · Modellwahl je Aufgabe (`shorts/models.ts`, `shared/api/shortsModels.ts`) und Live-Vorschau (`shorts/preview.ts`, `Preview.tsx`, `three-kit/render.mjs`). Stand in `docs/Module und Stand.md`.

[Ene rochen](../Shorts/Ene-rochen/Skript.md) als separates Briefing mit Dialog und sieben Referenzbildern abgelegt. Noch keine Ton- oder Videoproduktion.

## 22.12.2026 – Bankgeheimnis
ps1.js im three-kit (+ Stage.retro), eleven.ts Stimmendesign und Nachfragen bei Aufnahmen, captions.ts Serifen-Look, PlanScene.caption, Figure.caption, profile.captionLook. Folge 1: Video 2026-12-22-d523.

## 22.12.2026 – Bankgeheimnis Folge 1 gebaut
- `voice/eleven.ts`: Kontoabfrage darf fehlschlagen (Key ohne user_read), geprüft wird dann mit der Stimmenliste.
- `shorts/flow.ts`: Figurenbild darf als Gesichtstextur dienen, wenn es beim Aussehen steht; Untertitelstreifen 56–66 %.
- `three-kit/ps1.js`: Mützenkrone, Gesichtstextur weniger weit um den Kopf.
- Video 2026-12-22-d523: Pausen von Hand an die Tonspuren gehängt (57,4 → 62,6 s), zwei Korrekturrunden. Stand „review“.
