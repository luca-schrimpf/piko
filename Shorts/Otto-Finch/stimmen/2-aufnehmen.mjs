// Schritt 2: jede Zeile mit der festen Stimme der Figur einsprechen. Aufruf: 2-aufnehmen.mjs [versuche] [id …]
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { BASE, start } from './qwen.mjs'
const here = new URL('.', import.meta.url).pathname, f = JSON.parse(readFileSync(here + 'figuren.json')), s = JSON.parse(readFileSync(here + '../skript.json'))
const [n = 3, ...ids] = process.argv.slice(2), q = start(); mkdirSync(here + 'versuche', { recursive: true })
// Nach Figur geordnet, damit das Modell die Stimme nur einmal laden muss.
for (const z of [...s.zeilen].sort((a, b) => a.figur.localeCompare(b.figur))) if (!ids.length || ids.includes(z.id)) for (let i = 1; i <= n; i++) {
  const file = `${here}versuche/${z.id}-${i}.wav`; if (existsSync(file) && !ids.length) continue
  console.log(z.id, i, (await q.speak(file, { model: BASE, text: z.text, seed: String(100 * i + Number(z.id)), refAudio: `${here}${z.figur}.wav`, refText: f[z.figur].probe })).toFixed(2))
}
q.quit()
