import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { shell } from 'electron'
import type { ToolSpec } from '../../tools/registry'
import type { Agent } from '@shared/models'
import { home, isMac, isWin, run } from '../../platform'
import { ToolError } from '../types'

// "Persönlicher Assistent" (MacTools.swift). Mac: reminders and calendar through JavaScript for Automation,
// Shortcuts, AppleScript. Windows: opening things, reading pages, PowerShell (asks first). No calendar on Windows.

const s = (a: Record<string, unknown>, k: string): string => String(a[k] ?? '').trim()

// MARK: Dates

interface When { date: Date; dateOnly: boolean }
export function parseWhen(text: string): When | null {
  const v = text.trim()
  if (!v) return null
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? null
  if (m) return { date: new Date(+m[1], +m[2] - 1, +m[3]), dateOnly: true }
  m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(v)
  if (m) return { date: new Date(+m[3], +m[2] - 1, +m[1]), dateOnly: true }
  m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v)
  if (m) return { date: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)), dateOnly: false }
  m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(v)
  if (m) return { date: new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]), dateOnly: false }
  // ISO with zone.
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(v)) { const d = new Date(v); if (!isNaN(+d)) return { date: d, dateOnly: false } }
  return null
}
const describe = (w: When): string => w.date.toLocaleString('de-DE', w.dateOnly
  ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
  : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

// MARK: Running scripts

async function jxa(script: string, input: unknown, timeoutMs = 60_000): Promise<string> {
  const r = await run('osascript', ['-l', 'JavaScript', '-e', script, JSON.stringify(input)], { timeoutMs })
  if (r.code !== 0) {
    let msg = (r.stderr || r.stdout).trim()
    if (msg.includes('-1743') || /not authori[sz]ed/i.test(msg)) msg += ' – Piko darf diese App noch nicht steuern. Erlaube es in Systemeinstellungen → Datenschutz & Sicherheit → Automation (bzw. Kalender/Erinnerungen).'
    throw new ToolError(msg.replace(/^.*execution error: /, '').slice(0, 800) || 'Das hat nicht geklappt.')
  }
  return r.stdout.trim()
}

const remindersJS = `function run(argv){const a=JSON.parse(argv[0]);const app=Application('Reminders');
function list(n){if(!n)return app.defaultList();const l=app.lists.whose({name:n});if(!l.length)throw new Error('„'+n+'“ gibt es nicht. Vorhanden: '+app.lists.name().join(', '));return l[0];}
if(a.op==='create'){const l=list(a.list);const p={name:a.title};if(a.notes)p.body=a.notes;if(a.due){p.dueDate=new Date(a.due);if(!a.dateOnly)p.remindMeDate=new Date(a.due);}
const r=app.Reminder(p);l.reminders.push(r);return JSON.stringify({id:r.id(),list:l.name()});}
if(a.op==='list'){const ls=a.list?[list(a.list)]:app.lists();const out=[];ls.forEach(l=>{const rs=l.reminders.whose({completed:false});const n=rs.name(),ids=rs.id(),d=rs.dueDate();for(let i=0;i<n.length&&out.length<80;i++)out.push({title:n[i],id:ids[i],due:d[i]?d[i].toISOString():null,list:l.name()});});return JSON.stringify(out);}
if(a.op==='complete'){const r=app.reminders.byId(a.id);r.completed=true;return r.name();}}`

const calendarJS = `function run(argv){const a=JSON.parse(argv[0]);const app=Application('Calendar');
function cal(n){if(!n){const w=app.calendars().filter(c=>{try{return c.writable()}catch(e){return true}});if(!w.length)throw new Error('Keine beschreibbare Liste gefunden.');return w[0];}const c=app.calendars.whose({name:n});if(!c.length)throw new Error('„'+n+'“ gibt es nicht. Vorhanden: '+app.calendars.name().join(', '));return c[0];}
if(a.op==='create'){const c=cal(a.calendar);const p={summary:a.title,startDate:new Date(a.start),endDate:new Date(a.end),alldayEvent:!!a.allDay};if(a.location)p.location=a.location;if(a.notes)p.description=a.notes;const e=app.Event(p);c.events.push(e);return c.name();}
if(a.op==='list'){const f=new Date(a.from),t=new Date(a.to);const out=[];app.calendars().forEach(c=>{const es=c.events.whose({_and:[{startDate:{_greaterThan:f}},{startDate:{_lessThan:t}}]});const n=es.summary(),st=es.startDate(),en=es.endDate(),ad=es.alldayEvent(),lo=es.location();for(let i=0;i<n.length;i++)out.push({title:n[i],start:st[i].toISOString(),end:en[i].toISOString(),allDay:ad[i],location:lo[i]||'',calendar:c.name()});});return JSON.stringify(out);}}`

// MARK: Web

const isLocalHost = (h: string): boolean => h === 'localhost' || h.endsWith('.local') || h.startsWith('127.') || h.startsWith('10.') || h.startsWith('192.168.')
  || h.startsWith('169.254.') || h === '::1' || h === '[::1]' || (h.startsWith('172.') && +(h.split('.')[1] ?? 0) >= 16 && +(h.split('.')[1] ?? 0) <= 31)

/** Rough HTML → text: drops scripts and styles, keeps line breaks at block ends, links as "Text (URL)". */
export function plainText(html: string): string {
  let t = html
  t = t.replace(/<(script|style|noscript|svg|head|select)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  t = t.replace(/<!--[\s\S]*?-->/g, ' ')
  t = t.replace(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
  t = t.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
  t = t.replace(/<[^>]+>/g, ' ')
  const ent: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'",
    '&auml;': 'ä', '&ouml;': 'ö', '&uuml;': 'ü', '&Auml;': 'Ä', '&Ouml;': 'Ö', '&Uuml;': 'Ü', '&szlig;': 'ß' }
  t = t.replace(/&[a-zA-Z#0-9]+;/g, (e) => ent[e] ?? e)
  t = t.replace(/&#(x?)([0-9a-fA-F]+);/g, (_m, x: string, n: string) => { try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)) } catch { return '' } })
  return t.split('\n').map((l) => l.split(/\s+/).filter(Boolean).join(' ')).filter(Boolean).join('\n')
}

const computer = isMac ? 'Mac' : 'PC'

const common: ToolSpec[] = [
  {
    name: 'open', group: 'assistant',
    description: isWin ? 'Öffnet auf dem PC eine App (Name, z. B. "notepad", "Spotify"), eine Webadresse (https://…) oder eine Datei/einen Ordner (Pfad, ~ erlaubt).'
      : 'Öffnet auf dem Mac eine App (Name, z. B. "Safari"), eine Webadresse (https://…) oder eine Datei/einen Ordner (Pfad, ~ erlaubt).',
    properties: { target: { type: 'string', description: 'App-Name, URL oder Pfad' } },
    summary: (a) => ({ icon: 'app-window', text: `Öffnet ${s(a, 'target')}` }),
    async run(a) {
      const target = s(a, 'target')
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:\\/i.test(target)) { await shell.openExternal(target); return `${target} ist geöffnet.` }
      const path = target.startsWith('~') ? join(home, target.slice(1)) : target
      if (existsSync(path)) { const e = await shell.openPath(path); if (e) throw new ToolError(e); return `${target} ist geöffnet.` }
      if (isMac) {
        const r = await run('open', ['-a', target], { timeoutMs: 20_000 })
        if (r.code !== 0) throw new ToolError(`Keine App „${target}“ gefunden.`)
      } else if (isWin) {
        const esc = target.replace(/'/g, "''")
        const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          `$a = Get-StartApps | Where-Object { $_.Name -like '*${esc}*' } | Select-Object -First 1; if ($a) { Start-Process ('shell:AppsFolder\\' + $a.AppID) } else { Start-Process '${esc}' }`], { timeoutMs: 20_000 })
        if (r.code !== 0) throw new ToolError(`Keine App „${target}“ gefunden.`)
      } else throw new ToolError('Das geht auf diesem System nicht.')
      return `${target} ist geöffnet.`
    }
  },
  {
    name: 'fetch_page', group: 'assistant',
    description: 'Liest eine Webseite im Hintergrund (ohne den Browser des Nutzers) und gibt ihren Text zurück, höchstens 30.000 Zeichen. Gut, um Infos nachzuschlagen oder Suchergebnisse anzusehen, z. B. https://html.duckduckgo.com/html/?q=Suchbegriff',
    properties: { url: { type: 'string', description: 'Vollständige http(s)-Adresse' } },
    summary: (a) => { let h = s(a, 'url'); try { h = new URL(h).host } catch { /* raw */ } return { icon: 'globe', text: `Liest ${h}` } },
    async run(a, ctx) {
      let url: URL
      try { url = new URL(s(a, 'url')) } catch { throw new ToolError('Bitte eine öffentliche http(s)-Adresse angeben.') }
      if (!['http:', 'https:'].includes(url.protocol) || isLocalHost(url.hostname.toLowerCase())) throw new ToolError('Bitte eine öffentliche http(s)-Adresse angeben.')
      const res = await fetch(url, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]), headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8' } })
      if (res.status >= 400) throw new ToolError(`Die Seite antwortet mit Fehler ${res.status}.`)
      const html = (await res.text()).slice(0, 3_000_000)
      const text = plainText(html)
      if (!text) return 'Die Seite hat keinen lesbaren Text (vielleicht braucht sie JavaScript). Öffne sie sonst mit open im Browser.'
      return `Text von ${url.href}:\n\n${text.slice(0, 30_000)}`
    }
  }
]

const macOnly: ToolSpec[] = [
  {
    name: 'create_reminder', group: 'assistant',
    description: 'Legt eine Erinnerung in der Erinnerungen-App des Nutzers an. due ist Datum und Uhrzeit in Ortszeit als "JJJJ-MM-TTTHH:MM" (z. B. "2026-12-14T19:00"), nur ein Datum "JJJJ-MM-TT" oder "" ohne Termin. list ist der Name einer Liste oder "" für die Standardliste.',
    properties: { title: { type: 'string', description: 'Kurzer Titel' }, due: { type: 'string', description: 'Fälligkeit in Ortszeit oder ""' },
      notes: { type: 'string', description: 'Notiz oder ""' }, list: { type: 'string', description: 'Listenname oder ""' } },
    summary: (a) => ({ icon: 'list-checks', text: `Erinnerung: ${s(a, 'title')}` }),
    async run(a) {
      const due = s(a, 'due') ? parseWhen(s(a, 'due')) : null
      if (s(a, 'due') && !due) throw new ToolError(`Unbekanntes Datumsformat: ${s(a, 'due')}`)
      const title = s(a, 'title') || 'Erinnerung'
      const r = JSON.parse(await jxa(remindersJS, { op: 'create', title, notes: s(a, 'notes'), list: s(a, 'list'), due: due?.date.toISOString() ?? null, dateOnly: due?.dateOnly ?? false })) as { id: string; list: string }
      return `Erinnerung „${title}“${due ? ` für ${describe(due)}` : ''} in der Liste „${r.list}“ angelegt (id ${r.id}).`
    }
  },
  {
    name: 'list_reminders', group: 'assistant',
    description: 'Listet offene Erinnerungen (mit id, Fälligkeit und Liste). list = Listenname oder "" für alle Listen.',
    properties: { list: { type: 'string', description: 'Listenname oder ""' } },
    summary: () => ({ icon: 'list-checks', text: 'Schaut in die Erinnerungen' }),
    async run(a) {
      const items = JSON.parse(await jxa(remindersJS, { op: 'list', list: s(a, 'list') }, 90_000)) as { title: string; id: string; due: string | null; list: string }[]
      if (!items.length) return 'Keine offenen Erinnerungen.'
      return items.map((r) => `- ${r.title} [Liste: ${r.list}] (id ${r.id})${r.due ? ` – fällig ${new Date(r.due).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`).join('\n')
    }
  },
  {
    name: 'complete_reminder', group: 'assistant',
    description: 'Hakt eine Erinnerung als erledigt ab. id stammt aus list_reminders.',
    properties: { id: { type: 'string', description: 'id der Erinnerung' } },
    summary: () => ({ icon: 'circle-check', text: 'Hakt eine Erinnerung ab' }),
    async run(a) {
      try { return `„${await jxa(remindersJS, { op: 'complete', id: s(a, 'id') })}“ ist abgehakt.` } catch { throw new ToolError('Diese Erinnerung gibt es nicht (mehr).') }
    }
  },
  {
    name: 'create_event', group: 'assistant',
    description: 'Legt einen Termin im Kalender des Nutzers an. start und end in Ortszeit als "JJJJ-MM-TTTHH:MM"; für ganztägige Termine nur "JJJJ-MM-TT". calendar = Kalendername oder "" für den Standardkalender.',
    properties: { title: { type: 'string', description: 'Titel' }, start: { type: 'string', description: 'Beginn' }, end: { type: 'string', description: 'Ende (oder "" = 1 Stunde)' },
      location: { type: 'string', description: 'Ort oder ""' }, notes: { type: 'string', description: 'Notiz oder ""' }, calendar: { type: 'string', description: 'Kalendername oder ""' } },
    summary: (a) => ({ icon: 'calendar-plus', text: `Termin: ${s(a, 'title')}` }),
    async run(a) {
      const start = parseWhen(s(a, 'start'))
      if (!start) throw new ToolError(`Unbekanntes Datumsformat: ${s(a, 'start')}`)
      const endW = parseWhen(s(a, 'end'))
      const end = endW && endW.date > start.date ? endW.date : new Date(start.date.getTime() + (start.dateOnly ? 86_400_000 : 3_600_000))
      const title = s(a, 'title') || 'Termin'
      const cal = await jxa(calendarJS, { op: 'create', title, start: start.date.toISOString(), end: end.toISOString(), allDay: start.dateOnly, location: s(a, 'location'), notes: s(a, 'notes'), calendar: s(a, 'calendar') })
      return `Termin „${title}“ am ${describe(start)} im Kalender „${cal}“ angelegt.`
    }
  },
  {
    name: 'list_events', group: 'assistant',
    description: 'Listet Kalendertermine zwischen from und to (Ortszeit, "JJJJ-MM-TT" oder "JJJJ-MM-TTTHH:MM").',
    properties: { from: { type: 'string', description: 'Anfang' }, to: { type: 'string', description: 'Ende' } },
    summary: () => ({ icon: 'calendar', text: 'Schaut in den Kalender' }),
    async run(a) {
      const from = parseWhen(s(a, 'from')), to = parseWhen(s(a, 'to'))
      if (!from || !to) throw new ToolError('Bitte from und to als Datum angeben.')
      const end = to.dateOnly ? new Date(to.date.getTime() + 86_400_000) : to.date
      const events = (JSON.parse(await jxa(calendarJS, { op: 'list', from: from.date.toISOString(), to: end.toISOString() }, 120_000)) as
        { title: string; start: string; end: string; allDay: boolean; location: string; calendar: string }[]).sort((x, y) => x.start.localeCompare(y.start))
      if (!events.length) return 'Keine Termine in diesem Zeitraum.'
      return events.slice(0, 80).map((e) => {
        const st = new Date(e.start), en = new Date(e.end)
        const time = e.allDay ? st.toLocaleDateString('de-DE', { dateStyle: 'medium' }) + ' (ganztägig)'
          : st.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) + '–' + en.toLocaleTimeString('de-DE', { timeStyle: 'short' })
        return `- ${time}: ${e.title} [${e.calendar}]${e.location ? ` @ ${e.location}` : ''}`
      }).join('\n')
    }
  },
  {
    name: 'list_shortcuts', group: 'assistant',
    description: 'Listet die Kurzbefehle (Shortcuts) des Nutzers.',
    properties: {},
    summary: () => ({ icon: 'layers', text: 'Schaut in die Kurzbefehle' }),
    async run() { const r = await run('shortcuts', ['list'], { timeoutMs: 30_000 }); return r.stdout.trim() || 'Keine Kurzbefehle gefunden.' }
  },
  {
    name: 'run_shortcut', group: 'assistant', alwaysFlag: 'allowMacControl',
    description: 'Führt einen Kurzbefehl des Nutzers aus, optional mit Text als Eingabe, und gibt seine Ausgabe zurück. Der Nutzer muss das meist erst erlauben.',
    properties: { name: { type: 'string', description: 'Exakter Name des Kurzbefehls' }, input: { type: 'string', description: 'Text-Eingabe oder ""' } },
    summary: (a) => ({ icon: 'layers', text: `Kurzbefehl „${s(a, 'name')}“` }),
    approval: (a, agent) => ({ title: `${agent.name} möchte einen Kurzbefehl ausführen`, detail: s(a, 'name') || '?', preview: s(a, 'input') || undefined }),
    async run(a) {
      const tmp = mkdtempSync(join(tmpdir(), 'piko-'))
      try {
        const args = ['run', s(a, 'name')]
        if (s(a, 'input')) { const f = join(tmp, 'input.txt'); writeFileSync(f, s(a, 'input')); args.push('--input-path', f) }
        const out = join(tmp, 'output'); args.push('--output-path', out)
        const r = await run('shortcuts', args, { timeoutMs: 120_000 })
        if (r.code !== 0) throw new ToolError(`Kurzbefehl ging nicht: ${(r.stderr || r.stdout).slice(0, 400)}`)
        const result = existsSync(out) ? readFileSync(out, 'utf8') : ''
        return result ? `Ausgabe:\n${result.slice(0, 20_000)}` : `Kurzbefehl „${s(a, 'name')}“ ist gelaufen.`
      } finally { rmSync(tmp, { recursive: true, force: true }) }
    }
  },
  {
    name: 'run_applescript', group: 'assistant', alwaysFlag: 'allowMacControl',
    description: 'Steuert den Mac mit AppleScript (z. B. Musik abspielen, Lautstärke, Fenster, Mails entwerfen, Apps bedienen). Gibt das Ergebnis zurück. Der Nutzer muss das meist erst erlauben; beschreibe in purpose kurz und verständlich, was das Skript tut.',
    properties: { script: { type: 'string', description: 'AppleScript-Quelltext' }, purpose: { type: 'string', description: 'Was das Skript tut, in einem Satz für den Nutzer' } },
    summary: (a) => ({ icon: 'scroll-text', text: s(a, 'purpose') || 'Steuert den Mac' }),
    approval: (a, agent) => { const sc = String(a.script ?? ''); return { title: `${agent.name} möchte deinen Mac steuern`, detail: s(a, 'purpose') || 'AppleScript', preview: sc.length > 900 ? sc.slice(0, 900) + ' …' : sc } },
    async run(a) {
      const r = await run('osascript', ['-e', String(a.script ?? '')], { timeoutMs: 90_000 })
      if (r.code !== 0) {
        let m = (r.stderr || r.stdout).trim()
        if (m.includes('-1743') || m.includes('Not authorized')) m += ' – Piko darf diese App noch nicht steuern. Der Nutzer kann es in Systemeinstellungen → Datenschutz & Sicherheit → Automation erlauben.'
        throw new ToolError(`AppleScript-Fehler: ${m.slice(0, 800)}`)
      }
      const t = r.stdout.trim()
      return t ? `Ergebnis: ${t.slice(0, 20_000)}` : 'Erledigt.'
    }
  }
]

const winOnly: ToolSpec[] = [{
  name: 'run_powershell', group: 'assistant', alwaysFlag: 'allowMacControl',
  description: 'Steuert den Windows-PC mit PowerShell (z. B. Lautstärke, Fenster, Programme starten oder beenden, Dateien und Einstellungen abfragen). Gibt das Ergebnis zurück. Der Nutzer muss das meist erst erlauben; beschreibe in purpose kurz und verständlich, was das Skript tut.',
  properties: { script: { type: 'string', description: 'PowerShell-Skript' }, purpose: { type: 'string', description: 'Was das Skript tut, in einem Satz für den Nutzer' } },
  summary: (a) => ({ icon: 'terminal', text: s(a, 'purpose') || 'Steuert den PC' }),
  approval: (a, agent) => { const sc = String(a.script ?? ''); return { title: `${agent.name} möchte deinen PC steuern`, detail: s(a, 'purpose') || 'PowerShell', preview: sc.length > 900 ? sc.slice(0, 900) + ' …' : sc } },
  async run(a) {
    const tmp = mkdtempSync(join(tmpdir(), 'piko-'))
    try {
      const f = join(tmp, 'script.ps1')
      // UTF-8 with BOM, so Windows PowerShell 5 reads umlauts right.
      writeFileSync(f, '﻿' + String(a.script ?? ''), 'utf8')
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f], { timeoutMs: 90_000 })
      if (r.code !== 0) throw new ToolError(`PowerShell-Fehler: ${(r.stderr || r.stdout).trim().slice(0, 800)}`)
      const t = r.stdout.trim()
      return t ? `Ergebnis: ${t.slice(0, 20_000)}` : 'Erledigt.'
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  }
}]

export const assistantTools: ToolSpec[] = [...(isMac ? macOnly.slice(0, 5) : []), ...common, ...(isMac ? macOnly.slice(5) : []), ...(isWin ? winOnly : [])]

/** System prompt part for assistant agents. */
export function assistantHint(agent: Agent): string {
  const web = `Etwas im Web nachschauen kannst du im Hintergrund: mit fetch_page liest du Seiten, z. B. Suchergebnisse von https://html.duckduckgo.com/html/?q=… und danach die passenden Treffer${agent.webSearch ? ' – oder mit deiner Websuche' : ''}. Möchte der Nutzer es selbst sehen, öffne die Seite oder eine Suche sichtbar in seinem Browser mit open (z. B. https://www.google.com/search?q=…). `
  if (isMac) {
    return 'Du bist auch der persönliche Assistent des Nutzers auf seinem Mac. Du kannst Erinnerungen anlegen, auflisten und abhaken (create_reminder, list_reminders, complete_reminder), Kalendertermine anlegen und ansehen (create_event, list_events), Apps, Webseiten und Dateien öffnen (open), Kurzbefehle ausführen (list_shortcuts, run_shortcut) und den Mac mit AppleScript steuern (run_applescript). '
      + 'Wenn der Nutzer dich um so etwas bittet, mach es direkt, statt zu erklären, wie es geht. Die aktuelle Uhrzeit steht in eckigen Klammern am Ende seiner neuesten Nachricht; rechne relative Angaben („heute um 19 Uhr“, „in einer Stunde“) damit in Ortszeit um. '
      + web + 'Bestätige danach kurz, was du angelegt oder getan hast. AppleScript nur, wenn kein anderes Werkzeug passt; Kurzbefehle und AppleScript muss der Nutzer meist erst erlauben.'
  }
  return `Du bist auch der persönliche Assistent des Nutzers auf seinem ${computer}. Du kannst Apps, Webseiten und Dateien öffnen (open) und den PC mit PowerShell steuern (run_powershell). Kalender und Erinnerungen kannst du auf Windows nicht anlegen; sag das ehrlich und biete an, den Termin als Text vorzubereiten oder die Kalender-Webseite zu öffnen. `
    + 'Wenn der Nutzer dich um so etwas bittet, mach es direkt, statt zu erklären, wie es geht. Die aktuelle Uhrzeit steht in eckigen Klammern am Ende seiner neuesten Nachricht. '
    + web + 'Bestätige danach kurz, was du getan hast. PowerShell nur, wenn kein anderes Werkzeug passt; der Nutzer muss es meist erst erlauben.'
}
