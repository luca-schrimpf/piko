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

## Claude-Modelle
- Liste, Preise und Standards stehen in `src/shared/catalog.ts` (neueste Version jeder Reihe zuerst). Opus 5.6 und Sonnet 5.6 kosten so viel wie 5.5. Bestehende Agenten behalten ihr fest gewähltes Modell.
- Über das Abo brauchen die 5.6-Modelle Claude Code ab 2.1.354. Bei älteren Versionen nimmt Piko automatisch 5.5 (`claudeCodeModel`), zeigt das benutzte Modell an der Antwort und in den Einstellungen den Befehl zum Aktualisieren.
- Gründlichkeit „Standard“ heißt bei Sonnet 5.6 „mittel“ (bei 5.5 „hoch“).
- Bricht ein 5.6-Modell mitten im Werkzeug-Aufruf ab (`schema_enforcement_failed`), führt Piko nichts davon aus und meldet es.

## Qwen3-TTS und eigene Modelle
- **Weg:** Electron kann MLX nicht selbst. `desktop/native/qwen-tts` ist ein kleines Swift-Programm `piko-qwen` mit genau dem mlx-audio-swift der Swift-App (gleiche Version). Die App startet es bei Bedarf und spricht per JSON-Zeilen mit ihm (`src/main/voice/qwen.ts`). Kein Python, läuft offline. Python/mlx-audio (zu viele Abhängigkeiten) und ONNX (keine fertige Qwen3-Fassung) wurden verworfen.
- **Bauen:** `desktop/scripts/build-qwen-helper.sh` (Xcode nötig, erstes Mal einige Minuten). Legt `piko-qwen`, `mlx.metallib` und die `*.bundle` nach `resources/bin/darwin-arm64/` (nicht im Git). Vor `npm run dist:mac` ausführen, sonst fehlt Qwen im Release (Einstellungen zeigen dann einen Hinweis).
- **Modelle:** „Qwen3-TTS Stimmdesign“ (6 feste Stimmen + „Eigene Stimme“ nach Beschreibung) und „Qwen3-TTS 1.7B“ (7 Sprecher), je ≈ 3,1 GB, Dateiliste und Prüfsummen wie in Swift. Sie liegen in `Piko Desktop/Stimmen` (am 21.12.2026 aus dem Ordner der gelöschten Swift-App dorthin verschoben). Der Code sucht noch zusätzlich in `Application Support/Piko/Stimmen`, den Ordner gibt es aber nicht mehr.
- **Stimme beschreiben:** im Voice-Studio, Schlüssel `voiceStudioDescription.<Agent>` wie in Swift, mit den 8 Vorlagen. Sprecheraufnahmen geben ihren Sprechstil als Anweisung weiter, Regieanweisungen wie [lacht] spielt Qwen.
- **Eigenes Modell hinzufügen** (Einstellungen → Piko-Stimmen, nur Mac mit Apple-Chip): Ordner mit `config.json` + `.safetensors` (bleibt, wo er liegt) oder Hugging-Face-Link (Dateiliste über die HF-API, Download wie die anderen). Gespeichert unter `customVoiceModels` (nur Electron). Stimmen: Sprecher aus `talker_config.spk_id`, bei VoiceDesign „Eigene Stimme“, sonst „Standard“. Läuft alles, was mlx-audio-swift kennt.
- **Windows:** kein Qwen. Ein eigener Weg (z. B. ONNX oder GPU) wäre eine eigene Aufgabe.

## Video-Shorts
- **Kanal „Otto & Finch“ (Englisch, USA):** am 22.12.2026 im echten Piko angelegt, mit Folge 1 „We Sold the Daycare“ (54 s). Quellen und Anleitung: [Shorts/Otto-Finch](../Shorts/Otto-Finch/LIESMICH.md). Die Namen ersetzen Milo und Dexter.
- **3D-Probe Milo und Dexter:** [Kinderzimmer](../Shorts/Milo-Dexter/) mit Referenz, Blender-Datei, Python-Skript und stummer Vorschau. Separater Versuch mit Blender 5.3.1 und dem offiziellen MCP-Add-on, anschließend Cycles im Hintergrund. Noch kein Stil in der App. Das Skript erzeugt die Szene neu und überschreibt die gleichnamige Blend-Datei. Nur in einer frischen Blender-Instanz und einer Arbeitskopie ausführen.
Stand: Etappen 1 bis 3 aus [[Video-Shorts Bauplan]]. Videos gibt es für Comedy, Fakten und Geschichten; bei Lyrics steht ein Hinweis. Was noch offen ist: [[Offene Aufgaben]].
- **Fakten:** Vor den Einstiegen sucht ein Modell im Web (`main/shorts/research.ts`). Piko öffnet danach jede genannte Seite selbst und sucht die zitierte Stelle. Steht sie nicht dort, fällt die Quelle weg; lässt die Seite kein Programm hinein, steht „Bitte selbst nachlesen“ dabei. Das Skript darf nur sagen, was ein Beleg deckt (Regel F1), unter zwei Belegen geht es nicht weiter. Bei eigenem Skript sind fehlende Belege nur Warnungen. Quellen stehen im Skript, in `Quellen.md`, im Prüfbericht und in der Videobeschreibung.
- **Geschichten:** eigene Schreib- und Prüfregeln (Rätsel, sichtbare Hinweise, Wendung, Auflösung). „Fortsetzung schreiben“ beim fertigen Video oder „Fortsetzung von“ im Formular gibt Ort, Figuren und Text der alten Folge mit (`follows`).
- Regeln je Kanalart stehen in `main/shorts/script.ts` (`RULES`) und `check.ts` (`CRAFT`).
- `complete({ web: true })` erlaubt die Websuche. Über Claude Code gibt es dann nur Webwerkzeuge und keinen Dateizugriff, damit fremde Seiten nichts vom Rechner lesen lassen können.
- Code: `shared/api/shorts.ts` (Daten, Regeln, Kanäle), `main/shorts/` (`store` Dateien, `propose` Vorschläge und Ideen, `images` Bilder über Codex, `activity` laufende Arbeit), `views/shorts/`.
- Ein Profil ist ein Ordner mit `kind: 'shorts'` und dem Agenten „Regie“. Die Dateien `Profil.json` und `Ideen.json` sind die einzige Quelle.
- **Avatar & Banner:** Beim gewählten Bild führt „Im Finder zeigen“ (Windows: Explorer) zur Datei, zum Hochladen auf den Plattformen.
- **Hauptfigur:** bis zu sechs Referenzbilder, die Beschreibung ist freiwillig, Bilder gehen vor (`figureLook`). Sie liegen im Kanalordner unter `Figur/` (`main/shorts/figure.ts`; HEIC, WebP und GIF werden zu PNG) und gehen an Vorschläge, Avatar, Banner, Animator und Prüfer. Schon beim ersten Satz lassen sich Bilder anhängen.
- Ordner und Agenten der Profile erscheinen nicht in Listen: `db.agents.list` und `db.folders.list` liefern nur `teamAgents()`/`teamFolders()`. Wer alle braucht (Kosten), nimmt `shell.billedAgents`. Verlauf zeigt die Regie-Chats nicht.
- **Ablauf eines Videos** (`main/shorts/flow.ts`): Idee → drei Einstiege → Skript → Stimme → Video → Prüfung → Upload-Paket. Mit eigenem Skript entfallen die Einstiege, der Wortlaut bleibt. Freigaben je Profil oder Video: Skript und Stimme, oder nur das fertige Video.
- Dateien je Video in `Videos/<Datum-Kürzel>/`: `Video.json` (Stand) und `Szenenplan.json` (Inhalt) sind die Quelle, `Skript.md` entsteht daraus. Kanalweit: `Wissen/Gelernt.md` (gilt für jedes Video) und `Wissen/Verlauf.md` (gegen Wiederholungen).
- `script.ts` schreibt, `check.ts` prüft nach [[Monetarisierungsregeln]], `captions.ts` legt Ereignisse auf gemessene Wörter und brennt die Untertitel ein. Höchstens eine automatische Korrektur je Prüfung.
- `main/video/production.ts` enthält Aufnahme und Videobau und wird von Video-Shorts und den alten TikTok-Projekten benutzt. Änderungen dort immer mit beiden prüfen.
- **Stimme für Pip:** Jonas aus dem Qwen-Stimmdesign, nach Hörvergleich vom Nutzer gewählt (22.12.2026). VoxCPM2 war im Vergleich und wird nicht eingebaut.
- **Stimme im Video wechseln:** bei „Skript“ und „Stimme“ über „Ändern“ (`shorts.video.voice`, `flow.ts` `setVoice`). Gilt nur für dieses Video; ist schon aufgenommen, spricht Piko alle Szenen neu. Stimmen mit Vorlage brauchen vorher die bestätigte Hörprobe.
- Eine Stimme aufnehmen geht nacheinander über alle Kanäle, ein Video bauen nacheinander je Kanal.

## Neue TikTok-Videos

Über „Alle Videos“ → „Neues Video erstellen“ kann man eine Fortsetzung, eine eigene Idee oder „Neue Video-Idee von Piko“ wählen. Piko schlägt in diesem Fall drei Themen vor. „Drei andere Ideen“ berücksichtigt die bisherigen Videos und die zuletzt angezeigten Vorschläge. Die Skripterstellung startet nach Auswahl und Bestätigung einer Idee.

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

## Three.js (3D mit Three.js)
- „Render-Art“ hat drei Möglichkeiten: Animation, Blender, Three.js. Zu finden im Stil-Schritt (TikTok), im Kanal-Profil und beim einzelnen Short unter „Für dieses Video anpassen“. Feld `renderer: 'three'`.
- Baukasten: `desktop/resources/three-kit/` (`render.mjs`, `piko3d.js`, `figuren.js`, Anleitung `LIESMICH.md`), three.js 0.188 liegt bei. `main/video/three.ts` kopiert ihn als `Skills/three-kit` ins Projekt und liefert die Regeln für den Animator. Gerendert wird unsichtbar mit Chrome oder Edge.
- Figuren, die in mehreren Folgen vorkommen, liegen im Kanalordner unter `3D-Figuren/`.
- Geprüft: Folge 1 von „Otto & Finch“ (1.627 Bilder in etwa 4 Minuten), Kopieren des Baukastens und Auftrag an den Animator. Offen: ein kompletter Animator-Lauf.

## ElevenLabs-Stimmen in Videos
- Die Stimmenwahl hat zwei Tabs: „Lokal“ und „ElevenLabs“ (`views/voice/ElevenVoices.tsx`, `main/voice/eleven.ts`). Zugang über API-Key oder die ElevenLabs-Verbindung in Claude Code. Gespeichert als `elevenlabs:<id>/<Name>`.
- Jede bezahlte Aufnahme bleibt in `Arbeitsdateien/ElevenLabs/`. Neu gesprochen wird nur, was sich geändert hat, und vor dem Start prüft Piko das Guthaben. Geprüft: eine Szene neu gesprochen, 16 Credits, die anderen 14 Dateien unverändert.
- **Stimme nach Beschreibung:** im ElevenLabs-Tab „Neue Stimme nach Beschreibung“ (`eleven.ts` `designEleven`/`saveEleven`): drei Vorschläge, einer wird im ElevenLabs-Konto gespeichert. Kostet Credits.
- **PS1-Look in Three.js:** `resources/three-kit/ps1.js` (kantige Gliederpuppen, Foto-Gesicht mit eigenem Unterkiefer, grobe Texturen, `retro(stage)`). Anleitung in der LIESMICH des Baukastens.
- **Film-Untertitel:** im Kanal-Profil unter „Sprache & Länge“ (`captionLook: 'serif'`), Georgia, Farbe je Figur (`Figure.caption`: weiß, hellgelb, oben). `Szenenplan.json` kennt je Szene `caption`, wenn der Untertitel anders geschrieben sein soll als gesprochen.
- **Kanal „Bankgeheimnis“** (Deutsch, Stil „PS1 Stil“): Erwin, Dieter, Inge mit entworfenen Stimmen; Folge 1 „Die Bank muss rum“ aus [Shorts/Ene-rochen](../Shorts/Ene-rochen/Skript.md). Die Gesichter sind eigene, mit Codex erzeugte Bilder.
- **Skript importieren:** „Neues Video“ → „Ich habe eins“ → „Skript-Datei öffnen“ oder Text einfügen und „Text einordnen lassen“. Haiku 5.5 über das Abo sortiert Gesprochenes, Haltung, Bild, Bewegung, Schrift und Ton (`shorts/scriptImport.ts`). Der gesprochene Wortlaut wird mit der Vorlage abgeglichen. Piko fragt nach dem Umbenennen, wenn Kanal- und Skriptfiguren verschieden heißen, und bei Unklarem.
- **Mehrere Sprecher:** Sprechen mehrere Personen, wählt der Nutzer jedem eine Stimme. Beim Wechsel einer Stimme werden nur deren Szenen neu aufgenommen. Die Zuordnung bleibt pro Sprache in `Wissen/Stimmen.json` des Kanals und wird beim nächsten Video eingetragen, wenn die Figur gleich heißt.
- **Warten sichtbar machen:** `Working` (Ring mit Text) und `Spinner` aus `components/ui.tsx` nehmen, nicht nur den Knopf sperren.
- **KI-Modelle je Aufgabe:** „Einstellungen“ oben rechts in Video-Shorts (`Models.tsx`, im Kanal als Symbol). Gespeichert in der Einstellung `shorts.models`, gilt für alle Kanäle. Im Code immer `taskModel('<aufgabe>')` aus `main/shorts/models.ts` nehmen, nie ein Modell fest eintragen. Ist die Wahl nicht verbunden, nimmt Piko das automatische Modell und sagt es im Fenster. Codex gibt es nur bei „Video bauen“ und „Regie“.
- **Live-Vorschau beim Bauen:** `Preview.tsx` fragt alle zwei Sekunden `shorts.video.preview`. `render.mjs` legt dafür in `Arbeitsdateien/ThreeJS/Vorschau/` kleine Bilder (Name: Millisekunde im Film) und `stand.json` ab. Bei Blender und HyperFrames zeigt `main/shorts/preview.ts` die neuesten Bilder aus `Arbeitsdateien/` und liest das Render-Log, die Restzeit gibt es nur bei Three.js.
- **Figuren im Profil:** `figures` in `Profil.json` (bis zu 8, die erste ist die Hauptfigur), jede mit Bildern, Aussehen, Wesen und eigener Stimme. Alte Profile mit einem `figure` werden beim Lesen übernommen. Die Stimmen gehen vor `Wissen/Stimmen.json`; die Erzählstimme spricht den Rest.
- **Eigene Bildstile:** `main/shorts/styles.ts`, für alle Kanäle in `userData/Stile/<id>/` (Stil.json, Vorschau, Referenzbilder). Auswahl in `Styles.tsx` mit „Vorlagen“ und „Eigene“. Export und Import als eine Datei `.pikostil` (JSON mit Bildern, kein Code). „Aus einem Video“ lädt Link oder Datei, nimmt 14 Standbilder und lässt Sonnet 5.6 über das Abo die Stilbeschreibung schreiben. Beim Bauen kopiert `placeStyle` die Bilder nach `Stil-Referenzen/<id>/`. 3D-Module eines Kanals (`3D-Figuren/`) gehen beim Export nicht mit.
- **Stil „Spielzeug-Kita“:** der Look von Otto & Finch, als Datei in [Shorts/Otto-Finch](../Shorts/Otto-Finch/Spielzeug-Kita.pikostil).
- Bei eigenem Skript vergleicht eine zweite KI den Szenenplan mit den Bild- und Tonvorgaben. Abweichungen stehen über dem Skript.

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
- Bankgeheimnis, Folge 1 „Die Bank muss rum“ (22.12.2026): gebaut (62,6 s), wartet in Piko auf die Abnahme durch den Nutzer. Offen: Weißhaar-Block an Erwins Hinterkopf in der Rückansicht, bei 58 s verdeckt seine Hand Dieter, Ton mit -20 LUFS eher leise.
