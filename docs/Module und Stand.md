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
| C Stimme & Diktat | ✅ TTS (OpenAI/ElevenLabs/Supertonic/Pocket), Diktat, lokales Whisper (Small 251 MB, Large v3 Turbo 761 MB) | Mikrofon/Diktat mit echter Stimme ungetestet; Windows nur Drücken-Drücken |
| D Video & TikTok | ✅ Ansichten, Video-Studio, Higgsfield-Anzeige | Live-Test mit Higgsfield, echte Dateiauswahl/Drag-and-drop |
| E Bibliothek & Automationen | ✅ Workspaces, Skills, Verbindungen/MCP, Automationen, iPhone-Eingang | Marken-Logos, PDFs in Skills |
| F Auslieferung | ✅ electron-builder, GitHub-Workflows, Auto-Update, Einrichtungs-Assistent | x64-Test, Deinstallation, echtes GitHub-Release; Mac-Auto-Update braucht Developer-ID |

## Getestet
- Mac: Start, Datenbank, Hauptagent, Einrichtungs-Assistent, Hauptansicht; echte Claude-Abo-Nachricht bestätigt.
- Windows 11 ARM (UTM): Start, Installation, Startmenü, echtes Update 0.1.0 → 0.1.1.
