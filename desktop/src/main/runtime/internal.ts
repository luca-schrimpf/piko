import type { Agent } from '@shared/models'
import { allModels, autoID } from '@shared/catalog'
import { isMac } from '../platform'
import type { ToolCall } from './types'
import { argsOf } from './types'

// Tools the runtime runs itself because they need its internals (Orchestrator.swift, Team.swift: TeamTools, ChainTools).

export interface InternalSpec { name: string; description: string; properties: Record<string, unknown> }
export const schemaOfInternal = (s: InternalSpec): Record<string, unknown> =>
  ({ type: 'object', properties: s.properties, required: Object.keys(s.properties).sort(), additionalProperties: false })

const computer = isMac ? 'auf dem Mac' : 'auf dem PC'

export const orchestratorSpecs: InternalSpec[] = [
  { name: 'list_agents', description: 'Listet alle anderen Agenten mit Rolle, Modell und Status.', properties: {} },
  { name: 'ask_agent', description: 'Gibt einem anderen Agenten einen Auftrag und liefert seine Antwort zurück. Der Agent sieht dieses Gespräch nicht – beschreibe den Auftrag vollständig mit allen nötigen Angaben.',
    properties: { agent: { type: 'string', description: 'Name des Agenten' }, task: { type: 'string', description: 'Vollständiger Auftrag' } } },
  { name: 'ask_agents', description: 'Gibt mehreren Agenten gleichzeitig je einen eigenen Auftrag und liefert alle Antworten zusammen zurück. Nimm das statt mehrerer ask_agent, wenn die Teilaufgaben unabhängig voneinander sind – das geht deutlich schneller. Jeder Agent nur einmal; keiner sieht dieses Gespräch oder die anderen Aufträge.',
    properties: { tasks: { type: 'array', description: 'Ein Eintrag pro Agent', items: { type: 'object', properties: { agent: { type: 'string', description: 'Name des Agenten' }, task: { type: 'string', description: 'Vollständiger Auftrag' } }, required: ['agent', 'task'], additionalProperties: false } } } },
  { name: 'list_skills', description: 'Listet alle Skills in Pikos Bibliothek mit Beschreibung. Nimm das, bevor du mit create_agent oder start_team Skills vergibst.', properties: {} },
  { name: 'find_folder', description: `Sucht ${computer} nach Ordnern, deren Name den Suchbegriff enthält (Schreibtisch, Dokumente, Projekte …). Code-Projekte stehen vorne. Für create_agent mit project_path.`,
    properties: { name: { type: 'string', description: 'Teil des Ordnernamens, z. B. „vibedrive“' } } },
  { name: 'create_folder', description: 'Legt einen Ordner in Pikos Seitenleiste an, in dem Agenten zu einem Thema gruppiert werden. Die Agenten darin teilen sich Wissen und ein gemeinsames Gedächtnis. Das ist kein Dateiordner – für Dateien nimm write_file. Gibt es den Ordner schon, wird er nicht doppelt angelegt.',
    properties: { name: { type: 'string', description: 'Name des Ordners, z. B. „App Entwicklung“' } } },
  { name: 'move_agent_to_folder', description: 'Verschiebt einen Agenten in einen Ordner der Seitenleiste (von create_folder) oder mit leerem folder wieder heraus.',
    properties: { agent: { type: 'string', description: 'Name des Agenten' }, folder: { type: 'string', description: 'Name des Ordners, leer zum Herausnehmen' } } },
  { name: 'create_agent', description: 'Legt einen neuen Agenten an. Der Nutzer muss das bestätigen. Mit project_path wird es ein Coding-Agent, der wie Claude Code direkt in diesem Projektordner arbeitet (Dateien lesen und ändern, Befehle ausführen – Änderungen gibt der Nutzer frei). Mit folder landet er in diesem Ordner der Seitenleiste.',
    properties: {
      name: { type: 'string', description: 'Kurzer Name, z. B. „Fitness“ oder „Vibedrive-Coder“' },
      role: { type: 'string', description: 'Rolle in wenigen Worten' },
      instructions: { type: 'string', description: 'Anweisungen für den Agenten (Systemprompt), leer wenn keine' },
      project_path: { type: 'string', description: 'Absoluter Pfad des Code-Projekts (von find_folder) für einen Coding-Agenten, sonst leer' },
      folder: { type: 'string', description: 'Ordner in der Seitenleiste (wird angelegt, falls es ihn nicht gibt), sonst leer' },
      skills: { type: 'array', items: { type: 'string' }, description: 'Namen passender Skills aus list_skills, die der Agent bekommt; leer wenn keiner passt' },
      can_create_agents: { type: 'boolean', description: 'true nur für einen Dirigenten, der selbst Agenten anlegen, beauftragen und mit Skills ausstatten soll (z. B. der Leiter eines Ordners); sonst false' },
      purpose: { type: 'string', enum: ['', 'story', 'video'], description: 'Nur in einem TikTok-Projekt: „story“ für Ideen, Recherche und Skripte, „video“ für den Helfer, der die Videos als Coding-Agent im Code baut (Piko setzt dann Modell und Projektordner); sonst leer' },
      model: { type: 'string', enum: [autoID, ...allModels.map((m) => m.id)], description: 'Modell nach der Arbeit des Agenten: abo:claude-opus-5-6 für Code und schweres Denken, abo:claude-sonnet-5-6 für Recherche und Texte, abo:claude-haiku-5-5 für einfache Routine; „auto“ wenn unklar' }
    } },
  { name: 'give_skills', description: 'Schaltet bei einem vorhandenen Agenten (oder bei dir selbst) dauerhaft Skills aus Pikos Bibliothek an. Der Nutzer muss das bestätigen. Namen aus list_skills.',
    properties: { agent: { type: 'string', description: 'Name des Agenten, oder dein eigener Name' }, skills: { type: 'array', items: { type: 'string' }, description: 'Namen der Skills aus list_skills' } } }
]

const leadNames = ['list_agents', 'ask_agent', 'ask_agents', 'list_skills', 'find_folder', 'create_agent', 'give_skills']
/** All for the main agent, the lead set with "Darf Agenten anlegen", else just the skill list. */
export function orchestratorSpecsFor(agent: Agent): InternalSpec[] {
  if (agent.isMain) return orchestratorSpecs
  if (agent.canCreateAgents) return orchestratorSpecs.filter((s) => leadNames.includes(s.name))
  return orchestratorSpecs.filter((s) => s.name === 'list_skills')
}

const levels = ['leicht', 'normal', 'stark']
export const teamSpec: InternalSpec = {
  name: 'start_team',
  description: 'Stellt für eine große Aufgabe ein Team zusammen: 2–5 Helfer arbeiten gleichzeitig an je einem klar abgegrenzten Teil (z. B. je ein Markt, eine Quelle oder eine Frage), danach führt eine Teamleitung alles zusammen, prüft es gegen und schreibt einen Bericht, der im Wissen gespeichert wird. Der Nutzer sieht vorher den Plan und gibt ihn frei. Nimm das nur, wenn die Aufgabe in unabhängige Teile zerfällt und jeder Teil mehrere Suchen braucht – sonst erledige es selbst. Helfer sehen dieses Gespräch nicht: jeder Auftrag muss für sich vollständig sein.',
  properties: {
    title: { type: 'string', description: 'Kurzer Titel, z. B. „App-Ideen 2027“ (wird zum Dateinamen des Berichts)' },
    goal: { type: 'string', description: 'Was am Ende herauskommen soll, mit Bewertungskriterien und gewünschter Form, z. B. „Top 5 App-Ideen, bewertet nach Nachfrage, Konkurrenz, Aufwand, Monetarisierung“' },
    helpers: { type: 'array', description: 'Ein Eintrag pro Helfer, 2 bis 5', items: { type: 'object', properties: {
      name: { type: 'string', description: 'Kurzer Name nach dem Teil, z. B. „US App Store“' },
      task: { type: 'string', description: 'Vollständiger, abgegrenzter Auftrag: was genau suchen, wo, und was zurückkommen soll' },
      level: { type: 'string', enum: levels, description: 'Wie viel Denkarbeit: „leicht“ für Sammeln und Auflisten, „normal“ für Recherche und Auswerten (Standard), „stark“ nur für schwierige Analyse' },
      skills: { type: 'array', items: { type: 'string' }, description: 'Passende Skills aus list_skills, sonst leer' }
    }, required: ['name', 'task', 'level', 'skills'], additionalProperties: false } },
    lead_level: { type: 'string', enum: levels, description: 'Denkarbeit der Teamleitung beim Zusammenführen; meist „stark“' }
  }
}

export const chainSpec: InternalSpec = {
  name: 'start_chain',
  description: 'Startet eine Arbeitskette: 2–8 Schritte arbeiten nacheinander, jeder baut auf den Ergebnissen aller vorigen auf (z. B. „Format-Recherche“ → „Themenrecherche“ → „Story & Skript“ → „Bild- und Szenenplan“). Nimm das für Arbeit, die aufeinander aufbaut; für unabhängige Teile, die gleichzeitig laufen können, nimm start_team. Jeder Schritt ist ein eigener Helfer mit Websuche, der dieses Gespräch nicht sieht – sein Auftrag muss für sich vollständig sein. Helfer können keine Befehle ausführen, nichts rendern und keine Sprecher aufnehmen: das machst du danach selbst mit den Ergebnissen. Der Nutzer sieht vorher den Plan.',
  properties: {
    title: { type: 'string', description: 'Kurzer Titel, z. B. „Doku: Die Geschichte des Kaffees“ (wird zum Ordnernamen)' },
    goal: { type: 'string', description: 'Was am Ende herauskommen soll, mit Zielgruppe, Länge, Ton und Form' },
    steps: { type: 'array', description: 'Die Schritte in Reihenfolge, 2 bis 8', items: { type: 'object', properties: {
      name: { type: 'string', description: 'Kurzer Name der Rolle, z. B. „Story-Autor“' },
      task: { type: 'string', description: 'Vollständiger Auftrag: was dieser Schritt mit den vorigen Ergebnissen macht und was genau er abliefert (z. B. das ganze Sprecherskript, nicht nur eine Beschreibung)' },
      level: { type: 'string', enum: levels, description: '„leicht“ für Sammeln, „normal“ für Recherche (Standard), „stark“ für Story, Struktur und schwierige Analyse' },
      skills: { type: 'array', items: { type: 'string' }, description: 'Passende Skills aus list_skills, sonst leer' }
    }, required: ['name', 'task', 'level', 'skills'], additionalProperties: false } }
  }
}

export const teamHint = (p = ''): string => `Große Aufgaben im Team: Zerfällt eine Aufgabe in mehrere unabhängige Teile, die jeweils gründliche Recherche brauchen (z. B. „recherchiere App-Ideen“: US App Store, deutscher Markt, Reddit/Foren, Trends), nimm ${p}start_team. Plane vorher sauber: jeder Helfer bekommt genau einen Teil, eine klare Frage und das gewünschte Ergebnis; Teile überschneiden sich nicht. Wähle das level nach der Arbeit: Sammeln „leicht“, Recherche „normal“, schwierige Analyse „stark“; die Teamleitung meist „stark“. Gib passende Skills mit (${p}list_skills). Der Bericht landet im Wissen; fasse ihn danach knapp für den Nutzer zusammen und nenne den Dateipfad. Kleine Fragen beantwortest du weiter selbst.`

export const chainHint = (p = ''): string => `Arbeitsketten: Baut eine große Aufgabe Schritt für Schritt auf sich auf (erst Format klären, dann Thema recherchieren, dann Story schreiben, dann Bilder planen …), nimm ${p}start_chain: jeder Schritt bekommt die Ergebnisse der vorigen. Gleichzeitig lösbare Teile gehören in ${p}start_team. Plane die Schritte so, dass jeder ein klares, vollständiges Ergebnis abliefert, das der nächste direkt nutzen kann. Danach führst du die Ergebnisse selbst weiter (z. B. rendern oder Sprecher aufnehmen) und sagst dem Nutzer, wo alles liegt.`

export function helperPrompt(team: string, goal: string, part: string): string {
  return `Du bist ein Helfer im Team „${team}“. Gesamtziel des Teams: ${goal}
Dein Teil: ${part}. Bleib bei deinem Teil – andere Helfer kümmern sich um den Rest.
Arbeite gründlich: suche im Web, prüfe mehrere Quellen, notiere Zahlen mit Quelle. Erfinde nichts; was du nicht belegen kannst, kennzeichne als Vermutung.
Längere Rohnotizen darfst du mit write_file in deinem Ordner ablegen.
Antworte am Ende genau in dieser Form, auf Deutsch, höchstens etwa 900 Wörter:
## Ergebnis
(die wichtigsten Erkenntnisse als Stichpunkte, konkret und mit Zahlen)
## Belege
(Quellen als Links, je eine Zeile)
## Unsicher / offen
(was du nicht klären konntest)`
}

export function leadPrompt(team: string, goal: string): string {
  return `Du bist die Teamleitung im Team „${team}“. Ziel: ${goal}
Deine Helfer haben ihre Teile recherchiert; ihre Ergebnisse stehen im Auftrag, ihre Rohnotizen in den Unterordnern deines Ordners (list_files, read_file).
So arbeitest du:
1. Zusammenführen: Überschneidungen zusammenlegen, das Wichtigste nach vorn.
2. Gegencheck: Widersprüche zwischen Helfern benennen, schwach belegte Aussagen markieren; einzelne wichtige Lücken darfst du kurz selbst nachrecherchieren.
3. Bewerten: nach den Kriterien aus dem Ziel, nachvollziehbar (gern als Tabelle).
4. Empfehlung: was du konkret empfiehlst und warum, plus nächste Schritte.
Schreib den fertigen Bericht als Markdown auf Deutsch, mit Überschriften und Quellenlinks. Antworte nur mit dem Bericht, ohne Einleitung.`
}

export function stepPrompt(chain: string, goal: string, index: number, names: string[]): string {
  const before = names.slice(0, index).join(', '), after = names.slice(index + 1).join(', ')
  return `Du bist „${names[index]}“, Schritt ${index + 1} von ${names.length} in der Arbeitskette „${chain}“. Gesamtziel: ${goal}
${before ? `Vor dir haben gearbeitet: ${before}. Ihre Ergebnisse stehen in deinem Auftrag.` : 'Du bist der erste Schritt.'}
${after ? `Nach dir kommen: ${after}. Sie arbeiten nur mit dem, was du ablieferst.` : 'Du bist der letzte Schritt: dein Ergebnis ist das Endergebnis der Kette.'}
So arbeitest du:
- Bau auf den vorigen Ergebnissen auf. Weichst du ab, sag kurz, warum.
- Recherchiere im Web, wo dein Auftrag Fakten braucht; notiere Quellen. Erfinde nichts, kennzeichne Vermutungen.
- Liefere dein Ergebnis vollständig und direkt verwendbar ab (z. B. das ganze Skript, die ganze Szenenliste), so lang wie nötig.
- Längere Zwischennotizen darfst du mit write_file in deinem Ordner ablegen.
Antworte am Ende nur mit deinem Ergebnis als Markdown auf Deutsch, ohne Einleitung. Ganz unten: „## Offen“ mit dem, was du nicht klären konntest.`
}

export function leadHint(agent: Agent, folderName: string | null, viaClaudeCode: boolean): string {
  const p = viaClaudeCode ? 'mcp__piko__' : ''
  const place = folderName ? ` Neue Agenten landen ohne Angabe in deinem Ordner „${folderName}“.` : ''
  void agent
  return `Du darfst andere Agenten leiten: ${p}list_agents zeigt, wer da ist; ${p}ask_agent und ${p}ask_agents geben ihnen Aufträge (vollständig beschreiben – sie sehen dieses Gespräch nicht). Mit ${p}create_agent legst du einen neuen dauerhaften Agenten an, wenn der Nutzer das möchte${place} Gib ihm passende Skills mit (${p}list_skills) und wähle das Modell nach seiner Arbeit, bevorzugt über das Claude-Abo. Mit ${p}give_skills schaltest du bei vorhandenen Agenten oder bei dir selbst Skills an. Neue Agenten und Skill-Änderungen bestätigt der Nutzer. Für einmalige Aufgaben brauchst du keinen neuen Agenten: dafür gibt es Teams und Arbeitsketten mit Helfern, denen du Skills mitgibst.`
}

/** Row icon and text for an internal tool. */
export function internalSummary(call: ToolCall): { icon: string; text: string } {
  const a = argsOf(call) ?? {}
  const s = (k: string): string => String(a[k] ?? '?')
  switch (call.name) {
    case 'list_agents': return { icon: 'users', text: 'Schaut, welche Agenten es gibt' }
    case 'ask_agent': { const t = String(a.task ?? '').replace(/\n/g, ' '); return { icon: 'send', text: `Fragt ${s('agent')}: ${t.length > 90 ? t.slice(0, 90) + ' …' : t}` } }
    case 'ask_agents': {
      const names = ((a.tasks ?? []) as { agent?: string }[]).map((t) => t.agent).filter(Boolean) as string[]
      return { icon: 'users', text: `Fragt gleichzeitig: ${new Intl.ListFormat('de', { type: 'conjunction' }).format(names)}` }
    }
    case 'list_skills': return { icon: 'puzzle', text: 'Schaut, welche Skills es gibt' }
    case 'find_folder': return { icon: 'folder-search', text: `Sucht den Ordner „${s('name')}“` }
    case 'create_folder': return { icon: 'folder-plus', text: `Legt den Ordner „${s('name')}“ an` }
    case 'move_agent_to_folder': {
      const f = String(a.folder ?? '').trim()
      return { icon: 'folder', text: f ? `Verschiebt ${s('agent')} nach „${f}“` : `Nimmt ${s('agent')} aus dem Ordner` }
    }
    case 'create_agent': return { icon: 'sparkles', text: `Legt den Agenten „${s('name')}“ an` }
    case 'give_skills': return { icon: 'puzzle', text: `Gibt ${s('agent')} Skills: ${((a.skills ?? []) as string[]).join(', ')}` }
    case 'start_team': return { icon: 'users', text: `Stellt ein Team zusammen: ${s('title')} (${Array.isArray(a.helpers) ? a.helpers.length : 0} Helfer)` }
    case 'start_chain': return { icon: 'git-branch', text: `Startet eine Arbeitskette: ${s('title')} (${Array.isArray(a.steps) ? a.steps.length : 0} Schritte)` }
    default: return { icon: 'wrench', text: call.name }
  }
}

/** A name usable as a file or folder name. */
export function fileSafe(name: string): string {
  const cleaned = [...name].map((c) => (/[\p{L}\p{N} ._-]/u.test(c) ? c : '-')).join('').trim()
  return cleaned ? cleaned.slice(0, 60) : 'Team'
}
