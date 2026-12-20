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

## Updates

Piko sucht beim Start und danach alle paar Stunden nach einer neuen Version, lädt sie im Hintergrund und **fragt, bevor es neu startet**. Wenn du „Später“ wählst, wird sie beim nächsten Beenden installiert. Manuell: Einstellungen → Updates → **Nach Updates suchen**. Dort lässt sich auch der Kanal (Stabil/Beta) wählen.

Hinweis Mac: Automatische Updates brauchen eine Apple-Developer-Signatur. Solange die Mac-App nur ad hoc signiert ist, lädst du neue Versionen auf dem Mac von Hand von der Release-Seite.

### Privates Repository

Updates kommen aus den GitHub-Releases. Ist das Repository **privat**, kann Piko sie nur mit Zugang laden. Zwei Wege:

- **Einfach (empfohlen):** ein *öffentliches* Repository nur für Releases anlegen (z. B. `luca-schrimpf/piko-releases`), dort die Installer veröffentlichen und in Piko unter Einstellungen → Updates → *Privates Repository / eigenes Releases-Repo* eintragen. Für den Release-Workflow dann in `electron-builder.yml` unter `publish` `repo` anpassen und ein Token mit Schreibrechten auf dieses Repo als Secret hinterlegen.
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

### Release erstellen

1. Änderungen nach `main` pushen (die CI prüft Typen und Build auf Windows und Mac).
2. Tag setzen und pushen – die Versionsnummer kommt aus dem Tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
3. Der Workflow `Piko Desktop – Release` (`.github/workflows/desktop-release.yml`) baut auf `windows-latest` und `macos-latest`, lädt ffmpeg/yt-dlp, und veröffentlicht die Installer samt `latest.yml`/`latest-mac.yml` als GitHub-Release. Die laufenden Piko-Apps finden sie beim nächsten Update-Check.
4. Zum Testen ohne Release: im Actions-Tab „Piko Desktop – Release“ manuell starten (ohne „publish“) – die Installer liegen dann als Build-Artefakte bereit.

Aufbau: `electron-builder.yml` (Installer-Einstellungen), `resources/` (Icon, Entitlements, geladene Programme), `scripts/fetch-binaries.mjs`, `src/main/delivery/` (Auto-Update, Einrichtungs-Prüfungen), `src/renderer/src/views/delivery/` (Einrichtungs-Assistent, Update-Einstellungen).
