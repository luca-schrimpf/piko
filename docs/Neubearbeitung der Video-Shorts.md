---
tags: [piko, tiktok, shorts, übergabe]
---
# Neubearbeitung der Video-Shorts

**Übergabe für den Piko-Neuaufbau · 21.12.2026 · Planung, noch nicht eingebaut**

Gesamtplan: [[Video-Shorts Bauplan]] · Zurück zu [[Piko]] · [[Offene Aufgaben]] · [[Architektur]] · [[Regeln und Lehren]]

## Auftrag an die nächste KI

Baue die folgenden Verbesserungen beim Neuaufbau in den gesamten Weg von der Idee bis zum fertigen Short ein. Nutze „Pip denkt zu viel“ als erste Probe. Ziel ist eine Folge, bei der man Pips Problem sofort sieht, seine Gedanken hörbar schneller werden und seine Überreaktion am Ende eine eigene Konsequenz hat. Prüfe das Ergebnis am fertigen Video mit Ton.

**Zuerst eine vollständige Folge im bestehenden 2D-Stil.** Der Nutzer hat noch keinen Stilwechsel beschlossen. Die Vorschläge zu Dauer, Pausen, Farben und Kameraführung sind Startwerte für Versuche. Erhalte eigene Skripte, bestätigte Stimmen, bestehende Projekte und andere Formate wie Wissensvideos. Comedy-Regeln nur bei passendem Projekt anwenden.

Lies vor der Umsetzung die Projektanweisungen und die dort genannten Notizen. Electron in `desktop/`, Mac zuerst, Windows mitdenken. Codex über das ChatGPT-Abo, keine kostenpflichtigen Dienste voraussetzen. Tests mit isolierten Daten durchführen. Keine echten Projekte in `~/Piko` überschreiben, keinen iCloud-Auftrag auslösen, nichts ungefragt veröffentlichen, committen oder pushen.

## Was die Analyse gezeigt hat

Beim Abruf waren 39 Beiträge von Toni und ein öffentlicher Beitrag von Pip sichtbar. Die drei reichweitenstärksten Toni-Clips und das Pip-Video wurden mit Bild und Ton untersucht. Aufrufe sind Momentaufnahmen. Ohne Zuschauerbindung, Veröffentlichungsalter im Vergleich und weitere Pip-Folgen lässt sich kein Grund für den Reichweitenunterschied beweisen.

| Referenz | Beobachtung | Für Piko übernehmen |
|---|---|---|
| [Pip · Mama schreibt „Okay.“](https://www.tiktok.com/@pipdenktzuviel/video/7721813261372525826) · 21,1 s | Die ersten rund neun Sekunden erklären Punkt und Emojis. Tisch und Haltung bleiben lange ähnlich. Der riesige Kuchen und die verspäteten Emojis tragen den Witz. | Pips Überreaktion sofort zeigen. Das Publikum soll seine Gedanken schon vor dem nächsten Satz im Bild erkennen. |
| [Übernachtung mit Memo](https://www.tiktok.com/@babytoni01/video/7719858997263633703) · 616.800 Aufrufe | Ein Teddy wird früh eingeführt. Nach dem Aufräumen scheint alles gut. Der Teddy wird wieder gebraucht. | Einen Gegenstand früh zeigen, später durch ihn die Wendung auslösen. |
| [Das Jugendamt kommt](https://www.tiktok.com/@babytoni01/video/7720604961586810145) · 487.200 | In vier Sekunden sieht man Handlung, Uhr, Besuch und Beginn der Rückblende. Die Rassel wird nach der vermeintlichen Entwarnung wichtig. | Zeitdruck sichtbar machen. Mit Detail, Gesicht und Ortswechsel erzählen. |
| [Bei Memo zu Hause](https://www.tiktok.com/@babytoni01/video/7721336920596434209) · 460.300 | Das Spielzeugauto verbindet Anfang und Eskalation. Seine Sirene verändert die Handlung. | Geräusche können eine Entscheidung oder Reaktion auslösen. |

Alle drei Toni-Folgen dauern rund 61–63 Sekunden. Sie beginnen mitten im Geschehen, wechseln zwischen kurzen Erzählsätzen und Dialogen und drehen die Lage nach etwa 37–42 Sekunden mit „Zu früh gefreut“ erneut. Übertragbar ist die scheinbare Rettung mit anschließender Wendung. Wortlaut, Figuren, Tabuthemen und feste Sekundenangaben gehören zur Referenz. Pip bekommt eigene Lösungen.

Bei Pip waren in der Tonmischung nach dem ersten Satz rund 0,8 Sekunden, nach der Emoji-Erklärung rund eine Sekunde und vor dem Schlusssatz rund 2,4 Sekunden leise. Gemessen bei −23 dB mit mindestens 0,25 Sekunden Länge. Das sind keine isolierten Sprachpausen. Die letzte Lücke hat eine Funktion, weil man die Emojis lesen kann. Prüfen, wie viel Zeit dafür nötig ist und was Pip dabei tut.

## Was Pip ausmacht

- Heller runder Kopf, kleine Haare, orangefarbener Schal, einfache ausdrucksstarke Mimik. Warme Räume, Regen, gedämpftes Licht und handgezeichneter Eindruck.
- Liebenswert, unsicher, selbstironisch. Pip behandelt winzige soziale Signale mit der Ernsthaftigkeit einer Katastrophe. Der Witz ergibt sich aus seinen Folgerungen.
- Wiederkehrendes Muster für Ideen: harmlose Nachricht → falscher Schluss → absurde Beweise → voreilige Entscheidung → Entwarnung → echte Folge der Entscheidung.
- Neue Folgen variieren Auslöser, Ort und Konsequenz. Beispiele sind eine gelesene Nachricht ohne Antwort, ein „Wir müssen reden“ vom Chef oder eine peinliche Erinnerung beim Einschlafen. Wiederkehrende Dinge wie der Delfin nur einsetzen, wenn sie die Geschichte tragen.

## Priorität 1 · Erste Folge komplett umsetzen

### Regie, Ideen und Autor

- [ ] Beim Einrichten pro Serie Humor, Figuren, typische Denkfehler, Bildstil, Stimme und wiederkehrende Motive festhalten. Der Regie, dem Autor und dem Animator dieselben Angaben mitgeben. Frühere Folgen und bestätigtes Feedback berücksichtigen.
- [ ] Pro Idee intern drei unterschiedliche Einstiege entwerfen. Jeweils erstes Bild, ersten gesprochenen Satz und offene Frage nennen. Den verständlichsten Einstieg wählen. Testen, ob schon das erste Bild ohne Ton neugierig macht.
- [ ] Bei Pip in den ersten zwei Sekunden eine ungewöhnliche Handlung zeigen und bis etwa Sekunde vier ihren Auslöser verständlich machen. Erklärungen kürzen, wenn das Bild die Information bereits trägt.
- [ ] Jede Szene verändert die Lage, steigert Pips falsche Schlussfolgerung oder liefert eine Pointe. Einen Gegenstand für den Schluss vorbereiten. Die scheinbare Rettung lässt noch eine Konsequenz offen. Schluss direkt nach der letzten lesbaren Reaktion.
- [ ] Gegenwart, Ich-Perspektive und konkrete Verben. Kurze Satzfragmente mit einem schnellen Gedankenstrom abwechseln. Das absurde Detail als trockenen Nachsatz setzen. Beim Verlängern eine Handlung ergänzen, beim Kürzen zuerst doppelte Erklärungen entfernen.
- [ ] Bei gelieferten Sprechfassungen Wortlaut und Zeitvorgaben bewahren. Verbesserungen separat vorschlagen. Regeln auch bei „Mit KI schärfen“, neuen Vorschlägen, Überarbeitungen und Längenkorrekturen anwenden.

### Stimme und Timing

- [ ] Für jede Zeile Sprecher, Haltung, betontes Wort, Tempo und Pause festlegen. Grundstimme freundlich und leicht unsicher. Bei Panik beschleunigen, bei Verdacht leiser werden, vor der absurden Erkenntnis kurz bremsen, Pointe ernst sprechen.
- [ ] Probeweise 0,1–0,2 s zwischen schnellen Gedanken, 0,2–0,4 s vor einem wichtigen Detail, 0,4–0,8 s für eine sichtbare Reaktion. Natürliche Stille der Aufnahme mitrechnen. Längere Pausen gezielt anhören und bei Bedarf kürzen.
- [ ] Beispiel für die Sprechprobe: „[leise] Okay. [Pause 0,2 s] Mit Punkt. [schnell] Kein Herz, keine Blumen, kein Delfin. [Pause 0,3 s] Wo ist der Delfin?“ Die Regie darf weder mitgesprochen noch untertitelt werden.
- [ ] Die bestätigte Hörprobe wiederverwenden. Bei Qwen den Stimmdesign-Text fest lassen. Vorhandene Tempo- und Lautstärkeanpassung nutzen. Pro Stimmenanbieter kenntlich machen, welche Anweisungen tatsächlich wirken. Keine Unterstützung für frei steuerbare Tonhöhe voraussetzen.
- [ ] Atmen, nervöses Lachen, Schlucken oder Seufzen als getrennte Tonereignisse planen. Nur passendes verfügbares Material nutzen. Fehlt es, eine sichtbare Reaktion oder bewusst gesetzte Pause verwenden. Keine Rauschgeräusche als Ersatz.

### Animation, Kamera, Ton und Untertitel

- [ ] Pro Szene festhalten, was sich beim Einstieg, am Schlüsselwort und am Ende bewegt. Blick, Augenbrauen, Hände, Körperhaltung und Schal konkret beschreiben. Zwischen Raum, Gesicht, Gegenstand und Gedankenbild wechseln. Ein Kamerazoom allein zeigt noch keine Reaktion.
- [ ] Wiederverwendbare Posen für Blinzeln, nervöses Umschauen, Erstarren, hektisches Packen, Zusammensacken und Erleichterung erstellen. Figuren und Größenverhältnisse über Schnitte hinweg prüfen.
- [ ] Geräusche mit Ursache und Zeitpunkt planen. Vibration löst Blick aus, Bassakzent markiert den Punkt, Rückspulgeräusch eröffnet die Erinnerung, Türsignal trägt den Schluss. Musik bei Bedarf kurz absenken oder aussetzen. Sprache muss auf dem Handylautsprecher verständlich bleiben.
- [ ] Untertitel am gesprochenen Wort ausrichten. Für Pip zunächst zwei bis fünf Wörter pro Gruppe, gut lesbare helle Schrift, dunkle Kontur und orange Betonung testen. Gesicht, Nachricht und wichtige Gegenstände frei halten. Doppelte Untertitel vermeiden.
- [ ] Erst aufnehmen, dann Bewegungen, Geräusche und Untertitel an die echten Zeiten anpassen. Bei neuer Aufnahme abhängige Zeiten neu bilden. Bei reinem Bildfeedback die freigegebene Stimme beibehalten.

## Pilotfolge „Pip und der Punkt“

Eigenständiger Vorschlag für eine neue Fassung. Das veröffentlichte Original bleibt erhalten. Ziel für die erste Probe sind etwa 30–35 Sekunden. Die Zeiten sind ein Entwurf.

| Zeit | Sprechtext | Bild und Ton |
|---|---|---|
| 0–2 s | Ich bin auf dem Weg nach Österreich. | Pip zerrt einen riesigen Koffer über den Bahnsteig. Rollen rattern. |
| 2–5 s | Mama hat „Okay“ geschrieben. Mit Punkt. | Rückblende zum Handy. Nahaufnahme des Punkts. Musik stoppt kurz. |
| 5–9 s | Kein Herz. Keine Blumen. Nicht mal der Delfin. | Symbole verschwinden. Pip beugt sich immer näher ans Display. |
| 9–12 s | Mama schickt immer einen Delfin. Was hab ich gemacht? | Alte Nachrichten sausen vorbei. Pip hält bei Weihnachten an. |
| 12–16 s | War’s Weihnachten? Hab ich zu wenig Kuchen gegessen? | Tisch, Baum, Teller. Die Kamera fährt zurück. |
| 16–20 s | Ich hatte sieben Stück. Sie hat acht gebacken. | Sieben leere Teller. Ein letztes Stück im Licht. Pips Blick kippt. |
| 20–23 s | Oh Gott. | Zurück am Bahnhof. Pip wuchtet den Koffer in den Zug und steigt ein. |
| 23–27 s | Sieben Blumen. Ein Delfin. | Handy vibriert. Exakt sieben Blumen und ein Delfin erscheinen. Schultern sinken. |
| 27–30 s | Die waren noch unterwegs. Ich steig wieder aus. | Er dreht sich um. Türsignal, Türen schließen direkt vor seiner Nase. |
| 30–34 s | Nächster Halt, Salzburg. | Durchsage. Pip starrt in die Kamera. Der Koffer rollt davon. Schnitt. |

Falls es noch keine zweite Stimme gibt, die Durchsage durch eine gut lesbare Zuganzeige ersetzen. Vor einer größeren Stilentscheidung dieselben ersten fünf Sekunden optional in 2D, 2,5D und Blender vergleichen. Dabei Ton und Handlung identisch halten.

## Anschluss an den bisherigen Code

Die Pfade beziehen sich auf den Stand vor dem Neuaufbau, relativ zu `desktop/src/`. Bei neuer Architektur die Funktionen übernehmen und vorhandene Lösungen prüfen.

| Bereich | Bisheriger Einstieg | Beim Umbau beachten |
|---|---|---|
| Projekt und Regie | `shared/api/video.ts`, `main/video/tiktok.ts` | Figuren, Referenzen, Stimme und Stil existieren. Neue Felder mit sicheren Standardwerten laden. Alte Projekte weiter öffnen können. |
| Ideen und Skript | `main/video/refine.ts`, `main/video/pipeline.ts` | Hook, drei Einstiege, Reaktionen und Pausen sind teils vorgegeben. Gemeinsame Serienregeln für alle Bearbeitungswege nutzen. Faktenvorgaben bei Comedy durch Handlungsschritte ersetzen. |
| Sprache | `main/voice/script.ts`, `main/voice/audio.ts`, `main/voice/local.ts`, `main/video/voiceover.ts` | Pausen und Tempo existieren. Prüfen, welche Regeln beim tatsächlichen TikTok-Aufnahmeweg ankommen. |
| Zeiten und Export | `main/video/align.ts`, `subtitles.ts`, `ffmpeg.ts`, `pipeline.ts` im selben Ordner | Wortzeiten, Untertitel, separate Geräusche.wav und Exportprüfung weiterverwenden. Keine zweite unabhängige Zeitleiste aufbauen. |
| Bild | `main/video/hyperframes.ts`, `main/video/blender.ts` | Bestehende Renderer erhalten. Die Serienregie muss unabhängig vom gewählten Stil funktionieren. |

**Gemeinsamer Szenenplan:** Pro Szene eine feste Kennung, Zweck, Sprecher, Text, Regie, Bild, Bewegung, Einblendung und Tonereignisse mitführen. Beispiel für ein Ereignis beim Wort „Punkt“ ist ein Blick aufs Handy mit gleichzeitigem Musikstopp. Nach Aufnahme den Wortbeginn aus den gemessenen Zeiten einsetzen. Fehlen Wortzeiten, die Szene als Bezug verwenden und die Stelle zur Kontrolle markieren. Den bisherigen lesbaren Skriptablauf und die Freigabe erhalten.

## Abnahme vor dem Ausbau

- [ ] Pilot in einem isolierten Testprojekt vom Vorschlag bis zur MP4 durchlaufen lassen. Mit eigenem Skript wiederholen. Keine Änderungen an echten Projekten.
- [ ] Erste vier Sekunden stumm ansehen. Sind Koffer, Bahnhof und Nachricht verständlich? Danach nur Ton hören. Ist der Wechsel von Sorge über Panik zu trockener Erleichterung hörbar?
- [ ] Am Handy prüfen, ob der Punkt, sieben Blumen, ein Delfin und die Zuganzeige erkennbar sind. Kontrollieren, dass Pip vor dem Türschluss tatsächlich im Zug steht.
- [ ] Fertigen Export vollständig anhören und ansehen. Keine abgeschnittenen Wörter, doppelten Pausen, verdeckten Gesichter oder hörbar versetzten Effekte. Bei der Pointe genug Zeit für die Reaktion lassen.
- [ ] Einen Satz neu aufnehmen und prüfen, ob spätere Ereignisse weiter stimmen. Danach nur das Bild verändern und die unveränderte Aufnahme prüfen. Nach Neustart dieselbe Stimme verwenden.
- [ ] Ein altes Projekt und ein Wissensvideo als Gegenprobe öffnen. In `desktop/` Typecheck und Build ausführen. Echte Sicht- und Hörprüfung getrennt von technischen Tests dokumentieren.

## Priorität 2 · Nach der ersten Probe

1. Pro Figur eine bestätigte Stimme speichern. Bei fehlender Zuordnung die Projektstimme verwenden. Dialoge und erneute Aufnahmen einzelner Zeilen testen.
2. Figuren, Räume, Requisiten und wiederkehrende Witze pro Serie verwalten. Festhalten, welche Pointen zuletzt verwendet wurden. Bestätigtes Feedback von einmaligen Änderungswünschen trennen.
3. Neue Referenzen nach Einstieg, Zeitverlauf, Sprache, Bild und Ton mit Zeitmarken auswerten. Beobachtungen und Vermutungen getrennt speichern. Nur bestätigte Regeln in das Projekt übernehmen.
4. Schnittfassungen vergleichen. Zuerst bei gleichem restlichem Video nur den Einstieg variieren, danach separat das Sprechtempo testen. Wenn TikTok Studio Werte liefert, Zuschauerbindung nach zwei und fünf Sekunden, durchschnittliche Wiedergabezeit relativ zur Länge, vollständige Wiedergaben und geteilte Beiträge pro Aufruf vergleichen. Ähnlich alte Beiträge heranziehen. Aus einem Clip keinen allgemeinen Erfolgsmaßstab ableiten.

## Englische 3D-Probe
[Briefing für Milo und Dexter](../Shorts/Briefing-Milo-Dexter/PROMPT.md) mit zwölf TikTok-Standbildern, Three.js als Vorschlag und englischem Skript für ElevenLabs. Eigenständiger Versuch neben Pip.

[Part 02 · Fourteen Seconds](../Shorts/Briefing-Milo-Dexter/Part-02-Fourteen-Seconds.md) – englisches Drehbuch mit deutscher Regie. Die zweite Wendung kommt beim Blick auf die Uhr.

## Ene rochen
[Die Bank muss rum](../Shorts/Ene-rochen/Skript.md) ist eine eigenständige Hofkomödie mit märkischem Dialekt und ruhiger Kamera. Dialog und Bildvorlagen liegen beim Skript.
