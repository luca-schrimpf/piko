// Profilbild (Quadrat) und Referenzbild der beiden Hauptfiguren.
import * as C from './besetzung.js'
import * as K from './kita.js'
let o, f
export default {
  width: 1024, height: 1024, fps: 30, duration: 2,
  setup(s) { K.room(s.scene); o = C.otto(); f = C.finch(); s.scene.add(o.root, f.root) },
  frame(t, s) {
    s.focus = { at: [0, 0.8, 0.5], span: 1.8 }
    o.pose({ at: [-0.3, 0, 0.5], turn: 0.12, brow: [0.45, -0.1], lid: 0.08, mouth: { smile: 1, wide: 0.7 } })
    f.pose({ at: [0.32, 0, 0.42], turn: -0.12, look: [-0.5, 0], brow: [0.1, -0.5], lid: 0.2, mouth: { smile: -0.35 } })
    t < 1 ? s.look([0.02, 0.88, 3.45], [0.02, 0.8, 0.5], 27) : s.look([0, 0.75, 3.9], [0, 0.6, 0.5], 27)
  }
}
