import { app } from 'electron'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { TikTokProject } from '@shared/api/video'
import { home, isMac, isWin, which } from '../platform'
import { ffmpegPath } from './ffmpeg'

// Third way to render: 3D with Three.js. Piko brings a small kit (resources/three-kit): soft light, figures with faces,
// and a renderer that takes the film frame by frame out of an invisible browser. The animator writes only the film.

/** Where the kit lies in the project (relative), and the figures that several videos share. */
export const KIT_FOLDER = 'Skills/three-kit'
const FIGURES_FOLDER = '3D-Figuren'

/** An installed browser with WebGL, or null. Same places as in the kit's render.mjs. */
export function browserPath(): string | null {
  const list: string[] = []
  if (isMac) {
    for (const base of ['/Applications', join(home, 'Applications')]) for (const n of ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser']) list.push(`${base}/${n}.app/Contents/MacOS/${n}`)
  } else if (isWin) {
    // Edge is part of Windows.
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (base) list.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'), join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
  }
  return list.find((p) => existsSync(p)) ?? which('google-chrome') ?? which('chromium')
}

export const THREE_MISSING = 'Für „3D mit Three.js“ fehlt ein Browser zum Rendern. Installier Google Chrome kostenlos und versuch es dann noch einmal, oder stell die Render-Art auf „Animation“.'

/** Puts the current kit into the project, so the animator reads and runs it there. */
export function placeKit(root: string): void {
  const kit = app.isPackaged ? join(process.resourcesPath, 'three-kit') : join(app.getAppPath(), 'resources', 'three-kit')
  if (!existsSync(join(kit, 'render.mjs'))) throw new Error('Pikos 3D-Baukasten fehlt. Installier Piko neu.')
  cpSync(kit, join(root, ...KIT_FOLDER.split('/')), { recursive: true, force: true })
}

const command = (work: string, browser: string): string => {
  const ffmpeg = ffmpegPath()
  return `node "${KIT_FOLDER}/render.mjs" --wurzel . --film "${work}/ThreeJS/film.js" --browser "${browser}"${ffmpeg ? ` --ffmpeg "${ffmpeg}"` : ''}`
}

/** How the animator builds the picture with Three.js. `work` is the working folder relative to the project. */
export function threeRules(p: TikTokProject, work: string, browser: string): string {
  const [w, h] = p.format === '9:16' ? [1080, 1920] : [1920, 1080]
  return `Render-Art: 3D mit Three.js. Du schreibst den Film als JavaScript-Modul und renderst ihn mit Pikos 3D-Baukasten, ohne Fenster:
- Der Baukasten liegt in ${KIT_FOLDER}/. Lies zuerst dort LIESMICH.md, dann piko3d.js (Bühne, Licht, Grundformen, Zeitkurven, Mundbewegung) und figuren.js (Figuren mit Augen, Lidern, Brauen, Mund und Händen). Verlangt der Stil kantiges Retro-Spiel-3D (Low-Poly, PS1, Foto-Gesichter), nimmst du statt figuren.js die Datei ps1.js, samt retro(stage). Ändere nichts darin und lade nichts aus dem Internet; Three.js ist dabei.
- Dein Film: ${work}/ThreeJS/film.js, Maße ${w}×${h}, 30 fps. Er exportiert { width, height, fps, duration, setup(stage), frame(t, stage) }. Jedes Bild entsteht allein aus der Zeit t: kein Zufall ohne festen Startwert, kein Zustand vom vorigen Bild, keine Uhrzeit. frame setzt jedes bewegte Objekt neu, auch seine Sichtbarkeit.
- Wiederkehrende Figuren legst du als eigene Module in ${FIGURES_FOLDER}/ ab und lädst sie von dort (das ist die einzige Ausnahme von der Regel, nur im Ordner dieses Videos zu ändern). Liegt die Figur schon da, nimm sie unverändert, damit sie in jedem Video gleich aussieht.
- Szenenlänge: Jede Szene dauert genau so lange wie ihre Aufnahme. Die Mundbewegung folgt den gemessenen Wörtern (speech im Baukasten).
- Standbilder: ${command(work, browser)} --bilder 0,1.5,4 --groesse 0.5 --out "${work}/ThreeJS/bilder"
- Ganzes Bild: ${command(work, browser)} --out "${work}/ThreeJS/bild.mp4" > "${work}/Bild-Render.log" 2>&1
  Beide Befehle laufen im Projektordner. Rechne mit einigen Minuten je Videominute, lass den Befehl zu Ende laufen.
- Erst ansehen, dann rendern: Mach zu jeder Szene Standbilder am Anfang, beim Schlüsselwort und am Ende und sieh sie dir an. Danach ein kleiner Lauf mit --groesse 0.3 --proben 4, erst dann das ganze Bild.
- Achte auf: Figuren und Gegenstände stehen auf dem Boden und stecken nicht ineinander. Hände haben die richtige Zahl Finger und halten, was sie halten sollen. Blick geht zu dem, worüber gesprochen wird. Gesichter liegen im freien Bereich, der Hintergrund bleibt ruhig.
- Bewegung mit Gewicht: kurz ausholen, schnell ankommen, leicht nachfedern. Bei der Pointe steht die Figur still.
- Stil: Setz den gewählten Stil als 3D um (Farben, Formen, Figuren, Tempo). Ein Stil-Skill dient nur als Vorlage für den Look, gebaut wird mit Three.js.
- HyperFrames nimmst du hier nur für einen Untertitel-Durchgang, nicht für das Bild selbst.`
}

/** Short note for the improvement round. */
export const threeImproveRule = (work: string, browser: string): string =>
  `- Das Bild kommt aus Three.js: Änder deinen Film in ${work}/ThreeJS/ und render neu mit ${command(work, browser)} --out "${work}/ThreeJS/bild.mp4" > "${work}/Bild-Render.log" 2>&1`
