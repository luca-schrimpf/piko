// Schritt 1: aus jeder Beschreibung eine eigene Stimme bauen (mehrere Versuche).
import { readFileSync, mkdirSync } from 'node:fs'
import { DESIGN, start } from './qwen.mjs'
const here = new URL('.', import.meta.url).pathname, f = JSON.parse(readFileSync(here + 'figuren.json')); mkdirSync(here + 'vorlagen', { recursive: true })
const q = start()
for (const [id, x] of Object.entries(f)) for (const seed of [1, 2, 3, 4]) console.log(id, seed, (await q.speak(`${here}vorlagen/${id}-${seed}.wav`, { model: DESIGN, text: x.probe, voice: x.beschreibung, seed: String(seed) })).toFixed(2))
q.quit()
