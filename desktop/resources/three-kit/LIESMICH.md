# Pikos 3D-Baukasten

Three.js-Filme Bild für Bild als MP4 rendern. Braucht Node ab 18, ffmpeg und Chrome, Edge oder Chromium. Three.js 0.188 (MIT) liegt in `vendor/`.

## Dateien
- `render.mjs`: öffnet den Film in einem unsichtbaren Browser und schickt jedes Bild an ffmpeg. Stürzt der Browser ab, geht es beim nächsten Bild weiter.
- `piko3d.js`: Bühne mit weichem Licht (`Stage`), Material (`mat`), Grundformen (`box`, `ball`, `cyl`, `capsule`, `ring`, `blob`, `tube`), Schilder und Schrift (`sign`), Zeit (`track`, `go`, `ease`, `noise`, `blink`), Mundbewegung aus Wortzeiten (`speech`), Untertitel (`captions`, `wordGroups`).
- `figuren.js`: `figure({...})` baut eine Figur, `f.pose({...})` stellt sie für das aktuelle Bild. Dazu `glasses` und `teddy`. Alle Regler stehen als Kommentar über den Funktionen.

## Ein Film
```js
import { box, go, mat } from 'piko3d'
import { figure } from 'piko3d/figuren.js'
let f
export default {
  width: 1080, height: 1920, fps: 30, duration: 4,
  setup(stage) {
    stage.scene.add(box(6, 0.1, 6, 0.02, mat('#e8c9a0'), [0, -0.05, 0]))
    f = figure({ skin: '#f3c39b', top: '#3f8f6b', pants: '#33415c' }); stage.scene.add(f.root)
  },
  frame(t, stage) {
    stage.look([0, 0.9, 4], [0, 0.6, 0], 32)
    f.root.position.x = go(t, 0.5, 0.6) * 0.4
    f.pose({})
  }
}
```
Jedes Bild hängt nur von `t` ab. Setz in `frame` alles neu, was sich bewegt, auch `visible`. Der Boden liegt bei y = 0, eine Kinderfigur ist etwa 1,1 hoch.

## Befehle
```
node render.mjs --film film.js --out bild.mp4                          ganzes Video, ohne Ton
node render.mjs --film film.js --out probe.mp4 --groesse 0.3 --proben 4  schneller Probelauf
node render.mjs --film film.js --bilder 0.5,2 --out ordner              Standbilder
```
`--von` und `--bis` rendern einen Ausschnitt (Sekunden). `--proben` bestimmt, wie weich Schatten und Kanten werden (Standard 20). Liegt der Film in einem Ordner `ThreeJS`, schreibt `render.mjs` nebenbei `Vorschau/` für Pikos Live-Ansicht. Diesen Ordner nicht anfassen. `--wurzel` ist der Ordner, aus dem der Film Dateien laden darf. `--browser` und `--ffmpeg` nennen die Programme, wenn sie nicht gefunden werden.
