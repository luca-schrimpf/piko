// Piko 3D-Baukasten, Retro-Spiel-Look (um 2000): kantige Gliederpuppen mit Foto-Gesicht, grobe Stoff- und Steintexturen,
// niedrige Auflösung. Erwachsene sind etwa 1,75 hoch, Boden bei y = 0, Blickrichtung +Z. Anleitung in LIESMICH.md.
import { THREE, clamp, group, mix } from 'piko3d'

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), DOWN = V(0, -1, 0)

/** Grobe Pixel, hartes, flaches Licht. In setup(stage) aufrufen. `res` = Breite, in der wirklich gerechnet wird. */
export function retro(stage, { res = 360, samples = 8 } = {}) {
  stage.retro(res, samples)
  Object.assign(stage.light, { power: 1.25, soft: 0.16, dome: 1.1, fill: 1.9, fillSky: '#ffffff', fillGround: '#b9b4a8', color: '#fff6e8' })
  Object.assign(stage.grade, { exposure: 1.08, saturation: 0.95, vignette: 0.08 })
}

// MARK: Texturen. Alle entstehen aus Code, mit festem Zufall, und bleiben pixelig.

const rand = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
/** Eigene Textur: draw(ctx, size, zufall). */
export function texture(size, draw, repeat = [1, 1], seed = 7) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size, rand(seed))
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); return t
}
const shade = (hex, k) => { const c = new THREE.Color(hex); c.offsetHSL(0, 0, k); return `#${c.getHexString()}` }
const fillAll = (g, s, color) => { g.fillStyle = color; g.fillRect(0, 0, s, s) }
const grain = (g, s, r, color, amount, n = s * s * 0.5, px = 1) => { for (let i = 0; i < n; i++) { g.fillStyle = shade(color, (r() - 0.5) * amount); g.fillRect(Math.floor(r() * s), Math.floor(r() * s), px, px) } }
export const tex = {
  plain: (color, repeat, amount = 0.05) => texture(32, (g, s, r) => { fillAll(g, s, color); grain(g, s, r, color, amount) }, repeat),
  /** Stoffgewebe. */
  cloth: (color, repeat) => texture(48, (g, s, r) => { fillAll(g, s, color); for (let i = 0; i < s; i += 2) { g.fillStyle = shade(color, (r() - 0.5) * 0.09); g.fillRect(i, 0, 1, s); g.fillStyle = shade(color, (r() - 0.5) * 0.09); g.globalAlpha = 0.5; g.fillRect(0, i, s, 1); g.globalAlpha = 1 } grain(g, s, r, color, 0.07, 300) }, repeat),
  /** Karo. */
  check: (color, line = '#c9ccd6', repeat) => texture(32, (g, s, r) => { fillAll(g, s, color); g.globalAlpha = 0.55; g.fillStyle = line; for (let i = 3; i < s; i += 8) { g.fillRect(i, 0, 1, s); g.fillRect(0, i, s, 1) } g.globalAlpha = 0.25; g.fillStyle = '#000'; for (let i = 0; i < s; i += 8) { g.fillRect(i, 0, 2, s); g.fillRect(0, i, s, 2) } g.globalAlpha = 1 }, repeat),
  /** Gefleckter Stoff, Terrazzo, Kieselputz. */
  speckle: (color, repeat, amount = 0.22, px = 2) => texture(64, (g, s, r) => { fillAll(g, s, color); grain(g, s, r, color, amount, 900, px) }, repeat),
  wood: (color, repeat) => texture(64, (g, s, r) => { fillAll(g, s, color); for (let x = 0; x < s; x += 1 + Math.floor(r() * 3)) { g.fillStyle = shade(color, (r() - 0.5) * 0.14); g.fillRect(x, 0, 1 + Math.floor(r() * 2), s) } grain(g, s, r, color, 0.08, 200) }, repeat),
  /** Gerippte Blechtore. */
  ribs: (color, repeat) => texture(64, (g, s, r) => { for (let x = 0; x < s; x++) { g.fillStyle = shade(color, [0.06, 0.02, -0.03, -0.09][x % 8 >> 1]); g.fillRect(x, 0, 1, s) } grain(g, s, r, color, 0.1, 160); g.fillStyle = '#7a4a2c'; g.globalAlpha = 0.35; for (let i = 0; i < 40; i++) g.fillRect(Math.floor(r() * s), s - 8 + Math.floor(r() * 6), 1, 2); g.globalAlpha = 1 }, repeat),
  /** Pflastersteine. */
  pavement: (color = '#5b5e60', repeat) => texture(64, (g, s, r) => { fillAll(g, s, shade(color, -0.12)); for (let y = 0; y < s; y += 16) for (let x = -16; x < s; x += 21) { g.fillStyle = shade(color, (r() - 0.5) * 0.1); g.fillRect(x + ((y / 16) % 2) * 10, y, 20, 15) } grain(g, s, r, color, 0.2, 800) }, repeat),
  /** Retro-Blümchentapete. */
  wallpaper: (bg = '#e8dfc2', flower = '#b98a2e', repeat) => texture(64, (g, s) => { fillAll(g, s, bg); for (const [x, y] of [[16, 16], [48, 48]]) { g.fillStyle = flower; for (let i = 0; i < 6; i++) g.fillRect(Math.round(x + Math.cos(i) * 8) - 4, Math.round(y + Math.sin(i) * 8) - 4, 8, 8); g.fillStyle = '#d9c06a'; g.fillRect(x - 3, y - 3, 6, 6) } g.fillStyle = shade(flower, 0.2); g.fillRect(46, 12, 3, 3); g.fillRect(14, 44, 3, 3) }, repeat)
}

/** Mattes, kantiges Material aus Farbe oder Textur. */
export function flat(what, extra) {
  return new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, flatShading: true, ...(typeof what === 'string' ? { color: what } : { map: what }), ...extra })
}
const add = (geo, material, parent, pos) => { const m = new THREE.Mesh(geo, material); m.castShadow = m.receiveShadow = true; if (pos) m.position.set(...pos); parent?.add(m); return m }
/** Kasten ohne runde Kanten. */
export const block = (w, h, d, material, pos, parent) => add(new THREE.BoxGeometry(w, h, d), typeof material === 'string' ? flat(material) : material, parent, pos)
/** Facettierte Röhre entlang -Y ab dem Ursprung: Gliedmaßen, Rohre, Masten. */
export function limb(r1, r2, len, material, parent, sides = 6, depth = 1) {
  const g = new THREE.CylinderGeometry(r1, r2, len, sides, 1); g.translate(0, -len / 2, 0); g.scale(1, 1, depth); return add(g, material, parent)
}
/** Baum aus wenigen einfarbigen Vielflächnern. */
export function tree(parent, pos, { height = 3.4, leaf = '#93ac7c', seed = 3 } = {}) {
  const t = group(parent, pos), r = rand(seed * 991 + 5)
  limb(0.09, 0.12, height * 0.55, flat('#5d4a3a'), t, 5).position.y = height * 0.55
  for (let i = 0; i < 5; i++) add(new THREE.DodecahedronGeometry(height * (0.14 + r() * 0.09), 0), flat(shade(leaf, (r() - 0.5) * 0.08)), t, [(r() - 0.5) * height * 0.28, height * (0.55 + i * 0.09), (r() - 0.5) * height * 0.2])
  return t
}
let glowMap = null
/** Weicher Leuchthof: Lampen, Glut. */
export function halo(size, color, parent, pos, opacity = 0.7) {
  glowMap ??= (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), k = g.createRadialGradient(32, 32, 0, 32, 32, 32); k.addColorStop(0, 'rgba(255,255,255,1)'); k.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = k; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c) })()
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap, color, transparent: true, opacity, depthWrite: false })); s.scale.setScalar(size); if (pos) s.position.set(...pos); parent?.add(s); return s
}
/** Zigarette mit Glut (liegt entlang +Z) und Rauch. c.update(t) je Bild, c.visible zum Ein- und Ausblenden. */
export function cigarette(parent, pos, { smoke = true } = {}) {
  const c = group(parent, pos)
  block(0.011, 0.011, 0.03, flat('#c99654'), [0, 0, 0.015], c); block(0.01, 0.01, 0.055, flat('#f2f0ea'), [0, 0, 0.058], c); block(0.011, 0.011, 0.008, flat('#ff8a3a', { emissive: '#ff6a20' }), [0, 0, 0.09], c)
  halo(0.07, '#ffd9a0', c, [0, 0, 0.092], 0.8)
  const puffs = smoke ? Array.from({ length: 7 }, () => halo(0.1, '#e8e8ea', c, null, 0)) : []
  c.update = (t) => puffs.forEach((p, i) => { const k = (t * 0.45 + i / puffs.length) % 1; p.position.set(Math.sin(t * 1.3 + i) * 0.03 * k, k * 0.34, 0.092 + k * 0.02); p.scale.setScalar(0.03 + k * 0.13); p.material.opacity = 0.34 * (1 - k) })
  return c
}

// MARK: Gesicht. Ein Foto von vorn wird auf einen kantigen Kopf gelegt; der Unterkiefer ist ein eigenes Teil.

/** Bild laden: await loadImage(new URL('../Figur/x.png', import.meta.url)). */
export const loadImage = (url) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Bild fehlt: ' + url)); i.src = String(url) })

/** Wo im Foto was liegt, als Anteile von Bildbreite und -höhe. Am Bild nachmessen! */
const FACE = { center: 0.5, top: 0.16, eyes: 0.43, mouth: 0.66, chin: 0.8, left: 0.24, right: 0.76 }

// Kopfringe von unten nach oben: Höhe (0 = Kinn, 1 = Scheitel), halbe Breite, Tiefe vorn, Tiefe hinten (in Kopfhöhen)
const RINGS = [[0, 0.16, 0.25, 0.05], [0.1, 0.27, 0.34, 0.14], [0.215, 0.33, 0.35, 0.22], [0.34, 0.355, 0.35, 0.32], [0.5, 0.37, 0.34, 0.4], [0.57, 0.375, 0.36, 0.43], [0.72, 0.37, 0.34, 0.44], [0.88, 0.3, 0.26, 0.38], [1, 0.1, 0.08, 0.14]]
const SIDES = 12, MOUTH = 2 // ring index of the mouth line

function headParts(h, image, face) {
  const f = { ...FACE, ...face }, scaleY = (f.chin - f.top) // image fraction of the whole head
  const uv = (x, y) => [f.center + (x / (0.37 * h)) * (f.right - f.left) / 2, 1 - (f.chin - (y / h) * scaleY)]
  const vert = (i, k) => { const [y, w, front, back] = RINGS[i], a = (k / SIDES) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a); return V(s * w * h, y * h, c * (c >= 0 ? front : back) * h) }
  const probe = document.createElement('canvas'); probe.width = image.width; probe.height = image.height; const pg = probe.getContext('2d'); pg.drawImage(image, 0, 0)
  const at = (fx, fy) => { const d = pg.getImageData(Math.round(fx * (image.width - 9)), Math.round(fy * (image.height - 9)), 8, 8).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2] } const n = d.length / 4; return `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})` }
  const cheek = at(mix(f.center, f.left, 0.55), mix(f.eyes, f.mouth, 0.55))
  const faceMap = new THREE.Texture(image); faceMap.colorSpace = THREE.SRGBColorSpace; faceMap.magFilter = faceMap.minFilter = THREE.NearestFilter; faceMap.generateMipmaps = false; faceMap.needsUpdate = true
  // The photo already carries its own light and shadow: a little self-light keeps it from getting muddy.
  const photo = new THREE.MeshStandardMaterial({ map: faceMap, roughness: 1, flatShading: true, emissive: '#ffffff', emissiveMap: faceMap, emissiveIntensity: 0.16 })
  const skin = flat(tex.plain(new THREE.Color().setStyle(cheek).getStyle(), [2, 2], 0.04))
  const build = (pairs) => {
    const pos = [], uvs = [], groups = [[], []]
    for (const [i, k] of pairs) {
      const quad = [vert(i, k), vert(i, k + 1), vert(i + 1, k + 1), vert(i + 1, k)]
      const mid = quad.reduce((a, b) => a.add(b), V()).multiplyScalar(0.25), front = Math.cos(((k + 0.5) / SIDES) * Math.PI * 2) > 0.5 && mid.y < h * 0.93
      for (const n of [0, 1, 2, 0, 2, 3]) { const p = quad[n], id = pos.length / 3; pos.push(p.x, p.y, p.z); uvs.push(...uv(p.x, p.y)); groups[front ? 0 : 1].push(id) }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    g.setIndex([...groups[0], ...groups[1]]); g.addGroup(0, groups[0].length, 0); g.addGroup(groups[0].length, groups[1].length, 1); g.computeVertexNormals(); return g
  }
  const upper = [], jaw = []
  for (let i = 0; i < RINGS.length - 1; i++) for (let k = 0; k < SIDES; k++) (i < MOUTH && Math.cos(((k + 0.5) / SIDES) * Math.PI * 2) > 0 ? jaw : upper).push([i, k])
  const cap = new THREE.CircleGeometry(0.1 * h, 6); cap.rotateX(-Math.PI / 2); cap.translate(0, h, 0)
  return { upper: build(upper), jaw: build(jaw), photo, skin, cheek, uv, cap, f }
}

// MARK: Figur

/**
 * o.face: geladenes Foto von vorn (Pflicht) · o.faceMap: { center, top, eyes, mouth, chin, left, right } im Foto
 * o.jacket, o.sleeve, o.pants, o.shoes: Farbe oder Textur (tex.…) · o.collar, o.stripe: Farbe oder Textur
 * o.hair: Farbe (Haarkranz) oder null · o.cap: Farbe (Schiebermütze) oder null · o.belly: 1 = normal · o.height: 1,75
 * o.shoulder: Schulterbreite · o.gloves: Farbe der Arbeitshandschuhe (erscheinen erst mit pose({ gloves: true }))
 */
export function puppet(o) {
  const H = (o.height ?? 1.75) / 1.75, belly = o.belly ?? 1, wide = o.shoulder ?? 0.23
  const mat = (v, fallback) => flat(v ?? fallback)
  const jacket = mat(o.jacket, tex.cloth('#8b7b60', [3, 3])), sleeve = o.sleeve ? mat(o.sleeve) : jacket, pants = mat(o.pants, tex.speckle('#3f5137', [3, 3]))
  const shoes = mat(o.shoes, '#2b2420'), collar = o.collar ? mat(o.collar) : jacket
  const root = group(), body = group(root); body.scale.setScalar(H)
  const hips = group(body, [0, 0.9, 0]), torso = group(hips)
  limb(0.17 * belly, 0.16, 0.16, pants, hips, 8, 0.72).position.y = 0.08
  limb(0.19, 0.175 * belly, 0.3, jacket, torso, 8, 0.66 * belly).position.y = 0.33
  limb(wide * 0.93, 0.19, 0.22, jacket, torso, 8, 0.66).position.y = 0.54
  limb(0.1, wide * 0.93, 0.07, jacket, torso, 8, 0.66).position.y = 0.61
  if (o.stripe) block(0.035, 0.5, 0.012, mat(o.stripe), [0, 0.34, 0.127], torso)
  const neck = group(torso, [0, 0.6, 0])
  limb(0.075, 0.082, 0.08, collar, neck, 6).position.y = 0.06

  const hh = 0.27, P = headParts(hh, o.face, o.faceMap), head = group(neck, [0, 0.05, 0])
  add(P.upper, [P.photo, P.skin], head); add(P.cap, P.skin, head)
  block(0.085, 0.045, 0.02, '#3a1512', [0, hh * 0.22, 0.035], head) // the inside of the mouth
  const jawPivot = group(head, [0, hh * 0.3, -0.02]), jawMesh = add(P.jaw, [P.photo, P.skin], jawPivot); jawMesh.position.set(0, -hh * 0.3, 0.02)
  // Nose: a small wedge that carries its piece of the photo.
  { const eyeY = 1 - (P.f.eyes - P.f.top) / (P.f.chin - P.f.top), tipY = hh * (eyeY - 0.17), top = V(0, hh * (eyeY - 0.02), 0.34 * hh + 0.004), tip = V(0, tipY, 0.34 * hh + 0.036), l = V(-0.026, tipY - 0.012, 0.34 * hh), r = V(0.026, tipY - 0.012, 0.34 * hh)
    const g = new THREE.BufferGeometry().setFromPoints([top, l, tip, top, tip, r, tip, l, r]); g.setAttribute('uv', new THREE.Float32BufferAttribute([top, l, tip, top, tip, r, tip, l, r].flatMap((p) => P.uv(p.x, p.y)), 2)); g.computeVertexNormals(); add(g, P.photo, head)
    var lids = [-1, 1].map((s) => { const lid = block(0.042, 0.016, 0.006, P.skin, [s * 0.043, hh * eyeY, 0.352 * hh], head); lid.visible = false; return lid }) }
  const ears = [-1, 1].map((s) => { const e = group(head, [s * 0.375 * hh, hh * 0.5, -0.01]); block(0.022, 0.066, 0.042, P.skin, [0, 0, 0], e); return e })
  if (o.hair) { const hm = flat(tex.speckle(o.hair, [3, 2], 0.3, 2), { side: THREE.DoubleSide }); const ring = new THREE.CylinderGeometry(0.385 * hh, 0.34 * hh, hh * 0.34, 12, 1, true, Math.PI * 0.55, Math.PI * 0.9); ring.scale(1, 1, 1.16); add(ring, hm, head, [0, hh * 0.56, -0.004]); for (const s of [-1, 1]) block(0.012, 0.07, 0.07, hm, [s * 0.368 * hh, hh * 0.64, -0.03], head) }
  if (o.cap) { const cm = flat(tex.cloth(o.cap, [2, 2])); const crown = new THREE.CylinderGeometry(0.3 * hh, 0.43 * hh, hh * 0.22, 10); crown.scale(1, 1, 1.12); const c = add(crown, cm, head, [0, hh * 0.915, -0.012]); c.rotation.x = 0.07; limb(0.16 * hh, 0.31 * hh, hh * 0.1, cm, head, 10, 1.12).position.set(0, hh * 1.12, -0.014); const brim = block(hh * 0.5, 0.014, hh * 0.25, cm, [0, hh * 0.815, hh * 0.43], head); brim.rotation.x = 0.13 }

  const gloveMat = flat(tex.speckle(o.gloves ?? '#d8a93c', [1, 1], 0.14, 3)), skinHands = P.skin
  const arm = (s) => {
    const shoulder = group(torso, [s * (wide + 0.025), 0.52, 0])
    limb(0.066, 0.05, 0.3, sleeve, shoulder)
    const elbow = group(shoulder, [0, -0.31, 0])
    limb(0.052, 0.038, 0.27, sleeve, elbow)
    const wrist = group(elbow, [0, -0.28, 0]), parts = []
    parts.push(block(0.032, 0.08, 0.07, skinHands, [0, -0.04, 0], wrist))
    const fingers = [-0.026, -0.009, 0.009, 0.026].map((z) => { const k = group(wrist, [0, -0.08, z]); parts.push(block(0.022, 0.034, 0.015, skinHands, [0, -0.017, 0], k)); const tip = group(k, [0, -0.034, 0]); parts.push(block(0.02, 0.03, 0.014, skinHands, [0, -0.015, 0], tip)); return [k, tip] })
    const thumb = group(wrist, [-s * 0.012, -0.03, 0.04]); parts.push(block(0.02, 0.055, 0.02, skinHands, [0, -0.025, 0], thumb)); thumb.rotation.x = -0.6
    return { s, shoulder, elbow, wrist, parts, fingers }
  }
  const leg = (s) => {
    const hip = group(hips, [s * 0.095, -0.02, 0])
    limb(0.092, 0.07, 0.44, pants, hip)
    const knee = group(hip, [0, -0.44, 0])
    limb(0.072, 0.052, 0.4, pants, knee)
    const foot = group(knee, [0, -0.4, 0]); block(0.11, 0.08, 0.24, shoes, [0, -0.0, 0.05], foot)
    return { hip, knee, foot }
  }
  const armL = arm(-1), armR = arm(1), legL = leg(-1), legR = leg(1)

  const api = {
    root, hips, torso, neck, head, jaw: jawPivot, armL, armR, legL, legR, ears, height: 1.75 * H,
    /** Weltpunkt eines Kopfdetails, z. B. Mund für die Zigarette: api.mouth ist eine Gruppe am Mundwinkel. */
    mouth: group(head, [0.03, hh * 0.21, 0.34 * hh]),
    /**
     * Alles optional, jedes Bild vollständig setzen. Winkel in Bogenmaß.
     * lean (nach vorn), twist, headYaw, headPitch, headRoll, jaw 0…1, blink 0…1, breathe (t), sit 0…1 (auf 0,45 hohe Bank),
     * gloves true/false, armL/armR: { fwd, out, turn, bend, grip 0…1 } oder { to: [x,y,z] } = Hand greift diesen Weltpunkt,
     * legL/legR: { fwd, bend }
     */
    pose(p = {}) {
      const sit = p.sit ?? 0
      hips.position.y = mix(0.9, 0.53, sit); hips.rotation.set(0, 0, 0)
      torso.rotation.set((p.lean ?? 0) - sit * 0.06, p.twist ?? 0, 0)
      torso.scale.y = 1 + Math.sin((p.breathe ?? 0) * 1.6) * 0.006
      neck.rotation.set(-(p.lean ?? 0) * 0.6, 0, 0); head.rotation.set(p.headPitch ?? 0, p.headYaw ?? 0, p.headRoll ?? 0, 'YXZ')
      jawPivot.rotation.x = clamp(p.jaw ?? 0) * 0.15
      for (const lid of lids) { lid.visible = (p.blink ?? 0) > 0.15; lid.scale.y = clamp(p.blink ?? 0, 0.3, 1) }
      for (const [leg, q] of [[legL, p.legL ?? {}], [legR, p.legR ?? {}]]) {
        const fwd = mix(q.fwd ?? 0, 1.5, sit), bend = mix(q.bend ?? 0, 1.55, sit)
        leg.hip.rotation.x = -fwd; leg.knee.rotation.x = bend; leg.foot.rotation.x = fwd - bend
      }
      for (const [a, q] of [[armL, p.armL ?? {}], [armR, p.armR ?? {}]]) {
        for (const m of a.parts) m.material = p.gloves ? gloveMat : skinHands
        a.wrist.scale.setScalar(p.gloves ? 1.22 : 1)
        const grip = q.grip ?? 0.2
        for (const [k, tip] of a.fingers) { k.rotation.z = -a.s * grip * 1.1; tip.rotation.z = -a.s * grip * 1.2 }
        a.wrist.rotation.set(0, 0, 0)
        if (q.to) { a.shoulder.rotation.set(0, 0, 0); a.elbow.rotation.set(0, 0, 0); reach(a, V(...q.to)); continue }
        a.shoulder.rotation.set(-(q.fwd ?? mix(0.03, 0.75, sit)), a.s * (q.turn ?? 0), a.s * (q.out ?? 0.07), 'YXZ')
        a.elbow.rotation.set(-(q.bend ?? mix(0.08, 0.5, sit)), 0, 0)
      }
    }
  }
  // Two bones: the elbow bends outward and back, the wrist ends on the target.
  function reach(a, target) {
    root.updateMatrixWorld(true)
    const parent = a.shoulder.parent, t = parent.worldToLocal(target.clone()).sub(a.shoulder.position)
    const l1 = 0.31, l2 = 0.34, d = clamp(t.length(), Math.abs(l1 - l2) + 0.001, l1 + l2 - 0.001), dir = t.clone().normalize()
    const pole = V(a.s * 1, -0.2, -0.8).projectOnPlane(dir).normalize(), x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x))
    const elbowAt = dir.clone().multiplyScalar(x).addScaledVector(pole, y)
    a.shoulder.quaternion.setFromUnitVectors(DOWN, elbowAt.clone().normalize())
    const rest = dir.clone().multiplyScalar(d).sub(elbowAt).normalize().applyQuaternion(a.shoulder.quaternion.clone().invert())
    a.elbow.quaternion.setFromUnitVectors(DOWN, rest)
  }
  api.pose()
  return api
}
