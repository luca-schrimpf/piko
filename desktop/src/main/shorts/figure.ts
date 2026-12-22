import { app, nativeImage, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { FIGURE_FOLDER, FIGURE_IMAGE_LIMIT, type Figure } from '@shared/api/shorts'
import { uuid } from '@shared/models'

// Reference pictures of the main figure. While a profile is being drafted they are files anywhere on the computer
// (absolute paths); saving copies them into the profile's folder and keeps the relative path.

const PLAIN = /\.(png|jpe?g)$/i

/** A picture the window and every model can open: PNG and JPG stay where they are, HEIC, WebP and GIF become a PNG. */
export async function usablePicture(path: string): Promise<string> {
  const unreadable = `${basename(path)} lässt sich nicht öffnen. Nimm eine PNG- oder JPG-Datei.`
  if (PLAIN.test(path)) {
    if (nativeImage.createFromPath(path).isEmpty()) throw new Error(unreadable)
    return path
  }
  const image = await nativeImage.createThumbnailFromPath(path, { width: 1600, height: 1600 }).catch(() => null)
  if (!image || image.isEmpty()) throw new Error(unreadable)
  const dir = join(app.getPath('temp'), 'piko-figuren')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${uuid()}.png`)
  writeFileSync(file, image.toPNG())
  return file
}

const filed = (path: string): boolean => new RegExp(`^${FIGURE_FOLDER}/[^/\\\\]+$`).test(path)

/** Without pictures that were deleted outside of Piko. */
export const withExisting = (root: string, list: Figure[]): Figure[] =>
  list.map((f) => ({ ...f, images: f.images.filter((i) => isAbsolute(i) || (filed(i) && existsSync(join(root, i)))) }))

/** Copies new pictures into the profile's folder. */
export const filePictures = (root: string, list: Figure[]): Figure[] => list.map((f, i) => fileOne(root, f, i))
function fileOne(root: string, f: Figure, index: number): Figure {
  const gone = f.images.find((i) => isAbsolute(i) && !existsSync(i))
  if (gone) throw new Error(`Das Bild ${basename(gone)} gibt es nicht mehr. Entfern es oder wähl es neu.`)
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17) + (index ? `-${index + 1}` : '')
  const images = f.images.slice(0, FIGURE_IMAGE_LIMIT).map((path, n) => {
    if (!isAbsolute(path)) return path
    mkdirSync(join(root, FIGURE_FOLDER), { recursive: true })
    const relative = `${FIGURE_FOLDER}/Referenz ${stamp}-${n + 1}${extname(path).toLowerCase()}`
    copyFileSync(path, join(root, relative))
    return relative
  })
  return { ...f, images }
}

/** Piko's copies the profile no longer uses go to the bin; the user's own files are never touched. */
export function dropUnused(root: string, before: Figure[], after: Figure[]): void {
  const kept = new Set(after.flatMap((f) => f.images))
  for (const i of before.flatMap((f) => f.images)) if (filed(i) && !kept.has(i)) void shell.trashItem(join(root, i)).catch(() => undefined)
}

/** Full paths of the reference pictures, for a model that looks at them. */
export const figurePictures = (root: string, f: Figure | null | undefined, limit = FIGURE_IMAGE_LIMIT): string[] =>
  (f?.images ?? []).slice(0, limit).map((i) => (isAbsolute(i) ? i : join(root, i)))
