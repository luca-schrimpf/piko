---
tags: [piko, todo]
---
# Offene Aufgaben
Zurück: [[Piko]]

1. **Chat echt testen (Mac):** Tool-Freigaben, Stopp, Coding-Agent. Token: Einstellungen → KI-Anbieter → Claude (Abo).
   - Opus 5.6 und Sonnet 5.6 einmal echt antworten lassen, sobald Claude Code ab 2.1.354 installiert ist ([[Module und Stand#Claude-Modelle]]).
2. **Video & TikTok live:** neue Einrichtung in der Dev-App ansehen (Piko Dev neu starten, damit „Mit KI schärfen“ geht), dann kompletter KI-Lauf bis zum Video. Higgsfield-Konto.
   - **Video-Shorts:** Etappe 1 steht. Einmal mit Claude-Abo prüfen: Vorschläge, neue Ideen, Regie legt eine Idee in den Vorrat (`add_video_ideas`), Stimme mit Hörprobe.
   - **Etappe 2:** Erster echter Lauf am 22.12.2026 geschafft („Pip und der Punkt“, 30,8 s, Stimme Jonas, Figur getroffen). Offen: eine Folge mit 61–75 s.
   - **Zwei Fehler aus dem ersten Lauf, vom Nutzer vorerst zurückgestellt:** (1) Der Animator hält 68–76 % der Höhe frei (`shorts/flow.ts`), die Untertitel liegen aber bei etwa 57–65 % (`MarginV 680` in `shorts/captions.ts`) und verdecken Füße, Koffer und Handy. (2) Der fertige Ton hat nur −24 LUFS, üblich sind rund −14 (`video/ffmpeg.ts` `muxNarration` gleicht die Lautstärke nicht an).
   - **Pocket TTS „Paul“:** verschluckt bei kurzen Sätzen Wörter und macht Pausen bis 4 s mitten im Satz (`voice/pocket.ts`). Ursache suchen.
   - **Etappe 3** (Fakten und Geschichten) ist gebaut und bis zum Skript geprüft, ohne Videos und mit ChatGPT statt Claude. Offen: einmal mit dem Claude-Abo suchen lassen und je ein echtes Video.
   - **Danach Etappe 4** (Musik & Lyrics) nach [[Video-Shorts Bauplan]].
   - Aus [MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo) (MIT) übernommen: Untertitel-Takt, Hintergrundmusik, Stock-Material als Zusatzquelle. Live prüfen: Stock mit echtem Pexels-/Pixabay-Schlüssel, Musik und Untertitel in einem echten Part.
   - Aus [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache-2.0, nur kostenlose Teile): Untertitel-Stile, Sicherheitszone, `check`, eigener Stil. Live prüfen: ein Part mit Untertitel-Stil (zweiter Durchgang über das Video), ein Part mit eigenem Stil. Windows braucht Node.js 22.19+.
   - Feedback-Schritt live prüfen: Punkte umsetzen lassen, Datei `Wissen/Video-Feedback.md`, nächster Part beachtet sie. Später: direkt auf TikTok hochladen.
   - Skript und Video über das ChatGPT-Abo (Codex) einmal ganz durchlaufen lassen.
   - Später: mehrere Parts am Stück erstellen lassen.
3. **Windows-Feinschliff** (ganz am Ende): `.cmd`-Shims und Quoting, `claude.exe` finden, Text einfügen per `SendKeys`, Diktat-Kürzel, Tray-Icon, `titleBarOverlay`, Schnellfenster-Kürzel, Segoe UI Variable.
4. **Windows-Installer:** x64-Installation, Deinstallation, echtes GitHub-Release.
5. **Erstes Release:** Repo privat oder öffentlich klären, `package-lock.json` committen, Tag setzen, Update bei Kollegen prüfen. Siehe [[Release und Update]].
6. **Später:** Kalender/Erinnerungen auf Windows, Mac-Developer-ID.
7. **Aufräumen:** `desktop/dist/Piko-0.1.2-*` und `mac-arm64` löschen, sobald das Release hochgeladen ist.
8. **Löschen live prüfen:** In der Dev-App einen Test-Agenten und einen Test-Ordner löschen und schauen, ob die Ordner im Papierkorb landen. Alte Reste in `~/Piko` sind am 21.12.2026 aufgeräumt.
9. **TikTok-Stimme mit einem regulär vom Animator gerenderten Projekt prüfen.** Die Aufnahme aus der bestätigten Qwen-Probe und der MP4-Export sind im isolierten Projekt getestet. Vor `npm run dist:mac` immer `scripts/build-qwen-helper.sh` laufen lassen.
10. **Kokoro auf Windows prüfen** (UTM Win11 ARM): Modell laden, Probe hören. Auf dem Mac getestet, siehe [[Module und Stand#Kokoro (Englisch, Mac und Windows)]].
11. ~~**Blender als Renderer für 3D-Stile**~~ ✅ erledigt (21.12.2026), siehe [[Module und Stand#Blender (3D mit Blender)]]. Offen: ein echter Animator-Lauf mit „3D mit Blender“ bis zum fertigen Part; Blender-Suche auf Windows (UTM) prüfen.

## Otto & Finch
- Einen kompletten Animator-Lauf mit „3D mit Three.js“ bis zum fertigen Video ansehen.
- Vor Einnahmen: bezahlter ElevenLabs-Tarif oder lokale Stimmen. Folge 1 ist mit 54 s zu kurz für TikTok-Einnahmen.
- Part 2 von Otto & Finch ([Skript](../Shorts/Otto-Finch/Part-02-Fourteen-Seconds.md)) aufnehmen und bauen. Import und Szenenplan sind geprüft. Eigener Bildstil und Live-Vorschau liefen im Kurztest (7 s, 3 Szenen, samt Korrektur) durch. Die Live-Vorschau mit Blender und mit normaler Animation ist noch nicht an einem echten Bau geprüft.
- Ein importiertes Skript mit mehreren Sprechern bis zum fertigen Video laufen lassen. Geprüft sind Import, Stimmenwahl, Szenenplan und Aufnahme.
- Three.js und ElevenLabs-Tab auf Windows prüfen.

## TikTok-Stimme an die Hörprobe binden

Umsetzung und isolierter Test stehen in [[Module und Stand#TikTok-Stimme]]. Im regulären Projekt noch einen Part mit fester Qwen-Stimme und mit einem echten Animator-Render prüfen, einschließlich Ton und Geräuschen. In einem zweiten Part nach einem App-Neustart dieselbe bestätigte Probe verwenden.
