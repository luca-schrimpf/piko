import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentFolder } from '@shared/models'
import { HYPERFRAMES_REPO, HYPERFRAMES_SKILLS } from '@shared/api/video'
import { folderRoot } from './paths'

// HyperFrames (github.com/heygen-com/hyperframes, Apache-2.0): HTML rendered to video, made for agents. Piko gives the
// animator its free skills (hyperframes, hyperframes-registry, hyperframes-cli) in the project's Skills/ folder: the
// render contract, ~450 blocks (caption styles, transitions), the TikTok safe zone and `check` before rendering.
// Only the text files of the three skill folders are fetched (≈ 650 KB), not the whole repository.
// The paid parts (style templates, reverse, cloud render) are not used.

const SKILLS = ['hyperframes', 'hyperframes-registry', 'hyperframes-cli']
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Piko' }

/** No usage reports and no update notices from the HyperFrames CLI, for every helper Piko starts. */
export function quietHyperframes(): void {
  process.env.HYPERFRAMES_NO_TELEMETRY = '1'
  process.env.HYPERFRAMES_NO_UPDATE_CHECK = '1'
}

/** The skills in <project>/Skills/hyperframes/ (relative path), fetched once per project; null when GitHub fails. */
export async function fetchHyperframesSkills(folder: AgentFolder, signal: AbortSignal): Promise<string | null> {
  const target = join(folderRoot(folder), ...HYPERFRAMES_SKILLS.split('/'))
  if (existsSync(join(target, 'hyperframes', 'SKILL.md'))) return HYPERFRAMES_SKILLS
  const temp = target + '.laden'
  try {
    const commit = await (await ok(fetch(`https://api.github.com/repos/${HYPERFRAMES_REPO}/commits/main`, { headers, signal }))).json() as { sha: string }
    const tree = await (await ok(fetch(`https://api.github.com/repos/${HYPERFRAMES_REPO}/git/trees/${commit.sha}?recursive=1`, { headers, signal })))
      .json() as { tree: { path: string; type: string }[] }
    const files = tree.tree.filter((e) => e.type === 'blob' && SKILLS.some((s) => e.path.startsWith(`skills/${s}/`)) &&
      /\.(md|mjs)$/.test(e.path) && !e.path.endsWith('.test.mjs')).map((e) => e.path)
    if (!files.some((f) => f === 'skills/hyperframes/SKILL.md')) return null
    // A few at a time; written to a fresh folder first so a broken download never looks complete.
    rmSync(temp, { recursive: true, force: true })
    for (let i = 0; i < files.length; i += 8) {
      await Promise.all(files.slice(i, i + 8).map(async (path) => {
        const res = await ok(fetch(`https://raw.githubusercontent.com/${HYPERFRAMES_REPO}/${commit.sha}/${path}`, { headers: { 'User-Agent': 'Piko' }, signal }))
        const out = join(temp, ...path.slice('skills/'.length).split('/'))
        mkdirSync(dirname(out), { recursive: true })
        writeFileSync(out, Buffer.from(await res.arrayBuffer()))
      }))
    }
    writeFileSync(join(temp, 'HERKUNFT.md'), `HyperFrames-Skills von https://github.com/${HYPERFRAMES_REPO} (Apache-2.0), Stand ${commit.sha.slice(0, 7)}.\n`)
    rmSync(target, { recursive: true, force: true })
    mkdirSync(dirname(target), { recursive: true })
    renameSync(temp, target)
    return HYPERFRAMES_SKILLS
  } catch (e) {
    rmSync(temp, { recursive: true, force: true })
    if (signal.aborted) throw e
    return null
  }
}

async function ok(r: Promise<Response>): Promise<Response> {
  const res = await r
  if (!res.ok) throw new Error(`GitHub antwortete mit Fehler ${res.status}.`)
  return res
}
