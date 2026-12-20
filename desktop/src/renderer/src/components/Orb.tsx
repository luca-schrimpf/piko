// Piko's mascot: an orb with a face (Piko/Mascot/OrbView.swift + Orb.metal), 1:1 in WebGL2 + Canvas 2D.
//
// Character design after the AI Orb Face from Smooth UI by Eduardo Calvo.
// Copyright (c) 2024 Eduardo Calvo. Licensed under MIT: https://github.com/educlopez/smoothui/blob/main/LICENSE
// The body shader contains the MurmurHash3 finalizer (Austin Appleby, public domain) and the
// OkLab transform matrices (Björn Ottosson, public domain).
//
// One shared WebGL2 context draws every orb's body (browsers allow only a few contexts per page); each orb copies
// it into its own 2D canvas and draws the face on top. One requestAnimationFrame loop drives all orbs at the
// frame rates of the Swift app: 30 fps while working, 20 at rest, 15 in the background (only working orbs move).

import { useEffect, useRef } from 'react'

/**
 * Swift's moods (idle, listening, thinking, writing, tool, happy, waiting, sleeping, error) plus the runtime's
 * names: 'working' = tool, 'speaking' = writing.
 */
export type OrbMood = 'idle' | 'thinking' | 'working' | 'waiting' | 'happy' | 'error' | 'listening' | 'speaking' | 'writing' | 'tool' | 'sleeping'
type CoreMood = 'idle' | 'listening' | 'thinking' | 'writing' | 'tool' | 'happy' | 'waiting' | 'sleeping' | 'error'
const core = (m: OrbMood): CoreMood => (m === 'working' ? 'tool' : m === 'speaking' ? 'writing' : m)

export const orbMoods: CoreMood[] = ['idle', 'listening', 'thinking', 'writing', 'tool', 'happy', 'waiting', 'sleeping', 'error']

/** Eye styles (OrbFace). */
export const orbFaces: { id: string; label: string }[] = [
  { id: 'classic', label: 'Klassisch' },
  { id: 'round', label: 'Kulleraugen' },
  { id: 'dots', label: 'Pünktchen' }
]

/** Status text and colour of a mood (Presence.swift). */
export function presenceOf(mood: OrbMood): { mood: OrbMood; label: string; short: string; color: string } {
  const p = (label: string, color: string): { mood: OrbMood; label: string; short: string; color: string } =>
    ({ mood, label, short: label, color })
  switch (mood) {
    case 'thinking': return p('denkt nach', 'var(--secondary)')
    case 'writing': return p('schreibt …', 'var(--secondary)')
    case 'speaking': return p('spricht', 'var(--secondary)')
    case 'listening': return p('hört zu', 'var(--accent)')
    case 'tool': case 'working': return p('arbeitet', 'var(--secondary)')
    case 'waiting': return { mood, label: 'wartet auf dich', short: 'wartet', color: 'var(--waiting)' }
    case 'happy': return p('fertig', 'var(--ready)')
    case 'error': return p('Fehler', 'var(--error)')
    case 'sleeping': return p('pausiert', 'var(--muted)')
    default: return p('bereit', 'var(--muted)')
  }
}

/** An agent's mood: its live activity, or resting / paused. */
export const agentMood = (status: string, activity?: OrbMood | null): OrbMood =>
  !activity || activity === 'idle' ? (status === 'paused' ? 'sleeping' : 'idle') : activity

/** Moods in which an orb keeps moving (also behind other windows). */
export const isLively = (m: OrbMood): boolean => ['listening', 'thinking', 'writing', 'tool', 'error'].includes(core(m))

/** Stable per-agent offset for the animation clock (Agent.animationSeed). */
export function orbSeed(id: string): number {
  let s = 0
  for (const ch of id.toUpperCase()) s += ch.codePointAt(0) ?? 0
  return (s % 997) / 97
}

// MARK: - Expression and motion (OrbPose)

interface EyeShape { h: number; w: number; rot: number; dy: number; arc: number }
const eye = (h: number, w = 1, rot = 0, dy = 0, arc = 0): EyeShape => ({ h, w, rot, dy, arc })
const mixEye = (a: EyeShape, b: EyeShape, k: number): EyeShape => ({
  h: a.h + (b.h - a.h) * k, w: a.w + (b.w - a.w) * k, rot: a.rot + (b.rot - a.rot) * k, dy: a.dy + (b.dy - a.dy) * k, arc: a.arc + (b.arc - a.arc) * k
})

interface Motion { dx: number; dy: number; rot: number; sx: number; sy: number; energy: number }
const still = (): Motion => ({ dx: 0, dy: 0, rot: 0, sx: 1, sy: 1, energy: 0 })
const mixMotion = (a: Motion, b: Motion, k: number): Motion => ({
  dx: a.dx + (b.dx - a.dx) * k, dy: a.dy + (b.dy - a.dy) * k, rot: a.rot + (b.rot - a.rot) * k,
  sx: a.sx + (b.sx - a.sx) * k, sy: a.sy + (b.sy - a.sy) * k, energy: a.energy + (b.energy - a.energy) * k
})

interface Pose { left: EyeShape; right: EyeShape; dizzy: number; lid: number; m: Motion; saturation: number }

const hash = (x: number): number => { const v = Math.sin(x * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v) }
const wave = (t: number, period: number, phase = 0): number => 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period + phase))
const symmetric = (h: number, w = 1, rot = 0, dy = 0, arc = 0): [EyeShape, EyeShape] => [eye(h, w, rot, dy, arc), eye(h, w, -rot, dy, arc)]

function expression(m: CoreMood): [EyeShape, EyeShape] {
  switch (m) {
    case 'listening': return symmetric(1.2, 1.05, 0, -1)                 // alert
    case 'thinking': return [eye(1), eye(0.45, 1.1, -14)]               // doubtful
    case 'writing': case 'tool': return symmetric(0.55, 1.05)           // focused
    case 'happy': return symmetric(0.12, 1.25, 0, 2, 1)                 // content: ^ ^
    case 'waiting': return symmetric(0.62, 0.72, 0, -3)                 // surprised
    case 'sleeping': return symmetric(0.1, 1.3, 0, 3, -1)               // shut, drowsy
    default: return symmetric(1)                                        // neutral (idle, error)
  }
}
const saturationOf = (m: CoreMood): number => (m === 'sleeping' ? 0.6 : m === 'error' ? 0.3 : 1)

function keyframes(f: number, times: number[], values: number[]): number {
  if (!(f > 0 && f < 1)) return values[values.length - 1]
  for (let i = 1; i < times.length; i++) {
    if (f <= times[i]) {
      const k = (f - times[i - 1]) / (times[i] - times[i - 1])
      const e = k * k * (3 - 2 * k)
      return values[i - 1] + (values[i] - values[i - 1]) * e
    }
  }
  return values[values.length - 1]
}

function motion(mood: CoreMood, t: number, since: number, amplitude: number): Motion {
  const m = still()
  switch (mood) {
    case 'idle': m.dy = -1.5 * wave(t, 3.2); break
    case 'listening': {
      // Breathes with the voice; without a live level, a calm simulated breath.
      const level = amplitude > 0.01 ? Math.min(1, amplitude) : 0.25 * wave(t, 2.4)
      m.sx = 1 + level * 0.07; m.sy = m.sx; m.dy = -level * 2; m.energy = level
      break
    }
    case 'thinking': m.dy = -1.5 * wave(t, 3.2); m.rot = -2 * Math.sin(2 * Math.PI * t / 3.2); m.energy = 0.6; break
    case 'writing': m.dy = -1 * wave(t, 0.9); m.energy = 0.4; break
    case 'tool': m.dy = -1 * wave(t, 1.1); m.rot = -3; m.energy = 0.4; break
    case 'happy': {
      // A hop on arrival, then again every few seconds.
      const f = (since % 3) / 0.85
      const times = [0, 0.12, 0.4, 0.62, 0.82, 1.0]
      m.sx = keyframes(f, times, [1, 1.08, 0.94, 1.04, 0.99, 1])
      m.sy = keyframes(f, times, [1, 0.9, 1.08, 0.95, 1.02, 1])
      m.dy = keyframes(f, times, [0, 3, -9, 0, -3, 0])
      break
    }
    case 'waiting': m.dy = -2 * wave(t, 2.8); m.rot = 6 * Math.sin(2 * Math.PI * t / 1.4); break
    case 'sleeping': { const k = wave(t, 3.6); m.sy = 1 - 0.03 * k; m.sx = 1 + 0.03 * k; m.dy = k; break }
    case 'error': {
      // One dizzy wobble; the spiral eyes stay.
      const f = since / 1.05
      const times = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1]
      m.rot = keyframes(f, times, [0, -11, 9, -7, 5, -3, 0])
      m.dx = keyframes(f, times, [0, -5, 4, -3, 2, -1, 0])
      break
    }
  }
  return m
}

/** Snap shut, ease back open; now and then a double blink. */
function lid(t: number, seed: number): number {
  const slot = Math.floor(t / 4.4)
  const start = slot * 4.4 + 0.4 + 3.4 * hash(slot + seed * 0.37)
  const dbl = hash(slot + 0.5) < 0.25
  const one = (tau: number): number => {
    if (tau < 0 || tau > 0.23) return 1
    if (tau < 0.07) { const k = tau / 0.07; return 1 - 0.92 * k * k }
    const k = (tau - 0.07) / 0.16
    return 0.08 + 0.92 * (1 - (1 - k) * (1 - k) * (1 - k))
  }
  const tau = t - start
  return dbl ? Math.min(one(tau), one(tau - 0.2)) : one(tau)
}

function makePose(mood: CoreMood, from: CoreMood | null, blend: number, t: number, since: number, amplitude: number, animated: boolean, seed: number): Pose {
  let [l, r] = expression(mood)
  let m = animated ? motion(mood, t, since, amplitude) : still()
  let sat = saturationOf(mood)
  let dizzy = mood === 'error' ? 1 : 0
  if (from) {
    const [fl, fr] = expression(from)
    l = mixEye(fl, l, blend); r = mixEye(fr, r, blend)
    if (animated) m = mixMotion(motion(from, t, 99, amplitude), m, blend)
    sat = saturationOf(from) + (sat - saturationOf(from)) * blend
    dizzy = (from === 'error' ? 1 - blend : 0) + (mood === 'error' ? blend : 0)
  }
  const shut = mood === 'sleeping' || mood === 'happy' || mood === 'error'
  return { left: l, right: r, dizzy, lid: animated && !shut ? lid(t, seed) : 1, m, saturation: sat }
}

// MARK: - Face (OrbFaceRenderer)

const GAZE_RANGE = 5.5
const EYE_OFFSET = 16, EYE_Y = 44, EYE_W = 11, EYE_H = 26, EYE_R = 5.5
const INK = '#151516'
const faceBase = (face: string): { w: number; h: number } =>
  face === 'round' ? { w: 1.45, h: 0.62 } : face === 'dots' ? { w: 0.85, h: 0.36 } : { w: 1, h: 1 }

/** A ~1.25-turn swirl; spun in place it reads as dizzy. */
const spiral = (): Path2D => {
  const p = new Path2D()
  p.moveTo(0, 0)
  p.bezierCurveTo(-0.6, -4, 5, -5, 6, -0.6)
  p.bezierCurveTo(7, 4.5, 1, 8, -4, 6)
  p.bezierCurveTo(-9, 4.5, -9.5, -2, -6, -6)
  return p
}
let spiralPath: Path2D | null = null

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  c.beginPath()
  c.moveTo(x + rr, y)
  c.arcTo(x + w, y, x + w, y + h, rr)
  c.arcTo(x + w, y + h, x, y + h, rr)
  c.arcTo(x, y + h, x, y, rr)
  c.arcTo(x, y, x + w, y, rr)
  c.closePath()
}

/** Draws in a 100-unit face box centred at the current origin (already scaled to units). */
function drawFace(c: CanvasRenderingContext2D, pose: Pose, face: string, gaze: { x: number; y: number }, t: number): void {
  c.translate(-50, -50)
  if (pose.dizzy < 0.99) {
    c.save()
    c.globalAlpha = 1 - pose.dizzy
    for (const side of [-1, 1]) {
      const shape = side < 0 ? pose.left : pose.right
      const closed = shape.h <= 0.2
      const base = faceBase(face)
      const w = EYE_W * shape.w * (closed ? Math.max(base.w, 1) : base.w)
      const h = Math.max(0.5, EYE_H * shape.h * (closed ? 1 : base.h) * pose.lid)
      const cx = 50 + side * EYE_OFFSET + gaze.x
      const cy = EYE_Y + EYE_H / 2 + shape.dy + gaze.y
      const rx = Math.min(EYE_R * shape.w * (closed ? 1 : base.w), h / 2)
      c.save()
      c.translate(cx, cy)
      c.rotate((shape.rot * Math.PI) / 180)
      if (closed && Math.abs(shape.arc) > 0.05) {
        // Shut eye as a curved stroke: up for content, down for asleep.
        c.beginPath()
        c.moveTo(-w / 2, 0)
        c.quadraticCurveTo(0, -shape.arc * w * 0.7, w / 2, 0)
        c.strokeStyle = INK; c.lineWidth = 3.2; c.lineCap = 'round'
        c.stroke()
      } else {
        roundRect(c, -w / 2, -h / 2, w, h, rx)
        c.fillStyle = INK
        c.fill()
      }
      c.restore()
    }
    c.restore()
  }
  if (pose.dizzy > 0.01) {
    spiralPath ??= spiral()
    c.save()
    c.globalAlpha = pose.dizzy
    for (const side of [-1, 1]) {
      c.save()
      c.translate(50 + side * EYE_OFFSET, EYE_Y + EYE_H / 2)
      c.rotate(2 * Math.PI * side * ((t / 2.4) % 1))
      c.scale(1.5, 1.5)
      c.strokeStyle = INK; c.lineWidth = 3; c.lineCap = 'round'
      c.stroke(spiralPath)
      c.restore()
    }
    c.restore()
  }
}

// MARK: - Body palette (OrbPalette)

const RAD = 0.86
const SPHERE = 0.88
type Vec3 = [number, number, number]

function hexRGB(hex: string): Vec3 {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h.slice(0, 6), 16)
  if (Number.isNaN(n)) return [1, 1, 1]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function cssColorRGB(color: string): Vec3 {
  if (color.startsWith('#')) return hexRGB(color)
  // var(--…), rgb(), names: let the browser resolve it.
  const probe = document.createElement('span')
  probe.style.color = color
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const c = getComputedStyle(probe).color
  probe.remove()
  const m = c.match(/[\d.]+/g)
  return m && m.length >= 3 ? [Number(m[0]) / 255, Number(m[1]) / 255, Number(m[2]) / 255] : [1, 1, 1]
}

function oklab([r0, g0, b0]: Vec3): Vec3 {
  const lin = (u: number): number => (u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4))
  const r = lin(r0), g = lin(g0), b = lin(b0)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

/** Agent colour → two OkLab stops: the colour itself and a pale edge of the same hue. */
function stops(color: string, mono: boolean): [Vec3, Vec3] {
  if (mono) return [[0.8, 0, -0.005], [0.99, 0, 0]]
  let lab = oklab(cssColorRGB(color))
  const chroma = Math.max(0.0001, Math.hypot(lab[1], lab[2]))
  const hue = [lab[1] / chroma, lab[2] / chroma]
  // Pastel agent colours wash out against the pale edge: deepen and saturate the body stop. Greys stay grey.
  if (chroma > 0.03) {
    const c = Math.max(chroma, 0.17)
    lab = [Math.min(lab[0], 0.7), hue[0] * c, hue[1] * c]
  }
  const ec = Math.min(chroma, 0.02)
  return [lab, [0.97, hue[0] * ec, hue[1] * ec]]
}

// MARK: - Shared WebGL body renderer (Orb.metal)

const VERT = `#version 300 es
in vec2 a; out vec2 v;
void main() { v = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float; precision highp int;
in vec2 v; out vec4 o;
uniform vec2 uSize; uniform float uPhase; uniform vec3 uLab0; uniform vec3 uLab1;
uniform float uFlow; uniform float uTurb; uniform float uFeather; uniform float uGrain; uniform float uSat;
const float TAU = 6.28318530718;
const float RAD = 0.86;
uint hashU(uint x) { x ^= x >> 16u; x *= 0x85EBCA6Bu; x ^= x >> 13u; x *= 0xC2B2AE35u; x ^= x >> 16u; return x; }
uint hashU2(uvec2 p) { return hashU(p.x * 0x9E3779B9u ^ hashU(p.y)); }
uint hashU3(uvec3 p) { return hashU(p.x * 0x9E3779B9u ^ hashU(p.y) ^ hashU(p.z) * 0x27D4EB2Fu); }
float rand2(ivec2 p) { return float(hashU2(uvec2(p + ivec2(4096))) >> 8u) / 16777216.0; }
float rand3(ivec3 p) { return float(hashU3(uvec3(p + ivec3(4096))) >> 8u) / 16777216.0; }
float vnoise(vec2 p) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rand2(i), rand2(i + ivec2(1, 0)), u.x), mix(rand2(i + ivec2(0, 1)), rand2(i + ivec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int k = 0; k < 3; k++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s / 0.875; }
vec2 flowField(vec2 p, float phase) {
  float ang = TAU * vnoise(p + 11.3) + phase; float mag = 0.35 + 0.65 * vnoise(p + 27.9);
  return vec2(cos(ang), sin(ang)) * mag;
}
vec3 paletteLab(float t, vec3 lab0, vec3 lab1) {
  float x = clamp(0.5 + 0.5 * cos(TAU * t), 0.0, 1.0);
  vec3 lab = mix(lab0, lab1, x);
  float ang = TAU * (t * 2.0 + 0.123);
  lab.yz += 0.17 * length(lab.yz) * vec2(sin(ang), cos(ang * 1.37 + 1.1));
  float ch = length(lab.yz);
  if (ch > 0.33) { lab.yz *= 0.33 / ch; }
  return lab;
}
vec3 oklabToLinear(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  vec3 lms = vec3(l_ * l_ * l_, m_ * m_ * m_, s_ * s_ * s_);
  return mat3(vec3(4.0767416621, -1.2684380046, -0.0041960863), vec3(-3.3077115913, 2.6097574011, -0.7034186147),
              vec3(0.2309699292, -0.3413193965, 1.7076147010)) * lms;
}
vec3 linearToSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 lo = c * 12.92; vec3 hi = 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}
void main() {
  vec2 position = vec2(v.x, 1.0 - v.y) * uSize;   // y down, like the Metal version
  vec2 uv = (position * 2.0 - uSize) / min(uSize.x, uSize.y);
  uv /= RAD;
  float r = length(uv);
  if (r > 1.0 + uFeather) { o = vec4(0.0); return; }
  vec2 pd = uv / max(r, 1.0);
  float z = sqrt(max(1.0 - dot(pd, pd), 0.0));
  vec3 n = vec3(pd, z);
  const float refractK = 0.25, scaleN = 1.45 / 3.0, shift = 0.23;
  vec2 p0 = (pd - n.xy * refractK) * scaleN;
  vec2 p1 = p0 + uFlow * flowField(p0, uPhase);
  vec2 p2 = p1 + uTurb * flowField(p1 * 1.7 + 5.2, uPhase);
  float t = mix(0.5, fbm(p2 + 3.7), 1.35) + shift;
  vec3 lab = paletteLab(t, uLab0, uLab1);
  float d = 0.8 * 0.05 * r * r;
  vec3 base = vec3(oklabToLinear(paletteLab(t - d, uLab0, uLab1)).r, oklabToLinear(lab).g, oklabToLinear(paletteLab(t + d, uLab0, uLab1)).b);
  base = max(base, 0.0);
  vec3 L = normalize(vec3(-0.6, -1.0, 0.65));
  vec3 col = mix(base, vec3(clamp(dot(n, L), 0.0, 1.0)), 0.05);
  vec2 op = pd + L.xy * 0.45;
  col += 0.38 * exp(-dot(op, op) * 2.2) * base;
  vec3 halfV = normalize(L + vec3(0.0, 0.0, 1.0));
  col += pow(1.0 - n.z, 8.0) * 1.3 + pow(max(dot(n, halfV), 0.0), 24.3) * 0.2;
  vec3 outCol = linearToSrgb(col);
  float body = 1.0 - smoothstep(1.0 - uFeather, 1.0, r);
  int frame = int(uPhase / TAU * 24.0);
  outCol += (rand3(ivec3(ivec2(position * 2.0), frame)) - 0.5) * (uGrain * 0.1 + 1.0 / 255.0);
  outCol = clamp(outCol, 0.0, 1.0);
  float lum = dot(outCol, vec3(0.2126, 0.7152, 0.0722));
  outCol = mix(vec3(lum), outCol, uSat);
  o = vec4(outCol * body, body);   // premultiplied
}`

interface Body { canvas: HTMLCanvasElement; px: number }

class BodyRenderer {
  private canvas = document.createElement('canvas')
  private gl: WebGL2RenderingContext | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}
  private failed = false

  private setUp(): boolean {
    if (this.gl) return true
    if (this.failed) return false
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true, antialias: false })
    if (!gl) { this.failed = true; return false }
    const sh = (type: number, src: string): WebGLShader | null => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('[orb] shader', gl.getShaderInfoLog(s)); return null }
      return s
    }
    const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG)
    if (!vs || !fs) { this.failed = true; return false }
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs); gl.attachShader(prog, fs)
    gl.bindAttribLocation(prog, 0, 'a')
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('[orb] link', gl.getProgramInfoLog(prog)); this.failed = true; return false }
    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.disable(gl.BLEND)
    for (const n of ['uSize', 'uPhase', 'uLab0', 'uLab1', 'uFlow', 'uTurb', 'uFeather', 'uGrain', 'uSat']) this.u[n] = gl.getUniformLocation(prog, n)
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null })
    this.canvas.addEventListener('webglcontextrestored', () => { this.u = {}; this.gl = null })
    this.gl = gl
    return true
  }

  /** Draws the body into the bottom-left `px`² of the shared canvas. Null without WebGL2. */
  render(px: number, phase: number, lab0: Vec3, lab1: Vec3, energy: number, featherPx: number, grain: number, sat: number): Body | null {
    if (!this.setUp() || !this.gl) return null
    const gl = this.gl
    if (this.canvas.width < px || this.canvas.height < px) {
      const s = Math.max(px, this.canvas.width, 128)
      this.canvas.width = s; this.canvas.height = s
    }
    gl.viewport(0, 0, px, px)
    gl.uniform2f(this.u.uSize, px, px)
    gl.uniform1f(this.u.uPhase, phase)
    gl.uniform3f(this.u.uLab0, ...lab0)
    gl.uniform3f(this.u.uLab1, ...lab1)
    gl.uniform1f(this.u.uFlow, 0.6 + energy * 0.36)
    gl.uniform1f(this.u.uTurb, 0.4 + energy * 0.32)
    gl.uniform1f(this.u.uFeather, featherPx)
    gl.uniform1f(this.u.uGrain, grain)
    gl.uniform1f(this.u.uSat, sat)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    return { canvas: this.canvas, px }
  }
}

// MARK: - One orb on screen

interface OrbProps { color: string; size: number; mood: OrbMood; face: string; animated: boolean; seed: number; mono: boolean; gaze: boolean; amplitude: number }

const BLEND = 0.3
/** The 2D canvas is larger than `size`: room for motion and the shadow. */
const PAD = 0.2
/** Seconds since the Mac's reference date, like `timeIntervalSinceReferenceDate`. */
const clock = (): number => Date.now() / 1000 - 978_307_200

class OrbInstance {
  props: OrbProps
  visible = false
  private ctx: CanvasRenderingContext2D | null
  private fromMood: CoreMood | null = null
  private mood: CoreMood
  private changedAt = -1e9
  private lastFrame = 0
  private gazePt = { x: 0, y: 0 }
  private lastT: number | null = null
  private cachedColor = ''
  private cachedMono = false
  private cachedStops: [Vec3, Vec3] = [[0, 0, 0], [0, 0, 0]]
  dirty = true

  constructor(readonly canvas: HTMLCanvasElement, props: OrbProps) {
    this.props = props
    this.mood = core(props.mood)
    this.ctx = canvas.getContext('2d')
  }

  update(p: OrbProps): void {
    const m = core(p.mood)
    if (m !== this.mood) { this.fromMood = this.mood; this.mood = m; this.changedAt = clock() }
    this.props = p
    this.dirty = true
  }

  get lively(): boolean { return isLively(this.props.mood) }

  /** Whether the orb moves right now (window focus decides like the Swift app's WindowStage). */
  animating(active: boolean): boolean {
    return this.props.animated && !reducedMotion() && this.visible && (active || this.lively)
  }

  wantsFrame(now: number, active: boolean): boolean {
    if (!this.visible) return false
    if (this.animating(active)) {
      const fps = active ? (this.lively ? 30 : 20) : 15
      return now - this.lastFrame >= 1000 / fps - 2
    }
    return this.dirty
  }

  draw(now: number, active: boolean, bodies: BodyRenderer): void {
    this.lastFrame = now
    this.dirty = false
    const { size, color, mono, face, seed, amplitude } = this.props
    const ctx = this.ctx
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const full = size * (1 + 2 * PAD)
    const wantPx = Math.round(full * dpr)
    if (this.canvas.width !== wantPx) { this.canvas.width = wantPx; this.canvas.height = wantPx }
    const anim = this.animating(active)
    const nowT = clock()
    const t = anim ? nowT + seed : seed
    const since = anim ? nowT - this.changedAt : 99
    const raw = Math.min(1, since / BLEND)
    const blend = raw * raw * (3 - 2 * raw)
    const pose = makePose(this.mood, blend < 1 ? this.fromMood : null, blend, t, since, amplitude, anim, seed)
    const eyes = this.gazeAt(this.gazeTarget(t, anim), anim, t)
    const unit = (size * SPHERE) / 96

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.translate(full / 2 + pose.m.dx * unit, full / 2 + pose.m.dy * unit)
    ctx.rotate((pose.m.rot * Math.PI) / 180)
    ctx.scale(pose.m.sx, pose.m.sy)

    // Body
    const box = (size * SPHERE) / RAD
    if (color !== this.cachedColor || mono !== this.cachedMono) {
      this.cachedStops = stops(color, mono); this.cachedColor = color; this.cachedMono = mono
    }
    const px = Math.max(2, Math.round(box * dpr))
    const phase = ((t / 7) % 1) * 2 * Math.PI
    const feather = 1.5 / Math.max(1, ((size * SPHERE) / 2) * dpr)
    const body = bodies.render(px, phase < 0 ? phase + 2 * Math.PI : phase, this.cachedStops[0], this.cachedStops[1], pose.m.energy, feather, size >= 48 ? 0.6 : 0, pose.saturation)
    if (size >= 14) {
      ctx.shadowColor = 'rgba(0,0,0,0.28)'
      ctx.shadowBlur = size * 0.08 * dpr * 1.5
      ctx.shadowOffsetY = size * 0.05 * dpr
    }
    if (body) {
      ctx.drawImage(body.canvas, 0, body.canvas.height - body.px, body.px, body.px, -box / 2, -box / 2, box, box)
    } else {
      // No WebGL2: a lit gradient in the agent's colour.
      const r = (size * SPHERE) / 2
      const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r)
      const base = mono ? '#D8D8DC' : color
      g.addColorStop(0, `color-mix(in srgb, ${base} 35%, white)`)
      g.addColorStop(0.6, base)
      g.addColorStop(1, `color-mix(in srgb, ${base} 70%, white)`)
      ctx.fillStyle = g
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill()
    }
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0

    // Face
    ctx.scale(unit, unit)
    drawFace(ctx, pose, face, eyes, t)
  }

  /** Where the eyes want to look, in face units (±5.5 is full deflection). */
  private gazeTarget(t: number, anim: boolean): { x: number; y: number } {
    if (!anim) return { x: 0, y: 0 }
    const range = GAZE_RANGE
    const seed = this.props.seed
    switch (this.mood) {
      case 'thinking': {
        // Saccades: away and up, the way people search.
        const targets = [[-1, -1], [1, -1], [-0.6, -0.4], [0.8, -0.9]]
        const slot = Math.floor((t + seed) / 1.05)
        const p = targets[((slot % 4) + 4) % 4]
        return { x: p[0] * range, y: p[1] * range }
      }
      case 'writing': return { x: 1.5, y: 2 }
      case 'tool': return { x: 2.5, y: 2.5 }
      case 'happy': case 'sleeping': case 'error': return { x: 0, y: 0 }
      default: {
        if (this.props.gaze && pointer) {
          const r = this.canvas.getBoundingClientRect()
          const dx = pointer.x - (r.left + r.width / 2), dy = pointer.y - (r.top + r.height / 2)
          const reach = Math.min(1, Math.hypot(dx, dy) / 220) * range
          const angle = Math.atan2(dy, dx)
          return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach }
        }
        if (this.mood === 'listening') return { x: 0, y: 1.5 }
        // Idle without a pointer: an occasional glance around.
        const slot = Math.floor(t / 3.7)
        if (hash(slot) < 0.55) return { x: 0, y: 0 }
        return { x: (hash(slot + 0.3) - 0.5) * 2 * range * 0.6, y: (hash(slot + 0.7) - 0.6) * range * 0.6 }
      }
    }
  }

  /** Eases toward the target like a damped spring (≈ 12/s). */
  private gazeAt(target: { x: number; y: number }, anim: boolean, now: number): { x: number; y: number } {
    if (!anim) { this.gazePt = { ...target }; this.lastT = null; return target }
    const dt = this.lastT === null ? 0 : Math.min(0.1, Math.max(0, now - this.lastT))
    this.lastT = now
    const k = 1 - Math.exp(-dt * 12)
    this.gazePt.x += (target.x - this.gazePt.x) * k
    this.gazePt.y += (target.y - this.gazePt.y) * k
    return this.gazePt
  }
}

// MARK: - The loop

let pointer: { x: number; y: number } | null = null
let reduce: MediaQueryList | null = null
const reducedMotion = (): boolean => (reduce ??= matchMedia('(prefers-reduced-motion: reduce)')).matches

class OrbEngine {
  private orbs = new Set<OrbInstance>()
  private bodies = new BodyRenderer()
  private raf = 0
  private io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const orb = this.byCanvas.get(e.target as HTMLCanvasElement)
      if (orb) { orb.visible = e.isIntersecting; if (e.isIntersecting) orb.dirty = true }
    }
    this.kick()
  })
  private byCanvas = new Map<HTMLCanvasElement, OrbInstance>()
  private listening = false

  add(orb: OrbInstance): void {
    this.orbs.add(orb)
    this.byCanvas.set(orb.canvas, orb)
    this.io.observe(orb.canvas)
    this.listen()
    this.kick()
  }

  remove(orb: OrbInstance): void {
    this.orbs.delete(orb)
    this.byCanvas.delete(orb.canvas)
    this.io.unobserve(orb.canvas)
  }

  kick(): void { if (!this.raf) this.raf = requestAnimationFrame((n) => this.frame(n)) }

  private listen(): void {
    if (this.listening) return
    this.listening = true
    addEventListener('mousemove', (e) => { pointer = { x: e.clientX, y: e.clientY } }, { passive: true })
    document.documentElement.addEventListener('mouseleave', () => { pointer = null })
    const wake = (): void => { for (const o of this.orbs) o.dirty = true; this.kick() }
    addEventListener('focus', wake)
    addEventListener('blur', wake)
    document.addEventListener('visibilitychange', wake)
  }

  private frame(now: number): void {
    this.raf = 0
    const active = document.hasFocus()
    let again = false
    for (const orb of this.orbs) {
      if (orb.wantsFrame(now, active)) orb.draw(now, active, this.bodies)
      if (orb.animating(active)) again = true
    }
    if (again) this.kick()
  }
}

let engine: OrbEngine | null = null

/**
 * The animated orb face, `size` px square. Mood changes blend over ~0.3 s.
 * `animated: false` draws one still frame (long lists, small badges). `gaze` follows the pointer (single, large orbs).
 */
export function Orb({ color, size = 32, mood = 'idle', face = 'classic', animated = true, seed = 0, mono = false, gaze = false, amplitude = 0, title }: {
  color: string; size?: number; mood?: OrbMood; face?: string
  animated?: boolean; seed?: number; mono?: boolean; gaze?: boolean; amplitude?: number; title?: string
}): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const inst = useRef<OrbInstance | null>(null)
  const props: OrbProps = { color, size, mood, face, animated, seed, mono, gaze, amplitude }

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    engine ??= new OrbEngine()
    const o = new OrbInstance(canvas, props)
    inst.current = o
    engine.add(o)
    return () => { engine?.remove(o); inst.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    inst.current?.update(props)
    engine?.kick()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color, size, mood, face, animated, seed, mono, gaze, amplitude])

  const sleeping = core(mood) === 'sleeping'
  const full = size * (1 + 2 * PAD)
  return (
    <div title={title} aria-hidden style={{
      width: size, height: size, flex: 'none', position: 'relative', pointerEvents: title ? undefined : 'none',
      opacity: sleeping ? 0.65 : 1, transition: 'opacity 400ms ease-in-out'
    }}>
      <canvas ref={ref} style={{ position: 'absolute', left: -size * PAD, top: -size * PAD, width: full, height: full, pointerEvents: 'none' }} />
    </div>
  )
}

/** Piko's pale logo orb (top of the rail). */
export function LogoOrb({ size, animated = true }: { size: number; animated?: boolean }): React.JSX.Element {
  return <Orb color="#FFFFFF" mono size={size} animated={animated} face="classic" />
}
