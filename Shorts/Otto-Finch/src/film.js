// "We Sold the Daycare" – alle Einstellungen der Folge. Jedes Bild wird nur aus der Filmzeit t berechnet.
import * as C from './besetzung.js'
import * as K from './kita.js'
import { THREE, ball, blink, box, captions, clamp, ease, go, group, mat, mix, noise, speech, track, wordGroups } from 'piko3d'

const Z = await (await fetch(new URL('./zeiten.json', import.meta.url))).json()
const L = Object.fromEntries(Z.zeilen.map((z) => [z.id, z]))
const said = {}, seeds = { otto: 0.2, finch: 1.1, buyer: 2.3, mom: 3.7 }
const groups = wordGroups(Z.woerter)
const level = (t) => Z.pegel[clamp(Math.round(t * 100), 0, Z.pegel.length - 1)] ?? 0
let S, W, A, P, room, extras = []

// ---------- Hilfen ----------
const show = (...x) => x.forEach((o) => { (o.root ?? o).visible = true })
/** Kamera mit minimaler Handbewegung. */
const cam = (t, from, at, fov = 30, shake = 0, far = 1.26) => {
  from = from.map((x, i) => at[i] + (x - at[i]) * far)
  const n = (s, a) => noise(t * 0.7, s) * a, q = shake * Math.sin(t * 95) * 0.012
  S.look([from[0] + n(1, 0.008), from[1] + n(2, 0.007) + q, from[2]], [at[0] + n(3, 0.004), at[1] + n(4, 0.004) + q, at[2]], fov)
  S.focus = { at: [at[0], Math.max(0.5, at[1] - 0.2), at[2]], span: 2.1 }
}
/** Blick zuerst, Kopf 0,11 s später. keys = [t, x, y]; Augen gehen beim Nachdrehen wieder in die Mitte. */
const gaze = (t, keys, share = 0.62) => {
  const x = track(keys.map(([a, b, , e]) => [a, b, e ?? 'out'])), y = track(keys.map(([a, , b, e]) => [a, b, e ?? 'out']))
  const hx = x(t - 0.12), hy = y(t - 0.12)
  return { look: [clamp((x(t) - hx * share) * 1.5, -1, 1), clamp((y(t) - hy * share * 0.6) * 1.5, -1, 1)], headTurn: hx * share, headTip: -hy * share * 0.6 }
}
/** Grundspiel: Atmen, Blinzeln, Lippen, kleine Kopfbewegung beim Sprechen. `r` sind Handziele in Weltkoordinaten. */
const act = (name, t, p = {}, r = {}) => {
  const f = A[name], seed = seeds[name] ?? 5, m = said[name]?.(t) ?? { open: 0, wide: 0.3 }, l = said[name] && m.open > 0.02 ? level(t) : 0
  const base = p.mouth ?? {}, q = {
    ...p, lid: Math.max(p.lid ?? 0.1, blink(t, seed)), squash: (p.squash ?? 0) + Math.sin(t * 2.6 + seed) * 0.006,
    headTip: (p.headTip ?? 0) - l * 0.07 + noise(t, seed) * 0.012, headTilt: (p.headTilt ?? 0) + noise(t * 0.8, seed + 3) * 0.022, headTurn: (p.headTurn ?? 0) + noise(t * 0.6, seed + 7) * 0.02,
    mouth: { smile: (base.smile ?? 0) * (1 - Math.min(0.7, m.open)), open: Math.max(base.open ?? 0, m.open), wide: m.open > 0.02 ? m.wide : base.wide ?? 0.3, x: base.x ?? 0 }
  }
  for (const k of ['lidL', 'lidR']) if (q[k] != null) q[k] = Math.max(q[k], blink(t, seed))
  show(f); f.pose(q)
  if (r.L || r.R) { if (r.L) q.handL = f.toHand(r.L); if (r.R) q.handR = f.toHand(r.R); f.pose(q) }
  return f
}
/** Requisite in die Hand geben (0 = links im Bild, 1 = rechts). */
const hold = (o, f, i, pos = [0, 0, 0], rot = [0, 0, 0]) => { f.hands[i].grip.add(o); o.position.set(...pos); o.rotation.set(...rot); o.visible = true }
/** Requisite in Weltlage halten, aber an der Hand: folgt der Handposition, behält die eigene Drehung. */
const carry = (o, f, i, off = [0, 0, 0], rot = [0, 0, 0]) => { f.root.updateMatrixWorld(true); const p = f.hands[i].hand.getWorldPosition(new THREE.Vector3()); W.add(o); o.position.set(p.x + off[0], p.y + off[1], p.z + off[2]); o.rotation.set(...rot); o.visible = true }
const place = (o, pos, rot = [0, 0, 0]) => { const n = o.root ?? o; W.add(n); n.position.set(...pos); n.rotation.set(...rot); n.visible = true }
const run = (t, speed = 11) => ({ legL: Math.sin(t * speed) * 0.75, legR: -Math.sin(t * speed) * 0.75, up: Math.abs(Math.cos(t * speed)) * 0.05 })
const LIFT = 0.2, BACK = -0.12, TOP = 0.436
const desk = () => { show(P.counter); place(P.register, [0.02, TOP, 0.36]) }
const SMUG = { brow: [0.35, -0.1], mouth: { smile: 1, wide: 0.6 } }, FEAR = { brow: [0.85, -0.75], lid: 0, pupil: 0.8 }
/** Stempelhaltung für erstes und letztes Bild: identisch, damit die Folge nahtlos neu beginnt. */
const stampShot = (t, h, sold) => {
  const aside = go(t, 0.5, 0.45)
  show(P.counter); place(P.deed, [0, TOP + 0.002, 0.36], [-Math.PI / 2, 0, 0]); P.deed.sold(sold)
  const o = act('otto', t, { at: [-0.06, LIFT, BACK - 0.04], lean: 0.1, ...SMUG, headTip: 0.12, ...(t > 0.6 ? { look: [0.1, 0.1 * go(t, 0.62, 0.15)], headTip: 0.12 - 0.12 * go(t, 0.75, 0.25) } : { look: [0.15, -0.8] }) }, { R: [mix(0.03, 0.27, aside), TOP + 0.215 + h, 0.33], L: [-0.33, TOP + 0.05, 0.26] })
  carry(P.stamp, o, 1, [0, -0.2, 0.0], [0, 0.16, 0])
  cam(0, [0.02, 1.42, 2.95], [0.0, 0.71, 0.24], 27, t > 0.24 && t < 0.4 ? 1 - (t - 0.24) / 0.16 : 0, 1)
}
const STAMP_UP = 0.15

// ---------- Einstellungen: [Beginn, Zeichenfunktion, Höhe der Untertitel] ----------
const shots = [
  // 1 · Verkauft
  [0, (t) => stampShot(t, track([[0, STAMP_UP], [0.24, 0, 'in'], [0.5, 0], [1.0, 0.1], [2, 0.12]])(t), t >= 0.24 ? 1 : 0), 0.8],
  [1.62, (t) => {
    desk(); const k = go(t, 1.62, 2, 'out')
    const o = act('otto', t, { at: [-0.37, LIFT, BACK], turn: 0.1, ...SMUG, ...gaze(t, [[1.62, 0.1, -0.7], [2.5, 0.1, -0.7], [2.68, 0.15, 0.05]]), headTilt: -0.06, rotR: [0.1, -0.2, -0.1] }, { R: [-0.24, 0.6, 0.32], L: [-0.4 + 0.05 * Math.sin(t * 13), 0.64 + 0.02 * Math.cos(t * 13), 0.3] })
    hold(P.cash, o, 1, [0, 0.03, 0.0]); P.register.show('$12')
    act('finch', t, { at: [0.38, LIFT, BACK], ...FEAR, look: [-0.12, 0], headTilt: 0.04, mouth: { open: 0.25, wide: -0.4 }, shrug: 0.7 }, { L: [0.24, 0.5, 0.18], R: [0.56, 0.5, 0.18] })
    cam(t, [0, 1.12, mix(4.3, 4.0, k)], [0, 0.88, 0], 30)
  }, 0.72],
  [3.58, (t) => {
    show(P.counter); const eat = go(t, 5.38, 0.22, 'in'), gone = t > 5.56
    const o = act('otto', t, { at: [-0.05, LIFT, BACK], brow: [0.55, -0.15], mouth: { smile: 1, wide: 0.7, open: eat * 0.85 * (gone ? 0 : 1) }, ...gaze(t, [[3.58, 0, 0], [3.8, 0, 0], [3.95, 0.55, -0.1], [4.9, 0.55, -0.1], [5.05, 0.05, 0]], 0.45), lid: gone ? 0.75 : 0.1, headTilt: 0.05 },
      { R: mix(mix([0.35, 0.62, 0.34], [0.34, 0.84, 0.38], go(t, 3.62, 0.35, 'back')), [0.05, 0.75, 0.34], eat), L: [-0.35, 0.52, 0.24] })
    if (!gone) carry(P.nugget, o, 1, mix([0, 0.085, 0.03], [-0.03, 0.045, 0.0], eat), [0.2, t * 0.9, 0.25])
    cam(t, [0.1, 1.05, mix(2.5, 2.25, go(t, 3.58, 2, 'out'))], [0.05, 0.92, 0], 30)
  }, 0.755],
  [5.7, (t) => {
    show(P.counter)
    act('otto', t, { at: [-0.5, LIFT, BACK - 0.02], turn: 0.35, look: [0.3, 0.1], headTurn: 0.1, brow: [0.5, -0.1], lid: 0.25, mouth: { smile: 0.5, wide: 0.1 + 0.4 * Math.sin(t * 17), open: 0.03 + 0.03 * Math.sin(t * 17) } })
    act('finch', t, { at: [0.12, LIFT, BACK + 0.06], ...FEAR, ...gaze(t, [[5.7, -1, 0], [6.45, -1, 0], [6.62, 0, 0.05]], 0.6), shrug: 0.8, lean: 0.06, mouth: { open: 0.15 } }, { L: [-0.1, 0.72, 0.24], R: [0.36, 0.72, 0.24] })
    cam(t, [0.2, 1.06, mix(2.75, 2.45, go(t, 5.7, 1.6, 'out'))], [0.03, 0.93, 0], 30, t < 6.0 ? 0.4 : 0)
  }, 0.76],
  // 2 · Zehn Minuten
  [7.72, (t) => { show(P.clock); P.clock.set(2, 45, 8 + Math.floor(t - 7.72) + ease.back(clamp(((t - 7.72) % 1) / 0.12))); const z = mix(1.75, 1.45, go(t, 7.72, 1.9)); cam(t, [0.12, 1.5, -1.8 + z], [0, 1.545, -1.8], 30) }, 0.79],
  [9.42, (t) => {
    const s = go(t, 9.7, 1.15), spin = Math.PI * (1 - s) + 0.1 * Math.sin((t - 10.8) * 6) * Math.exp(-(t - 10.8) * 3) * (t > 10.8 ? 1 : 0)
    place(P.chair, [0, 0, 0]); P.chair.top.rotation.y = spin
    act('buyer', t, { at: [0, 0.5, 0.06], turn: spin, sit: true, lid: 0.42, brow: [-0.2, 0.15], legL: 0.18 * Math.sin(t * 5), legR: -0.18 * Math.sin(t * 5), look: [0, 0], handL: [-0.36, 0.22, 0.1], handR: [0.36, 0.22, 0.1] })
    place(P.boss, [-0.72, 0, 0.35], [0, 0.35, 0])
    cam(t, [0, 1.12, mix(4.4, 3.0, go(t, 10.4, 2.0))], [0, mix(0.86, 0.98, go(t, 10.4, 2)), 0], 30)
  }, 0.76],
  [12.66, (t) => {
    const k = (t - 12.66) / 1.75, r = run(t, 8.5), x = mix(-0.1, 0.85, k)
    const te = act('teacher', t, { at: [x, r.up * 0.5, -0.55], turn: 1.25, legL: r.legL * 0.45, legR: r.legR * 0.45, headTip: 0.3, headTurn: -0.5, look: [-0.4, -0.3], brow: [0.6, -1], mouth: { smile: -1 }, lid: 0.35, handL: [-0.12, 0.2, 0.36], handR: [0.12, 0.2, 0.36] })
    P.moving.visible = true; te.torso.add(P.moving); P.moving.position.set(0, 0.17, 0.42)
    act('finch', t, { at: [-0.24, 0, 0.9], ...FEAR, ...gaze(t, [[12.66, 0.8, 0.25], [13.1, 0.8, 0.25], [13.25, 0, 0]], 0.55), shrug: 0.5, pointR: 1, rotR: [-0.5, 0, -0.75] }, { R: [0.13, 0.5, 1.02], L: [-0.48, 0.42, 1.06] })
    cam(t, [0.05, 1.35, 4.5], [0.06, 0.9, 0.5], 30)
  }, 0.76],
  [14.42, (t) => {
    const u = go(t, 15.05, 0.3, 'back') * (1 - go(t, 17.9, 0.3)), e = go(t, 16.6, 0.3)
    place(P.chair, [0.42, 0, -0.75]); P.chair.top.rotation.y = -0.2 + 0.5 * Math.sin(t * 1.4)
    act('buyer', t, { at: [0.42, 0.5, -0.69], turn: P.chair.top.rotation.y, sit: true, lid: 0.42, brow: [-0.2, 0.15], legL: 0.2 * Math.sin(t * 5), legR: -0.2 * Math.sin(t * 5), handL: [-0.36, 0.22, 0.1], handR: [0.36, 0.22, 0.1] })
    act('otto', t, { at: [-0.24, 0, 0.75], turn: 0.08, ...gaze(t, [[14.42, 0.7, 0.05], [14.75, 0.7, 0.05], [14.9, 0, 0], [16.2, 0, 0], [16.35, 0.5, 0.1], [16.9, 0.5, 0.1], [17.05, 0, 0]], 0.5), brow: [0.3 + 0.4 * u, -0.3], lid: 0.15 + 0.15 * e, mouth: { smile: 0.5 }, shrug: u, openL: u, openR: u, headTilt: -0.12 * u, rotL: [0.5, 0, 1.0 * u], rotR: [0.5, 0, -1.0 * u] }, { L: [-0.56, 0.28 + 0.2 * u, 0.94], R: [0.08, 0.28 + 0.2 * u, 0.94] })
    cam(t, [0.05, 0.98, mix(4.1, 3.85, go(t, 14.42, 3.8))], [0.04, 0.88, 0.5], 30)
  }, 0.75],
  // 3 · Der Neue
  [18.3, (t) => {
    const p = go(t, 18.42, 0.22, 'back'); place(P.chair, [-0.1, 0, 0])
    P.chair.top.rotation.y = 0.12; act('buyer', t, { at: [-0.1, 0.5, 0.06], turn: 0.12, sit: true, lid: 0.4, brow: [-0.1, 0.15], ...gaze(t, [[18.3, 0, 0], [18.42, 0.8, 0]], 0.5), handL: [-0.36, 0.22, 0.1], handR: mix([0.36, 0.22, 0.1], [0.42, 0.3, 0.27], p), pointR: p, rotR: [0.35, 0, -1.4] })
    cam(t, [0.06, 1.06, 2.9], [0.08, 0.98, 0], 30)
  }, 0.76],
  [18.98, (t) => { place(P.stool, [0, 0, 0.3]); place(P.boss, [0, 0.355, 0.3]); P.boss.head.rotation.set(0.06, 0, 0.1 * go(t, 19.45, 0.2, 'back')); cam(t, [0.06, 0.78, mix(1.95, 1.62, go(t, 18.98, 0.9, 'out'))], [0.0, 0.66, 0.3], 30) }, 0.76],
  [19.8, (t) => {
    place(P.board, [0.05, 1.4, -0.55]); P.board.set(go(t, 21.95, 0.2)); const i = clamp(Math.floor((t - 19.95) / 0.36), 0, 4), y = 1.52 - i * 0.055, th = go(t, 21.8, 0.25, 'back')
    act('buyer', t, { at: [-0.36, 0, 0.02], turn: 0.25, lid: 0.4, brow: [-0.1, 0.1], ...gaze(t, [[19.8, 0.5, 0.6], [22.5, 0.5, 0.4], [22.65, 0.05, 0]], 0.5), pointR: 1, rotR: [-0.35, 0, -0.5] }, { R: [0.0, mix(0.76 + 0.02 * Math.sin(t * 9), 0.72, th), 0.16] })
    place(P.stool, [0.42, 0, 0.1]); place(P.boss, [0.42, 0.355, 0.1], [0, -0.15, 0]); P.boss.head.rotation.set(0, -0.2, 0.05)
    const z = go(t, 21.75, 0.5); cam(t, [0.05, mix(1.12, 1.18, z), mix(4.5, 3.3, z)], [0.03, mix(1.0, 1.12, z), -0.4], 30)
  }, 0.8],
  // 4 · Die Quittung
  [23.2, (t) => {
    desk(); P.register.position.x = -0.27; P.register.show('$12'); const pull = go(t, 23.32, 0.3), up = go(t, 23.72, 0.35, 'back'), tilt = 0.16 * go(t, 23.22, 0.12) * (1 - go(t, 23.66, 0.12)); P.register.rotation.z = tilt
    const f = act('finch', t, { at: [0.1, LIFT, BACK], ...gaze(t, [[23.2, -0.3, -0.8], [23.75, -0.3, -0.8], [23.95, -0.35, -0.1], [24.3, -0.35, -0.1], [24.45, 0, 0]], 0.5), brow: [0.9, -0.3], lid: 0, shrug: 0.4 }, { L: mix(mix([-0.1, 0.5, 0.42], [0.05, 0.55, 0.42], pull), [-0.24, 0.8, 0.34], up), R: [0.4, 0.55, 0.26] })
    carry(P.receipt, f, 0, mix([-0.08, -0.05, 0.03], [0, 0.17, 0.02], up), [mix(-1.5, 0, up), 0.06, mix(1.45, 0.06, up) + 0.03 * Math.sin(t * 20) * up])
    cam(t, [0, 1.06, mix(3.2, 2.85, go(t, 23.7, 0.8, 'out'))], [0, 0.9, 0.1], 30)
  }, 0.755],
  [25.55, (t) => {
    show(P.clock); P.clock.set(2, 54, 30 + Math.floor((t - 25.55) * 2) / 2 + ease.back(clamp((((t - 25.55) * 2) % 1) / 0.25)) / 2); P.clock.position.set(0.2, 1.86, -1.2); P.clock.scale.setScalar(1.25)
    const f = act('finch', t, { at: [-0.05, 0.42, -0.12], turn: 0, look: [0, 0], brow: [0.9, -0.7], lid: 0 }, { L: [-0.17, 1.16 - 0.21, 0.52], R: [0.17, 0.95, 0.52] }); f.root.visible = false; A.hands.forEach((h, i) => { h.visible = true; W.add(h); h.position.set(-0.03 + (i ? 1 : -1) * 0.14, 1.125, 0.4); h.rotation.set(0, 0, (i ? 1 : -1) * 0.5) })
    place(P.receipt, [-0.03, 1.25 + 0.003 * Math.sin(t * 24), 0.4], [-0.06, 0.04, 0.02 + 0.01 * Math.sin(t * 19)])
    cam(t, [0.06, 1.34, mix(1.48, 1.34, go(t, 25.55, 1.4))], [0.0, 1.29, 0.3], 34)
  }, 0.795],
  [26.98, (t) => {
    const u = t - 26.98, x = -1.5 + u * 2.1, r = run(t, 19), o = act('otto', t, { at: [x, r.up, 0.5], turn: 0.95, lean: 0.24, ...r, look: [-0.2, 0], headTurn: -0.45, headTip: -0.1, brow: [0.4, 0.4], mouth: { smile: 1, open: 0.2, wide: 1 }, handL: [-0.3, 0.2 + 0.1 * Math.sin(t * 19), -0.12], handR: [0.2, 0.42, 0.26] })
    hold(P.cash, o, 1, [0, 0.03, 0], [0.12 * Math.sin(t * 19), -0.75, 0]); cam(t, [x * 0.9 + 0.22, 0.86, 3.75], [x * 0.9 + 0.12, 0.74, 0.5], 30)
  }, 0.77],
  [28.12, (t) => {
    const u = t - 28.12, x = -1.55 + u * 1.75, r = run(t, 21), f = act('finch', t, { at: [x, r.up, 0.5], turn: 0.85, lean: 0.16, ...r, ...FEAR, look: [-0.2, 0], headTurn: -0.4, headTip: -0.12, mouth: { open: 0.35, wide: 0.9 }, handL: [-0.09, 0.12, 0.4], handR: [0.11, 0.12, 0.4], bendL: 0.6, bendR: 0.6 })
    f.torso.add(P.boss.root); P.boss.root.visible = true; P.boss.root.position.set(0.01, -0.03, 0.28); P.boss.root.rotation.set(0.1, 0, 0.12 * Math.sin(t * 21)); P.boss.head.rotation.set(0.1 * Math.sin(t * 21 + 1), 0, 0.1 * Math.sin(t * 10))
    cam(t, [x * 0.92 + 0.24, 0.86, 3.6], [x * 0.92 + 0.12, 0.74, 0.5], 30)
  }, 0.77],
  [29.76, (t) => {
    const f = act('finch', t, { at: [0, 0, 0.6], brow: [0.1, 0.55], lid: 0.12, squint: 0.35, ...gaze(t, [[29.76, -0.6, -0.1], [29.9, -0.6, -0.1], [30.05, 0, 0]], 0.4), headTilt: 0.08, mouth: { smile: -0.4 }, handL: [-0.1, 0.12, 0.4], handR: [0.1, 0.12, 0.4], bendL: 0.6, bendR: 0.6 })
    f.torso.add(P.boss.root); P.boss.root.visible = true; P.boss.root.position.set(0.0, -0.04, 0.28); P.boss.root.rotation.set(0.05, 0, 0); P.boss.head.rotation.set(0.06, 0, 0.1 * go(t, 30.9, 0.25, 'back'))
    cam(t, [0, 0.8, mix(3.0, 2.7, go(t, 29.76, 1.6, 'out'))], [0, 0.66, 0.6], 30)
  }, 0.79],
  // 5 · Zurückgegeben
  [31.46, (t) => {
    const k = go(t, 31.62, 0.4), given = t > 32.06, back = go(t, 32.12, 0.35), b0 = go(t, 31.6, 0.35)
    const o = act('otto', t, { at: [-0.42, 0, 0.4], turn: 0.95, look: [0.1, -0.1], headTurn: -0.35, brow: [0.6, -0.5], mouth: { smile: 0.9, wide: 0.6 }, rotR: [-0.2, 1.2, 0] }, { R: mix(mix([-0.18, 0.5, 0.66], [-0.0, 0.52, 0.62], k), [-0.22, 0.4, 0.66], back) })
    const b = act('buyer', t, { at: [0.44, 0, 0.4], turn: -0.95, lid: 0.42, brow: [-0.2, 0.1], ...gaze(t, [[31.46, 0, 0], [31.7, -0.1, -0.6], [32.4, -0.1, -0.6], [32.55, 0, 0]], 0.4), headTurn: 0.3, rotL: [-0.2, -1.2, 0] }, { L: mix([0.2, 0.4, 0.66], [0.13, 0.5, 0.66], b0) })
    given ? hold(P.cash, b, 0, [0, 0.03, 0.01], [0, -0.7, 0]) : hold(P.cash, o, 1, [0, 0.03, 0.01], [0, 0.7, 0])
    cam(t, [0, 0.92, 4.45], [0.01, 0.76, 0.4], 30)
  }, 0.76],
  [32.93, (t) => {
    const u = go(t, 32.95, 0.3, 'back'), o = act('otto', t, { at: [-0.1, 0, 0.5], brow: [0.7, -0.1], mouth: { smile: 1, wide: 0.7 }, ...gaze(t, [[32.93, 0.6, 0.1], [33.6, 0.6, 0.1], [33.75, 0.1, 0]], 0.4), rotR: [0, 0, 0] }, { R: [0.34, mix(0.45, 0.86, u), 0.7] })
    carry(P.keys, o, 1, [0, 0.0, 0.055], [0, 0.25 * Math.sin(t * 7), 0.22 * Math.sin(t * 15) * Math.exp(-(t - 33.1) * 1.5)]); cam(t, [0.1, 0.86, mix(2.95, 2.75, go(t, 32.93, 1.4))], [0.05, 0.74, 0.5], 30)
  }, 0.77],
  [34.42, (t) => {
    const s = go(t, 34.7, 0.6), calm = { lid: 0.1 + 0.75 * s * (1 - go(t, 35.95, 0.15)), brow: [0.2 * s, -0.35], squash: 0.035 * s, mouth: { smile: 0.9 } }
    act('otto', t, { at: [-0.35, 0, 0.45], turn: 0.1, headTilt: 0.12 * s, ...calm }); act('finch', t, { at: [0.35, 0, 0.45], turn: -0.1, headTilt: -0.12 * s, ...calm })
    cam(t, [0, 0.95, mix(4.5, 4.3, go(t, 34.42, 1.8))], [0, 0.8, 0.45], 30)
  }, 0.74],
  [36.18, (t) => {
    const h = go(t, 36.3, 0.4, 'back'); act('buyer', t, { at: [-0.03, 0, 0.4], lid: 0.45, brow: [-0.25, 0.12], look: [0, 0], openR: h, rotR: [1.2, 0, -0.12] }, { R: mix([0.22, 0.25, 0.5], [0.2, 0.46, 0.8], h) })
    cam(t, [0.03, 0.86, mix(2.75, 2.4, go(t, 36.18, 2.1))], [0.01, 0.68, 0.4], 30)
  }, 0.79],
  [38.36, (t) => {
    act('otto', t, { at: [-0.35, 0, 0.45], turn: 0.1, brow: [0.75, -0.5], lid: 0, mouth: { smile: 0.1 }, ...gaze(t, [[38.36, 0, 0], [39.1, 0, 0], [39.28, 0.1, -0.9]], 0.12) })
    act('finch', t, { at: [0.35, 0, 0.45], turn: -0.1, brow: [0.6, -0.4], lid: 0, mouth: { smile: -0.2 }, ...gaze(t, [[38.36, 0, 0], [38.75, 0, 0], [38.95, -1, -0.25]], 0.62) })
    cam(t, [0, 0.95, 4.3], [0, 0.8, 0.45], 30)
  }, 0.74],
  [39.5, (t) => {
    act('otto', t, { at: [0, 0, 0.45], brow: [0.85, -0.7], lid: 0, pupil: 0.85, mouth: { smile: -0.15, wide: 0.3 - 0.8 * go(t, 39.95, 0.15) * (1 - go(t, 40.15, 0.15)) }, ...gaze(t, [[39.5, 0.12, -0.95], [39.98, 0.12, -0.95], [40.12, 0, 0]], 0.1) })
    cam(t, [0.03, 0.78, mix(1.95, 1.6, go(t, 39.5, 0.9, 'out'))], [0.02, 0.7, 0.45], 30)
  }, 0.8],
  // 6 · Ratenzahlung
  [40.42, (t) => {
    const hide = go(t, 42.35, 0.2, 'in'), o = act('otto', t, { at: [0, 0, 0.5], brow: mix([0.3, -0.2], [0.8, -0.6], hide), lid: 0.12, mouth: { smile: 0.8 }, ...gaze(t, [[40.42, -0.3, -0.5], [40.75, -0.3, -0.5], [40.9, 0, 0], [42.2, 0, 0], [42.32, 0.9, 0.15]], 0.35) }, { L: mix([-0.13, 0.36, 0.84], [-0.27, 0.28, 0.3], hide), R: mix([0.13, 0.36, 0.84], [0.27, 0.3, 0.55], hide) })
    carry(P.receipt, o, 0, mix([0.13, 0.005, 0.035], [0.12, 0.02, -0.2], hide), [-0.1, 0, 0.02]); P.receipt.scale.setScalar(0.84); if (hide > 0.8) P.receipt.visible = false
    cam(t, [0.02, 0.5, 2.25], [0.0, 0.455, 0.5], 30, 0, 1)
  }, 0.8],
  [42.6, (t) => {
    room.leaf.rotation.y = mix(1.25, 1.9, go(t, 42.6, 0.3, 'out')); const w = go(t, 42.75, 0.8, 'linear'), r = run(t, 8)
    act('mom', t, { at: [mix(1.32, 1.05, w), 0, mix(-1.5, -1.0, w)], turn: -0.35, legL: w < 1 ? r.legL * 0.4 : 0, legR: w < 1 ? r.legR * 0.4 : 0, brow: [0.5, -0.2], mouth: { smile: 1, wide: 0.6 }, ...gaze(t, [[42.6, 0.1, -0.2], [43.4, 0.1, -0.2], [43.55, -0.7, -0.5]], 0.5), handR: mix([0.27, 0.1, 0.05], [0.4, 0.5, 0.16], go(t, 42.8, 0.3)), openR: 1, rotR: [0, 0, 0.25 * Math.sin(t * 13)] })
    act('finch', t, { at: [0.42, 0, 0.55], turn: -0.15, brow: [0.55, -0.1], lid: 0.15, ...gaze(t, [[42.6, 0.7, 0.4], [43.1, 0.7, 0.4], [43.25, -0.6, 0], [43.7, -0.6, 0], [43.85, 0, 0]], 0.5), pointL: go(t, 43.1, 0.2), rotL: [0.3, 0, 1.35], mouth: { smile: 0.3 } }, { L: mix([0.2, 0.27, 0.6], [0.06, 0.5, 0.76], go(t, 43.1, 0.22, 'back')) })
    cam(t, [0.42, 1.16, 3.9], [0.56, 0.94, -0.4], 32)
  }, 0.76],
  [44.24, (t) => {
    room.leaf.rotation.y = 1.9; act('mom', t, { at: [0.92, 0, -0.75], turn: -0.2, lean: 0.14, brow: [0.55, -0.45], mouth: { smile: 0.8, wide: 0.5 }, look: [-0.55, -0.35], headTurn: -0.15, headTip: 0.02, headTilt: -0.12 + 0.1 * go(t, 46.2, 0.3), handR: mix([0.27, 0.12, 0.05], [0.16, 0.52, 0.26], go(t, 45.2, 0.4)) })
    act('finch', t, { at: [0.42, 0, 0.1], turn: -0.1, look: [0.1, 0], brow: [0.3, 0], lid: 0.35, pointL: 1, rotL: [0.3, 0, 1.35] }, { L: [0.07, 0.5 + 0.01 * Math.sin(t * 9), 0.3] })
    cam(t, [0.6, 1.2, mix(3.2, 2.8, go(t, 44.24, 3))], [0.64, 1.0, -0.6], 32)
  }, 0.79],
  [47.42, (t) => {
    P.net.visible = true; S.light.fill = 1.9; const out = go(t, 48.2, 1.05); place(P.kitchen, [-0.05, 0, 0.35]); place(P.plate, [0.24, 0.452, 0.4]); extras.forEach((e, i) => { show(e.f); const hop = Math.max(0, Math.sin(t * 7 + i * 2.1)) * 0.03 * (i % 3 === 0 ? 1 : 0.3); e.f.pose({ at: [e.x, hop, e.z], turn: e.turn, look: [Math.sin(i * 3.1) * 0.3, 0], headTilt: noise(t, i) * 0.06, lid: Math.max(0.1, blink(t, i * 0.7)), brow: [0.2, -0.1], mouth: { smile: 0.8, open: i % 4 === 1 ? 0.35 : 0 }, legL: 0, legR: 0, ...(i % 4 === 1 ? { handL: [-0.22, 0.42, 0.16], handR: [0.22, 0.42, 0.16] } : {}) }) })
    act('otto', t, { at: [-0.05, 0.16, -0.12], brow: [0.45, -0.6], lid: 0.28, look: [0, 0], headTilt: 0.05, mouth: { smile: -0.35 } }, { L: [-0.32, 0.58, 0.14], R: [0.24, 0.56, 0.18] })
    room.leaf.rotation.y = 1.9; cam(t, mix([-0.02, 1.05, 2.5], [0.42, 2.2, 5.3], out), mix([-0.03, 0.98, 0.1], [0.32, 0.8, -0.2], out), mix(30, 32, out))
  }, 0.78],
  [50.02, (t) => {
    show(P.counter); place(P.plate, [-0.13, TOP, 0.4]); place(P.register, [0.17, TOP, 0.2], [0, -0.3, 0]); P.register.show(t < 52.62 ? '200' : '199'); const u = t - 52.0, fall = 0.55, y0 = 0.9
    P.register.drawer.position.z = 0.02 + 0.09 * go(t, 52.62, 0.12, 'back')
    if (u > 0) { const g = (2 * y0) / fall ** 2, b = u - fall; let y = u < fall ? y0 - 0.5 * g * u * u : 0; if (b > 0 && b < 0.2) y = 0.05 * 4 * (b / 0.2) * (1 - b / 0.2); if (b >= 0.2 && b < 0.3) y = 0.014 * 4 * ((b - 0.2) / 0.1) * (1 - (b - 0.2) / 0.1); place(P.nugget, [-0.13, TOP + 0.05 + y, 0.4], [Math.PI / 2 - 0.15, 0.1, 0.3 + (b < 0 ? b * 5 : 0)]) }
    cam(t, [0.02, 0.95, mix(1.85, 1.7, go(t, 50.02, 3))], [0.0, 0.49, 0.32], 30)
  }, 0.74],
  [53.55, (t) => stampShot(0, STAMP_UP + 0.3 * (1 - go(t, 53.55, 0.45, 'out')), 0), 0.75]
]

export default {
  width: 1080, height: 1920, fps: 30, duration: Math.round(Z.dauer * 30) / 30, shots: shots.map((s) => s[0]),
  setup(stage) {
    S = stage; W = group(S.scene); room = K.room(S.scene); for (const n of ['otto', 'finch', 'buyer', 'mom']) said[n] = speech(Z.woerter.filter((w) => w.who === n), Z.pegel)
    A = { otto: C.otto(), finch: C.finch(), buyer: C.buyer(), mom: C.mom(), teacher: C.teacher() }; for (const f of Object.values(A)) W.add(f.root)
    A.hands = [-1, 1].map((s) => { const g = group(W), m = mat('#b97a50', 0.6), sl = mat('#f4ead2', 0.7); ball([0.062, 0.05, 0.045], m, null, g); const th = ball([0.036, 0.02, 0.019], m, [-s * 0.045, 0.012, 0.045], g); th.rotation.z = -s * 0.2; const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.3, 32), sl); arm.position.set(s * 0.07, -0.17, -0.02); arm.rotation.z = s * 0.35; arm.castShadow = arm.receiveShadow = true; g.add(arm); return g })
    P = { counter: K.counter(W), register: K.register(W), stamp: K.stamp(), deed: K.deed(W, [0, TOP, 0.36]), cash: K.cash(W), nugget: K.nugget(W), receipt: K.receipt(W), keys: K.keys(W), clock: K.clock(W, [0, 1.6, -1.8]), chair: K.officeChair(W), boss: K.bearBoss(W), stool: K.stool(W), board: K.board(W, [0, 1.4, -0.5]), kitchen: K.kitchen(W), plate: K.plate(W), net: C.hairnet(A.otto) }
    P.counter.position.z = 0.35; P.crumbs = group(A.otto.head); for (const [x, y, r] of [[0.082, 0.004, 0.0125], [0.1, -0.012, 0.0085], [0.07, -0.024, 0.0065]]) { const c = A.otto.on(x, A.otto.mouthY + y, 0.004, P.crumbs); ball(r, mat('#c97f2c', 0.85), null, c) }
    P.moving = group(W); box(0.36, 0.2, 0.24, 0.015, '#c99560', null, P.moving); for (let i = 0; i < 5; i++) { const l = ball([0.028, 0.1, 0.012], mat('#5fae6b', 0.6), [-0.08 + Math.cos(i * 1.3) * 0.04, 0.19, Math.sin(i * 1.3) * 0.04], P.moving); l.rotation.z = -Math.cos(i * 1.3) * 0.5 }
    // Die Schlange: vorn nach rechts, dahinter zurück nach links, ganz hinten wieder bis zur Tür.
    const line = [[0.62, 0.6, -1.1], [1.02, 0.5, -1.1], [1.42, 0.3, -0.9], [1.66, -0.12, -0.3], [1.36, -0.52, 0.9], [0.94, -0.6, 0.8], [0.52, -0.62, 0.8], [0.1, -0.64, 0.8], [-0.32, -0.66, 0.8], [-0.7, -0.8, 0.2], [-0.62, -1.22, -0.8], [-0.2, -1.3, -0.8], [0.22, -1.32, -0.8], [0.64, -1.34, -0.8], [1.06, -1.36, -0.8], [1.48, -1.4, -0.5]]
    line.forEach(([x, z, turn], i) => { const f = C.kid(i); W.add(f.root); extras.push({ f, x, z, turn }) })
  },
  frame(t, stage) {
    for (const o of W.children) o.visible = false
    for (const o of Object.values(P)) (o.root ?? o).visible = false
    P.crumbs.visible = t > 5.56 && t < 40.4; room.leaf.rotation.y = 0; P.clock.position.set(0, 1.6, -1.8); P.clock.scale.setScalar(1); P.receipt.scale.setScalar(1); P.register.rotation.set(0, 0, 0); P.register.drawer.position.z = 0.02
    P.boss.head.rotation.set(0, 0, 0)
    stage.light.fill = 1.15
    let i = shots.length - 1; while (i && t < shots[i][0] - 1e-6) i--
    shots[i][1](t); captions(stage, groups, t, { y: shots[i][2] })
  }
}
