// Wiederverwendbare Figuren von "Otto & Finch". Größe, Farben und Kleidung stehen nur hier.
import { THREE, ball, blob, box, capsule, clamp, group, mat, mesh, ring, tube } from 'piko3d'
import { figure, glasses } from 'piko3d/figuren.js'

const bow = (f, color) => { const g = group(f.torso, [0, f.size.trunk * 0.86, f.size.wide * 0.8]); for (const s of [-1, 1]) { const b = blob(0.045, 0.034, 0.02, 2.4, mat(color, 0.5), [s * 0.042, 0, 0], g); b.rotation.z = s * 0.25 } ball([0.018, 0.02, 0.02], mat(color, 0.4), [0, 0, 0.008], g) }
const tie = (f, color, y = 0.8) => { const g = group(f.torso, [0, f.size.trunk * y, f.size.wide * 0.8]); g.rotation.x = 0.02; ball([0.022, 0.018, 0.014], mat(color, 0.5), null, g); const b = blob(0.03, 0.075, 0.012, 2.2, mat(color, 0.5), [0, -0.085, 0.012], g); return b }

export const otto = () => figure({
  skin: '#ffd5b5', top: '#86c5ee', sleeve: '#86c5ee', shoes: '#ffffff', brow: '#c07f22', cheek: '#f79a8c',
  hair(f) {
    f.cap('#f6c64b', (v) => v.y * 0.95 - v.z * 0.62 - 0.12)
    // Die Schwunglocke: fünf dicke Strähnen rollen von links nach rechts oben.
    const s = (p, r, c = '#f8cc55') => f.strand(p, (u) => r * Math.sin(Math.PI * (0.16 + u * 0.8)) ** 0.75, c)
    s([[-0.2, 0.2, 0.17], [-0.17, 0.32, 0.2], [0.0, 0.385, 0.2], [0.17, 0.35, 0.17], [0.215, 0.27, 0.16]], 0.078)
    s([[-0.24, 0.15, 0.1], [-0.2, 0.3, 0.08], [-0.02, 0.36, 0.07], [0.16, 0.3, 0.04]], 0.08, '#f3c046')
    s([[-0.12, 0.27, 0.22], [-0.03, 0.42, 0.21], [0.12, 0.43, 0.19], [0.17, 0.36, 0.21], [0.115, 0.325, 0.23]], 0.052, '#ffd76a')
  },
  wear(f) { bow(f, '#e0352f'); for (const y of [0.42, 0.22]) ball([0.014, 0.014, 0.008], mat('#fff', 0.4), [0, f.size.trunk * y, f.size.wide * 0.845], f.torso) }
})
export const finch = () => {
  const f = figure({
    skin: '#b97a50', top: '#f4ead2', sleeve: '#f4ead2', pants: '#4f9f5f', shoes: '#f2b63c', brow: '#2b1c17', cheek: '#d9705f', eye: [0.066, 0.08],
    hair(f) {
      f.cap('#2f201b', (v) => v.y * 0.92 - v.z * 0.62 - 0.1, 1.04)
      const n = 74, g = Math.PI * (3 - Math.sqrt(5))
      for (let i = 0; i < n; i++) { const y = 1 - (i / n) * 1.25, r = Math.sqrt(Math.max(0, 1 - y * y)), v = [Math.cos(i * g) * r, y, Math.sin(i * g) * r]; if (v[1] * 0.92 - v[2] * 0.6 < 0.0) continue; const c = 0.062 + 0.018 * Math.abs(Math.sin(i * 5.3)); ball(c, mat(i % 3 ? '#33231d' : '#3d2b23', 0.55), f.surface(v, 1.05), f.head) }
      for (const [x, y] of [[-0.16, 0.235], [-0.06, 0.262], [0.05, 0.258], [0.15, 0.24]]) { const p = f.on(x, y, 0.02); ball(0.06, mat('#33231d', 0.55), null, p) }
    },
    wear(f) {
      const W = f.size.wide, T = f.size.trunk, green = mat('#4f9f5f', 0.75)
      blob(W * 1.02, T * 0.33, W * 0.85, 3.2, green, [0, T * 0.26, 0], f.torso); box(0.17, 0.12, 0.03, 0.02, green, [0, T * 0.62, W * 0.76], f.torso)
      for (const s of [-1, 1]) { tube([[s * 0.075, T * 0.7, W * 0.76], [s * 0.09, T * 0.96, W * 0.4], [s * 0.09, T * 0.95, -W * 0.3], [s * 0.07, T * 0.5, -W * 0.8]], 0.017, green, f.torso); ball([0.014, 0.014, 0.01], mat('#ffd65a', 0.35), [s * 0.066, T * 0.74, W * 0.86], f.torso) }
    }
  })
  f.glasses = glasses(f, '#1f3f7d', 0.108); return f
}
export const buyer = () => figure({
  skin: '#ffdcc2', top: '#3c4560', sleeve: '#3c4560', pants: '#2f3750', shoes: '#231f22', brow: '#8a4526', cheek: '#f4a08f', scale: 0.88, eye: [0.066, 0.078],
  hair(f) { f.cap('#a4532c', (v) => v.y * 0.9 - v.z * 0.42 - 0.13 + 0.05 * Math.cos(Math.atan2(v.x, v.z) * 9), 1.1); f.strand([[0.03, 0.29, -0.02], [0.05, 0.37, -0.03], [0.1, 0.39, -0.02]], (u) => 0.022 * (1 - u * 0.7), '#a4532c') },
  wear(f) { const W = f.size.wide, T = f.size.trunk; blob(0.052, 0.09, 0.02, 2.4, mat('#ffffff', 0.7), [0, T * 0.72, W * 0.73], f.torso); f.tie = tie(f, '#d9a02b', 0.84); for (const s of [-1, 1]) { const l = blob(0.03, 0.085, 0.014, 2.6, mat('#4b5678', 0.7), [s * 0.062, T * 0.68, W * 0.78], f.torso); l.rotation.z = s * 0.32 } }
})
export const mom = () => figure({
  adult: true, skin: '#ffd5b5', top: '#ef7f6b', sleeve: '#ef7f6b', pants: '#4a6fa5', shoes: '#fff3e0', brow: '#a8702c', cheek: '#f79a8c', eye: [0.075, 0.09],
  hair(f) { f.cap('#d99a3d', (v) => v.y * 0.85 - v.z * 0.72 - 0.02 - 0.12 * Math.abs(v.x), 1.12); ball([0.1, 0.095, 0.095], mat('#d99a3d', 0.65), [0, 0.3, -0.07], f.head); f.strand([[0.02, 0.25, 0.14], [-0.13, 0.22, 0.19], [-0.235, 0.08, 0.15]], (u) => 0.05 * (1 - u * 0.45), '#e2a648'); f.strand([[0.02, 0.25, 0.14], [0.13, 0.22, 0.18], [0.235, 0.09, 0.14]], (u) => 0.05 * (1 - u * 0.45), '#d99a3d'); for (const s of [-1, 1]) ball(0.016, mat('#ffd65a', 0.25), [s * 0.262, -0.075, 0.01], f.head) },
  wear(f) { const W = f.size.wide, T = f.size.trunk; blob(0.075, T * 0.42, 0.03, 2.8, mat('#fff4df', 0.75), [0, T * 0.55, W * 0.72], f.torso) }
})
export const teacher = () => figure({
  adult: true, skin: '#e2a77f', top: '#8b74b8', sleeve: '#8b74b8', pants: '#5a4c79', shoes: '#3b2f3d', brow: '#6d6a72', eye: [0.07, 0.08],
  hair(f) { f.cap('#8d8a92', (v) => v.y * 0.85 - v.z * 0.7 - 0.03, 1.12); ball([0.09, 0.08, 0.085], mat('#8d8a92', 0.7), [0, 0.29, -0.04], f.head) }, wear(f) { glasses(f, '#b0472f', 0.085) }
})
const KIDS = [['#8c5a3b', '#f2b63c', '#231815'], ['#ffdcc2', '#ef7f6b', '#e9b44a'], ['#e8b48c', '#7cc4a4', '#5b3420'], ['#ffd5b5', '#9b86d3', '#b4552a'], ['#6f452f', '#ee8fae', '#1f1614'], ['#f3c6a0', '#6fa8dc', '#3b2a22']]
/** Statist in der Schlange, `i` wählt Farben und Frisur. */
export const kid = (i) => { const [skin, top, hair] = KIDS[i % KIDS.length]; return figure({
  skin, top, pants: ['#4a6fa5', '#7a5c45', '#4f7f6b'][i % 3], shoes: '#fff', brow: hair, scale: 0.86 + (i % 4) * 0.035,
  hair(f) { f.cap(hair, (v) => v.y * 0.92 - v.z * 0.55 - 0.1, 1.09); if (i % 3 === 1) for (const s of [-1, 1]) ball([0.075, 0.09, 0.075], mat(hair, 0.65), [s * 0.33, 0.08, -0.05], f.head); if (i % 3 === 2) ball([0.09, 0.08, 0.09], mat(hair, 0.65), [0, 0.32, -0.02], f.head) }
}) }
/** Haarnetz für Otto: feines Gitter über den Haaren. */
export function hairnet(f) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 5
  for (let i = -512; i < 1024; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 512, 512); g.moveTo(i + 512, 0); g.lineTo(i, 512); g.stroke() }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 1.3); t.anisotropy = 8
  const n = group(f.head, [0, 0.12, -0.02]); n.rotation.x = -0.3
  const m = mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ map: t, transparent: true, side: THREE.DoubleSide, roughness: 0.8, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.25 }), null, n); m.scale.set(0.353, 0.39, 0.343); m.castShadow = false
  const r = ring(1, 0.035, mat('#fdfdfd', 0.6), null, n); r.rotation.x = Math.PI / 2; r.scale.set(0.354, 0.344, 0.36); return n
}
