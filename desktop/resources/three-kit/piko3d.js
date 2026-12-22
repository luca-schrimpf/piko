// Piko 3D-Baukasten: Bühne mit weichem Licht, Grundformen, Bewegungskurven, Sprechen und Untertitel.
// Figuren stehen in figuren.js. Einheiten: Meter. Blickrichtung aller Figuren: +Z (zur Kamera).
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js'
export { THREE }

// MARK: Bühne. Jedes Bild ist der Mittelwert vieler Teilbilder mit leicht versetztem Licht: weiche Schatten,
// dunkle Ecken und glatte Kanten entstehen echt aus dem Licht, ohne Flimmern.

const VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }'
const ADD = 'uniform sampler2D a; uniform float k; varying vec2 vUv; void main(){ gl_FragColor=vec4(min(texture2D(a,vUv).rgb,vec3(6.))*k,1.); }'
const FINAL = `uniform sampler2D a, o; uniform float exposure, saturation, vignette, fade; varying vec2 vUv;
vec3 tone(vec3 c){ // Khronos PBR Neutral: Farben bleiben, wie sie gewählt sind
  float x=min(c.r,min(c.g,c.b)), off=x<.08?x-6.25*x*x:.04; c-=off; float p=max(c.r,max(c.g,c.b)); const float s=.76; if(p<s) return c;
  float d=1.-s, np=1.-d*d/(p+d-s); c*=np/p; float g=1.-1./(.15*(p-np)+1.); return mix(c,vec3(np),g); }
void main(){ vec3 c=texture2D(a,vUv).rgb*exposure; float l=dot(c,vec3(.2126,.7152,.0722)); c=max(vec3(0.),mix(vec3(l),c,saturation));
  vec2 q=vUv-.5; c*=1.-vignette*dot(q,q)*2.; c=tone(c); c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); c*=fade;
  vec4 t=texture2D(o,vUv); c=mix(c,t.rgb/max(t.a,.001),t.a);
  c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.; gl_FragColor=vec4(c,1.); }`

export class Stage {
  constructor({ w, h, samples = 20 }) {
    this.w = w; this.h = h; this.samples = samples
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }))
    r.setSize(w, h, false); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NoToneMapping; r.autoClear = true
    const gl = r.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info')
    this.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'WebGL'
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#f7e8cf')
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.05, 60)
    /** Licht: Hauptlicht (Richtung, Stärke, Weichheit), Umgebungslicht von oben und ein wenig Aufhellung. */
    this.light = { from: [-2.2, 4.2, 3.4], power: 2.35, color: '#fff1da', soft: 0.09, dome: 1.75, domeColor: '#fdf3ea', domeAxis: [0, 0.8, 0.6], fill: 1.15, fillSky: '#ffffff', fillGround: '#f3dcc0' }
    /** Bereich, in dem Schatten berechnet werden. Klein halten, dann sind sie scharf genug. */
    this.focus = { at: [0, 0.8, 0], span: 2.6 }
    this.lens = { blur: 0, distance: 3 }
    this.grade = { exposure: 1.2, saturation: 1.02, vignette: 0.16, fade: 1 }
    const lamp = () => {
      const l = new THREE.DirectionalLight('#fff', 1); l.castShadow = true; l.shadow.mapSize.set(2048, 2048); l.shadow.bias = -0.0004; l.shadow.normalBias = 0.012; l.shadow.radius = 2.5
      this.scene.add(l, l.target); return l
    }
    this.key = lamp(); this.dome = lamp(); this.fill = new THREE.HemisphereLight(); this.scene.add(this.fill)
    const float = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
    this.one = new THREE.WebGLRenderTarget(w, h, { ...float, depthBuffer: true })
    this.sum = new THREE.WebGLRenderTarget(w, h, { ...float, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false })
    this.end = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false })
    this.overlay = Object.assign(document.createElement('canvas'), { width: w, height: h })
    this.ink = this.overlay.getContext('2d'); this.overlayTexture = new THREE.CanvasTexture(this.overlay); this.overlayTexture.premultiplyAlpha = true
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    const quad = (fragmentShader, uniforms, extra) => { const s = new THREE.Scene(); const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra }); const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; s.add(q); s.u = uniforms; return s }
    this.addPass = quad(ADD, { a: { value: this.one.texture }, k: { value: 1 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true })
    this.endPass = quad(FINAL, { a: { value: this.sum.texture }, o: { value: this.overlayTexture }, exposure: { value: 1 }, saturation: { value: 1 }, vignette: { value: 0 }, fade: { value: 1 } })
    this.pixels = new Uint8Array(w * h * 4)
  }
  /** Kamera setzen: Standort, Blickpunkt, Öffnungswinkel, Neigung. */
  /** Grobe Pixel (Retro-Look): gerechnet wird nur `res` breit, mit harten Kanten, dann blockweise vergrößert. */
  retro(res = 360, samples = 8) {
    const lw = Math.min(this.w, res), lh = Math.round((lw * this.h) / this.w)
    this.low = { w: lw, h: lh, pixels: new Uint8Array(lw * lh * 4) }
    this.samples = Math.min(this.samples, samples)
    for (const t of [this.one, this.sum, this.end]) t.setSize(lw, lh)
  }
  look(from, at, fov = 32, roll = 0) {
    const c = this.camera; c.position.set(...from); c.fov = fov; c.up.set(0, 1, 0); c.lookAt(...at); c.rotateZ(roll); c.updateProjectionMatrix()
    this.lens.distance = c.position.distanceTo(new THREE.Vector3(...at))
  }
  aim(l, dir) {
    const { at, span } = this.focus, c = l.shadow.camera
    l.target.position.set(...at); l.position.set(at[0] + dir.x * 14, at[1] + dir.y * 14, at[2] + dir.z * 14); l.target.updateMatrixWorld()
    if (c.right !== span) { c.left = -span; c.right = span; c.top = span; c.bottom = -span; c.near = 1; c.far = 30; c.updateProjectionMatrix() }
  }
  render() {
    const { renderer: r, camera: c, light: L, samples: n, lens, w, h } = this, golden = Math.PI * (3 - Math.sqrt(5))
    if (this.overlayDirty !== false) this.overlayTexture.needsUpdate = true
    const main = new THREE.Vector3(...L.from).normalize(), side = new THREE.Vector3().crossVectors(main, new THREE.Vector3(0.1, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(side, main)
    const axis = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...L.domeAxis).normalize())
    this.key.color.set(L.color); this.key.intensity = L.power; this.dome.color.set(L.domeColor); this.dome.intensity = L.dome
    this.fill.color.set(L.fillSky); this.fill.groundColor.set(L.fillGround); this.fill.intensity = L.fill
    c.updateMatrixWorld(true); const home = c.position.clone(), right = new THREE.Vector3().setFromMatrixColumn(c.matrixWorld, 0), top = new THREE.Vector3().setFromMatrixColumn(c.matrixWorld, 1)
    r.setRenderTarget(this.sum); r.setClearColor(0, 1); r.clear()
    this.addPass.u.k.value = 1 / n
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n, a = i * golden, d = Math.sqrt(u) * L.soft
      this.aim(this.key, main.clone().addScaledVector(side, Math.cos(a) * d).addScaledVector(up, Math.sin(a) * d).normalize())
      const y = Math.sqrt(1 - u * 0.96), q = Math.sqrt(1 - y * y), b = a * 1.7 + 1
      const v = new THREE.Vector3(Math.cos(b) * q, y, Math.sin(b) * q).applyQuaternion(axis); v.y = Math.max(v.y, 0.12); this.aim(this.dome, v.normalize())
      c.position.copy(home)
      if (!this.low) c.setViewOffset(w, h, ((i * 0.7548777) % 1) - 0.5, ((i * 0.5698403) % 1) - 0.5, w, h)
      if (lens.blur) {
        const x = Math.cos(a) * Math.sqrt(u) * lens.blur, z = Math.sin(a) * Math.sqrt(u) * lens.blur, e = c.projectionMatrix.elements
        c.position.addScaledVector(right, x).addScaledVector(top, z); e[8] -= (e[0] * x) / lens.distance; e[9] -= (e[5] * z) / lens.distance; c.projectionMatrixInverse.copy(c.projectionMatrix).invert()
      }
      r.setRenderTarget(this.one); r.autoClear = true; r.render(this.scene, c)
      r.autoClear = false; r.setRenderTarget(this.sum); r.render(this.addPass, this.quadCam); r.autoClear = true
    }
    c.position.copy(home); c.clearViewOffset()
    for (const k of ['exposure', 'saturation', 'vignette', 'fade']) this.endPass.u[k].value = this.grade[k]
    r.setRenderTarget(this.end); r.render(this.endPass, this.quadCam)
    const low = this.low
    r.readRenderTargetPixels(this.end, 0, 0, low?.w ?? w, low?.h ?? h, low?.pixels ?? this.pixels); r.setRenderTarget(null)
    if (low) {
      const from = new Uint32Array(low.pixels.buffer), to = new Uint32Array(this.pixels.buffer), col = Int32Array.from({ length: w }, (_, x) => Math.floor((x * low.w) / w))
      for (let y = 0; y < h; y++) { const row = Math.floor((y * low.h) / h) * low.w; for (let x = 0; x < w; x++) to[y * w + x] = from[row + col[x]] }
    }
    return this.pixels
  }
}

// MARK: Material und Grundformen

const mats = new Map()
/** Mattes Material je Farbe, wird wiederverwendet. */
export function mat(color, rough = 0.62, extra) {
  const key = color + rough + (extra ? JSON.stringify(extra) : '')
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra }))
  return mats.get(key)
}
export function mesh(geo, material, pos, parent) {
  const m = new THREE.Mesh(geo, typeof material === 'string' ? mat(material) : material); m.castShadow = m.receiveShadow = true
  if (pos) m.position.set(...pos); parent?.add(m); return m
}
export const group = (parent, pos) => { const g = new THREE.Group(); if (pos) g.position.set(...pos); parent?.add(g); return g }
export const box = (w, h, d, r, material, pos, parent) => mesh(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2)), material, pos, parent)
const unitBall = new THREE.SphereGeometry(1, 32, 24)
export const ball = (r, material, pos, parent) => { const m = mesh(unitBall, material, pos, parent); Array.isArray(r) ? m.scale.set(...r) : m.scale.setScalar(r); return m }
export const cyl = (r1, r2, h, material, pos, parent) => mesh(new THREE.CylinderGeometry(r1, r2, h, 72), material, pos, parent)
export const capsule = (r, len, material, pos, parent) => mesh(new THREE.CapsuleGeometry(r, len, 8, 20), material, pos, parent)
export const ring = (R, r, material, pos, parent, arc) => mesh(new THREE.TorusGeometry(R, r, 14, 48, arc), material, pos, parent)
/** Weicher Körper zwischen Kugel (n = 2) und Quader (n = 5). `shape(dir)` liefert einen Faktor je Richtung, `taper` macht oben schmaler. */
export function blob(a, b, c, n, material, pos, parent, { taper = 0, shape, seg = 48 } = {}) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75)), p = g.attributes.position, q = g.attributes.normal, v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize()
    let r = (Math.abs(v.x / a) ** n + Math.abs(v.y / b) ** n + Math.abs(v.z / c) ** n) ** (-1 / n)
    const x = v.x * r, y = v.y * r, z = v.z * r
    q.setXYZ(i, ...new THREE.Vector3(Math.sign(x) * Math.abs(x / a) ** (n - 1) / a, Math.sign(y) * Math.abs(y / b) ** (n - 1) / b, Math.sign(z) * Math.abs(z / c) ** (n - 1) / c).normalize().toArray())
    const s = shape ? shape(v) : 1, k = 1 - (taper * y) / b
    p.setXYZ(i, x * s * k, y * s, z * s * k)
  }
  if (shape) { g.computeVertexNormals(); smoothSeam(g) }
  return mesh(g, material, pos, parent)
}
function smoothSeam(g) {
  const { widthSegments: w, heightSegments: h } = g.parameters, q = g.attributes.normal
  for (let y = 0; y <= h; y++) { const i = y * (w + 1), j = i + w, v = new THREE.Vector3().fromBufferAttribute(q, i).add(new THREE.Vector3().fromBufferAttribute(q, j)).normalize(); q.setXYZ(i, v.x, v.y, v.z); q.setXYZ(j, v.x, v.y, v.z) }
}
/** Schlauch entlang von Punkten mit eigener Dicke je Stelle (0…1): Haarsträhnen, Henkel, Kabel. */
export function tube(points, radius, material, parent, seg = 40) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(curve, seg, 1, 16), p = g.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3()
  for (let i = 0; i <= seg; i++) { curve.getPointAt(i / seg, c); const r = typeof radius === 'function' ? radius(i / seg) : radius; for (let j = 0; j <= 16; j++) { const k = i * 17 + j; v.fromBufferAttribute(p, k).sub(c).multiplyScalar(r).add(c); p.setXYZ(k, v.x, v.y, v.z) } }
  g.computeVertexNormals(); return mesh(g, material, null, parent)
}
/** Bild aus Code auf einer Fläche: Schilder, Zettel, Uhren. `draw(ctx, w, h)` zeichnet auf ein Canvas. */
export function sign(w, h, draw, pos, parent, { px = 900, rough = 0.8, glow = 0, alpha = false } = {}) {
  const c = document.createElement('canvas'); c.width = Math.round((px * w) / Math.max(w, h)); c.height = Math.round((px * h) / Math.max(w, h))
  const g = c.getContext('2d'), t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: rough, transparent: alpha, ...(glow ? { emissive: '#fff', emissiveMap: t, emissiveIntensity: glow } : {}) })
  const s = mesh(new THREE.PlaneGeometry(w, h), m, pos, parent); if (alpha) s.castShadow = false
  s.redraw = (d = draw) => { g.clearRect(0, 0, c.width, c.height); d(g, c.width, c.height); t.needsUpdate = true }; s.redraw(); return s
}
export const FONT = '"Arial Rounded MT Bold", "Nunito Black", "Segoe UI Black", "Arial Black", sans-serif'

// MARK: Bewegung. Alles ist eine Funktion der Zeit, nichts merkt sich das vorige Bild.

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const mix = (a, b, k) => (Array.isArray(a) ? a.map((x, i) => mix(x, b[i], k)) : a + (b - a) * k)
export const ease = {
  linear: (x) => x, in: (x) => x * x * x, out: (x) => 1 - (1 - x) ** 3, inOut: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  back: (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2, snap: (x) => 1 - 2 ** (-9 * x) * Math.cos(x * 9) * (1 - x), hold: (x) => (x < 1 ? 0 : 1)
}
/** Kurve aus [Zeit, Wert, Art]-Punkten. Die Art gilt für den Weg zu diesem Punkt (Standard: inOut). */
export function track(keys) {
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1]
    for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) { const [a, x] = keys[i - 1], [b, y, e = 'inOut'] = keys[i]; return mix(x, y, ease[e]((t - a) / (b - a))) }
    return keys[keys.length - 1][1]
  }
}
/** Kurzer Weg von 0 nach 1 ab `at`. */
export const go = (t, at, len = 0.25, kind = 'inOut') => ease[kind](clamp((t - at) / len))
export const noise = (t, seed = 0) => (Math.sin(t * 1.7 + seed * 5.1) + Math.sin(t * 2.9 + seed * 2.3) * 0.6 + Math.sin(t * 0.8 + seed) * 0.8) / 2.4
/** Blinzeln: 0 offen, 1 zu. Jede Figur hat mit `seed` ihren eigenen Rhythmus. */
export function blink(t, seed = 0) {
  const every = 2.7, k = Math.floor((t + seed * 1.37) / every), at = k * every + 0.4 + (Math.abs(Math.sin(k * 12.9 + seed * 7.7) * 43758.5) % 1) * 1.6 - seed * 1.37, x = (t - at) / 0.17
  return x > 0 && x < 1 ? Math.sin(x * Math.PI) ** 0.7 : 0
}

// MARK: Sprechen

const SHAPE = { a: [1, 0.45], e: [0.6, 0.8], i: [0.42, 0.95], y: [0.35, 0.9], o: [0.78, -0.65], u: [0.42, -0.9], w: [0.25, -1], m: [0, 0.1], b: [0, 0.1], p: [0, 0.1], f: [0.12, 0.3], v: [0.12, 0.3], l: [0.4, 0.4], r: [0.3, -0.3], h: [0.45, 0.3] }
/** Mund zu einer Aufnahme: `words` = [{text,start,end}], `level` = Lautstärke je 1/100 s (0…1). Ergibt open und wide je Zeitpunkt. */
export function speech(words, level) {
  const marks = words.flatMap((w) => {
    const l = [...w.text.toLowerCase().replace(/[^a-zäöüß]/g, '').replace(/ä/g, 'e').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/e$/, w.text.length > 3 ? '' : 'e')], size = l.map((c) => ('aeiouy'.includes(c) ? 1.7 : 'mbp'.includes(c) ? 1.1 : 0.7)), all = size.reduce((a, b) => a + b, 0) || 1
    let at = w.start; return l.map((c, i) => { const len = ((w.end - w.start) * size[i]) / all, m = { a: at, b: at + len, s: SHAPE[c] ?? [0.28, 0.35] }; at += len; return m })
  })
  const raw = (t) => { const m = marks.find((x) => t >= x.a && t < x.b); return m ? m.s : [0, 0.1] }
  return (t) => {
    let open = 0, wide = 0; for (let i = -3; i <= 3; i++) { const [o, w] = raw(t + 0.03 + i * 0.013); open += o / 7; wide += w / 7 }
    const l = level ? Math.min(1, Math.sqrt(level[clamp(Math.round(t * 100), 0, level.length - 1)] ?? 0) * 1.5) : 1
    return { open: open * l, wide }
  }
}

// MARK: Untertitel

/** Zeichnet die gerade gesprochene Wortgruppe. `groups` = [{start,end,words:[{text,start,stress}]}]. */
export function captions(stage, groups, t, { y = 0.655, size = 0.074, color = '#fff', accent = '#ffd23c', edge = '#241a16', maxWidth = 0.8 } = {}) {
  const { ink: g, w, h } = stage, now = groups.find((x) => t >= x.start && t < x.end)
  stage.overlayDirty = !!now || stage.hadCaption; if (stage.overlayDirty) g.clearRect(0, 0, w, h); stage.hadCaption = !!now
  if (!now) return
  let px = size * w; g.font = `900 ${px}px ${FONT}`; g.textBaseline = 'middle'; g.lineJoin = 'round'
  const gap = 0.3, widths = () => now.words.map((x) => g.measureText(x.text).width), total = () => widths().reduce((a, b) => a + b, 0) + gap * px * (now.words.length - 1)
  if (total() > maxWidth * w) { px *= (maxWidth * w) / total(); g.font = `900 ${px}px ${FONT}` }
  const pop = 0.86 + 0.14 * ease.back(clamp((t - now.start) / 0.12)), ws = widths(); let x = -total() / 2
  g.save(); g.translate(w / 2, y * h); g.scale(pop, pop)
  now.words.forEach((word, i) => {
    g.lineWidth = px * 0.2; g.strokeStyle = edge; g.shadowColor = 'rgba(30,15,5,.45)'; g.shadowOffsetY = px * 0.05; g.shadowBlur = px * 0.1; g.strokeText(word.text, x, 0)
    g.shadowColor = 'transparent'; g.fillStyle = word.stress ? accent : color; g.fillText(word.text, x, 0); x += ws[i] + gap * px
  })
  g.restore()
}
/** Gruppen aus Wörtern: 1 bis 4 Wörter, Umbruch an Satzzeichen, Pausen und Sprecherwechsel. */
export function wordGroups(words, { max = 4, chars = 18, hold = 0.25 } = {}) {
  const out = []; let now = []
  const flush = () => { if (now.length) out.push({ start: now[0].start, end: now[now.length - 1].end + hold, words: now }); now = [] }
  for (const w of words) { const l = now[now.length - 1]; if (l && (/[.!?,]$/.test(l.text) || w.who !== l.who || w.start - l.end > 0.3 || now.length >= max || [...now, w].map((x) => x.text).join(' ').length > chars)) flush(); now.push(w) }
  flush(); out.forEach((g, i) => { if (out[i + 1]) g.end = Math.min(g.end, out[i + 1].start) }); return out
}
