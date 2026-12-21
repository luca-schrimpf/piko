import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { BLENDER_URL, type TikTokProject } from '@shared/api/video'
import { home, isMac, isWin, which } from '../platform'
import { ffmpegPath } from './ffmpeg'

// Second way to render a TikTok part: the animator writes a Blender Python script (bpy) and renders it without a window
// (`Blender -b --factory-startup -P szene.py`). Voice, captions (HyperFrames pass) and music come afterwards, as for animations.

/** Newest version first: "Blender 4.10" sorts after "Blender 4.9". */
const byVersion = (a: string, b: string): number => b.localeCompare(a, undefined, { numeric: true })

/** The Blender program, or null when it isn't installed. */
export function blenderPath(): string | null {
  const candidates: string[] = []
  if (isMac) {
    candidates.push('/Applications/Blender.app/Contents/MacOS/Blender', join(home, 'Applications/Blender.app/Contents/MacOS/Blender'))
  } else if (isWin) {
    // The installer puts every version in its own folder: …\Blender Foundation\Blender 4.2\blender.exe; Steam has its own.
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432, 'C:\\Program Files']
      .filter((r): r is string => !!r)
    for (const root of new Set(roots)) {
      const base = join(root, 'Blender Foundation')
      try {
        for (const dir of readdirSync(base).filter((d) => /^blender/i.test(d)).sort(byVersion)) candidates.push(join(base, dir, 'blender.exe'))
      } catch { /* not there */ }
      candidates.push(join(root, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'))
    }
  }
  return candidates.find((c) => existsSync(c)) ?? which('blender')
}

/** Error text when a project wants Blender but it's missing. */
export const BLENDER_MISSING = `Blender fehlt. Für „3D mit Blender“ installier Blender kostenlos von ${BLENDER_URL} und versuch es dann noch einmal – oder stell die Render-Art auf „Animation“.`

const quoted = (path: string): string => (isWin ? `& "${path}"` : `"${path}"`)

/** How the animator builds the picture with Blender. `dir` is the part folder relative to the project. */
export function blenderRules(p: TikTokProject, dir: string, work: string, blender: string): string {
  const [w, h] = p.format === '9:16' ? [1080, 1920] : [1920, 1080]
  const ffmpeg = ffmpegPath()
  return `Render-Art: 3D mit Blender. Du baust das Bild als 3D-Szene mit einem Blender-Python-Skript (bpy) und renderst ohne Fenster:
- Blender: ${blender}
  Aufruf: ${quoted(blender)} -b --factory-startup -P "${work}/Blender/szene.py" (für einzelne Szenen auch mit Argumenten nach \`--\`). Nie Blender mit Fenster öffnen.
- Alle Blender-Dateien (Skripte, .blend, Einzelbilder) liegen in ${work}/Blender/. Ein Skript pro Szene oder eins fürs ganze Video, wie es für dich einfacher ist.
- Szenenlänge: Jede Szene dauert genau so viele Bilder wie ihre Aufnahme (Sekunden × 30, aufgerundet). Die Längen stehen oben bei den Sprecheraufnahmen.
- Render-Einstellungen im Skript: scene.render.engine = 'BLENDER_EEVEE' (Eevee, nicht Cycles – viel schneller; ältere Blender 4.2 bis 4.4 heißen es 'BLENDER_EEVEE_NEXT'), ` +
    `resolution_x = ${w}, resolution_y = ${h}, resolution_percentage = 100, fps = 30, frame_start/frame_end passend. ` +
    `Eevee-Samples niedrig halten (z. B. 16 bis 32), damit ein Part in Minuten fertig wird.
- Ausgabe als PNG-Einzelbilder (image_settings.file_format = 'PNG', render.filepath = "${work}/Blender/frames/szene_##/####"), dann mit ffmpeg ` +
    `${ffmpeg ? `(${ffmpeg}) ` : ''}zu H.264 (yuv420p, 30 fps, ohne Ton) zusammensetzen und die Szenen in Reihenfolge aneinanderhängen.
- Kamera und Licht setzt du selbst: eine Kamera (scene.camera), die das Wichtige im Bild hält, und mindestens ein Licht plus Welt-Hintergrundfarbe – sonst wird das Bild schwarz. Bewegung über Keyframes (Kamera, Figuren, Objekte), damit jede Szene lebt.
- Alles aus Blenders eigenen Mitteln bauen: Grundformen, Modifikatoren, Geometry Nodes, Materialien, Text-Objekte. Keine Modelle, Texturen, HDRIs oder Add-ons aus dem Internet laden, nichts installieren außer bpy-Bordmitteln.
- Lesbare Texteinblendungen aus dem Skript (Zahlen, Schlüsselwörter) als Text-Objekte in Blender oder im HyperFrames-Durchgang; Untertitel nie in Blender, die kommen im eigenen Durchgang.
- Look: Licht kommt aus echten Lichtquellen in der Szene (Lampen, leuchtende Flächen), nicht allein aus dem Himmel. Setz kleine Unvollkommenheiten ein (dunklere Kanten und Ecken, leichter Dunst, minimal ungleichmäßige Materialien, nie perfekt glatte Flächen) und eine ganz leichte Kamerabewegung (Wackeln oder langsame Fahrt). Keine Farbkorrektur obendrauf, der Look soll aus dem Licht kommen. Wo etwas fällt, fliegt oder bremst, nimm echte Werte (Schwerkraft, Abbremsen) statt von Hand gesetzter Kurven.
- Render fortsetzbar: Das Skript überspringt Bilder, die es schon gibt (render.use_overwrite = False), damit ein Abbruch nur ein Bild kostet. Prüf nach dem Render, dass jedes Bild existiert und keins schwarz oder leer ist (Dateigröße), bevor du zu H.264 zusammensetzt.
- Prüf vor dem ganzen Render ein paar Standbilder (\`-f <Bild>\`) und sieh sie dir an: Ist etwas zu dunkel, abgeschnitten oder leer, korrigier das Skript zuerst.
- Stil: Setz den gewählten Stil als 3D um (Farben, Formen, Figuren, Tempo). Ein Stil-Skill dient dir dabei nur als Vorlage für den Look, gebaut wird mit Blender.
- HyperFrames nimmst du hier nur für den Untertitel-Durchgang über das fertige Blender-Video, nicht für das Bild selbst.`
}

/** Short note for the improvement round. */
export const blenderImproveRule = (work: string, blender: string): string =>
  `- Das Bild kommt aus Blender: Änder dein Skript in ${work}/Blender/ und render neu mit ${quoted(blender)} -b --factory-startup -P …, dann wieder mit ffmpeg zu H.264 zusammensetzen.`
