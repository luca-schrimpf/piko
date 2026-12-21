#!/bin/zsh
# Baut "Piko Dev.app" in ~/Applications: eine Kopie von Electron mit Piko-Icon und Name.
# Ein Klick (oder das Dock-Symbol) startet `npm run dev` bzw. holt ein laufendes Piko Dev nach vorn.
# Neu ausführen, wenn Electron aktualisiert wurde: ./scripts/make-dev-app.sh
set -e
ROOT="${0:A:h:h}"
APP="$HOME/Applications/Piko Dev.app"
SRC="$ROOT/node_modules/electron/dist/Electron.app"
[ -d "$SRC" ] || { echo "Electron fehlt: im Ordner desktop erst 'npm install' ausführen"; exit 1; }
pkill -f "$APP/Contents/MacOS/Electron" 2>/dev/null || true
rm -rf "$APP"; mkdir -p "$HOME/Applications"
cp -cR "$SRC" "$APP"
cp "$ROOT/resources/Piko.icns" "$APP/Contents/Resources/electron.icns"
P="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Piko Dev" -c "Set :CFBundleDisplayName Piko Dev" \
  -c "Set :CFBundleIdentifier de.piko.dev" "$P" 2>/dev/null \
  || { /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Piko Dev" "$P"; \
       /usr/libexec/PlistBuddy -c "Set :CFBundleName Piko Dev" -c "Set :CFBundleIdentifier de.piko.dev" "$P"; }
/usr/libexec/PlistBuddy -c "Delete :ElectronAsarIntegrity" "$P" 2>/dev/null || true
codesign --force --deep --sign - "$APP" >/dev/null 2>&1
# Das Bundle lädt das Projekt selbst (Symlink); index.ts erkennt den Klick auf Piko Dev und startet `npm run dev`.
ln -s "$ROOT" "$APP/Contents/Resources/app"
(cd "$ROOT" && npx electron-vite build >/dev/null 2>&1)  # out/ braucht den Starter-Code einmal
touch "$APP"
echo "Fertig: $APP"
