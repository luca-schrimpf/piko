// Spricht einzelne Zeilen über die ElevenLabs-Verbindung von Claude Code ein (kein Schlüssel nötig).
// Aufruf: sprechen.mjs 01 [07 …]  Jede Aufnahme bleibt hier liegen, Kosten stehen in kosten.json. Bricht vor der Grenze ab.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const here = new URL('.', import.meta.url).pathname, z = JSON.parse(readFileSync(here + 'zeilen.json')), s = JSON.parse(readFileSync(here + '../../skript.json')), P = 'mcp__elevenlabs__'
const book = here + 'kosten.json', load = () => (existsSync(book) ? JSON.parse(readFileSync(book)) : [])
const ids = process.argv.slice(2), planned = ids.reduce((n, i) => n + [...z.text[i]].length, 0), spent = load().reduce((n, x) => n + x.credits, 0)
if (spent + planned > z.grenze) { console.error(`Zu teuer: ${spent} verbraucht + ${planned} geplant > ${z.grenze}`); process.exit(1) }
const config = join(tmpdir(), 'elevenlabs-mcp.json'); writeFileSync(config, '{"mcpServers":{"elevenlabs":{"type":"http","url":"https://api.elevenlabs.io/v1/mcp"}}}')
const one = (id) => new Promise((done) => {
  const who = s.zeilen.find((x) => x.id === id).figur, voice = z.stimmen[who], text = z.text[id]
  const args = { prompt: text, model_id: z.modell, voice_id: voice.id, generations_count: 1 }
  // Vor dem Aufruf verbuchen: Selbst bei einem Abbruch zählt die Zeile als bezahlt.
  const list = load(); const row = { id, nehmen: list.filter((x) => x.id === id).length + 1, figur: who, stimme: voice.name, text, credits: [...text].length, datei: null, zeit: new Date().toISOString() }; writeFileSync(book, JSON.stringify([...list, row], null, 1))
  const c = spawn('claude', ['-p', `Load creative_generate_speech and creative_get_flow_run_status with ToolSearch. Call creative_generate_speech EXACTLY ONCE with exactly these arguments: ${JSON.stringify(args)}. Never call it a second time, whatever happens, not even after an error: it costs money. Then poll creative_get_flow_run_status until it is finished and answer DONE.`,
    '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--strict-mcp-config', '--mcp-config', config, '--no-session-persistence', '--disable-slash-commands', '--permission-mode', 'dontAsk', '--allowedTools', `ToolSearch,${P}creative_generate_speech,${P}creative_get_flow_run_status`], { stdio: ['ignore', 'pipe', 'ignore'], cwd: tmpdir() })
  let out = '', calls = 0; c.stdout.on('data', (d) => (out += d))
  c.on('close', async () => {
    writeFileSync(join(tmpdir(), `eleven-${id}.jsonl`), out)
    calls = [...out.matchAll(/"type":"tool_use"[^\n]*?"name":"mcp__elevenlabs__creative_generate_speech"/g)].length
    const links = [...new Set([...out.replace(/\\+"/g, '"').replace(/\\u0026/g, '&').matchAll(/https:\/\/[^"\s\\)<>`]+/g)].map((m) => m[0]).filter((u) => /\.(mp3|wav)(\?|$)/.test(u)))]
    const file = `${id}-${row.nehmen}.mp3`
    if (links[0]) { const r = await fetch(links[0]); if (r.ok) { writeFileSync(here + file, Buffer.from(await r.arrayBuffer())); row.datei = file } }
    const now = load(); now[now.findIndex((x) => x.id === id && x.nehmen === row.nehmen)] = row; writeFileSync(book, JSON.stringify(now, null, 1))
    console.log(id, who, 'Aufrufe:', calls, row.datei ?? 'KEINE DATEI', `${row.credits} Credits`); done()
  })
})
for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map(one))
console.log('Bisher verbucht:', load().reduce((n, x) => n + x.credits, 0))
