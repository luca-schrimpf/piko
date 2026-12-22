// Besetzungsbilder zum Prüfen der Figuren und Requisiten (nicht Teil der Folge).
import * as C from './besetzung.js'
import * as K from './kita.js'
import { group } from 'piko3d'
let all, o, f, b, m, t, kids, boss, net, props
export default {
  width: 1600, height: 1000, fps: 30, duration: 10,
  setup(s) {
    K.room(s.scene); all = group(s.scene); o = C.otto(); f = C.finch(); b = C.buyer(); m = C.mom(); t = C.teacher(); kids = [0, 1, 2, 3, 4, 5].map(C.kid); net = C.hairnet(o)
    all.add(o.root, f.root, b.root, m.root, t.root, ...kids.map((k) => k.root)); boss = K.bearBoss(all)
    props = group(s.scene); const c = K.counter(props); c.position.z = 0.3; const r = K.register(props); r.position.set(0.55, 0.435, 0.3); const st = K.stamp(); props.add(st); st.position.set(-0.6, 0.44, 0.35)
    const d = K.deed(props, [-0.15, 0.44, 0.35]); d.sold(1); K.clock(props, [0, 1.6, -1.8]).set(2, 50, 10); const ch = K.officeChair(props); ch.position.set(-1.3, 0, 0.3); K.board(props, [1.35, 1.2, 0.2]); const kk = K.kitchen(props); kk.position.set(1.5, 0, 0.4)
    const g = K.cash(props); g.position.set(0.15, 0.55, 0.45); K.receipt(props).position.set(-0.75, 0.75, 0.4); K.keys(props).position.set(0.95, 0.85, 0.5); K.nugget(props).position.set(0.3, 0.47, 0.5); K.plate(props, [0.1, 0.44, 0.2])
  },
  frame(t0, s) {
    const n = Math.floor(t0); net.visible = n === 2; props.visible = n === 3; all.visible = n !== 3; s.focus = { at: [0, 0.8, 0], span: 2.4 }
    const talk = { open: 0.7, wide: 0.6 }
    if (n < 3) {
      o.pose({ at: [-0.75, 0, 0.6], look: [0.3, 0], brow: [0.4, -0.2], mouth: { smile: 1, wide: 0.6 }, handR: [0.2, 0.32, 0.28], pointR: 1 }); f.pose({ at: [0.02, 0, 0.6], brow: [0.8, -0.6], mouth: talk, lid: 0, handL: [-0.14, 0.36, 0.22], handR: [0.14, 0.36, 0.22] })
      b.pose({ at: [0.75, 0, 0.6], lid: 0.42, brow: [-0.3, 0.1] }); m.pose({ at: [1.5, 0, 0], mouth: { smile: 0.7 } }); t.pose({ at: [-1.5, 0, 0], brow: [0.5, -0.8] }); kids.forEach((k, i) => k.pose({ at: [-1.5 + i * 0.6, 0, -0.7] })); boss.root.position.set(1.3, 0, 0.9)
      if (n === 1) { o.root.rotation.y = -0.6; f.root.rotation.y = 0.6; b.root.rotation.y = 1.5 }
      n === 2 ? s.look([-0.4, 0.85, 3.2], [-0.4, 0.75, 0.6], 27) : s.look([0, 0.95, 5.4], [0, 0.78, 0], 30)
    } else s.look([0, 1.25, 4.2], [0, 0.85, 0], 36)
  }
}
