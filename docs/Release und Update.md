---
tags: [piko, release]
---
# Release und Update
Zurück: [[Piko]]

1. Änderungen nach `main` pushen (CI prüft Windows + Mac).
2. Tag setzen: `git tag v0.2.0 && git push origin v0.2.0`.
3. Workflow „Piko Desktop – Release“ baut Windows + Mac, lädt in einen Entwurf, veröffentlicht nach vollständigem Upload.
4. Test ohne Release: Actions → manuell starten (ohne „publish“).

**Updates:** Prüfung kurz nach Start und alle 4 Stunden. Windows und Developer-ID-Macs: „Aktualisieren & neu starten“. Ad-hoc-signierte Macs: Release öffnen, DMG manuell installieren.

**Offen:** Das Repo ist öffentlich (geprüft 22.12.2026). GitHub-Konto wegen Abrechnung gesperrt: Actions starten keine Jobs, v0.1.5 ist deshalb noch nicht veröffentlicht. Windows unsigniert (SmartScreen-Warnung), Mac braucht Developer-ID für Auto-Update.

**Aktuelle Version:** 0.1.5 (`desktop/package.json`).
