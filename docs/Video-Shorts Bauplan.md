---
tags: [piko, shorts, plan]
---
# Video-Shorts Bauplan

**Stand 21.12.2026 · mit dem Nutzer abgestimmt, noch nicht gebaut**

Zurück: [[Piko]] · Videoqualität und Pip-Pilot: [[Neubearbeitung der Video-Shorts]] · [[Monetarisierungsregeln]] · [[Architektur]]

## Entscheidungen des Nutzers

| Thema | Entscheidung |
|---|---|
| Einstieg | Eigener Punkt „Video-Shorts“ in der linken Leiste, mehrere Profile |
| Plattform | Ein Profil = eine Marke, TikTok, YouTube oder beides; pro Video änderbar |
| Altes Pip-Projekt | Bleibt unangetastet und in der Chat-Liste nutzbar. Pip wird neu angelegt. |
| Agenten | Nur im neuen Bereich sichtbar, im Profil „Mit Regie sprechen“ |
| Kanal-Typen | Comedy mit Figur, Fakten & Wissen, Geschichten & Mystery, Musik & Lyrics |
| Einrichtung | Ein Satz (oder leer), dann drei komplette Profilvorschläge; Bilder erst nach der Auswahl |
| Bilder | ChatGPT-Abo über Codex |
| Dashboard | Wie eine Kanalseite: Banner, Avatar, Videoraster; Reiter Videos, Ideen, Profil |
| Ideen | Vorrat pro Profil: behalten, verwerfen, starten. Neue nur auf Knopfdruck. |
| Freigaben | Pro Profil einstellbar. Start: Skript und Stimme freigeben; später „nur fertiges Video“. |
| Prüfung | Eigener Prüfer mit höchstens einer automatischen Korrektur |
| Upload | Macht der Nutzer. Piko liefert Titel, Beschreibung, Hashtags und merkt sich Link und Status. |
| Lyrics | Text einfügen, Song nur zum Messen. Export ohne Song, Musik kommt in der Plattform dazu. |
| Alter Weg | „Neues TikTok-Projekt“ entfällt im Plus-Menü, sobald der neue Bereich funktioniert |

## Aufbau der Ansichten

**Video-Shorts, noch leer:** ein Eingabefeld „Worum soll es auf dem Kanal gehen?“, Plattform-Auswahl und „Profile vorschlagen“. Daneben „Selbst ausfüllen“.

**Einrichtung:**
1. Satz, Plattformen, Sprache, Ziel „Einnahmen“ oder „Nur zum Spaß“.
2. Drei Vorschläge nebeneinander: Name, Kanal-Typ, Thema, Figur, Humor/Ton, Stil und drei Beispielideen. Einer wird gewählt und bearbeitet.
3. Avatar (drei Entwürfe), bei YouTube auch Banner. Neu erzeugen oder eigenes Bild wählen.
4. Stimme mit Hörprobe (bei Lyrics entfällt der Schritt). Alles Weitere bekommt Startwerte und steht unter „Profil“.

**Profilseite:** Banner und Avatar oben, darunter Name, Plattformen und „Neues Video“. Ohne YouTube-Banner bleibt der Kopf niedrig. Wartet ein Video auf den Nutzer, steht es als erste Kachel im Raster mit genau einer Aktion, z. B. „Skript prüfen“. Den Platz für Analytics nicht mit leeren Zahlen füllen.

**Neues Video:** Idee aus dem Vorrat oder eigene Idee → Einstieg aus drei Entwürfen → Skript → Stimme → Video → Upload-Paket. Sprache, Stil, Stimme und Figuren kommen aus dem Profil. Abweichungen nur für dieses Video unter „Anpassen“.

**Gestaltung (unslop):**
- *Produkt:* Werkstatt für eigene Kurzvideo-Kanäle, für eine Person.
- *Charakter:* ruhig, aufmerksam, ein wenig verspielt.
- *Welt:* Schnitttisch am Abend, passend zum bestehenden Piko.
- *Moment:* Banner, Avatar und Videobilder tragen die Farbe, alles andere bleibt Graphit.
- *Erkennungszeichen:* Pikos Orb zeigt als einziges Zeichen, dass gerade gearbeitet wird.

Vorhandene Werte aus `theme.css` und Bausteine aus `components/ui.tsx` nutzen. Der unslop-Skill ist seit 21.12.2026 als Claude-Code-Plugin installiert (ab der nächsten Sitzung `/unslop`).

## Profil-Wissen

Jeder Agent bekommt dieselbe Grundlage. Jede Rolle liest zusätzlich nur, was sie braucht.

- **Profil:** Marke, Kanal-Typ, Zielgruppe, Ton und Humor, Figuren, typische Denkfehler, Orte, Requisiten, Stil, Stimme, Länge, Ziel.
- **Gelernt:** bestätigtes Feedback. Einmalige Änderungswünsche getrennt halten, damit sie nicht zur Regel werden.
- **Verlauf:** pro Video ein Satz mit Schauplatz, Konflikt, Ende und Figuren. Grundlage gegen Wiederholungen.
- **Verworfen:** abgelehnte Ideen.

## Kanal-Typen

| Typ | Aufbau | Besonderheit |
|---|---|---|
| Comedy mit Figur | Auslöser → falscher Schluss → Steigerung → scheinbare Rettung → Konsequenz | Regeln aus [[Neubearbeitung der Video-Shorts]] |
| Fakten & Wissen | Behauptung → zwei bis drei belegte Fakten → Aha | Quellen Pflicht. Kein KI-„Experte“ für Gesundheit, Finanzen, Recht, Politik. |
| Geschichten & Mystery | Rätsel → Hinweise → Wendung → Auflösung | Eigene Geschichten, keine nacherzählten Reddit-Posts. Fortsetzungen möglich. |
| Musik & Lyrics | Liedzeilen im Takt mit eigener Bildgeschichte | Kein Sprecher und keine Stimmfreigabe, dafür Taktfreigabe |

**Lyrics im Detail:** Der Song bleibt auf dem Computer. Piko schätzt die Zeilenzeiten, in einer kleinen Zeitleiste lassen sie sich mit Ton nachschieben. Gesang ist schwerer zu erkennen als Sprache, die Handkorrektur gehört deshalb fest dazu. Der Export ist stumm und nennt die Startstelle im Song. Das automatische Suchen von Liedtexten ist zurückgestellt.

## Monetarisierung

Vollständige Regeln: [[Monetarisierungsregeln]]. Beim Ziel „Einnahmen“ gelten alle, bei „Nur zum Spaß“ entfallen reine Vergütungsregeln (z. B. Mindestlänge). Rechte, Kennzeichnung und Schutzregeln gelten immer.

| Zeitpunkt | Was geprüft wird |
|---|---|
| Idee | Ähnlichkeit zu den letzten 10 Videos, eigene Geschichte, fremde Marken. Der Nutzer ergänzt seinen eigenen Dreh. |
| Skript | Handlungsbogen, Länge, sensible Themen, Unterschied zum letzten Video |
| Vor dem Rendern | Rechte an Stimme, Musik, Stil und Material |
| Fertiges Video | Bild- und Tonprüfung, Titel passt zum Inhalt |
| Upload-Paket | KI-Label je Plattform, „Für Kinder“, Hinweis „Animiert mit KI-Unterstützung“, Werbung |

Blocker halten an und nennen eine Lösung. Warnungen bestätigt der Nutzer, auch bei „nur fertiges Video“. Messbares (Länge, Lizenzfelder, Archiv) prüft der Code, Inhaltliches ein Modell. Unsicher zählt als Warnung. Der Bericht erscheint als kurze Liste und liegt als Datei beim Video.

**Folgen für unsere Entscheidungen:**
- **Länge:** Für TikTok-Einnahmen Standard 61–75 s. Auch die drei starken Toni-Clips lagen bei 61–63 s. Der Pip-Pilot mit 30–35 s bleibt reine Qualitätsprobe und bringt keine Rewards.
- **Lyrics:** Startet als „Nur zum Spaß“. TikTok schließt reine Text-Einblendungen und mehr als eine Minute geschützte Musik von Rewards aus, YouTube Lauftext ohne Erzählung. Fremde Songtexte brauchen zusätzlich Rechte. Die Musikauswahl in der App klärt nur die Musik, nicht unbedingt den gezeigten Text.
- **Nur Shorts auf YouTube:** Die Hürde steigt ab Februar 2027 stark. Längere Videos als spätere Erweiterung vormerken.
- **Stile:** „Klötzchenwelt“ (Roblox), „Voxel-Bau“ und „Klötzchen-Stadt“ (Minecraft), „Lebenssimulation“ (Sims) und „Konsolenspiel 2000er“ sind zu nah an fremden Spielwelten. Bei „Einnahmen“ sperren, bis das geklärt ist.
- **Stimmen:** Lizenzangaben stehen in `main/voice/library.ts`. Eigene Modelle haben „bitte selbst prüfen“ und ergeben eine Warnung. Pocket verlangt die Nennung von Kyutai.
- **Archiv:** Skript, Szenenplan, Stimme, Render-Protokoll und Lizenzen bleiben erhalten. Bei einem veröffentlichten Video wird „Löschen“ zu „Ausblenden“ (`deletePart` legt heute den ganzen Ordner in den Papierkorb).
- **Tempo:** Keine Massen-Erstellung aus einer Vorlage anbieten.

## Technik

- **Eigener Bereich:** `shared/api/shorts.ts`, `main/shorts/`, `views/shorts/`; `Section` in `App.tsx` und `Rail.tsx` um `shorts` ergänzen.
- **Daten:** Ordnerart `shorts` in der Datenbank, Dateien im gemeinsamen Ordner des Profils: `Profil.json`, `Ideen.json`, `Wissen/`, `Marke/` (Avatar, Banner), `Figuren/`, `Videos/<Kennung>/Video.json`. Jedes Video hat eine feste Kennung statt „immer der letzte Part“. Versionsnummer und sichere Standardwerte von Anfang an.
- **Chat-Liste:** Agenten in `shorts`-Ordnern ausblenden. Schnellfenster, Statistik, Automationen und iPhone-Eingang ebenfalls prüfen.
- **Wiederverwenden:** Stimmen, Hörproben, `align.ts`, `subtitles.ts`, `ffmpeg.ts`, `hyperframes.ts`, `blender.ts`, `stock.ts`, Stil-Auswahl, Modellauswahl, Bildanalyse aus `watch.ts` für den Prüfer.
- **Herauslösen:** `pipeline.ts` hängt an `TikTokProject` und dem letzten Part. Gemeinsame Schritte (Aufnahme, Bau, Untertitel, Musik, Export) so umbauen, dass alter und neuer Bereich sie nutzen. Keine Kopie der Datei.
- **Szenenplan:** `Szenenplan.json` als einzige Quelle für Szene, Sprecher, Text, Regie, Bewegung, Einblendung und Tonereignisse. Das lesbare Skript wird daraus erzeugt.
- **Laufende Arbeit:** Ein Bau pro Profil gleichzeitig, weitere warten. Nach einem Neustart weitermachen können.
- **Bilder:** Am 21.12.2026 getestet: `codex exec` mit Bildwerkzeug, ChatGPT-Anmeldung, ohne API-Schlüssel. Ergebnis 1254 × 1254 PNG in etwa 45 s. Codex legt Bilder zuerst unter `~/.codex/generated_images` ab. Größe und Dateityp danach selbst prüfen. Querformat und Avatar als Vorlage fürs Banner klappen ebenfalls (22.12.2026): drei Avatare oder zwei Banner in ein bis drei Minuten. Noch offen: Verbrauch im Abo. Fehlt das ChatGPT-Abo, eigenes Bild anbieten.
- **Banner:** 2560 × 1440, höchstens 6 MB. Quellen nennen verschiedene sichere Bereiche, deshalb Wichtiges in die mittleren 1235 × 338 Pixel. Banner entstehen ohne Schrift; YouTube zeigt den Namen darunter. Soll Schrift hinein, setzt Piko sie selbst.

## Etappen

1. **Bereich und Profile (fertig, 22.12.2026):** Menü, Profil anlegen, drei Vorschläge, Avatar, Banner, Profilseite, Ideen-Vorrat. *Fertig, wenn* ein Testprofil von einem Satz bis zur Profilseite entsteht, einen Neustart übersteht und die Chat-Liste sauber bleibt.
2. **Videoablauf und Comedy (Ablauf gebaut am 22.12.2026, Abnahme mit echter Animation offen):** gemeinsame Schritte herauslösen, Szenenplan, drei Einstiege, Prüfer, Monetarisierungs-Check, Upload-Paket. *Fertig, wenn* „Pip und der Punkt“ die Abnahme in [[Neubearbeitung der Video-Shorts]] besteht und ein altes Projekt weiter läuft. Danach eine Folge mit 61–75 s.
3. **Fakten und Geschichten (gebaut am 22.12.2026, echte Videos offen).** „Neues TikTok-Projekt“ ist aus dem Plus-Menü raus, dort steht jetzt „Neuer Video-Kanal“. Alte Projekte laufen weiter.
4. **Musik & Lyrics** mit Taktansicht.
5. **Analytics:** YouTube und TikTok über offizielle Anmeldung. TikTok verlangt eine Freigabe der App. Vorher prüfen, welche Werte es für eigene Shorts gibt. Upload-Links aus Etappe 2 sind die Grundlage.

Tests immer mit eigenem `HOME` **und** `PIKO_TEST_DATA` (nur beides zusammen trennt auch die Projektdateien), nie in `~/Piko` (siehe [[Entwicklung]]).
