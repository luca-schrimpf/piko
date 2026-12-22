// Raum und Requisiten. Alles aus Grundformen und selbst gezeichneten Schildern.
import { THREE, FONT, ball, blob, box, capsule, cyl, group, mat, mesh, ring, sign, tube, clamp } from 'piko3d'
import { teddy } from 'piko3d/figuren.js'
const text = (g, s, x, y, px, color = '#33261f', align = 'center') => { g.font = `900 ${px}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y) }

export function room(scene) {
  const r = group(scene)
  // Boden aus Dielen
  sign(9, 7, (g, w, h) => { const c = ['#edc790', '#e8bf86', '#f1cf9b', '#ebc48c'], n = 20; for (let i = 0; i < n; i++) for (let k = -1; k < 5; k++) { g.fillStyle = c[(i * 7 + k * 3 + 30) % 4]; const x = ((k + (i % 3) / 3) * w) / 4; g.fillRect(x, (i * h) / n, w / 4, h / n); g.strokeStyle = 'rgba(150,96,45,.28)'; g.lineWidth = 2; g.strokeRect(x, (i * h) / n, w / 4, h / n) } }, [0, 0, 1], r, { px: 2048, rough: 0.55 }).rotation.x = -Math.PI / 2
  // Rückwand mit Streifen, Sockel in Mint
  const wall = (w) => sign(w, 3.2, (g, W, H) => { g.fillStyle = '#fbe6bd'; g.fillRect(0, 0, W, H); g.fillStyle = '#f7dcaa'; for (let i = 0; i < w * 5; i += 2) g.fillRect((i * W) / (w * 5), 0, W / (w * 5), H) }, null, r, { px: 1400, rough: 0.95 })
  wall(9).position.set(0, 1.6, -1.9)
  for (const s of [-1, 1]) { const w = wall(7); w.position.set(s * 3.3, 1.6, 1); w.rotation.y = -s * Math.PI / 2; w.castShadow = false }
  box(9, 0.74, 0.05, 0.02, '#a9d9c6', [0, 0.37, -1.88], r); box(9, 0.06, 0.09, 0.025, '#fffaf0', [0, 0.76, -1.86], r); box(9, 0.12, 0.08, 0.025, '#fffaf0', [0, 0.06, -1.86], r)
  for (let x = -4.2; x < 4.3; x += 0.42) box(0.025, 0.6, 0.02, 0.008, '#93c9b4', [x, 0.42, -1.85], r)
  // Teppich
  const rug = cyl(1.55, 1.55, 0.03, '#f4a58a', [0, 0.012, 0.55], r); cyl(1.3, 1.3, 0.034, '#ffe3b0', [0, 0.013, 0.55], r); cyl(1.02, 1.02, 0.038, '#f7bd9b', [0, 0.014, 0.55], r)
  // Regal, Bauklötze, Wimpelkette, Kinderbilder
  const shelf = group(r, [-1.75, 0, -1.62]); box(1.1, 1.0, 0.36, 0.04, '#fff6e6', [0, 0.5, 0], shelf); for (const y of [0.27, 0.72]) for (const x of [-0.26, 0.26]) box(0.46, 0.38, 0.05, 0.03, ['#f7c35f', '#8fc9e8', '#f29b85', '#a7d6a0'][(y > 0.5 ? 2 : 0) + (x > 0 ? 1 : 0)], [x, y, 0.17], shelf)
  ;[['#ef6a5b', -0.4, 0.13], ['#4f9fd6', -0.23, 0.11], ['#f7c23c', -0.32, 0.12]].forEach(([c, x, s], i) => { const b = box(s, s, s, 0.02, c, [x, 1.0 + s / 2 + (i === 2 ? 0.115 : 0), 0], shelf); b.rotation.y = i * 0.5 })
  const pot = group(shelf, [0.33, 1.0, 0]); cyl(0.09, 0.065, 0.14, '#ef8a62', [0, 0.07, 0], pot); for (let i = 0; i < 7; i++) { const l = blob(0.03, 0.12, 0.012, 2.1, mat('#5fae6b', 0.6), [Math.cos(i * 0.9) * 0.05, 0.22, Math.sin(i * 0.9) * 0.05], pot); l.rotation.set(Math.sin(i * 0.9) * 0.6, 0, -Math.cos(i * 0.9) * 0.6) }
  tube([[-4, 2.55, -1.8], [-2, 2.34, -1.78], [0, 2.5, -1.8], [2, 2.32, -1.78], [4, 2.55, -1.8]], 0.008, '#fff', r)
  for (let i = 0; i < 17; i++) { const x = -3.6 + i * 0.45, y = 2.42 - 0.09 * Math.cos((x + 0) * 1.57) * -1 - 0.09, f = mesh(new THREE.ConeGeometry(0.12, 0.2, 3), ['#ef6a5b', '#f7c23c', '#6fb7e0', '#7cc48f', '#f3a0b8'][i % 5], [x, y - 0.07, -1.8], r); f.rotation.x = Math.PI; f.scale.z = 0.12 }
  const art = (x, y, c, d) => { box(0.42, 0.34, 0.02, 0.012, c, [x, y, -1.87], r); sign(0.37, 0.29, d, [x, y, -1.855], r, { px: 400 }) }
  art(-0.62, 1.32, '#6fb7e0', (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffcf40'; g.beginPath(); g.arc(w * 0.75, h * 0.28, h * 0.14, 0, 7); g.fill(); g.fillStyle = '#7cc48f'; g.beginPath(); g.ellipse(w * 0.4, h, w * 0.55, h * 0.32, 0, 0, 7); g.fill() })
  art(-0.62, 1.74, '#ef6a5b', (g, w, h) => { g.fillStyle = '#fffbe9'; g.fillRect(0, 0, w, h); for (const [c, q] of [['#ef6a5b', 0.42], ['#f7c23c', 0.33], ['#6fb7e0', 0.24]]) { g.strokeStyle = c; g.lineWidth = h * 0.08; g.beginPath(); g.arc(w / 2, h * 0.85, w * q, Math.PI, 0); g.stroke() } })
  // Fenster links hinten mit Vorhängen
  const win = group(r, [-1.75, 1.62, -1.84]); r.window = win
  sign(1.0, 0.86, (g, w, h) => { const s = g.createLinearGradient(0, 0, 0, h); s.addColorStop(0, '#8fd0f2'); s.addColorStop(1, '#dff3fb'); g.fillStyle = s; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; for (const [x, y, q] of [[0.25, 0.25, 0.08], [0.33, 0.22, 0.1], [0.42, 0.26, 0.07], [0.75, 0.38, 0.07], [0.83, 0.36, 0.08]]) { g.beginPath(); g.arc(w * x, h * y, h * q, 0, 7); g.fill() } g.fillStyle = '#86c97c'; g.beginPath(); g.ellipse(w * 0.3, h * 1.1, w * 0.6, h * 0.36, 0, 0, 7); g.ellipse(w * 0.9, h * 1.12, w * 0.5, h * 0.4, 0, 0, 7); g.fill() }, [0, 0, 0], win, { glow: 0.55 })
  const fr = '#fffaf0'; for (const [w, h, x, y] of [[1.12, 0.07, 0, 0.45], [1.18, 0.08, 0, -0.45], [0.07, 0.95, -0.52, 0], [0.07, 0.95, 0.52, 0], [0.035, 0.86, 0, 0]]) box(w, h, 0.09, 0.02, fr, [x, y, 0.1], win)
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) capsule(0.045, 0.98, '#f3a79a', [s * (0.62 + i * 0.07), 0, 0.13 + (i % 2) * 0.02], win); capsule(0.018, 1.75, '#d9a05b', [0, 0.6, 0.16], win).rotation.z = Math.PI / 2
  // Tür rechts hinten
  const door = group(r, [1.55, 0, -1.84]); r.door = door; box(1.02, 2.12, 0.08, 0.03, '#fffaf0', [0, 1.06, 0], door); box(0.86, 2.0, 0.02, 0.01, mat('#bfe3f4', 0.9, { emissive: '#bfe3f4', emissiveIntensity: 0.25 }), [0, 1.0, 0.035], door)
  const leaf = group(door, [0.43, 0, 0.06]); r.leaf = leaf; box(0.86, 1.98, 0.05, 0.03, '#f2b25a', [-0.43, 1.0, 0], leaf); box(0.5, 0.5, 0.03, 0.04, '#cfeaf6', [-0.43, 1.45, 0.02], leaf); ball(0.04, mat('#fff', 0.2), [-0.76, 0.95, 0.06], leaf)
  return r
}
export function clock(parent, pos, R = 0.24) {
  const g = group(parent, pos), rim = cyl(R, R, 0.06, mat('#e2493f', 0.4), null, g); rim.rotation.x = Math.PI / 2; ring(R, 0.026, mat('#e2493f', 0.35), [0, 0, 0.03], g)
  const s = sign(R * 1.9, R * 1.9, (c, w) => { c.fillStyle = '#fffdf2'; c.beginPath(); c.arc(w / 2, w / 2, w / 2, 0, 7); c.fill(); for (let i = 1; i <= 12; i++) { const a = (i / 12) * Math.PI * 2; text(c, String(i), w / 2 + Math.sin(a) * w * 0.375, w / 2 - Math.cos(a) * w * 0.375, w * 0.115) } for (let i = 0; i < 60; i++) if (i % 5) { const a = (i / 60) * Math.PI * 2; c.fillStyle = '#c9b99f'; c.beginPath(); c.arc(w / 2 + Math.sin(a) * w * 0.465, w / 2 - Math.cos(a) * w * 0.465, w * 0.006, 0, 7); c.fill() } }, [0, 0, 0.033], g, { alpha: true })
  const hand = (len, t, c, z) => { const p = group(g, [0, 0, z]); capsule(t, len, c, [0, len / 2, 0], p); return p }
  const H = hand(R * 0.4, 0.012, '#2c211d', 0.045), M = hand(R * 0.62, 0.009, '#2c211d', 0.052), S = hand(R * 0.68, 0.004, '#e2493f', 0.058); ball([0.02, 0.02, 0.012], '#e2493f', [0, 0, 0.06], g)
  g.set = (h, m, s) => { S.rotation.z = (-s / 60) * Math.PI * 2; M.rotation.z = (-(m + s / 60) / 60) * Math.PI * 2; H.rotation.z = (-((h % 12) + m / 60) / 12) * Math.PI * 2 }; return g
}
/** Ladentheke aus Holz mit Markise-Farben. Oberkante bei y = 0,43. */
export function counter(parent) {
  const g = group(parent); box(1.62, 0.4, 0.44, 0.035, '#fff1d6', [0, 0.2, 0], g); for (let i = 0; i < 7; i++) box(0.2, 0.33, 0.03, 0.03, i % 2 ? '#fff7ea' : '#ef8a72', [-0.66 + i * 0.22, 0.19, 0.215], g); box(1.74, 0.05, 0.54, 0.022, '#e0a565', [0, 0.41, 0], g); return g
}
export function register(parent) {
  const g = group(parent), red = mat('#e4574a', 0.4); box(0.27, 0.12, 0.22, 0.03, red, [0, 0.06, 0], g); const d = group(g, [0, 0.03, 0.02]); box(0.24, 0.05, 0.2, 0.015, '#ffd569', null, d); g.drawer = d
  const back = box(0.25, 0.1, 0.1, 0.03, red, [0, 0.16, -0.05], g); g.screen = sign(0.17, 0.062, (c, w, h) => { c.fillStyle = '#17352c'; c.fillRect(0, 0, w, h); text(c, g.value ?? '$12', w / 2, h * 0.54, h * 0.72, '#8dffb0') }, [0, 0.17, 0.002], g, { px: 400, glow: 0.9 })
  g.show = (v) => { if (g.value !== v) { g.value = v; g.screen.redraw() } }
  for (let i = 0; i < 6; i++) box(0.045, 0.02, 0.035, 0.008, ['#ffd569', '#7cc4e8', '#8fd19a'][i % 3], [-0.06 + (i % 3) * 0.06, 0.125, 0.045 + Math.floor(i / 3) * 0.042], g); return g
}
export function stamp() { const g = group(); box(0.24, 0.05, 0.13, 0.015, '#c23a34', [0, 0.025, 0], g); box(0.22, 0.035, 0.115, 0.012, '#c98a4b', [0, 0.065, 0], g); cyl(0.022, 0.035, 0.09, '#b87637', [0, 0.12, 0], g); ball(0.042, mat('#c98a4b', 0.4), [0, 0.185, 0], g); return g }
/** Bild der Kita, `k` = 0…1 Stempelabdruck. */
export function deed(parent, pos) {
  const draw = (k) => (g, w, h) => {
    g.fillStyle = '#fffdf4'; g.fillRect(0, 0, w, h); g.fillStyle = '#bfe6fa'; g.fillRect(w * 0.05, h * 0.07, w * 0.9, h * 0.62); g.fillStyle = '#8fd18a'; g.fillRect(w * 0.05, h * 0.57, w * 0.9, h * 0.13)
    g.fillStyle = '#ffcf40'; g.beginPath(); g.arc(w * 0.84, h * 0.19, h * 0.075, 0, 7); g.fill(); g.fillStyle = '#f7a24d'; g.fillRect(w * 0.27, h * 0.33, w * 0.46, h * 0.29); g.fillStyle = '#e4574a'; g.beginPath(); g.moveTo(w * 0.21, h * 0.35); g.lineTo(w * 0.5, h * 0.13); g.lineTo(w * 0.79, h * 0.35); g.fill()
    g.fillStyle = '#fff'; for (const x of [0.32, 0.59]) g.fillRect(w * x, h * 0.4, w * 0.09, h * 0.1); g.fillStyle = '#5a86c5'; g.fillRect(w * 0.455, h * 0.44, w * 0.09, h * 0.18); text(g, 'DAYCARE', w / 2, h * 0.84, h * 0.17, '#33507d')
    if (k) { g.save(); g.translate(w * 0.5, h * 0.44); g.rotate(-0.16); g.globalAlpha = 0.93; g.strokeStyle = '#d3231d'; g.lineWidth = h * 0.035; g.fillStyle = 'rgba(255,250,240,.72)'; g.beginPath(); g.roundRect(-w * 0.35, -h * 0.17, w * 0.7, h * 0.34, h * 0.05); g.fill(); g.stroke(); text(g, 'SOLD!', 0, h * 0.012, h * 0.27, '#d3231d'); g.restore() }
  }
  const s = sign(0.5, 0.36, draw(0), pos, parent, { px: 1000 }); s.rotation.x = -Math.PI / 2; let was = 0; s.sold = (k) => { if (k !== was) { was = k; s.redraw(draw(k)) } }; return s
}
export const bill = (parent, pos) => { const s = box(0.17, 0.004, 0.08, 0.002, '#8fcf8a', pos, parent); const f = sign(0.166, 0.076, (g, w, h) => { g.fillStyle = '#9ad694'; g.fillRect(0, 0, w, h); g.strokeStyle = '#3f8f52'; g.lineWidth = h * 0.05; g.strokeRect(h * 0.08, h * 0.08, w - h * 0.16, h * 0.84); g.fillStyle = '#3f8f52'; g.beginPath(); g.arc(w / 2, h / 2, h * 0.29, 0, 7); g.fill(); text(g, '$', w / 2, h * 0.52, h * 0.46, '#e9ffe4') }, [0, 0.0025, 0], s, { px: 260 }); f.rotation.x = -Math.PI / 2; const b = f.clone(); b.rotation.x = Math.PI / 2; b.position.y = -0.0025; s.add(b); return s }
/** Geldfächer, sitzt im Griff einer Hand. */
export function cash(parent) { const g = group(parent); for (let i = 0; i < 5; i++) { const p = group(g); p.rotation.z = 0.55 - i * 0.27; p.position.z = i * 0.005; const b = bill(p, [0, 0.095, 0]); b.rotation.set(Math.PI / 2, 0, Math.PI / 2, 'ZXY') } return g }
export const nugget = (parent) => { const m = blob(0.058, 0.044, 0.034, 2.3, mat('#e39a3c', 0.85), null, parent, { seg: 72, shape: (v) => 1 + 0.07 * Math.sin(v.x * 3.1 + v.y * 2 + 1) + 0.05 * Math.cos(v.y * 4.3 - v.x * 2) + 0.016 * Math.sin(v.x * 11 + v.z * 5) * Math.cos(v.y * 12 + v.z * 7) }); return m }
export function receipt(parent) {
  const back = box(0.235, 0.33, 0.004, 0.002, '#f7a9bd', null, parent)
  sign(0.233, 0.328, (g, w, h) => { g.fillStyle = '#ffb9ca'; g.fillRect(0, 0, w, h); text(g, 'RECEIPT', w / 2, h * 0.09, h * 0.075); g.fillStyle = '#8c4a5c'; for (const y of [0.15, 0.39]) g.fillRect(w * 0.08, h * y, w * 0.84, h * 0.007); text(g, '1 DAYCARE', w * 0.08, h * 0.21, h * 0.052, '#33261f', 'left'); text(g, '$12', w * 0.92, h * 0.21, h * 0.052, '#33261f', 'right'); text(g, '1 NUGGET', w * 0.08, h * 0.31, h * 0.052, '#33261f', 'left'); text(g, 'OWED', w * 0.92, h * 0.31, h * 0.048, '#c4231d', 'right'); g.fillStyle = '#fff3f6'; g.beginPath(); g.roundRect(w * 0.07, h * 0.45, w * 0.86, h * 0.36, h * 0.03); g.fill(); text(g, 'RETURNS', w / 2, h * 0.53, h * 0.074); text(g, 'UNTIL 2:55', w / 2, h * 0.675, h * 0.105, '#d3231d'); text(g, 'NO REFUNDS ON BEARS', w / 2, h * 0.895, h * 0.043, '#8c4a5c') }, [0, 0, 0.0032], back, { px: 900 }); return back
}
export function keys(parent) { const g = group(parent), gold = mat('#f0b93a', 0.3); ring(0.05, 0.007, mat('#c9ccd3', 0.25), [0, -0.05, 0], g); const tag = box(0.075, 0.095, 0.014, 0.012, '#ef6a5b', [-0.05, -0.15, 0], g); tag.rotation.z = -0.3; const a = group(g, [0.02, -0.095, 0]); a.rotation.z = 0.12; ring(0.028, 0.011, gold, [0, -0.02, 0], a); box(0.018, 0.11, 0.012, 0.004, gold, [0, -0.1, 0], a); box(0.04, 0.016, 0.012, 0.004, gold, [0.016, -0.148, 0], a); box(0.034, 0.016, 0.012, 0.004, gold, [0.013, -0.122, 0], a); return g }
export function officeChair(parent) {
  const g = group(parent), k = mat('#4a3a36', 0.42), top = group(g); g.top = top
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2, l = capsule(0.025, 0.3, '#b9bcc4', [Math.sin(a) * 0.17, 0.06, Math.cos(a) * 0.17], g); l.rotation.set(Math.PI / 2, 0, -a, 'YXZ'); l.rotation.order = 'YXZ'; l.rotation.set(Math.PI / 2, a, 0); ball(0.035, '#2f2a2c', [Math.sin(a) * 0.34, 0.035, Math.cos(a) * 0.34], g) }
  cyl(0.03, 0.03, 0.3, mat('#b9bcc4', 0.3), [0, 0.2, 0], g); box(0.66, 0.13, 0.6, 0.06, k, [0, 0.38, 0], top)
  const b = group(top, [0, 0.42, -0.27]); b.rotation.x = -0.08; box(0.68, 1.12, 0.14, 0.07, k, [0, 0.52, 0], b); for (let i = 0; i < 3; i++) box(0.54, 0.29, 0.06, 0.05, mat('#5a4742', 0.42), [0, 0.24 + i * 0.31, 0.07], b)
  for (const s of [-1, 1]) { box(0.1, 0.07, 0.44, 0.035, k, [s * 0.36, 0.62, 0.02], top); box(0.05, 0.2, 0.06, 0.02, mat('#b9bcc4', 0.3), [s * 0.36, 0.5, 0.0], top) } return g
}
export function bearBoss(parent) {
  const t = teddy(); parent.add(t.root); const red = mat('#d5453d', 0.5); ball([0.022, 0.018, 0.014], red, [0, 0.235, 0.118], t.root); const b = blob(0.03, 0.07, 0.012, 2.2, red, [0, 0.15, 0.135], t.root)
  const tag = group(t.root, [0.085, 0.205, 0.11]); tag.rotation.set(-0.12, 0.35, 0.05); box(0.105, 0.062, 0.008, 0.006, '#fff', null, tag); sign(0.1, 0.057, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#4f9fd6'; g.fillRect(0, 0, w, h * 0.34); text(g, 'HEAD TEACHER', w / 2, h * 0.19, h * 0.17, '#fff'); text(g, 'Mr. Bear', w / 2, h * 0.68, h * 0.36) }, [0, 0, 0.0046], tag, { px: 500 }); return t
}
export function stool(parent, pos) { const g = group(parent, pos); cyl(0.2, 0.2, 0.05, '#f7c23c', [0, 0.33, 0], g); for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.78, l = capsule(0.022, 0.27, '#e0a565', [Math.sin(a) * 0.14, 0.16, Math.cos(a) * 0.14], g); l.rotation.set(-Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14) } return g }
export function board(parent, pos) {
  const g = group(parent, pos); box(1.0, 1.22, 0.05, 0.03, '#d99a55', null, g)
  const row = ['9:00', '10:00', '11:00', '12:00', '1:00']
  const draw = (k) => (c, w, h) => { c.fillStyle = '#3f7d64'; c.fillRect(0, 0, w, h); text(c, 'NEW RULES', w / 2, h * 0.095, h * 0.088, '#fff3c4'); row.forEach((r, i) => { const y = h * (0.225 + i * 0.118); text(c, r, w * 0.38, y, h * 0.07, '#dff2e6', 'right'); text(c, 'NAP', w * 0.48, y, h * 0.07, '#ffd65a', 'left') }); if (k > 0) { c.save(); c.globalAlpha = clamp(k); text(c, 'WAKE UP:', w / 2, h * 0.825, h * 0.062, '#dff2e6'); text(c, 'THURSDAY', w / 2, h * 0.915, h * 0.092, '#ff9d8a'); c.restore() } }
  const s = sign(0.9, 1.12, draw(0), [0, 0, 0.027], g, { px: 1200 }); let was = 0; g.set = (k) => { k = Math.round(k * 8) / 8; if (k !== was) { was = k; s.redraw(draw(k)) } }; return g
}
export function kitchen(parent) {
  const g = group(parent); box(1.0, 0.42, 0.4, 0.03, '#fff', [0, 0.21, 0], g); for (const x of [-0.25, 0.25]) { box(0.42, 0.3, 0.03, 0.03, x < 0 ? '#7cc4e8' : '#f7c23c', [x, 0.2, 0.2], g); capsule(0.012, 0.12, '#fff', [x, 0.29, 0.225], g).rotation.z = Math.PI / 2 } box(1.08, 0.04, 0.46, 0.018, '#f29b85', [0, 0.43, 0], g)
  for (const s of [-1, 1]) cyl(0.022, 0.022, 0.98, '#fffaf0', [s * 0.5, 0.92, -0.17], g); const roof = group(g, [0, 1.42, 0]); for (let i = 0; i < 8; i++) { const p = box(0.142, 0.03, 0.44, 0.014, i % 2 ? '#fff7ea' : '#ef6a5b', [-0.497 + i * 0.142, 0, 0], roof); p.rotation.x = 0.38; const q = ball([0.07, 0.05, 0.016], i % 2 ? '#fff7ea' : '#ef6a5b', [-0.497 + i * 0.142, -0.085, 0.208], roof) }
  sign(0.72, 0.2, (c, w, h) => { c.fillStyle = '#fff7d9'; c.beginPath(); c.roundRect(0, 0, w, h, h * 0.3); c.fill(); text(c, 'NUGGETS', w / 2, h * 0.54, h * 0.62, '#d3432f') }, [0, 1.58, 0.05], g, { alpha: true, px: 900 })
  const pan = group(g, [-0.24, 0.46, 0.04]); cyl(0.13, 0.11, 0.035, mat('#4a4a52', 0.35), null, pan); const h = capsule(0.014, 0.15, '#2f2a2c', [-0.2, 0.01, 0], pan); h.rotation.z = Math.PI / 2; for (let i = 0; i < 4; i++) { const n = nugget(pan); n.position.set(Math.cos(i * 1.6) * 0.055, 0.03, Math.sin(i * 1.6) * 0.055); n.rotation.set(1.4, i, 0) } g.pan = pan; return g
}
export function plate(parent, pos) { const g = group(parent, pos); cyl(0.13, 0.085, 0.018, mat('#ffffff', 0.25), [0, 0.009, 0], g); const r = ring(0.128, 0.007, mat('#5aa7dc', 0.3), [0, 0.018, 0], g); r.rotation.x = Math.PI / 2; return g }
export { text }
