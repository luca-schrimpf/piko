# Piko – Projektplan

Native macOS-App zum Verwalten mehrerer KI-Agenten mit animierten Geister-Maskottchen.
Stand: 13.12.2026 · Umgebung: macOS 27.0.1, Xcode 26.2

---

## 1. Entscheidungen

| Thema | Entscheidung |
|---|---|
| Technik | Native **SwiftUI**, Ziel **macOS 26+** (Liquid Glass) |
| Speicher | **SwiftData** (lokal), API-Keys im **macOS-Schlüsselbund** |
| Anbieter | Eigene API-Keys: **Anthropic (Claude)** + **OpenAI** |
| Hauptagent | **Piko = Dirigent**: antwortet selbst, leitet weiter, legt Agenten an |
| Maskottchen | Geister, **im Code animiert** (SwiftUI Canvas/Shapes + TimelineView) |
| Agent-Fähigkeiten | Rolle & Gedächtnis · Dateien als Wissen · Werkzeuge (Web, Mac) · Automationen |
| Modellwähler | Im **Chat-Kopf** pro Agent, Popover wie Referenzbild + **„Auto“-Karte** |
| Skills | apple-design, emil-design-eng, claude-api, improve-animations |

### Annahmen für die offenen Fragen (jederzeit änderbar)
1. **Dateizugriff:** Jeder Agent hat einen eigenen Ordner `~/Piko/<Agentname>/`; weitere Ordner per Freigabe. Lesen ohne Nachfrage, **Schreiben/Löschen/Websuche fragt nach** (pro Agent auf „immer erlauben“ umstellbar).
2. **Automationen:** Piko läuft als **Menüleisten-App** weiter, auch wenn das Fenster zu ist; meldet sich per Mitteilung. „Bei Anmeldung starten“ optional.
3. **Organisation:** Agenten in **Ordnern** gruppierbar (+ „Nicht zugeordnet“). Jeder Agent hat **mehrere Chats**, aber ein gemeinsames Langzeit-Gedächtnis.
4. **Maskottchen:** Farbe & Gesicht werden **automatisch vorgeschlagen**, sind aber änderbar.
5. **Sprache:** Erst **Deutsch**, alle Texte lokalisierbar (Englisch später).
6. **Nutzung:** Erst **nur für dich** (keine App-Store-Sandbox). Signierung/Verteilung später möglich.
7. **Sprache rein/raus:** Spätere Phase (Apple-Spracherkennung on-device + Vorlesen).

---

## 2. Oberfläche

```
┌────┬──────────────────────┬───────────────────────────────────────────────┐
│ 💧 │ 🔍 Suchen        [+] │ 👻 Belege · bereit   [◉ Haiku ⌃][▮12%][€0,84/5€]│
│    │ ┌──────────────────┐ │                                               │
│ 💬 │ │👻 Piko Hauptagent│ │                Chat-Verlauf                   │
│ 📁 │ └──────────────────┘ │       (Streaming, Werkzeug-Karten,            │
│ ⏱  │ ▾ Arbeit         📁  │        Freigabe-Anfragen, Kosten/Antwort)     │
│ 📊 │   👻 Belege  pausiert│                                               │
│ 🕘 │ ▾ Nicht zugeordnet   │                                               │
│    │   👻 Fitness   bereit│ ┌───────────────────────────────────────────┐ │
│ ⚙︎ │                      │ │ Nachricht an Belege…        📎  🎙  ↑    │ │
└────┴──────────────────────┴─┴───────────────────────────────────────────┴─┘
```

**Icon-Leiste (links):** Chats · Dateien/Wissen · Automationen · Statistik · Verlauf · Einstellungen.

**Screens:**
- **Chat:** Kopfzeile mit Maskottchen, Status, Modellwähler, Kontext-Füllstand, Budget.
- **Agent bearbeiten:** Name, Maskottchen (Farbe/Gesicht), Rolle/Systemprompt, Standardmodell, Gründlichkeit, Werkzeuge & Rechte, Wissensdateien, Budget.
- **Automationen:** Liste der Zeitpläne pro Agent (täglich/wöchentlich/Intervall), letzte Läufe, Pause.
- **Statistik:** Kosten pro Tag/Agent/Modell, Tokens, Budget-Verlauf.
- **Einstellungen:** API-Keys, Standardmodell, Ordner, Menüleiste, Mitteilungen.

**Look:** dunkel, Liquid Glass für Leisten/Pills/Popover, runde Karten, Akzentfarbe pro Agent.

---

## 3. Modellwähler

Popover am Modell-Pill im Chat-Kopf (wie Referenzbild):

- **Modellkarten** im Raster, jede mit eigenem Mini-Geist in Modellfarbe, Kurztext und drei Punkte-Balken: ⚡ Stärke · 🌀 Tempo · 💸 günstig.
- **Hover:** Preis pro 1 Mio. Tokens (Ein/Aus), Kontextfenster, Schätzung „≈ x € pro typische Antwort“.
- **✨ Auto:** Piko wählt pro Nachricht (einfach → Haiku, schwer → Opus/Fable).
- **Anbieter:** `Claude | OpenAI`. Ohne Key ausgegraut mit Link „Key hinterlegen“.
- **Gründlichkeit:** Standard · Niedrig · Mittel · Hoch (+ „Maximal“ unter „Erweitert“) mit Kostenhinweis.

### Claude-Katalog (Stand Nov. 2026, wird als JSON mitgeliefert und ist aktualisierbar)

| Karte | Model-ID | Kontext | Eingabe $/1M | Ausgabe $/1M | ⚡ | 🌀 | 💸 |
|---|---|---|---|---|---|---|---|
| Fable – am stärksten | `claude-fable-5-2` | 1M | 8,00 | 40,00 | 5 | 2 | 1 |
| Opus – stark & gründlich | `claude-opus-5-5` | 1M | 4,00 | 20,00 | 4 | 3 | 2 |
| Sonnet – schnell, Alltag | `claude-sonnet-5-5` | 1M | 2,00 | 10,00 | 3 | 4 | 3 |
| Haiku – am schnellsten, günstig | `claude-haiku-5-5` | 1M | 0,10* | 0,50* | 2 | 5 | 5 |

\* Haiku: bis 100K Eingabe-Tokens; darüber 0,50 / 2,50.

**Gründlichkeit → API:** `output_config.effort` = `low` / `medium` / `high` (Maximal: `xhigh`/`max`). „Standard“ sendet nichts, dann gilt der Modell-Default (Opus 5.5 & Haiku 5.5: `medium`, sonst `high`). Thinking bleibt adaptiv; bei den aktuellen Modellen lässt es sich nicht abschalten, nur über die Gründlichkeit dosieren.

**OpenAI-Katalog:** aktuelle GPT-Modelle mit Preisen werden beim Bau von Phase 3 auf der offiziellen OpenAI-Preisseite geprüft und in dasselbe JSON eingetragen. Gründlichkeit → `reasoning.effort`.

---

## 4. Maskottchen-Konzept

Ein **Geist** (Tropfenform mit welligem Saum), in SwiftUI gezeichnet, Farbe = Agentfarbe, leichter Glas-/Glow-Verlauf.

| Zustand | Animation |
|---|---|
| bereit (idle) | sanftes Schweben, gelegentliches Blinzeln, Saum wellt sich |
| hört zu (du tippst) | Augen folgen dem Eingabefeld, leicht nach vorn geneigt |
| denkt nach | Augen nach oben, kleine Gedankenpunkte, Puls im Glow |
| schreibt | Mund bewegt sich mit dem Text-Stream |
| benutzt Werkzeug | kleines Werkzeug-Icon schwebt mit |
| fertig / Freude | kurzer Hüpfer, Funkeln |
| wartet auf Freigabe | winkt, Fragezeichen |
| pausiert | schläft, „z z z“, gedimmte Farbe |
| Fehler | erschrockene Augen, kurzes Wackeln |

Größen: 28 pt (Liste), 40 pt (Chat-Kopf), 120 pt (Agent-Editor). Animationen laufen nur für sichtbare Geister (Performance) und respektieren „Bewegung reduzieren“.

---

## 5. Architektur

```
Piko (SwiftUI App, macOS 26)
├─ UI            Sidebar · AgentList · ChatView · ModelPicker · Editor · Stats · Automations
├─ Mascot        GhostView (Canvas), GhostState, Farb-/Gesichtsvarianten
├─ Domain        Agent, Folder, Chat, Message, ToolCall, Schedule, UsageRecord (SwiftData)
├─ Runtime       AgentRunner (eigene Werkzeug-Schleife mit Freigaben)
│                Orchestrator (Piko: weiterleiten, Agenten anlegen, Auto-Modellwahl)
│                MemoryStore (memory.md pro Agent + Chat-Zusammenfassungen)
│                Scheduler (Hintergrund-Läufe, Menüleiste, Mitteilungen)
├─ Providers     LLMProvider-Protokoll → AnthropicProvider, OpenAIProvider
│                (URLSession + SSE-Streaming, einheitliches Nachrichten-/Tool-Format)
├─ Tools         Dateien (nur freigegebene Ordner) · Websuche · Notizen/Gedächtnis
│                Kalender & Erinnerungen (EventKit) · delegate_to_agent · create_agent
├─ Pricing       ModelCatalog.json, CostCalculator (aus usage der Antworten), Budgets
└─ Security      Keychain für Keys, Freigabe-Regeln pro Agent
```

**Wichtige technische Punkte:**
- **Claude-Anbindung per HTTP (Messages API):** Für Swift gibt es kein offizielles Anthropic-SDK, daher direkt mit URLSession und Streaming.
- **Eigene Agenten-Schleife statt gehosteter „Managed Agents“:** Die Werkzeuge greifen auf deinen Mac zu (Dateien, Kalender), brauchen deine Freigabe und müssen auch mit OpenAI funktionieren. Deshalb läuft die Schleife lokal in der App.
- **Websuche:** Claude über das eingebaute Websuche-Werkzeug von Anthropic, OpenAI über dessen Websuche.
- **Wissensdateien:** PDFs/Texte/Bilder werden als Dokument-Blöcke mitgeschickt. Bei vielen Dateien sucht der Agent erst lokal per Werkzeug und schickt nur Treffer mit.
- **Kosten:** Jede Antwort liefert die Token-Zahlen, multipliziert mit den Katalogpreisen, gespeichert als UsageRecord.
- **Kontext-Füllstand:** Tokens im Chat geteilt durch das Kontextfenster. Ab ~80 % bietet Piko eine Zusammenfassung an.
- **Prompt-Caching** für Systemprompt und Wissen spart deutlich Kosten bei langen Chats.
- **Ablehnungen:** Claude-Fallback auf ein anderes Modell aktiv, falls ein Modell eine Anfrage ablehnt.

---

## 6. Bau-Phasen

| # | Phase | Ergebnis |
|---|---|---|
| 0 | **Design-Prototyp** | Klickbarer HTML-Entwurf von Hauptscreen, Modellwähler und Geist-Animationen zum Abstimmen des Looks |
| 1 | **Grundgerüst** | Xcode-Projekt, Fenster-Layout (Leiste/Liste/Chat), SwiftData-Modelle, Ordner, Einstellungen + Keychain |
| 2 | **Claude-Chat** | Streaming-Chat, Modellwähler, Gründlichkeit, Kosten pro Antwort, Kontext-Füllstand |
| 3 | **OpenAI** | Zweiter Anbieter, Umschalter im Wähler, Katalog ergänzt |
| 4 | **Maskottchen** | Geist mit allen Zuständen, an Chat-Status gekoppelt, Editor für Farbe/Gesicht |
| 5 | **Agenten-Fähigkeiten** | Rolle/Gedächtnis, Wissensdateien, Werkzeuge mit Freigabe-Karten |
| 6 | **Piko als Dirigent** | Weiterleiten an Agenten, Agenten anlegen, ✨ Auto-Modellwahl |
| 7 | **Automationen** | Zeitpläne, Menüleisten-Modus, Mitteilungen, Status bereit/läuft/pausiert |
| 8 | **Statistik & Budgets** | Dashboard, Monatslimits mit Warnung/Stopp |
| 9 | **Feinschliff** | Animations-Audit, Sprache rein/raus, Englisch |

Nach jeder Phase ist die App lauffähig und du kannst sie testen.
