// Piko 3D-Baukasten: Figuren mit großem weichkantigem Kopf und kurzen Gliedern. Augen, Lider, Brauen, Mund, Kopf,
// Schultern und Hände bewegen sich unabhängig. figure({...}) baut eine, f.pose({...}) stellt sie für das aktuelle Bild.
import { THREE, ball, blob, box, capsule, clamp, cyl, group, mat, mesh, mix, ring, tube } from 'piko3d'

const V = (a) => new THREE.Vector3(...a), UP = new THREE.Vector3(0, 1, 0), FRONT = new THREE.Vector3(0, 0, 1)
let mouthTexture = null
function mouthMap() {
  if (mouthTexture) return mouthTexture
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')
  g.fillStyle = '#5b1420'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#e8707a'; g.beginPath(); g.ellipse(128, 262, 92, 92, 0, 0, 7); g.fill()
  g.fillStyle = '#fffaf0'; g.beginPath(); g.roundRect(44, -40, 168, 92, 22); g.fill()
  mouthTexture = new THREE.CanvasTexture(c); mouthTexture.colorSpace = THREE.SRGBColorSpace; return mouthTexture
}

/**
 * o.skin, o.top (Oberteil), o.pants, o.shoes: Farben · o.sleeve: Unterarm-Farbe (Standard: Haut) · o.head: [Breite, Höhe, Tiefe] halbe Maße
 * o.brow: Farbe der Brauen · o.lid: Farbe der Lider · o.scale: Größe · o.adult: lange Beine, kleinerer Kopf
 * o.hair(f), o.wear(f): eigene Funktionen, die Haare und Kleidung an f.head bzw. f.torso bauen
 */
export function figure(o) {
  const adult = !!o.adult, [a, b, c] = o.head ?? (adult ? [0.25, 0.25, 0.235] : [0.32, 0.285, 0.285]), n = 2.7
  const legs = adult ? 0.62 : 0.17, trunk = adult ? 0.52 : 0.3, wide = adult ? 0.19 : 0.165, armR = adult ? 0.058 : 0.053, reach = adult ? 0.5 : 0.34
  const root = group(), hips = group(root, [0, legs, 0]), torso = group(hips), neck = group(torso, [0, trunk, 0]), head = group(neck, [0, b * 0.93, 0])
  const f = { root, hips, torso, neck, head, size: { a, b, c, trunk, wide, legs }, o }
  const skin = mat(o.skin, 0.6), top = mat(o.top, 0.75), pants = mat(o.pants ?? o.top, 0.75), shoe = mat(o.shoes ?? '#fff', 0.5)

  blob(wide, trunk * 0.56, wide * 0.82, 2.8, top, [0, trunk * 0.5, 0], torso, { taper: 0.14 })
  if (o.pants) blob(wide * 1.03, trunk * 0.24, wide * 0.86, 3, pants, [0, trunk * 0.13, 0], torso)
  cyl(0.06, 0.07, 0.08, skin, [0, trunk + 0.01, 0], torso)

  // Kopf. faceZ: Tiefe der Gesichtsfläche an der Stelle x, y.
  blob(a, b, c, n, skin, null, head, { seg: 64 })
  const faceZ = (x, y) => c * Math.max(0.02, 1 - Math.abs(x / a) ** n - Math.abs(y / b) ** n) ** (1 / n)
  const faceN = (x, y) => { const z = faceZ(x, y); return new THREE.Vector3(Math.sign(x) * Math.abs(x / a) ** (n - 1) / a, Math.sign(y) * Math.abs(y / b) ** (n - 1) / b, (z / c) ** (n - 1) / c).normalize() }
  f.on = (x, y, out = 0, parent = head) => { const g = group(parent), v = faceN(x, y); g.position.set(x, y, faceZ(x, y)).addScaledVector(v, out); g.quaternion.setFromUnitVectors(FRONT, v); return g }
  for (const s of [-1, 1]) { ball([0.038, 0.055, 0.045], skin, [s * a * 0.99, -b * 0.08, -0.01], head) }
  const k = a / 0.32, eyeY = o.eyeY ?? -b * 0.02, eyeX = o.eyeX ?? a * 0.43
  ball([0.03 * k, 0.026 * k, 0.026 * k], skin, [0, -b * 0.25, faceZ(0, -b * 0.25) + 0.006], head)
  for (const s of [-1, 1]) { const g = f.on(s * a * 0.66, -b * 0.36, -0.002); ball([0.05 * k, 0.034 * k, 0.007], mat(o.cheek ?? '#f0958c', 0.9), null, g) }

  // Augen: Augapfel, Pupille mit zwei Lichtpunkten, Ober- und Unterlid als drehbare Schalen.
  const ew = (o.eye?.[0] ?? 0.07) * k, eh = (o.eye?.[1] ?? 0.088) * k, shell = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2)
  const lidMat = mat(o.lid ?? o.skin, 0.62, { side: THREE.DoubleSide })
  f.eyes = [-1, 1].map((s) => {
    const g = f.on(s * eyeX, eyeY, -0.018 * k); g.rotation.z *= 0.3
    ball([ew, eh, 0.04 * k], mat('#fffaf2', 0.25), null, g)
    const p = group(g); ball([ew * 0.69, eh * 0.72, 0.03 * k], mat('#1d1412', 0.12), null, p)
    const shine = ball([ew * 0.2, ew * 0.22, 0.012 * k], mat('#fff', 0.2, { emissive: '#ffffff', emissiveIntensity: 0.9 }), [ew * 0.24, eh * 0.28, 0.026 * k], p)
    ball([ew * 0.09, ew * 0.1, 0.008 * k], mat('#fff', 0.2, { emissive: '#ffffff', emissiveIntensity: 0.6 }), [-ew * 0.22, -eh * 0.24, 0.0265 * k], p)
    const lids = group(g); lids.scale.set(ew * 1.1, eh * 1.09, 0.053 * k)
    const upper = mesh(shell, lidMat, null, lids), lower = mesh(shell, lidMat, null, lids)
    const lash = ring(1.01, 0.045, mat('#3a2420', 0.6), null, upper, Math.PI); lash.rotation.x = Math.PI / 2; lash.castShadow = false
    const brow = group(head), bz = eyeY + eh * 1.42, bar = capsule(0.0165 * k, 0.082 * k, mat(o.brow, 0.7), null, brow); bar.rotation.z = Math.PI / 2; bar.scale.z = 0.8
    return { s, g, p, shine, upper, lower, lash, brow, bz }
  })

  // Mund: eine Fläche auf dem Gesicht, die jedes Bild neu geformt wird.
  const cols = 28, rows = 10, mg = new THREE.PlaneGeometry(1, 1, cols, rows)
  const mouth = mesh(mg, new THREE.MeshStandardMaterial({ map: mouthMap(), roughness: 0.55 }), null, head); mouth.castShadow = false; mouth.frustumCulled = false
  f.mouthY = -b * 0.52
  const setMouth = ({ open = 0, wide: wd = 0.3, smile = 0, x: mx = 0 }) => {
    const p = mg.attributes.position, q = mg.attributes.normal, uv = mg.attributes.uv
    const W = (0.05 + 0.021 * wd + 0.012 * Math.abs(smile)) * k * (o.mouth ?? 1), H = (0.0075 + 0.058 * clamp(open, 0, 1.2)) * k, kz = clamp(open * 3.2)
    for (let r = 0; r <= rows; r++) for (let i = 0; i <= cols; i++) {
      const at = r * (cols + 1) + i, u = (i / cols) * 2 - 1, v = 1 - (r / rows) * 2, e = Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 2.4))
      const X = mx + u * W, Y = f.mouthY + smile * 0.034 * k * (u * u - 0.35) + (v > 0 ? v * H * 0.75 : v * H * 1.15) * e - H * 0.15
      p.setXYZ(at, X, Y, faceZ(X, Y) + 0.0045); const N = faceN(X, Y); q.setXYZ(at, N.x, N.y, N.z); uv.setXY(at, (u * 0.5 * e) + 0.5, 0.5 + v * 0.5 * kz * (0.55 + 0.45 * clamp(open * 1.6)))
    }
    p.needsUpdate = q.needsUpdate = uv.needsUpdate = true
  }

  // Arme: Oberarm, Ellbogen, Unterarm, Hand mit Daumen. Requisiten hängen an f.hands[i].grip und bleiben so in der Hand.
  const limb = new THREE.CylinderGeometry(1, 1, 1, 24), fore = mat(o.sleeve ?? o.skin, 0.7), handMat = mat(o.hand ?? o.skin, 0.6)
  const bone = (m, A, B, r) => { const d = B.clone().sub(A), l = d.length(); m.position.copy(A).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(UP, d.normalize()); m.scale.set(r, l, r) }
  f.hands = [-1, 1].map((s) => {
    const shoulder = new THREE.Vector3(s * (wide * 0.86), trunk * 0.83, 0), up = mesh(limb, top, null, torso), low = mesh(limb, fore, null, torso), sh = ball(armR * 1.12, top, null, torso), el = ball(armR, top, null, torso), cuff = ball(armR * 0.98, fore, null, torso)
    const hand = group(torso), palm = ball([0.056, 0.066, 0.05], handMat, null, hand), thumb = ball([0.02, 0.034, 0.021], handMat, [-s * 0.05, 0.006, 0.018], hand); thumb.rotation.z = s * 0.6
    if (adult) hand.scale.setScalar(1.08)
    const finger = capsule(0.017, 0.055, handMat, [0, 0.075, 0.006], hand), fan = [-1, 0, 1].map((i) => { const x = capsule(0.0185, 0.05, handMat, [i * 0.034, 0.072 - Math.abs(i) * 0.01, 0], hand); x.rotation.z = -i * 0.22; return x }); const grip = group(hand, [0, 0.02, 0.045])
    return { s, shoulder, up, low, sh, el, cuff, hand, palm, thumb, finger, fan, grip }
  })
  const setArm = (h, target, bend = 0, rot, point = 0, shrug = 0, open = 0) => {
    const S = h.shoulder.clone(); S.y += shrug * 0.045
    const T = target ? V(target) : new THREE.Vector3(h.s * (wide + 0.085), trunk * 0.83 - reach * (adult ? 0.84 : 0.7), 0.05), d = T.clone().sub(S), max = reach * 1.32, l = d.length()
    if (l > max) { d.multiplyScalar(max / l); T.copy(S).add(d) }
    const D = d.length(), L = Math.max(reach * 0.5, D * 0.502), out = new THREE.Vector3(h.s * 1, -0.75, -0.35 + bend).normalize(), dir = d.clone().normalize(); out.addScaledVector(dir, -out.dot(dir)).normalize()
    const E = S.clone().addScaledVector(d, 0.5).addScaledVector(out, Math.sqrt(Math.max(0, L * L - (D * D) / 4)))
    h.sh.position.copy(S); h.el.position.copy(E); h.cuff.position.copy(T); bone(h.up, S, E, armR); bone(h.low, E, T, armR * 0.97)
    const f2 = T.clone().sub(E).normalize(); h.hand.position.copy(T).addScaledVector(f2, 0.04); h.hand.quaternion.setFromUnitVectors(UP, f2)
    if (rot) h.hand.quaternion.setFromEuler(new THREE.Euler(...rot)); h.finger.visible = point > 0.05; h.palm.scale.set(0.056 + 0.004 * open, 0.066 - 0.012 * open, 0.05 - 0.022 * open); h.fan.forEach((x) => { x.visible = open > 0.05; x.scale.y = Math.max(0.05, open) }); h.finger.scale.y = Math.max(0.05, point)
  }

  // Beine: stehen, gehen oder sitzen.
  const legR = adult ? 0.075 : 0.068
  const legsOf = [-1, 1].map((s) => {
    const g = group(hips, [s * wide * 0.5, 0.02, 0]), th = mesh(limb, pants, null, g), kn = ball(legR, pants, null, g), sn = mesh(limb, pants, null, g), foot = group(g); blob(0.064, 0.045, 0.1, 2.6, shoe, [0, 0.0, 0.03], foot); return { s, g, th, kn, sn, foot }
  })
  const setLeg = (l, swing, sit) => {
    const L = legs + 0.02 - 0.035, half = L / 2, H = new THREE.Vector3(), a1 = sit ? 1.45 : swing, K = new THREE.Vector3(0, -Math.cos(a1) * half, Math.sin(a1) * half * (sit ? 1.5 : 1)), a2 = sit ? 0.12 + swing : Math.min(swing, swing * 0.4), F = K.clone().add(new THREE.Vector3(0, -Math.cos(a2) * half, Math.sin(a2) * half))
    if (H.distanceTo(K) > 0.001) bone(l.th, H, K, legR); l.kn.position.copy(K); bone(l.sn, K, F, legR * 0.95); l.foot.position.copy(F); l.foot.rotation.x = -a2 * 0.8
  }

  /**
   * at [x,y,z], turn (Drehung), lean/side (Oberkörper vor/seitlich), squash · headTurn, headTip (+ runter), headTilt · look [x,y] Blick −1…1
   * lid 0 offen…1 zu, squint Unterlid · browL/browR/brow [Höhe −1…1, Winkel: + = wütend] · mouth {open, wide, smile}
   * handL/handR [x,y,z] im Oberkörper, rotL/rotR, pointL/pointR 0…1 (Zeigefinger), openL/openR 0…1 (offene Hand, sonst Faust) · shrug · sit, legL/legR (Schwung)
   */
  f.pose = (p = {}) => {
    const { at = [0, 0, 0], turn = 0, lean = 0, side = 0, twist = 0, squash = 0, sit = false } = p, sc = o.scale ?? 1
    root.position.set(...at); root.rotation.y = turn; root.scale.setScalar(sc)
    hips.position.y = sit ? 0.045 : legs; torso.rotation.set(lean, twist, side); torso.scale.set(1 + squash * 0.5, 1 - squash, 1 + squash * 0.5)
    neck.rotation.set((p.headTip ?? 0) - lean * 0.6, p.headTurn ?? 0, (p.headTilt ?? 0) - side * 0.5, 'YXZ')
    const [lx, ly] = p.look ?? [0, 0]
    f.eyes.forEach((e) => {
      const one = e.s < 0 ? p.browL : p.browR, [raise, angle] = one ?? p.brow ?? [0, 0], lid = clamp((e.s < 0 ? p.lidL : p.lidR) ?? p.lid ?? 0.12), sq = p.squint ?? 0
      e.p.position.set(lx * ew * 0.3, ly * eh * 0.26, 0.0165 * k - (lx * lx + ly * ly) * 0.0035 * k); e.p.scale.set(p.pupil ?? 1, p.pupil ?? 1, 1); e.p.visible = lid < 0.58; e.shine.position.y = eh * (0.28 - Math.max(0, lid - 0.22) * 1.15); e.lash.visible = lid > 0.56
      e.upper.rotation.x = mix(-1.15, 1.1, lid); e.lower.rotation.x = Math.PI + mix(1.25, 0.05, clamp(sq * 0.75 + lid * 0.42))
      const y = e.bz + raise * 0.036 * k, x = e.s * eyeX * 1.02, v = faceN(x, y); e.brow.position.set(x, y, faceZ(x, y)).addScaledVector(v, 0.012); e.brow.quaternion.setFromUnitVectors(FRONT, v); e.brow.rotateZ(e.s * (angle * 0.5 + 0.06))
    })
    setMouth(p.mouth ?? {})
    setArm(f.hands[0], p.handL, p.bendL, p.rotL, p.pointL, p.shrug, p.openL); setArm(f.hands[1], p.handR, p.bendR, p.rotR, p.pointR, p.shrug, p.openR)
    setLeg(legsOf[0], p.legL ?? 0, sit); setLeg(legsOf[1], p.legR ?? 0, sit)
    f.update?.(p); return f
  }
  /** Weltpunkt → Koordinate für handL/handR (nach pose() mit gleicher Haltung aufrufen). */
  f.toHand = (world) => { root.updateMatrixWorld(true); return torso.worldToLocal(V(world)).toArray() }
  /** Haarkappe: liegt auf dem Kopf, wo `edge(richtung)` größer 0 ist; der Rand läuft weich in den Kopf. */
  f.cap = (color, edge, thick = 1.07) => blob(a, b, c, n, mat(color, 0.7), null, head, { seg: 72, shape: (v) => mix(0.9, thick, clamp(edge(v) * 6 + 0.5)) })
  f.strand = (points, radius, color) => tube(points, radius, mat(color, 0.65), head)
  f.surface = (dir, r = 1) => { const v = V(dir).normalize(); return v.multiplyScalar(r * (Math.abs(v.x / a) ** n + Math.abs(v.y / b) ** n + Math.abs(v.z / c) ** n) ** (-1 / n)).toArray() }
  o.hair?.(f); o.wear?.(f); f.pose(); return f
}
/** Runde Brille, sitzt auf den Augen von f. */
export function glasses(f, color, r = 0.105) {
  const e = f.eyes, z = e[0].g.position.z + 0.05, y = e[0].g.position.y - 0.004, x = Math.abs(e[0].g.position.x) * 1.03, m = mat(color, 0.3)
  for (const s of [-1, 1]) { const g = group(f.head, [s * x, y, z]); g.rotation.y = s * 0.16; ring(r, 0.0125, m, null, g); const t = capsule(0.008, 0.2, m, [s * (r + 0.02), 0.01, -0.1], g); t.rotation.set(Math.PI / 2, 0, s * 0.12) }
  const bridge = ring(0.03, 0.009, m, [0, y + 0.01, z + 0.012], f.head, Math.PI); return bridge
}
/** Teddy mit f.head zum Bewegen. */
export function teddy(color = '#a9683c', light = '#e8c498') {
  const g = group(), head = group(g, [0, 0.36, 0]), m = mat(color, 0.85), l = mat(light, 0.85), k = mat('#1d1412', 0.15)
  blob(0.13, 0.15, 0.11, 2.3, m, [0, 0.15, 0], g); ball([0.085, 0.1, 0.03], l, [0, 0.14, 0.09], g)
  ball([0.15, 0.135, 0.13], m, null, head); for (const s of [-1, 1]) { ball(0.05, m, [s * 0.115, 0.1, 0], head); ball([0.03, 0.03, 0.02], l, [s * 0.115, 0.1, 0.038], head); ball(0.017, k, [s * 0.055, 0.022, 0.118], head); ball(0.004, mat('#fff', 0.2, { emissive: '#fff', emissiveIntensity: 0.8 }), [s * 0.055 + 0.006, 0.03, 0.134], head)
    const arm = capsule(0.04, 0.09, m, [s * 0.145, 0.17, 0.02], g); arm.rotation.z = s * 0.7; const leg = capsule(0.05, 0.08, m, [s * 0.08, 0.035, 0.11], g); leg.rotation.x = Math.PI / 2; ball([0.036, 0.036, 0.01], l, [s * 0.08, 0.035, 0.2], g) }
  ball([0.058, 0.045, 0.05], l, [0, -0.035, 0.1], head); ball([0.02, 0.015, 0.012], k, [0, -0.016, 0.148], head)
  return { root: g, head }
}
