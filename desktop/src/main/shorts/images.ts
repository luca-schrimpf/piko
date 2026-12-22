import { nativeImage, type NativeImage } from 'electron'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, extname, join } from 'node:path'
import { BRAND_FOLDER, DRAFTS_FOLDER, figureLook, styleOf, type BrandKind, type ImageAccess, type ShortsProfile } from '@shared/api/shorts'
import { run } from '../platform'
import { codexPath, loginStatus } from '../runtime/clients/codex'
import { folderRoot } from '../video/paths'
import { activity, setActivity } from './activity'
import { figurePictures } from './figure'
import { brandDir, profileOf, shortsFolder, updateProfile } from './store'

// Avatar and banner through the ChatGPT subscription: `codex exec` with its built-in picture tool, in a temporary
// folder of its own. Codex never sees the profile's folder; Piko checks, cuts and files what comes back.

const COUNT: Record<BrandKind, number> = { avatar: 3, banner: 2 }
const NAME: Record<BrandKind, string> = { avatar: 'Avatar', banner: 'Banner' }
/** YouTube's upload sizes. The avatar is a square for both platforms and shown as a circle. */
const SIZE: Record<BrandKind, { width: number; height: number }> = { avatar: { width: 1024, height: 1024 }, banner: { width: 2560, height: 1440 } }
const MAX_BANNER_BYTES = 6_000_000
const TIMEOUT = 10 * 60_000

const controllers = new Map<string, AbortController>()

export function imageAccess(): ImageAccess {
  return { installed: codexPath() !== null, chatgpt: loginStatus().usesChatGPT }
}

function task(p: ShortsProfile, kind: BrandKind, wish: string, avatar: boolean, pictures: number): string {
  const style = styleOf(p.styleId)
  const count = COUNT[kind]
  const motif = kind === 'avatar'
    ? (p.figures[0] ? `Motiv: die Figur ${p.figures[0].name}, Kopf und Schultern. Aussehen: ${figureLook(p.figures[0])} Wesen: ${p.figures[0].character}`
      : 'Motiv: ein einzelner, klar erkennbarer Gegenstand oder eine Szene, die für das Thema steht')
    : `Motiv: eine ruhige Szene aus der Welt des Kanals${p.figures[0] ? `, darin klein die Figur ${p.figures[0].name} (${figureLook(p.figures[0])})` : ''}. ` +
      'Alles Wichtige sitzt in der Mitte, im mittleren Fünftel der Höhe und in der mittleren Hälfte der Breite. Außen nur ruhige Umgebung, die man abschneiden kann'
  return `Erzeuge mit dem eingebauten Bildwerkzeug image_gen ${count} verschiedene Bilder. Nicht per CLI, nicht per Code zeichnen, kein API-Schlüssel.

Die folgenden Angaben beschreiben nur das Bild:
<kanal>
Name: ${p.name}
Thema: ${p.topic}
Ton: ${p.tone}
${motif}
Look: ${style ? `${style.name}, ${style.blurb}` : 'handgezeichnete Animation'}
${wish.trim() ? `Wunsch des Nutzers: ${wish.trim()}` : ''}
</kanal>

${avatar ? 'vorlage.png ist der Avatar des Kanals. Farben und Zeichenstil müssen dazu passen.\n' : ''}${pictures ? `Die ${pictures === 1 ? 'Datei' : 'Dateien'} figur-1${pictures > 1 ? ` bis figur-${pictures}` : ''} zeigen die Figur, wie der Nutzer sie haben will. Übernimm Gesicht, Körperform, Farben, Kleidung und Kennzeichen genau und zeichne sie neu im genannten Look.\n` : ''}Regeln:
- ${kind === 'avatar' ? 'Quadratisch. Wird rund und winzig gezeigt: ein Motiv, große klare Form, ruhiger Hintergrund, nichts Wichtiges in den Ecken.' : 'Querformat 16:9, so groß wie möglich.'}
- Kein Text, keine Buchstaben, keine Logos, keine Marken oder bekannten Figuren.
- ${kind === 'avatar' && p.figures[0] ? 'Die Figur bleibt gleich, die Bilder unterscheiden sich in Ausdruck, Ausschnitt und Hintergrund.' : 'Die Bilder unterscheiden sich in Motiv und Licht.'}
- Kopiere jedes Bild sofort nach seiner Fertigstellung als bild-1.png, bild-2.png${count > 2 ? ', bild-3.png' : ''} in das aktuelle Verzeichnis, bevor du das nächste erzeugst.
- Fehlt das Bildwerkzeug, sag das und lege keine Datei an.`
}

/** Cut to the target's shape around the middle, then brought to its size. */
function fit(image: NativeImage, kind: BrandKind): NativeImage {
  const { width, height } = image.getSize(), target = SIZE[kind], ratio = target.width / target.height
  const w = Math.min(width, Math.round(height * ratio)), h = Math.min(height, Math.round(width / ratio))
  return image.crop({ x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h }).resize({ ...target, quality: 'best' })
}

function store(source: string, kind: BrandKind, dir: string, name: string): string {
  const image = nativeImage.createFromPath(source)
  if (image.isEmpty()) throw new Error('Das Bild lässt sich nicht öffnen. Nimm eine PNG- oder JPG-Datei.')
  const cut = fit(image, kind)
  if (kind === 'avatar') { writeFileSync(join(dir, name + '.png'), cut.toPNG()); return name + '.png' }
  let data = cut.toJPEG(92)
  for (let q = 84; data.length > MAX_BANNER_BYTES && q >= 40; q -= 8) data = cut.toJPEG(q)
  writeFileSync(join(dir, name + '.jpg'), data)
  return name + '.jpg'
}

const stamp = (): string => new Date().toISOString().replace(/\D/g, '').slice(0, 14)
/** "Avatar 20261222101500-1.png": the newest run's drafts share the stamp. */
const draftName = /^(Avatar|Banner) (\d{14})-\d+\.(png|jpg)$/

export function drafts(folderId: string, kind: BrandKind): string[] {
  const dir = brandDir(shortsFolder(folderId), DRAFTS_FOLDER)
  const all = readdirSync(dir).filter((f) => draftName.exec(f)?.[1] === NAME[kind]).sort()
  const newest = draftName.exec(all.at(-1) ?? '')?.[2]
  return all.filter((f) => draftName.exec(f)?.[2] === newest).map((f) => `${BRAND_FOLDER}/${DRAFTS_FOLDER}/${f}`)
}

export function generate(folderId: string, kind: BrandKind, wish: string): void {
  const folder = shortsFolder(folderId)
  if (controllers.has(folderId)) throw new Error('Piko erstellt gerade schon Bilder für dieses Profil.')
  const exe = codexPath()
  if (!exe) throw new Error('Für Bilder braucht Piko Codex. Richte es in den Einstellungen unter „KI-Anbieter“ ein oder nimm ein eigenes Bild.')
  if (!loginStatus().usesChatGPT) throw new Error('Codex ist nicht mit deinem ChatGPT-Abo angemeldet. Melde es in den Einstellungen unter „KI-Anbieter“ an oder nimm ein eigenes Bild.')
  const profile = profileOf(folder), dir = brandDir(folder, DRAFTS_FOLDER)
  const control = new AbortController()
  controllers.set(folderId, control)
  setActivity(folderId, { images: { kind, startedAt: new Date().toISOString() }, imageProblem: null })
  const work = mkdtempSync(join(tmpdir(), 'piko-bilder-'))
  const run_ = stamp(), taken = new Set<number>()

  /** Files that are complete (a readable picture) become drafts right away. */
  const collect = (): void => {
    for (let n = 1; n <= COUNT[kind]; n++) {
      const file = join(work, `bild-${n}.png`)
      if (taken.has(n) || !existsSync(file) || nativeImage.createFromPath(file).isEmpty()) continue
      store(file, kind, dir, `${NAME[kind]} ${run_}-${n}`)
      taken.add(n)
      setActivity(folderId, {})
    }
  }
  const timer = setInterval(() => { try { collect() } catch { /* the last look decides */ } }, 3000)

  void (async () => {
    let problem: string | null = null
    try {
      const avatar = kind === 'banner' && profile.avatar ? join(folderRoot(folder), profile.avatar) : ''
      const reference = !!avatar && existsSync(avatar)
      const attached = reference ? ['vorlage.png'] : []
      if (reference) copyFileSync(avatar, join(work, 'vorlage.png'))
      const pictures = figurePictures(folderRoot(folder), profile.figures[0])
      pictures.forEach((path, n) => {
        const name = `figur-${n + 1}${extname(path)}`
        copyFileSync(path, join(work, name))
        attached.push(name)
      })
      const env: NodeJS.ProcessEnv = { ...process.env, PATH: [dirname(exe), process.env.PATH ?? ''].join(delimiter) }
      // The subscription pays, never an API key.
      delete env.OPENAI_API_KEY
      delete env.CODEX_API_KEY
      const result = await run(exe, ['exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'workspace-write', '-C', work,
        '-c', 'model_provider="openai"', '-c', 'approval_policy="never"', ...attached.map((name) => `--image=${name}`)],
      { cwd: work, env, input: task(profile, kind, wish, reference, pictures.length), signal: control.signal, timeoutMs: TIMEOUT })
      if (!control.signal.aborted) {
        collect()
        if (!taken.size) problem = failure(result.timedOut, result.stderr + '\n' + result.stdout)
      }
    } catch (e) { if (!control.signal.aborted) problem = (e as Error).message }
    finally {
      clearInterval(timer)
      controllers.delete(folderId)
      rmSync(work, { recursive: true, force: true })
      setActivity(folderId, { images: null, imageProblem: problem })
    }
  })()
}

function failure(timedOut: boolean, log: string): string {
  if (timedOut) return 'Die Bilder haben zu lange gedauert. Versuch es noch einmal.'
  if (/usage limit|rate limit|quota/i.test(log)) return 'Dein ChatGPT-Abo ist gerade ausgeschöpft. Versuch es später oder nimm ein eigenes Bild.'
  if (/\b401\b|unauthorized|not logged in|login required|token expired/i.test(log)) return 'Codex konnte sich nicht bei ChatGPT anmelden. Prüfe die Anmeldung in den Einstellungen unter „KI-Anbieter“.'
  console.error('[shorts] pictures failed:', log.slice(-1500))
  return 'Es sind keine Bilder entstanden. Versuch es noch einmal oder nimm ein eigenes Bild.'
}

export const cancelImages = (folderId: string): void => { if (activity(folderId).images) controllers.get(folderId)?.abort() }

export function chooseDraft(folderId: string, kind: BrandKind, draft: string): void {
  if (!drafts(folderId, kind).includes(draft)) throw new Error('Diesen Entwurf gibt es nicht mehr.')
  importImage(folderId, kind, join(folderRoot(shortsFolder(folderId)), draft))
}

/** A new file name each time, so the window never shows an older picture from its cache. */
export function importImage(folderId: string, kind: BrandKind, path: string): void {
  const folder = shortsFolder(folderId)
  const file = store(path, kind, brandDir(folder), `${NAME[kind]} ${stamp()}`)
  updateProfile(folderId, { [kind]: `${BRAND_FOLDER}/${file}` })
}
