#!/usr/bin/env node
// Downloads the helper programs Piko ships (ffmpeg, ffprobe, yt-dlp) into resources/bin/<platform>-<arch>/
// and copies the video style previews into resources/video-styles. Runs on every OS (Node only, no shell tools).
//
//   node scripts/fetch-binaries.mjs                       current platform and arch
//   node scripts/fetch-binaries.mjs win32-x64 win32-arm64 explicit targets (platform-arch)
//   node scripts/fetch-binaries.mjs --force               download again even if present
//   node scripts/fetch-binaries.mjs --no-styles           skip the video styles
//
// Sources: yt-dlp GitHub releases; ffmpeg for Windows from BtbN/FFmpeg-Builds (GPL), for the Mac from
// eugeneware/ffmpeg-static (static builds, arm64 and x64). electron-builder (extraResources) packs the folder as "bin".
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import extract from 'extract-zip'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const force = args.includes('--force')
const targets = args.filter((a) => !a.startsWith('--'))
if (!targets.length) targets.push(`${process.platform}-${process.arch}`)

const FFMPEG_STATIC = 'b6.1.1'
const BTBN = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest'
const YTDLP = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'piko-build' } })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return Buffer.from(await r.arrayBuffer())
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${e.message}`)
      console.warn(`  retry ${attempt} (${e.message})`)
      await new Promise((r) => setTimeout(r, 2000 * attempt))
    }
  }
}

function put(dir, name, data) {
  const f = join(dir, name)
  writeFileSync(f, data)
  chmodSync(f, 0o755)
  console.log(`  ${name}  ${(data.length / 1e6).toFixed(1)} MB`)
}

async function fetchTarget(target) {
  const [platform, arch] = target.split('-')
  if (!['win32', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error(`Unknown target "${target}" (win32|darwin)-(x64|arm64)`)
  const dir = join(root, 'resources', 'bin', target)
  const exe = platform === 'win32' ? '.exe' : ''
  mkdirSync(dir, { recursive: true })
  console.log(`\n${target} -> ${dir}`)

  // yt-dlp
  if (force || !existsSync(join(dir, `yt-dlp${exe}`))) {
    const asset = platform === 'win32' ? (arch === 'arm64' ? 'yt-dlp_arm64.exe' : 'yt-dlp.exe') : 'yt-dlp_macos'
    put(dir, `yt-dlp${exe}`, await download(`${YTDLP}/${asset}`))
  }

  // ffmpeg (+ ffprobe when offered)
  if (force || !existsSync(join(dir, `ffmpeg${exe}`))) {
    if (platform === 'win32') {
      const zip = join(mkdtempSync(join(tmpdir(), 'piko-ffmpeg-')), 'ffmpeg.zip')
      writeFileSync(zip, await download(`${BTBN}/ffmpeg-master-latest-${arch === 'arm64' ? 'winarm64' : 'win64'}-gpl.zip`))
      const out = join(dirname(zip), 'x')
      await extract(zip, { dir: out })
      const top = readdirSync(out)[0]
      for (const n of ['ffmpeg.exe', 'ffprobe.exe']) {
        const src = join(out, top, 'bin', n)
        if (existsSync(src)) { copyFileSync(src, join(dir, n)); console.log(`  ${n}`) }
      }
      rmSync(dirname(zip), { recursive: true, force: true })
    } else {
      for (const n of ['ffmpeg', 'ffprobe']) {
        try { put(dir, n, gunzipSync(await download(`https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_STATIC}/${n}-darwin-${arch}.gz`))) }
        catch (e) { if (n === 'ffmpeg') throw e; console.warn(`  ${n} skipped: ${e.message}`) }
      }
    }
  }
  if (!existsSync(join(dir, `ffmpeg${exe}`)) || !existsSync(join(dir, `yt-dlp${exe}`))) throw new Error(`${target}: ffmpeg/yt-dlp missing`)
}

function copyStyles() {
  const src = resolve(root, '..', 'Piko', 'Resources', 'VideoStyles')
  const dst = join(root, 'resources', 'video-styles')
  if (!existsSync(src)) { console.warn(`\nNo video styles at ${src}`); return }
  cpSync(src, dst, { recursive: true })
  console.log(`\nVideo styles -> ${dst} (${readdirSync(dst).length} files)`)
}

for (const t of targets) await fetchTarget(t)
if (!args.includes('--no-styles')) copyStyles()
