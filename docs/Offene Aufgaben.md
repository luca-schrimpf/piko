---
tags: [piko, todo]
---
# Offene Aufgaben
Zurück: [[Piko]]

1. **Chat echt testen (Mac):** Tool-Freigaben, Stopp, Coding-Agent. Token: Einstellungen → KI-Anbieter → Claude (Abo).
2. **Video & TikTok live:** neue Einrichtung in der Dev-App ansehen (Piko Dev neu starten, damit „Mit KI schärfen“ geht), dann kompletter KI-Lauf bis zum Video. Higgsfield-Konto.
   - Aus [MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo) (MIT) übernommen: Untertitel-Takt, Hintergrundmusik, Stock-Material als Zusatzquelle. Live prüfen: Stock mit echtem Pexels-/Pixabay-Schlüssel, Musik und Untertitel in einem echten Part.
   - Aus [HyperFrames](https://github.com/heygen-com/hyperframes) (Apache-2.0, nur kostenlose Teile): Untertitel-Stile, Sicherheitszone, `check`, eigener Stil. Live prüfen: ein Part mit Untertitel-Stil (zweiter Durchgang über das Video), ein Part mit eigenem Stil. Windows braucht Node.js 22.19+.
   - Feedback-Schritt live prüfen: Punkte umsetzen lassen, Datei `Wissen/Video-Feedback.md`, nächster Part beachtet sie. Später: direkt auf TikTok hochladen.
   - Skript und Video über das ChatGPT-Abo (Codex) einmal ganz durchlaufen lassen.
   - Später: mehrere Parts am Stück erstellen lassen.
3. **Windows-Feinschliff** (ganz am Ende): `.cmd`-Shims und Quoting, `claude.exe` finden, Text einfügen per `SendKeys`, Diktat-Kürzel, Tray-Icon, `titleBarOverlay`, Schnellfenster-Kürzel, Segoe UI Variable.
4. **Windows-Installer:** x64-Installation, Deinstallation, echtes GitHub-Release.
5. **Erstes Release:** Repo privat oder öffentlich klären, `package-lock.json` committen, Tag setzen, Update bei Kollegen prüfen. Siehe [[Release und Update]].
6. **Später:** Import der Swift-Daten (Agenten, Chats), Kalender/Erinnerungen auf Windows, Mac-Developer-ID.
7. **Aufräumen:** `desktop/dist/Piko-0.1.2-*` und `mac-arm64` löschen, sobald das Release hochgeladen ist.
8. **Löschen live prüfen:** In der Dev-App einen Test-Agenten und einen Test-Ordner löschen und schauen, ob die Ordner im Papierkorb landen (nur wenn die Swift-App nicht läuft). Alte Reste in `~/Piko` erst nach Rückfrage entfernen.
9. **TikTok-Stimme mit einem regulär vom Animator gerenderten Projekt prüfen.** Die Aufnahme aus der bestätigten Qwen-Probe und der MP4-Export sind im isolierten Projekt getestet. Vor `npm run dist:mac` immer `scripts/build-qwen-helper.sh` laufen lassen.
10. **Kokoro auf Windows prüfen** (UTM Win11 ARM): Modell laden, Probe hören. Auf dem Mac getestet, siehe [[Module und Stand#Kokoro (Englisch, Mac und Windows)]].
11. ~~**Blender als Renderer für 3D-Stile**~~ ✅ erledigt (21.12.2026), siehe [[Module und Stand#Blender (3D mit Blender)]]. Offen: ein echter Animator-Lauf mit „3D mit Blender“ bis zum fertigen Part; Blender-Suche auf Windows (UTM) prüfen.

## TikTok-Stimme an die Hörprobe binden

Umsetzung und isolierter Test stehen in [[Module und Stand#TikTok-Stimme]]. Im regulären Projekt noch einen Part mit fester Qwen-Stimme und mit einem echten Animator-Render prüfen, einschließlich Ton und Geräuschen. In einem zweiten Part nach einem App-Neustart dieselbe bestätigte Probe verwenden.
