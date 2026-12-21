# Piko Desktop (Windows und Mac)

Piko ist dein Team aus KI-Agenten. Diese App läuft auf **Windows 10/11** (Intel/AMD und ARM) und auf dem **Mac** (Apple Silicon und Intel) und ist überall dieselbe.

## Für Kollegen: herunterladen und installieren

1. Öffne auf GitHub die **Releases** des Repositorys `luca-schrimpf/piko` und nimm die neueste Version.
   (Das Repository ist privat? Dann brauchst du Zugriff auf das Repository – frag Luca.)
2. Lade herunter:
   - **Windows:** `Piko-Setup-<Version>.exe` (ein Installer für alle Windows-Rechner, auch ARM).
   - **Mac:** `Piko-<Version>-arm64.dmg` (Apple Silicon: M1 und neuer) oder `Piko-<Version>-x64.dmg` (Intel).
3. Installiere:
   - **Windows:** Doppelklick auf die `.exe`. Piko wird für dich allein installiert (kein Administrator nötig), legt eine Verknüpfung im Startmenü und auf dem Desktop an und startet danach.
   - **Mac:** `.dmg` öffnen und Piko in „Programme“ ziehen.

### Warnung beim ersten Start (App ist noch nicht signiert)

Piko hat noch kein bezahltes Signatur-Zertifikat. Deshalb warnt das System einmalig:

- **Windows (SmartScreen: „Der Computer wurde durch Windows geschützt“):** auf **Weitere Informationen** klicken, dann **Trotzdem ausführen**.
- **Mac:** Rechtsklick auf Piko in „Programme“ → **Öffnen** → **Öffnen**. Hilft das nicht: Systemeinstellungen → Datenschutz & Sicherheit → unten **Trotzdem öffnen**.

## Einrichten

Beim ersten Start führt dich der Einrichtungs-Assistent durch alles. Jeden Schritt kannst du überspringen und später in den Einstellungen nachholen.

1. **Claude (Abo):** Piko nutzt dein Claude-Abo über „Claude Code“.
   - Installieren – Windows (PowerShell): `irm https://claude.ai/install.ps1 | iex` · Mac (Terminal): `curl -fsSL https://claude.ai/install.sh | bash`
   - Anmelden: `claude auth login`
   - Empfohlen: `claude setup-token` ausführen, im Browser bestätigen und den Token (beginnt mit `sk-ant-oat`) in Piko einfügen. Er gilt etwa ein Jahr; die normale Anmeldung läuft gelegentlich ab.
   - Der Assistent kann jeden Befehl kopieren oder direkt in PowerShell/Terminal öffnen und prüft danach, ob es geklappt hat.
2. **API-Keys (optional):** Anthropic, OpenAI, ElevenLabs. Nur nötig für Modelle per API (Abrechnung pro Token) und ElevenLabs-Stimmen. Sie werden verschlüsselt gespeichert (Windows: Anmeldedaten/DPAPI, Mac: Schlüsselbund).
3. **Codex (optional):** `npm install -g @openai/codex` (braucht Node.js von nodejs.org), danach `codex login`. Damit arbeiten Coding-Agenten mit OpenAI-Modellen über dein ChatGPT-Abo.

Ffmpeg und yt-dlp (für Video und Download) sind in Piko eingebaut; du musst nichts installieren.

**Blender (optional):** Für TikTok-Videos mit der Render-Art „3D mit Blender“ installierst du Blender kostenlos von [blender.org](https://www.blender.org/download/) (Windows: normaler Installer, landet unter `C:\Program Files\Blender Foundation\…`). Piko findet es selbst.

## Updates

Piko sucht kurz nach dem Start und danach alle vier Stunden nach neuen GitHub-Releases. Ein Banner oben im Hauptfenster zeigt die neue Version an. Unter **Einstellungen → Updates** kannst du auch gezielt suchen und den Kanal (Stabil/Beta) wählen.

- **Windows und Developer-ID-signiertes macOS:** „Aktualisieren & neu starten“ lädt das Paket, installiert es und öffnet Piko erneut. Laufende Arbeiten enden beim Neustart.
- **Ad-hoc-signiertes macOS:** „GitHub-Release öffnen“ führt zur gefundenen Version. Lade die passende DMG für Apple Silicon (arm64) oder Intel (x64) herunter, beende Electron-Piko und ersetze dessen App-Bundle im Finder. Wenn auf demselben Mac auch das Swift-Original liegt, prüfe beim Ersetzen den Zielordner.

### Privates Repository

Updates kommen aus den GitHub-Releases. Ist das Repository **privat**, kann Piko sie nur mit Zugang laden. Zwei Wege:

- **Öffentliches Release-Repository:** Die Pakete können aus einem separaten, öffentlichen Repository kommen. Trage dessen Besitzer und Namen in Piko unter Einstellungen → Updates → *Privates Repository / eigenes Releases-Repo* ein. Der vorhandene Workflow veröffentlicht im Repository, in dem er läuft.
- **Token:** Jeder Kollege erzeugt auf GitHub ein *Fine-grained personal access token* mit Lesezugriff „Contents: Read“ auf das Repository und trägt es unter Einstellungen → Updates ein (wird verschlüsselt gespeichert). Das manuelle Herunterladen des ersten Installers braucht ebenfalls Repository-Zugriff.

## Für Entwickler

Voraussetzung: Node.js 24.

```bash
cd desktop
npm install
npm run dev            # Entwicklungsmodus
npm run typecheck      # TypeScript prüfen
npm run fetch:bin      # ffmpeg/yt-dlp für diese Plattform laden (resources/bin/<platform>-<arch>), plus Video-Stile
npm run pack           # unverpackte App in dist/ (Test des Builds)
npm run dist:win       # Windows-Installer (x64 + arm64) – am besten unter Windows
npm run dist:mac       # dmg + zip (arm64 + x64) – unter dem Mac
```

Für ein bestimmtes Ziel: `node scripts/fetch-binaries.mjs win32-arm64 win32-x64 darwin-arm64 darwin-x64`.

### Auf Windows weiterentwickeln

1. Installieren: [Git](https://git-scm.com/download/win) und [Node.js 24](https://nodejs.org/) (LTS-Installer).
2. In PowerShell:
   ```powershell
   git clone https://github.com/luca-schrimpf/piko.git
   cd piko\desktop
   npm install
   npm run fetch:bin
   npm run dev
   ```
   `npm run dev` öffnet Piko im Entwicklungsmodus; Änderungen an der Oberfläche erscheinen sofort, Änderungen im Hauptprozess (`src/main/`) nach einem Neustart von `npm run dev`.
3. Eigenen Installer bauen: `npm run dist:win` (liegt danach in `desktop\dist\`). Er ist unsigniert, SmartScreen warnt wie oben beschrieben.
4. Nicht anfassen müssen: der Ordner `Piko/` und `Piko.xcodeproj` (das ist die alte Mac-App in Swift) sowie `scripts/make-dev-app.sh` und `scripts/build-qwen-helper.sh` (nur Mac).
5. Änderungen zurückgeben: auf einem eigenen Branch committen und auf GitHub einen Pull Request öffnen (braucht Schreibzugriff aufs Repository, sonst einen Fork). Ein Update für alle entsteht erst, wenn Luca den Stand nach `main` übernimmt und einen Tag setzt (siehe unten).

### Release erstellen

1. Änderungen nach `main` pushen (die CI prüft Typen und Build auf Windows und Mac).
2. Tag setzen und pushen – die Versionsnummer kommt aus dem Tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
3. Der Workflow `Piko Desktop – Release` (`.github/workflows/desktop-release.yml`) baut auf `windows-latest` und `macos-latest` und lädt die Installer samt Update-Metadaten in einen Release-Entwurf. Sobald beide Plattformen gebaut und alle Dateien hochgeladen sind, veröffentlicht der Workflow das Release. Laufende Piko-Apps finden es beim nächsten Update-Check.
4. Zum Testen ohne Release: im Actions-Tab „Piko Desktop – Release“ manuell starten (ohne „publish“) – die Installer liegen dann als Build-Artefakte bereit.

Für den Ein-Klick-Updateweg auf dem Mac müssen die installierte Version und das Update mit derselben Developer-ID signiert sein. Für den Workflow setzt du `MAC_CSC_LINK` (Developer-ID-Zertifikat mit privatem Schlüssel als P12 in Base64), `MAC_CSC_KEY_PASSWORD`, `MAC_SIGNING_IDENTITY` (Zertifikatsname ohne „Developer ID Application: “) sowie `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` und `APPLE_TEAM_ID` für die Notarisierung. Die erste damit signierte Version wird bei einem Wechsel von einer ad-hoc-signierten Installation einmal im Finder installiert.

Aufbau: `electron-builder.yml` (Installer-Einstellungen), `resources/` (Icon, Entitlements, geladene Programme), `scripts/fetch-binaries.mjs`, `src/main/delivery/` (Auto-Update, Einrichtungs-Prüfungen), `src/renderer/src/views/delivery/` (Einrichtungs-Assistent, Update-Einstellungen).
