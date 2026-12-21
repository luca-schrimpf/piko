# Piko

**Dein Team aus KI-Agenten – als Desktop-App für macOS und Windows.**

![Version](https://img.shields.io/badge/Version-0.1.4-f59e0b)
![Plattform](https://img.shields.io/badge/Plattform-macOS%20%7C%20Windows-1f2937)
![Stack](https://img.shields.io/badge/Electron-45%20%7C%20React%2019%20%7C%20TypeScript-3b82f6)

Piko bündelt spezialisierte KI-Agenten, lokale Sprachsynthese und -erkennung, Automatisierungen sowie ein komplettes Video- und TikTok-Studio in einer einzigen, lokal laufenden Desktop-Anwendung. Statt zwischen Browser-Tabs, Terminal-Fenstern, Diktier-Tools und Videoschnittprogrammen zu wechseln, arbeitet dein KI-Team in Piko Hand in Hand auf deinem Rechner.

---

## Warum Piko? Die Vorteile auf einen Blick

### 1. Abo-First statt laufender API-Rechnungen
Viele KI-Desktop-Apps setzen zwingend teure Pay-per-Token-API-Keys voraus. Piko geht den umgekehrten Weg:
- **Claude-Abo direkt nutzen:** Über **Claude Code** greift Piko auf dein bestehendes Claude-Abo zu.
- **ChatGPT-Abo direkt nutzen:** Über **Codex** arbeiten Coding-, Skript- und Video-Agenten mit OpenAI-Modellen über dein ChatGPT-Abo.
- **API-Keys bleiben optional:** Wenn du zusätzlich oder alternativ Anthropic-, OpenAI- oder ElevenLabs-Keys nutzen möchtest, kannst du sie jederzeit hinterlegen.

### 2. Ein echtes Agenten-Team statt einzelner Chat-Fenster
In Piko arbeitest du nicht nur mit *einem* allgemeinen Chatbot, sondern mit einem organisierten Team:
- **Spezialisierte Agenten:** Jeder Agent hat eigene Rollen, Modelle, Skills, Werkzeuge und einen eigenen Arbeitsordner (`~/Piko` bzw. `%USERPROFILE%\Piko`).
- **Orchestrierung:** Agenten können Aufgaben untereinander aufteilen (z. B. Regie, Autor, Sprecher und Animator im Video-Studio).
- **Volle Kontrolle:** Kritische Tool-Aufrufe erfordern deine Freigabe; laufende Aktionen lassen sich jederzeit stoppen.

### 3. Local-First & Datenschutz
Deine Daten gehören auf deinen Computer – nicht in fremde Clouds:
- **Lokale Datenhaltung:** Chats, Agenten-Konfigurationen und Verläufe liegen in einer lokalen SQLite-Datenbank.
- **Verschlüsselte Zugangsdaten:** Tokens und API-Keys werden ausschließlich im System-Schlüsselbund gespeichert (**macOS Keychain** / **Windows DPAPI**).
- **Offline-Stimme & Offline-Diktat:** Sprachausgabe (Kokoro, Qwen3-TTS) und Spracherkennung (lokales Whisper) laufen auf Wunsch komplett lokal ohne Cloud-Abhängigkeit.
- **Keine Telemetrie:** Integrierte Werkzeuge wie HyperFrames werden mit deaktivierter Telemetrie betrieben.

### 4. Alles direkt eingebaut & sofort startklar
Kein umständliches Zusammenfrickeln von Python-Umgebungen oder Medien-Tools:
- **Medien-Tools an Bord:** `ffmpeg` und `yt-dlp` sind bereits in Piko integriert.
- **Einrichtungs-Assistent:** Beim ersten Start prüft Piko Schritt für Schritt alle Voraussetzungen (Claude Code, Codex, optionale Keys) und richtet sie mit dir ein.
- **Auto-Updates:** Piko prüft automatisch auf neue GitHub-Releases und hält sich aktuell.

### 5. Plattformübergreifend & immer griffbereit
- **macOS & Windows:** Dieselbe App und Codebasis für macOS (Apple Silicon & Intel) und Windows 10/11 (x64 & ARM).
- **System-Integration:** Tray-/Menüleisten-Zugriff, globales Schnellfenster per Tastenkürzel, schwebender Orb und direktes Diktieren in andere Anwendungen.

---

## Was Piko kann

### KI-Agenten, Chat & Orchestrierung
- **Freie Modellwahl pro Agent:** Claude-Modelle (über Abo oder API) und OpenAI-Modelle (über ChatGPT-Abo/Codex oder API) inklusive Versionsauswahl.
- **Werkzeug-Schleife & Coding-Agenten:** Agenten lesen und bearbeiten Dateien, führen Befehle aus und binden externe Tools sicher ein.
- **Übersicht & Auswertung:** Chat-Verläufe, Nutzungsstatistiken und ein dedizierter Agenten-Editor.

### Stimme, Voice-Studio & Diktat
- **Lokales Diktat (Speech-to-Text):** Aufnahme direkt über das Mikrofon mit **lokalem Whisper** (Small oder Large v3 Turbo) oder optional über OpenAI – inklusive Text-Einfügen in das aktive Fenster.
- **Text-to-Speech (TTS) auf Knopfdruck:**
  - **Qwen3-TTS (lokal auf Apple Silicon):** Stimmdesign per Textbeschreibung (inkl. 8 Vorlagen und eigener Beschreibungen), feste Sprecherstimmen sowie Import eigener lokaler oder Hugging-Face-Modelle – läuft nativ und offline über `mlx-audio-swift`.
  - **Kokoro 82M (lokal auf Mac & Windows):** 28 englische Stimmen (US & UK) offline per ONNX & WebAssembly-Phonemizer – etwa dreimal schneller als Echtzeit.
  - **Cloud-Stimmen (optional):** OpenAI, ElevenLabs, Supertonic und Pocket.
- **Voice-Studio:** Stimmen entwerfen, mit Regieanweisungen testen, Hörproben direkt abspielen und als Vorlage für Projekte speichern.

### Video- & TikTok-Studio
Eine vollständige Produktions-Pipeline von der ersten Idee bis zum fertigen Hochformat- oder Querformat-Video:
- **Ideenfindung & „Mit KI schärfen“:** Eigene Ideen ausarbeiten oder von Piko drei eigenständige Video-Vorschläge inklusive Bildeinstieg generieren lassen.
- **Strukturierte Skripte:** Szenengenaue Planung mit **Bild**, **Bewegung**, **Einblendung** und **Sprechertext**, inklusive Hook-/Schluss-Regeln und automatischer Längen- und Bildplan-Prüfung.
- **Zwei Render-Wege:**
  - **Animationen (HyperFrames):** Stil-Katalog mit Vorschau, Untertitel-Stilen als eigenem Durchgang, TikTok-Sicherheitszonen-Prüfung (`check`) und Unterstützung für eigene Stile.
  - **3D mit Blender:** Automatische Erstellung von `bpy`-Skripten und Eevee-Rendering direkt aus Piko heraus (sofern Blender installiert ist).
- **Figuren (Referenz-Characters):** Eigene Charaktere mit Referenzbildern anlegen, damit Figuren über Szenen und Videos hinweg einheitlich aussehen.
- **Audio, Untertitel & Material:**
  - Szenengenaue Stimmaufnahmen gebunden an bestätigte Voice-Vorlagen.
  - Taktgenaue Untertitel, Hintergrundmusik mit automatischem Ducking und Ausklang sowie Stock-Material (z. B. Pexels/Pixabay) als Zusatzquelle.
- **Feedback-Schleife:** Fertige Videos direkt in Piko ansehen, Änderungswünsche notieren, sofort neu rendern lassen und Erkenntnisse automatisch in `Wissen/Video-Feedback.md` für zukünftige Videos sichern.

### Bibliothek, Skills, MCP & Automationen
- **Workspaces & Skills:** Wiederverwendbare Anleitungen, Vorlagen und Wissensdateien für wiederkehrende Aufgaben.
- **Verbindungen (MCP):** Anbindung externer Werkzeuge und Dienste über das Model Context Protocol.
- **Automationen:** Wiederkehrende oder geplante Abläufe automatisieren.
- **iPhone-Eingang:** Optionaler Eingang (standardmäßig deaktiviert) für Aufträge von unterwegs.

---

## Download & Installation

1. Öffne die **[GitHub Releases](../../releases)** und lade die aktuelle Version herunter:
   - **macOS:** `Piko-<Version>-arm64.dmg` (Apple Silicon: M1 und neuer) oder `Piko-<Version>-x64.dmg` (Intel)
   - **Windows:** `Piko-Setup-<Version>.exe` (für x64 und ARM)
2. Installiere die App:
   - **macOS:** `.dmg` öffnen und Piko in den Ordner **Programme** ziehen.
   - **Windows:** Doppelklick auf die `.exe` (kein Administrator erforderlich).
3. **Hinweis zum ersten Start:** Da Piko noch kein kostenpflichtiges Signatur-Zertifikat nutzt, erscheint beim ersten Öffnen eine Systemwarnung:
   - **macOS:** Rechtsklick auf Piko in *Programme* → **Öffnen** → **Öffnen** (oder *Systemeinstellungen → Datenschutz & Sicherheit → Trotzdem öffnen*).
   - **Windows (SmartScreen):** Auf **Weitere Informationen** → **Trotzdem ausführen** klicken.

Eine ausführliche Anleitung für Endnutzer, Updates und optionale Werkzeuge (wie Blender) findest du in [desktop/README.md](desktop/README.md).

---

## Für Entwickler

Voraussetzung: **Node.js 24** (für lokale Qwen-Helper-Builds auf Apple Silicon zusätzlich Xcode).

```bash
cd desktop
npm install
npm run fetch:bin   # Lädt ffmpeg, yt-dlp und Video-Stile für deine Plattform
npm run dev         # Startet Piko im Entwicklungsmodus
```

Weitere hilfreiche Befehle in `desktop/`:

```bash
npm run typecheck   # TypeScript-Prüfung (Main + Renderer)
npm run build       # Produktions-Build erstellen
npm run dist:mac    # macOS DMG/ZIP bauen
npm run dist:win    # Windows Installer bauen
```

Details zu Entwicklung, Dev-App, Plattform-Besonderheiten und dem Release-Workflow stehen in [desktop/README.md](desktop/README.md) und in der Projektdokumentation unter [docs/Piko.md](docs/Piko.md).

---

## Tech-Stack & Projektstruktur

- **Core:** Electron 45 (Node.js 24), TypeScript (strict), `electron-vite`, `electron-builder`
- **UI:** React 19, `lucide-react`, `recharts`, `react-markdown`
- **Daten & Sicherheit:** `node:sqlite`, Electron `safeStorage` (Keychain / DPAPI)
- **Lokale KI-Audio-Pipeline:** `onnxruntime-node` (Whisper, Kokoro), `phonemizer` (eSpeak NG WebAssembly), nativer Swift-Helper `piko-qwen` (`mlx-audio-swift` für Apple Silicon)

```text
├── desktop/        # Electron-Anwendung (Main, Preload, Renderer, Native Helper, Scripts)
├── docs/           # Projektdokumentation & Architektur-Notizen
└── .github/        # CI- und Release-Workflows für macOS & Windows
```
