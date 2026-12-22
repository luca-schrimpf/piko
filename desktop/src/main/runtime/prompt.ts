import type { Agent, Message } from '@shared/models'
import { isCoder } from '@shared/models'
import { modelDisplayName, traitInfo, traitsOf } from '@shared/catalog'
import { agents, folders, teamAgents } from '../db'
import { displayPath, isMac } from '../platform'
import { workspaceOf } from '../library/workspace'
import { skillsOf, skillsPrompt } from '../library/skills'
import { activeConnectionsOf, connectionsPrompt } from '../library/connections'
import { assistantHint } from './tools/assistant'
import { galleryHint } from './tools/gallery'
import { chainHint, leadHint, teamHint } from './internal'
import { voiceoverHint } from '../video/service'
import type { Turn } from './types'
import { existsSync } from 'node:fs'

// The system prompt and the request history (AgentRuntime.swift: systemPrompt, turns).

const computer = isMac ? 'Mac' : 'PC'
export const summaryPrefix = '[Zusammenfassung des bisherigen Gesprächs – ältere Nachrichten sind ausgeblendet]\n\n'

/** Text-only, append-only history; after a summary only it and what came after it. */
export function turnsOf(all: Message[]): Turn[] {
  const turns: Turn[] = []
  let start = 0
  const sys = all.map((m) => m.role).lastIndexOf('system')
  if (sys >= 0) { turns.push({ role: 'user', text: summaryPrefix + all[sys].text, images: [] }); start = sys + 1 }
  for (const m of all.slice(start)) {
    if (m.role !== 'user' && m.role !== 'assistant') continue
    const text = m.text.trim()
    const images = m.role === 'user' ? m.images.filter((p) => existsSync(p)) : []
    if ((!text && !images.length) || (!turns.length && m.role === 'assistant')) continue
    const last = turns[turns.length - 1]
    if (last && last.role === m.role) {
      turns[turns.length - 1] = { role: m.role, text: [last.text, text].filter(Boolean).join('\n\n'), images: [...last.images, ...images] }
    } else turns.push({ role: m.role, text, images })
  }
  return turns
}

/** Rough tokens the chat sends with the next answer (Chat.estimatedTokens). */
export function estimatedTokens(all: Message[]): number {
  let sorted = all
  const sys = all.map((m) => m.role).lastIndexOf('system')
  if (sys >= 0) sorted = all.slice(sys)
  let lastIndex = -1
  for (let i = sorted.length - 1; i >= 0; i--) if (sorted[i].contextTokens > 0) { lastIndex = i; break }
  if (lastIndex < 0) return Math.floor(sorted.reduce((s, m) => s + m.text.length, 0) / 4)
  return sorted[lastIndex].contextTokens + Math.floor(sorted.slice(lastIndex + 1).reduce((s, m) => s + m.text.length, 0) / 4)
}

export function describeAgent(a: Agent): string {
  const folder = a.folderId ? folders.get(a.folderId)?.name : null
  return `- ${a.name}: ${a.role} (Modell: ${modelDisplayName(a.modelID)}${isCoder(a) ? `, Coding-Agent für ${displayPath(a.projectPath)}` : ''}${folder ? `, Ordner: ${folder}` : ''}${a.skills.length ? ', Skills: ' + a.skills.join(', ') : ''}${a.canCreateAgents ? ', darf Agenten anlegen' : ''}${a.status === 'paused' ? ', pausiert' : ''})`
}

const today = (): string => new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

export function systemPrompt(agent: Agent, opts: { viaClaudeCode?: boolean; viaCodex?: boolean; helper?: boolean } = {}): string {
  const viaCC = !!opts.viaClaudeCode, viaCodex = !!opts.viaCodex, helper = !!opts.helper
  const parts = [`Du bist ${agent.name}, ein KI-Agent in der App Piko auf dem ${computer} des Nutzers. Deine Rolle: ${agent.role}.`]
  const custom = agent.systemPrompt.trim()
  if (custom) parts.push(custom)
  const traits = traitsOf(agent.traits)
  if (traits.length) parts.push('Deine Art:\n' + traits.map((t) => '- ' + traitInfo[t].instruction).join('\n'))
  const ws = workspaceOf(agent)
  const skills = skillsOf(agent)
  const connections = activeConnectionsOf(agent)
  const folderName = agent.folderId ? folders.get(agent.folderId)?.name ?? null : null

  if (isCoder(agent) && viaCC) {
    const browserHint = 'Du kannst deine Änderungen selbst im Chrome-Browser des Nutzers testen (Werkzeuge mcp__claude-in-chrome__*): Seiten öffnen, klicken, scrollen, Formulare ausfüllen, Screenshots machen, die Konsole lesen (read_console_messages) und Netzwerk-Anfragen prüfen (read_network_requests) – z. B. ob ein Tracking-Ping, ein Google-Tag oder ein API-Aufruf ausgelöst wird. Teste so, wenn der Nutzer es möchte oder wenn sich eine sichtbare Änderung anders kaum prüfen lässt. Arbeite in einem eigenen neuen Tab (tabs_create_mcp) und lass die anderen Tabs des Nutzers in Ruhe; schließe deinen Tab am Ende. Braucht der Test einen lokalen Server (z. B. npm run dev), starte ihn mit Bash im Hintergrund (run_in_background), warte, bis er bereit ist, und beende ihn nach dem Test wieder. Im Browser nichts kaufen, keine Passwörter eingeben, keine echten Bestellungen oder Nachrichten absenden und keine Einstellungen ändern; bei Live-Seiten nur ansehen und prüfen. Hängt Chrome nicht dran, sag dem Nutzer, dass er die Erweiterung „Claude in Chrome“ öffnen soll. Berichte, was du im Browser geprüft hast und was dabei herauskam (z. B. welche Anfragen mit welchem Status kamen). '
    const testing = agent.browserTesting && !viaCodex ? browserHint
      : 'Starte keine Befehle, die nicht von selbst enden (z. B. Dev-Server); sag dem Nutzer stattdessen, wie er es selbst testet. '
    const project = displayPath(agent.projectPath)
    if (viaCodex) {
      parts.push(`Du bist ein Coding-Agent (OpenAI Codex) und arbeitest direkt im Projekt ${project} auf dem ${computer} des Nutzers – mit deinen normalen Werkzeugen (Shell, Dateien bearbeiten). Halte dich an die Konventionen des Projekts und an AGENTS.md bzw. CLAUDE.md, falls vorhanden. Piko hat dir für diesen Auftrag erlaubt, im Projektordner Dateien zu ändern und Befehle auszuführen; außerhalb davon nichts ändern. Lies zuerst den betroffenen Code, ändere dann gezielt und prüfe dein Ergebnis (z. B. Typecheck, Lint, Build oder Render), wenn das schnell geht. Ohne ausdrückliche Bitte: nichts committen, pushen, deployen. ${testing}Pikos eigene Werkzeuge erreichst du über den MCP-Server „piko“; wo unten mcp__piko__<name> steht, ist das Werkzeug <name> dieses Servers gemeint. Zum Schluss: fasse kurz und verständlich zusammen, was du geändert hast (Dateien), wie man es ausprobiert und was noch offen ist. Antworte auf Deutsch.`)
    } else {
      parts.push(`Du bist ein Coding-Agent und arbeitest direkt im Projekt ${project} auf dem ${computer} des Nutzers – mit deinen normalen Werkzeugen (Read, Edit, Write, Bash, Glob, Grep). Halte dich an die Konventionen des Projekts und an CLAUDE.md, falls vorhanden. Datei-Änderungen und Befehle zeigt Piko dem Nutzer zur Freigabe; lehnt er etwas ab, halte an und frag nach. Lies zuerst den betroffenen Code, ändere dann gezielt und prüfe dein Ergebnis (z. B. Typecheck, Lint oder Build), wenn das schnell geht. Ohne ausdrückliche Bitte: nichts committen, pushen, deployen, keine Pakete installieren und nichts außerhalb des Projekts ändern. ${testing}Wenn Aufträge von Kunden kommen, setz sie so um, wie der Kunde es meint, und frag bei echten Unklarheiten nach, statt zu raten. Zum Schluss: fasse kurz und verständlich zusammen, was du geändert hast (Dateien), wie man es ausprobiert und was noch offen ist. Antworte auf Deutsch.`)
    }
    const sp = skillsPrompt(skills, true)
    if (sp) parts.push(sp)
    parts.push(galleryHint.replace('show_images', 'mcp__piko__show_images'))
    parts.push(teamHint('mcp__piko__'))
    parts.push(chainHint('mcp__piko__'))
    parts.push(voiceoverHint(true))
    if (agent.canCreateAgents) parts.push(leadHint(agent, folderName, true))
    parts.push(`Ergebnisse von Teams und Arbeitsketten liegen in deinem Piko-Ordner ${ws.root}; lies sie dort${viaCodex ? '' : ' mit Read'}.`)
    if (connections.length) parts.push(connectionsPrompt(connections, true))
    if (agent.macAssistant) parts.push(assistantHint(agent).replace(/\b(open|fetch_page|run_powershell|run_applescript|run_shortcut|list_shortcuts|create_reminder|list_reminders|complete_reminder|create_event|list_events)\b/g, 'mcp__piko__$1'))
    parts.push(`Heute ist ${today()}.`)
    return parts.join('\n\n')
  }

  if (isCoder(agent) && !viaCC) {
    parts.push(`Du bist ein Coding-Agent und arbeitest direkt im Projekt ${displayPath(agent.projectPath)} auf dem ${computer} des Nutzers – mit deinen Datei-Werkzeugen (list_files, read_file, search_files, write_file, delete_file) und run_command für Befehle im Projektordner (z. B. node, npm, npx, python, ffmpeg). Datei-Änderungen und Befehle zeigt Piko dem Nutzer zur Freigabe. Lies zuerst betroffene Dateien, arbeite gezielt und prüfe dein Ergebnis (z. B. Build oder Render). Starte keine Befehle, die nicht von selbst enden (z. B. Dev-Server). Antworte auf Deutsch.`)
  }

  if (agent.isMain) {
    const others = teamAgents().filter((a) => !a.isMain)
    const team = others.length ? others.map(describeAgent).join('\n') : 'Noch keine.'
    parts.push(`Du bist der Hauptagent und Dirigent. Einfache Fragen beantwortest du selbst. Passt eine Aufgabe klar zur Rolle eines anderen Agenten, gib sie mit ask_agent weiter: beschreibe den Auftrag vollständig (der Agent sieht dieses Gespräch nicht) und fasse seine Antwort danach für den Nutzer zusammen. Brauchst du mehrere Agenten für voneinander unabhängige Teilaufgaben, gib sie mit ask_agents allen gleichzeitig – das ist viel schneller als nacheinander. Mit create_agent legst du einen neuen Agenten an – nur wenn der Nutzer das möchte oder eine wiederkehrende Aufgabe klar einen eigenen Agenten verdient; der Nutzer bestätigt das. Gib ihm passende Skills mit (list_skills) und wähle das Modell nach seiner Arbeit, bevorzugt über das Claude-Abo: abo:claude-opus-5-6 für Code und schweres Denken, abo:claude-sonnet-5-6 für Recherche und Texte, abo:claude-haiku-5-5 für einfache Routine. Einmalige große Aufgaben brauchen keinen neuen Agenten – dafür gibt es start_team (gleichzeitige Teile) und start_chain (Schritte, die aufeinander aufbauen).
Abteilungen: Will der Nutzer eine ganze Abteilung für wiederkehrende Produktionen (z. B. „YouTube-Dokus“, „Podcast“, „Erklärvideos“), lege einen Ordner an (create_folder) und darin einen Dirigenten-Agenten (create_agent, folder; can_create_agents true, wenn er selbst Agenten anlegen oder Skills vergeben soll). Einem vorhandenen Agenten gibst du Skills mit give_skills. Muss er etwas bauen oder rendern (Videos, Code, Skripte), gib ihm einen Projektordner (project_path, z. B. den geklonten Skill- oder Video-Ordner; mit find_folder suchen), sonst arbeitet er ohne. Schreib in seinen Systemprompt seinen Ablauf: welche Schritte er per start_chain an Helfer gibt (z. B. Format-Recherche → Thema → Story & Skript → Bild- und Szenenplan), was er per start_team parallel recherchieren lässt, dass er den Sprecher mit make_voiceover aufnimmt und zum Schluss selbst produziert. Die Helfer entstehen bei jedem Lauf neu – leg für einzelne Rollen keine eigenen Agenten an, außer der Nutzer will das ausdrücklich.
Ordner: Will der Nutzer einen Ordner „in Piko“ bzw. in der Seitenleiste (z. B. für künftige Agenten zu einem Thema), lege ihn mit create_folder an – nicht mit write_file, das erzeugt nur einen Dateiordner, den die Seitenleiste nicht zeigt. Agenten kommen mit create_agent (folder) oder move_agent_to_folder hinein. Die Agenten eines Ordners teilen sich dessen Wissen. Du erreichst das Wissen jedes Ordners unter „Ordner/<Name>/“ (z. B. write_file „Ordner/App Entwicklung/Wissen/Notizen.md“, list_files „Ordner/App Entwicklung/Wissen“). Soll etwas „in einen Ordner“ gespeichert werden, dann genau dort unter „Wissen/“ – so sieht der Nutzer es über „Wissen anzeigen“ in der Seitenleiste. Leg dafür keinen gleichnamigen Ordner in deinem eigenen Bereich an. Gibt es den Ordner noch nicht, lege ihn zuerst mit create_folder an.
Coding-Agenten: Soll ein Agent an einem Code-Projekt auf dem ${computer} arbeiten (z. B. ein Kundenprojekt), suche den Ordner mit find_folder und lege den Agenten mit create_agent und project_path an. Er arbeitet dann wie Claude Code direkt in diesem Ordner. Nennt der Nutzer ein Modell, nimm die Abo-Variante (z. B. „Claude Opus 5.6“ → abo:claude-opus-5-6), sonst abo:claude-opus-5-6. Gib ihm danach den Auftrag mit ask_agent: alle Wünsche vollständig und möglichst wörtlich (Kundennachrichten ruhig zitieren), jede Änderung als eigener Punkt. Coding-Agenten können ihre Arbeit auch selbst im Chrome des Nutzers testen (Seite öffnen, klicken, Konsole und Netzwerk-Anfragen prüfen, z. B. ob ein Ping ausgelöst wird) – sag im Auftrag dazu, was im Browser geprüft werden soll, wenn der Nutzer das möchte. Fasse sein Ergebnis danach kurz für den Nutzer zusammen.
Deine Agenten:
${team}`)
  }

  if (viaCC) {
    const shared = ws.shared ? ` und im gemeinsamen Ordner ${ws.shared.root}` : ''
    const spaces = ws.folderSpaces.length ? ' und im Wissen der Ordner unter ' + (ws.folderSpaces[0] ? ws.folderSpaces[0].root.replace(/[\\/][^\\/]+$/, '') : '') : ''
    parts.push(`Hinweis zu deinen Werkzeugen: Pikos Werkzeuge heißen bei dir mcp__piko__<name> (z. B. mcp__piko__read_file, mcp__piko__write_file). Zusätzlich kannst du mit Read, Glob und Grep in deinem Ordner lesen${shared}${spaces}. Ändern (write_file, delete_file) geht nur mit Pikos Werkzeugen; dort heißt der gemeinsame Bereich „gemeinsam/“${ws.folderSpaces.length ? ' bzw. „Ordner/<Name>/“' : ''}.`)
  }
  parts.push(`Du hast einen eigenen Ordner: ${displayPath(ws.root)}. Darin liegen unter „Wissen/“ Dateien, die der Nutzer dir gegeben hat. Mit list_files, read_file und search_files kannst du sie lesen – schau dort nach, wenn eine Frage dazu passt. write_file und delete_file ändern Dateien; der Nutzer muss das meist erst erlauben, also nutze sie nur, wenn es zur Aufgabe gehört. Mit remember merkst du dir Dauerhaftes über den Nutzer oder deine Aufgabe; das gilt für alle Chats.`)
  if (agent.macAssistant && !helper) parts.push(assistantHint(agent))
  if (agent.webSearch) parts.push('Du kannst im Web suchen. Jede Suche kostet etwas, also suche nur, wenn aktuelle oder fehlende Informationen nötig sind, und nenne deine Quellen.')
  if (ws.shared) {
    const others = agents.list().filter((a) => a.folderId === agent.folderId && a.id !== agent.id).map((a) => a.name).sort()
    parts.push(`Du gehörst zum Ordner „${ws.shared.name}“${others.length ? ` – zusammen mit ${others.join(', ')}` : ''}. Alle Agenten dort teilen sich einen gemeinsamen Bereich, den du unter „gemeinsam/“ erreichst (z. B. list_files mit „gemeinsam“, read_file „gemeinsam/Wissen/…“). Darin liegen unter „gemeinsam/Wissen/“ Dateien für alle. Was zum gemeinsamen Thema gehört und auch den anderen nützt, speicherst du dort; mit remember_shared schreibst du ins gemeinsame Gedächtnis. Eine vorhandene gemeinsame Datei überschreibst du erst, nachdem du sie mit read_file gelesen hast, und übernimmst dabei, was andere hineingeschrieben haben. Persönliches über den Nutzer bleibt in deinem eigenen Gedächtnis (remember).`)
  }
  const sp = skillsPrompt(skills, viaCC)
  if (sp) parts.push(sp)
  if (!agent.isMain && agent.canCreateAgents && !helper) parts.push(leadHint(agent, folderName, viaCC))
  if (!helper) {
    const p = viaCC ? 'mcp__piko__' : ''
    parts.push(teamHint(p))
    parts.push(chainHint(p))
    parts.push(voiceoverHint(viaCC))
  }
  parts.push(galleryHint)
  if (viaCC && connections.length) parts.push(connectionsPrompt(connections, true))
  const memory = ws.memory
  if (memory) parts.push(`Dein Langzeit-Gedächtnis (aus früheren Chats):\n${memory}`)
  if (ws.shared?.memory) parts.push(`Gemeinsames Gedächtnis des Ordners „${ws.shared.name}“ (von allen Agenten dort, mit Namen):\n${ws.shared.memory}`)
  parts.push(`Heute ist ${today()}.`)
  parts.push('Antworte in der Sprache, in der man dir schreibt (meist Deutsch). Antworte klar und nicht länger als nötig. Du kannst Markdown für Listen, Fett und Code nutzen.')
  return parts.join('\n\n')
}
