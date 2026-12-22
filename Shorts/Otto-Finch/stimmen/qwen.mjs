// Spricht mit Pikos Hilfsprogramm piko-qwen (Qwen3-TTS, Apache 2.0, läuft lokal).
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
const here = dirname(new URL(import.meta.url).pathname)
const bin = process.env.PIKO_QWEN ?? resolve(here, '../../../desktop/resources/bin/darwin-arm64/piko-qwen')
const models = process.env.PIKO_STIMMEN ?? join(homedir(), 'Library/Application Support/Piko Desktop/Stimmen')
export const DESIGN = join(models, 'qwen3-tts-design'), BASE = join(models, 'qwen3-tts-base')
export function wav(samples, rate) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((s, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2))
  return b
}
export function start() {
  const c = spawn(bin, [], { cwd: dirname(bin), stdio: ['pipe', 'pipe', 'ignore'] }); let n = 0, buf = ''; const wait = new Map()
  c.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); wait.get(m.id)?.(m); wait.delete(m.id) } catch {} } })
  const call = (r) => new Promise((ok, no) => { const id = ++n; wait.set(id, (m) => (m.ok ? ok(m) : no(new Error(m.error)))); c.stdin.write(JSON.stringify({ id, ...r }) + '\n') })
  return { quit: () => c.kill(), call, async speak(file, r) {
    const out = join(tmpdir(), `qwen-${process.pid}-${n}.f32`)
    const m = await call({ op: 'speak', language: 'english', ...r, out }); const d = readFileSync(out); rmSync(out)
    const s = new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); writeFileSync(file, wav(s, m.rate)); return s.length / m.rate
  } }
}
