import { nativeImage, type NativeImage } from 'electron'
import { deflateSync } from 'node:zlib'

// The tray glyph (OrbGlyph.menuBar): a disc with two eyes cut out. Busy eyes narrow and glance around on Windows.
// Drawn in code with 4×4 supersampling and encoded as PNG, so no image files or native modules are needed.
// Mac: black template image (the system tints it for light/dark menu bars). Windows: a pale disc with a dark
// rim and dark eyes, readable on light and dark taskbars.

let crcTable: Uint32Array | null = null
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

/** RGBA (straight alpha) → PNG. */
export function encodePNG(rgba: Uint8Array, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1)
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

interface Look { busy: boolean; glance: number; template: boolean }

/** Coverage of the glyph's parts at a point in the 18-unit box. */
function sample(x: number, y: number, look: Look): { disc: boolean; rim: boolean; eye: boolean } {
  const r = Math.hypot(x - 9, y - 9)
  const disc = r <= 7.5
  const rim = disc && r >= 6.7
  const h = look.busy ? 2.6 : 5.2
  let eye = false
  for (const ex of [5.9, 10.3]) {
    const x0 = ex + look.glance, y0 = 8.6 - h / 2 + (look.busy ? 0.4 : 0), w = 1.9, rr = 0.95
    if (x < x0 || x > x0 + w || y < y0 || y > y0 + h) continue
    // Rounded rect: inside unless in a corner outside the radius.
    const cx = Math.min(Math.max(x, x0 + rr), x0 + w - rr), cy = Math.min(Math.max(y, y0 + rr), y0 + h - rr)
    if (Math.hypot(x - cx, y - cy) <= rr) eye = true
  }
  return { disc, rim, eye }
}

function render(px: number, look: Look): Buffer {
  const out = new Uint8Array(px * px * 4)
  const ss = 4
  for (let py = 0; py < px; py++) {
    for (let pxx = 0; pxx < px; pxx++) {
      let a = 0, r = 0, g = 0, b = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = ((pxx + (sx + 0.5) / ss) / px) * 18, y = ((py + (sy + 0.5) / ss) / px) * 18
          const s = sample(x, y, look)
          if (!s.disc) continue
          if (look.template) {
            if (!s.eye) { a += 1 } // black disc, eyes cut out
          } else {
            const dark = s.eye || s.rim
            const c = dark ? [0x15, 0x15, 0x16] : [0xf2, 0xf2, 0xf4]
            const alpha = s.rim && !s.eye ? 0.55 : 1
            r += c[0] * alpha; g += c[1] * alpha; b += c[2] * alpha; a += alpha
          }
        }
      }
      const n = ss * ss, i = (py * px + pxx) * 4
      if (look.template) { out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = Math.round((a / n) * 255) }
      else if (a > 0) {
        // Straight (unpremultiplied) colour of the covered samples.
        out[i] = Math.round(r / a); out[i + 1] = Math.round(g / a); out[i + 2] = Math.round(b / a)
        out[i + 3] = Math.round(Math.min(1, a / n) * 255)
      }
    }
  }
  return encodePNG(out, px, px)
}

const cache = new Map<string, NativeImage>()

/** The tray image. `glance` shifts the eyes a little (−1…1) for the restless busy look. */
export function trayIcon(busy: boolean, glance = 0): NativeImage {
  const template = process.platform === 'darwin'
  const key = `${busy}:${glance}:${template}`
  const hit = cache.get(key)
  if (hit) return hit
  const look: Look = { busy, glance: glance * 0.8, template }
  // Mac: 18 pt (1× and 2×). Windows: 16 px at 100 % up to 32 px at 200 %.
  const base = template ? 18 : 16
  const scales = template ? [1, 2] : [1, 1.25, 1.5, 2]
  let img = nativeImage.createEmpty()
  try {
    for (const s of scales) img.addRepresentation({ scaleFactor: s, buffer: render(Math.round(base * s), look) })
  } catch {
    img = nativeImage.createFromBuffer(render(base * 2, look), { scaleFactor: 2 })
  }
  if (img.isEmpty()) img = nativeImage.createFromBuffer(render(base * 2, look), { scaleFactor: 2 })
  if (template) img.setTemplateImage(true)
  cache.set(key, img)
  return img
}
