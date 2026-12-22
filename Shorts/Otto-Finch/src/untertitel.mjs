// Schreibt die Untertitel als SRT-Datei, gleiche Gruppen wie im Bild.
import { readFileSync, writeFileSync } from 'node:fs'
const Z = JSON.parse(readFileSync(new URL('./zeiten.json', import.meta.url))), src = readFileSync(new URL('../../../desktop/resources/three-kit/piko3d.js', import.meta.url), 'utf8')
const wordGroups = new Function(src.slice(src.indexOf('export function wordGroups')).replace('export ', '') + '\nreturn wordGroups')()
const f = (s) => { const m = Math.round(s * 1000); return new Date(m).toISOString().slice(11, 23).replace('.', ',') }
writeFileSync(process.argv[2], wordGroups(Z.woerter).map((g, i) => `${i + 1}\n${f(g.start)} --> ${f(g.end)}\n${g.words.map((w) => w.text).join(' ')}\n`).join('\n'))
