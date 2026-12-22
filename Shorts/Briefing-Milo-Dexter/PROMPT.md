# Auftrag – Milo & Dexter · We Sold the Daycare

Erstelle jetzt eigenständig eine vollständige englische Cartoon-Folge als abspielbare MP4. Liefere auch den lauffähigen Quellcode, die wiederverwendbaren Figuren, das englische Skript, Untertitel und eine kurze Anleitung zum erneuten Rendern. Arbeite in einem eigenen Ordner. Falls du im Piko-Repo arbeitest, lies zuerst AGENTS.md. Bestehende Projekte und Nutzerdaten bleiben unangetastet. Keine Veröffentlichung.

## Bildziel

Öffne zuerst die 12 JPGs im Ordner Referenzen. Sie bestimmen den gewünschten Grad der Vereinfachung. Die aufwendig gerenderten Milo-Bilder sind für diesen Versuch kein Ziel. Nutze die Standbilder nur zur Analyse von Formen, Bildaufbau, Mimik, Schnitt und Schrift. Zeichne alle Figuren und Räume selbst in Code. Übernimm keine fremden Figuren, Logos, Dialoge, Audios oder Bildausschnitte ins fertige Video. Die tatsächliche Produktionssoftware der Referenzen ist unbekannt.

- Nutze bevorzugt Three.js mit TypeScript, bei Bedarf Remotion oder eine lokale Browseraufnahme mit festem Zeitschritt und FFmpeg. Kein Blender nötig. Baue echte räumliche Modelle aus abgerundeten Quadern, Kugeln und Kapseln. Keine bewegten Standbilder. Berechne jedes Bild aus der Filmzeit, unabhängig von der Rechnergeschwindigkeit.
- Bilder 01, 03, 04 und 10 zeigen das Verhältnis von Figuren und Raum. Große weichkantige Köpfe, kurze Gliedmaßen, matte Farbflächen, glänzende ovale Augen mit kleinen Lichtpunkten, rosa Wangen, einfache plastische Brauen. Warme Pastellfarben, helle Räume, weiche Bodenschatten. Klare Silhouetten, kein Fell, keine aufwendigen Texturen. Kamera auf Kinderhöhe.
- Milo trägt einen hellblauen Einteiler und eine rote Fliege, hat eine blonde Schwunglocke und hält sich für einen genialen Unternehmer. Dexter trägt Grün und eine große runde dunkelblaue Brille, hat dunkle Locken und merkt als Erster, wenn etwas schiefläuft. Behalte Größen, Farben und Stimmen über alle Einstellungen bei.
- Bilder 02, 05–09, 11 und 12 zeigen Detailaufnahmen, Gesichtsausdrücke und Reaktionen. Bewege Pupillen, Lider, Brauen, Mund, Kopf, Schultern und Hände unabhängig. Erst wandert der Blick, dann dreht sich der Kopf. Beim Greifen bleibt die Requisite an der Hand. Gib Gegenständen Gewicht. Wechsle zwischen Zweierbild, Detail und Reaktion, wenn neue Informationen kommen.
- Hochformat 1080 × 1920, 30 fps. Kurze englische Untertitel, meist 1–4 Wörter, weiß, fett, abgerundet, dunkle Kontur, betontes Wort gelb. Mit der echten Aufnahme synchronisieren. Augen, Requisiten und TikTok-Bedienelemente freihalten.

## Erste Folge · englischer Sprechtext und Bildplan

Ziele auf rund 45–60 Sekunden. Spiele die Geschichte zügig, ohne künstliche Wartezeit. Die Aufnahme bestimmt die Schnittzeiten. Kleine sprachliche Anpassungen für natürliches US-Englisch sind erlaubt. Erhalte die Rückbezüge auf Nugget und Quittung.

1. Sofort ins Geschehen. Eine kleine Hand schlägt einen SOLD-Stempel auf ein Bild der Kita. Milo kassiert, Dexter starrt entsetzt in die Kamera.
   Milo: “Dexter and I just sold our daycare. For twelve bucks. And a chicken nugget.”
   Dexter: “You ate the deposit?!”
2. Uhr im Bild, dann ein vierjähriger Käufer auf einem viel zu großen Bürostuhl.
   Milo: “Mom gets here in ten minutes. The new owner’s already made a few changes.”
   Dexter: “He fired the teacher.”
   Milo: “He’s four. He wanted someone with more experience.”
3. Der Käufer zeigt auf einen Teddy. Schnitt auf den Teddy mit winzigem Namensschild und Schlips.
   Milo: “He hired a bear. Nap time starts at nine. Ends on Thursday.”
4. Dexter entdeckt die rosa Quittung unter der Kasse. Großaufnahme der Rückgabefrist. Die Uhr tickt.
   Dexter: “Wait! We can buy it back!”
   Milo: “We had thirty seconds. I grabbed the cash. Dexter grabbed the bear.”
   Dexter: “He’s our lawyer.”
5. Zeig die Rückgabe des Geldes, dann kurz entspannte Gesichter. Der Käufer streckt die leere Hand wieder aus.
   Milo: “He took the money. We got the keys. We were safe.”
   Buyer: “Where’s my nugget?”
   Kurze Stille. Beide schauen auf einen Krümel an Milos Mund.
6. Mama kommt herein. Milo versteckt die Quittung. Dexter deutet auf Milo.
   Milo: “So we agreed on a payment plan.”
   Mom: “Sweetie, why are you wearing a hairnet?”
   Schnitt auf Milo hinter der winzigen Spielküche. Eine endlose Schlange von Kindern wartet.
   Milo: “I work here now.”
   Dexter, trocken aus dem Off: “Two hundred nuggets to go.”
   Ein einzelner Nugget fällt auf den Teller. Kasse klingelt. Schnitt zurück zum Stempel für den Loop.

## Sprache und Ton

Nutze ElevenLabs mit einem verfügbaren ausdrucksstarken englischen Modell, bevorzugt Eleven v4. Verwende eigene, zur Nutzung freigegebene Stimmen. Milo erzählt selbst mit einer jungen, souveränen, leicht frechen US-Stimme. Dexter spricht heller, schneller und nervöser. Käufer sehr trocken, Mama warm. Keine Stimme eines fremden Creators klonen. Verwende je Rolle eine feste Voice-ID. Nimm zusammenhängende Gedanken in einem Durchgang auf. Schnelle Aufzählungen, leise Zweifel, hektische Beschleunigung und trockene Nachsätze hörbar unterscheiden. Regieanweisungen nie vorlesen oder untertiteln.

Verwende vorhandene autorisierte Zugangsdaten nur über die sichere Projektkonfiguration. Keine Schlüssel in Dateien, Logs oder Chat. Keine Buchung oder Aufladung. Bei fehlendem Zugang oder fehlender Freigabe für Credits mit lokalen englischen Ersatzstimmen fertigstellen, diese deutlich kennzeichnen und den späteren Austausch ermöglichen.

Stimme zuerst erzeugen und Wortzeiten bestimmen. Dann Mundbewegungen, Untertitel, Gesten und Effekte darauf abstimmen. Leise verspielte Musik, dezenter Raumton, Stempel, Kassenglocke, Papier, Uhr und Teller als eigene Spuren. Vor der Nugget-Frage Musik kurz wegnehmen. Nur eigene oder passend lizenzierte Sounds einsetzen.

## Abgabe

Rendere zuerst fünf Sekunden in niedriger Auflösung, sieh sie dir an und korrigiere Blickrichtungen, Hände, Bildausschnitt und Untertitel selbst. Danach die ganze Folge fertigstellen. Prüfe Anfang, Wendung und Schluss mit und ohne Ton. Zähle Finger und Requisiten, prüfe Kollisionen, lückenlose Frames, verständliche Sprache und synchrone Untertitel. Exportiere H.264, yuv420p, AAC. Gib die MP4 und den Projektordner mit reproduzierbarem Renderbefehl zurück und benenne offen alle verbliebenen Abweichungen.

## Quellen der Standbilder

Die Sekunden stehen im jeweiligen Dateinamen. Die Links führen zu den Originalclips von @babytoni01 für die Beurteilung von Bewegung und Ton.

- 01–04 [Übernachtung mit Memo](https://www.tiktok.com/@babytoni01/video/7719858997263633703)
- 05–08 [Das Jugendamt kommt](https://www.tiktok.com/@babytoni01/video/7720604961586810145)
- 09–12 [Bei Memo zu Hause](https://www.tiktok.com/@babytoni01/video/7721336920596434209)
