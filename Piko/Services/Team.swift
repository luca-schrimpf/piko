import Foundation
import SwiftData

// MARK: - Model choice

/// Which model does which work: the Claude subscription (Abo) first, then the API key; the model by the kind of work.
@MainActor
enum ModelPick {
    /// How much thinking a piece of work needs. Raw values are what the model writes in tool calls.
    enum Level: String, CaseIterable {
        case light = "leicht", normal, strong = "stark"

        var claudeID: String {
            switch self {
            case .light: "claude-haiku-5-5"
            case .normal: "claude-sonnet-5-5"
            case .strong: "claude-opus-5-5"
            }
        }

        var openAIID: String {
            switch self {
            case .light: "gpt-6-luna"
            case .normal: "gpt-6.1-terra"
            case .strong: "gpt-6.2-sol"
            }
        }
    }

    /// From this use of the 5-hour window on, teams run at most two helpers at once.
    static let busyLimit = 0.7
    /// From this use on, the subscription counts as used up and an API key takes over (if there is one).
    static let fullLimit = 0.95

    static var fiveHourUse: Double { SubscriptionUsage.shared.fiveHour?.current ?? 0 }

    static var subscriptionUsable: Bool {
        guard ClaudeCodeClient.isInstalled else { return false }
        let weekly = SubscriptionUsage.shared.weekly?.current ?? 0
        return fiveHourUse < fullLimit && weekly < 0.98
    }

    /// The model for a level: Claude (Abo) when it works, else Claude or OpenAI with an API key.
    static func model(for level: Level) -> String {
        if subscriptionUsable { return ModelCatalog.subscriptionPrefix + level.claudeID }
        if KeychainStore.exists(account: Provider.anthropic.rawValue) { return level.claudeID }
        if KeychainStore.exists(account: Provider.openai.rawValue) { return level.openAIID }
        // Nothing else is set up: the Abo variant fails with a clear hint in `prepare`.
        return ModelCatalog.subscriptionPrefix + level.claudeID
    }

    /// A Claude API model → its Abo variant, as long as the subscription has room.
    static func preferSubscription(_ id: String) -> String {
        guard ModelCatalog.model(for: id)?.provider == .anthropic, subscriptionUsable,
              ModelCatalog.model(for: ModelCatalog.subscriptionPrefix + id) != nil else { return id }
        return ModelCatalog.subscriptionPrefix + id
    }
}

extension SkillLibrary {
    /// Skills by name or folder name (case ignored) → the installed ones and the names that matched none.
    func resolve(_ names: [String]) -> (found: [Skill], missing: [String]) {
        var found: [Skill] = []
        var missing: [String] = []
        for raw in names {
            let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { continue }
            if let skill = skills.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame || $0.id.caseInsensitiveCompare(name) == .orderedSame }) {
                if !found.contains(skill) { found.append(skill) }
            } else {
                missing.append(name)
            }
        }
        return (found, missing)
    }
}

// MARK: - Tool

/// `start_team`: a big task split into parts that short-lived helpers work on at the same time;
/// a lead then merges and checks their results into one report. The user sees the plan first.
enum TeamTools {
    static let name = "start_team"
    static let minHelpers = 2
    static let maxHelpers = 5
    /// How long the plan card waits before the team starts on its own.
    static let planSeconds: TimeInterval = 30
    /// Tool rounds for a helper or the lead (API providers; Claude Code runs its own loop).
    static let helperRounds = 24

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: """
                 Stellt für eine große Aufgabe ein Team zusammen: 2–5 Helfer arbeiten gleichzeitig an je einem klar abgegrenzten Teil \
                 (z. B. je ein Markt, eine Quelle oder eine Frage), danach führt eine Teamleitung alles zusammen, prüft es gegen \
                 und schreibt einen Bericht, der im Wissen gespeichert wird. Der Nutzer sieht vorher den Plan und gibt ihn frei. \
                 Nimm das nur, wenn die Aufgabe in unabhängige Teile zerfällt und jeder Teil mehrere Suchen braucht – sonst erledige es selbst. \
                 Helfer sehen dieses Gespräch nicht: jeder Auftrag muss für sich vollständig sein.
                 """,
                 properties: [
                    "title": ["type": "string", "description": "Kurzer Titel, z. B. „App-Ideen 2027“ (wird zum Dateinamen des Berichts)"],
                    "goal": ["type": "string", "description": "Was am Ende herauskommen soll, mit Bewertungskriterien und gewünschter Form, z. B. „Top 5 App-Ideen, bewertet nach Nachfrage, Konkurrenz, Aufwand, Monetarisierung“"],
                    "helpers": ["type": "array", "description": "Ein Eintrag pro Helfer, 2 bis 5",
                                "items": ["type": "object",
                                          "properties": [
                                            "name": ["type": "string", "description": "Kurzer Name nach dem Teil, z. B. „US App Store“"],
                                            "task": ["type": "string", "description": "Vollständiger, abgegrenzter Auftrag: was genau suchen, wo, und was zurückkommen soll"],
                                            "level": ["type": "string", "enum": ModelPick.Level.allCases.map(\.rawValue),
                                                      "description": "Wie viel Denkarbeit: „leicht“ für Sammeln und Auflisten, „normal“ für Recherche und Auswerten (Standard), „stark“ nur für schwierige Analyse"],
                                            "skills": ["type": "array", "items": ["type": "string"], "description": "Passende Skills aus list_skills, sonst leer"],
                                          ],
                                          "required": ["name", "task"],
                                          "additionalProperties": false]],
                    "lead_level": ["type": "string", "enum": ModelPick.Level.allCases.map(\.rawValue),
                                   "description": "Denkarbeit der Teamleitung beim Zusammenführen; meist „stark“"],
                 ],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        let count = (args["helpers"] as? [Any])?.count ?? 0
        return ("person.3.sequence", String(localized: "Stellt ein Team zusammen: \(args["title"] as? String ?? "?") (\(count) Helfer)"))
    }

    static let promptHint = """
    Große Aufgaben im Team: Zerfällt eine Aufgabe in mehrere unabhängige Teile, die jeweils gründliche Recherche brauchen \
    (z. B. „recherchiere App-Ideen“: US App Store, deutscher Markt, Reddit/Foren, Trends), nimm start_team. \
    Plane vorher sauber: jeder Helfer bekommt genau einen Teil, eine klare Frage und das gewünschte Ergebnis; Teile überschneiden sich nicht. \
    Wähle das level nach der Arbeit: Sammeln „leicht“, Recherche „normal“, schwierige Analyse „stark“; die Teamleitung meist „stark“. \
    Gib passende Skills mit (list_skills). Der Bericht landet im Wissen; fasse ihn danach knapp für den Nutzer zusammen \
    und nenne den Dateipfad. Kleine Fragen beantwortest du weiter selbst.
    """

    /// Rules every helper gets as its own system prompt.
    static func helperPrompt(team: String, goal: String, part: String) -> String {
        """
        Du bist ein Helfer im Team „\(team)“. Gesamtziel des Teams: \(goal)
        Dein Teil: \(part). Bleib bei deinem Teil – andere Helfer kümmern sich um den Rest.
        Arbeite gründlich: suche im Web, prüfe mehrere Quellen, notiere Zahlen mit Quelle. Erfinde nichts; was du nicht belegen kannst, kennzeichne als Vermutung.
        Längere Rohnotizen darfst du mit write_file in deinem Ordner ablegen.
        Antworte am Ende genau in dieser Form, auf Deutsch, höchstens etwa 900 Wörter:
        ## Ergebnis
        (die wichtigsten Erkenntnisse als Stichpunkte, konkret und mit Zahlen)
        ## Belege
        (Quellen als Links, je eine Zeile)
        ## Unsicher / offen
        (was du nicht klären konntest)
        """
    }

    static func leadPrompt(team: String, goal: String) -> String {
        """
        Du bist die Teamleitung im Team „\(team)“. Ziel: \(goal)
        Deine Helfer haben ihre Teile recherchiert; ihre Ergebnisse stehen im Auftrag, ihre Rohnotizen in den Unterordnern deines Ordners (list_files, read_file).
        So arbeitest du:
        1. Zusammenführen: Überschneidungen zusammenlegen, das Wichtigste nach vorn.
        2. Gegencheck: Widersprüche zwischen Helfern benennen, schwach belegte Aussagen markieren; einzelne wichtige Lücken darfst du kurz selbst nachrecherchieren.
        3. Bewerten: nach den Kriterien aus dem Ziel, nachvollziehbar (gern als Tabelle).
        4. Empfehlung: was du konkret empfiehlst und warum, plus nächste Schritte.
        Schreib den fertigen Bericht als Markdown auf Deutsch, mit Überschriften und Quellenlinks. Antworte nur mit dem Bericht, ohne Einleitung.
        """
    }
}

// MARK: - Live state

/// A team at work, shown in the chat of the agent whose run started it.
struct TeamRun: Identifiable {
    enum Phase { case planning, working, leading }

    struct Member: Identifiable {
        enum State: Equatable { case queued, working, done, failed(String) }
        let id: UUID
        let name: String
        let task: String
        let modelID: String
        let skills: [String]
        var state: State = .queued
    }

    let id = UUID()
    let title: String
    let goal: String
    let colorHex: String
    var members: [Member]
    var lead: Member
    var phase: Phase = .planning
    /// How many helpers run at the same time (less when the subscription is busy).
    var parallel: Int
    /// A hint for the plan card, e.g. why fewer helpers run at once.
    var note: String?
    /// An Arbeitskette (`start_chain`): the members are steps that run one after another; there is no lead.
    var isChain = false
    let started = Date.now
}

/// The plan waiting for the user's go: starts on its own when the countdown runs out (paused while the pointer is on the card).
struct PlanApproval: Identifiable {
    enum Decision { case start, adjust, cancel }
    let id = UUID()
    let actor: Agent
    var deadline: Date
    /// Seconds left while paused; `nil` while counting.
    var pausedRemaining: TimeInterval?
    let total: TimeInterval
    let resume: (Decision) -> Void

    func remaining(at now: Date) -> TimeInterval {
        pausedRemaining ?? max(0, deadline.timeIntervalSince(now))
    }
}

// MARK: - Running a team

extension AgentRuntime {
    /// Helpers and leads that live only in memory while a team works.
    static var helperIDs: Set<UUID> = []

    func decidePlan(_ ownerID: UUID, _ decision: PlanApproval.Decision) {
        guard let plan = plans.removeValue(forKey: ownerID) else { return }
        plan.resume(decision)
    }

    /// The pointer is on the plan card: hold the countdown so there is time to read.
    func holdPlan(_ ownerID: UUID, _ hold: Bool) {
        guard var plan = plans[ownerID] else { return }
        if hold, plan.pausedRemaining == nil {
            plan.pausedRemaining = plan.remaining(at: .now)
        } else if !hold, let left = plan.pausedRemaining {
            plan.deadline = .now.addingTimeInterval(left)
            plan.pausedRemaining = nil
        }
        plans[ownerID] = plan
    }

    private func askPlan(actor: Agent, owner: UUID) async -> PlanApproval.Decision {
        set(.waiting, for: actor.id)
        if owner != actor.id { set(.waiting, for: owner) }
        Notifier.post(title: String(localized: "\(actor.name) hat einen Plan"), body: String(localized: "Startet in \(Int(TeamTools.planSeconds)) Sekunden von selbst."),
                      agentID: owner, onlyInBackground: true)
        let decision = await withCheckedContinuation { continuation in
            let plan = PlanApproval(actor: actor, deadline: .now.addingTimeInterval(TeamTools.planSeconds), total: TeamTools.planSeconds) {
                continuation.resume(returning: $0)
            }
            // One plan per chat at a time; an older one still waiting counts as cancelled.
            plans.removeValue(forKey: owner)?.resume(.cancel)
            plans[owner] = plan
            let planID = plan.id
            Task { [weak self] in
                // The countdown lives here, not in the card: it runs out even while another chat is open.
                while let self, let current = self.plans[owner], current.id == planID {
                    if !Task.isCancelled, current.remaining(at: .now) <= 0 {
                        self.decidePlan(owner, .start)
                        break
                    }
                    try? await Task.sleep(for: .milliseconds(200))
                }
            }
        }
        set(.tool, for: actor.id)
        if owner != actor.id { set(.tool, for: owner) }
        return decision
    }

    private var scratch: ModelContext {
        if let scratchContext { return scratchContext }
        // Helpers never touch the real store: no sidebar entry, nothing left over after a crash.
        let container = try! ModelContainer(for: Agent.self, AgentFolder.self, Chat.self, Message.self, Schedule.self,
                                            configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let context = ModelContext(container)
        scratchContext = context
        return context
    }

    func runTeam(_ call: ToolCall, row: Message, agent: Agent, context: ModelContext, owner: UUID) async throws -> String {
        guard let args = call.arguments else { throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON.")) }
        let title = (args["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let goal = (args["goal"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, !goal.isEmpty else { throw ToolError("Titel und Ziel werden gebraucht.") }
        let raw = (args["helpers"] as? [[String: Any]] ?? []).compactMap { entry -> (String, String, ModelPick.Level, [String])? in
            let name = (entry["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let task = (entry["task"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, !task.isEmpty else { return nil }
            return (name, task, ModelPick.Level(rawValue: entry["level"] as? String ?? "") ?? .normal, entry["skills"] as? [String] ?? [])
        }
        guard raw.count >= TeamTools.minHelpers else {
            throw ToolError("Ein Team braucht mindestens \(TeamTools.minHelpers) Helfer. Für eine einzelne Aufgabe arbeite selbst.")
        }
        guard raw.count <= TeamTools.maxHelpers else { throw ToolError("Höchstens \(TeamTools.maxHelpers) Helfer – fasse Teile zusammen.") }
        guard Set(raw.map { $0.0.lowercased() }).count == raw.count else { throw ToolError("Jeder Helfer braucht einen eigenen Namen.") }
        if let reason = Budget.blockReason(for: agent, context: context) { throw ToolError(reason) }
        guard teams[owner] == nil else { throw ToolError("In diesem Chat arbeitet schon ein Team. Warte, bis es fertig ist.") }

        var unknownSkills: [String] = []
        let members = raw.map { name, task, level, skillNames in
            let (skills, missing) = SkillLibrary.shared.resolve(skillNames)
            unknownSkills += missing
            return TeamRun.Member(id: UUID(), name: name, task: task, modelID: ModelPick.model(for: level), skills: skills.map(\.id))
        }
        let leadLevel = ModelPick.Level(rawValue: args["lead_level"] as? String ?? "") ?? .strong
        let lead = TeamRun.Member(id: UUID(), name: String(localized: "Teamleitung"), task: goal, modelID: ModelPick.model(for: leadLevel), skills: [])
        let onSubscription = (members + [lead]).contains { ModelCatalog.provider(for: $0.modelID) == .claudeCode }
        let busy = onSubscription && ModelPick.fiveHourUse >= ModelPick.busyLimit
        var team = TeamRun(title: title, goal: goal, colorHex: agent.colorHex, members: members, lead: lead,
                           parallel: busy ? 2 : members.count)
        if busy {
            team.note = String(localized: "Dein 5-Stunden-Limit ist zu \(Int(ModelPick.fiveHourUse * 100)) % verbraucht – die Helfer arbeiten deshalb höchstens zu zweit gleichzeitig.")
        }
        teams[owner] = team
        defer { teams[owner] = nil }

        switch await askPlan(actor: agent, owner: owner) {
        case .cancel:
            row.text += " – abgebrochen"
            row.icon = "xmark.circle"
            return "Der Nutzer hat das Team abgebrochen. Frag kurz nach, ob du es anders angehen sollst."
        case .adjust:
            row.text += " – Plan wird angepasst"
            row.icon = "pencil"
            return "Der Nutzer möchte den Plan anpassen. Frag ihn knapp, was er ändern will, und rufe start_team danach mit dem geänderten Plan neu auf. Starte jetzt nichts."
        case .start:
            break
        }
        try Task.checkCancellation()

        // Files: ~/Piko/<Agent>/Team/<date> <title>/<helper>/ for raw notes, the report in Wissen/Recherchen/.
        let home = agent.workspace
        let runName = "\(Date.now.formatted(.iso8601.year().month().day())) \(Self.fileSafe(title))"
        let runRelative = "Team/\(runName)"
        let runFolder = home.root.appendingPathComponent(runRelative, isDirectory: true)
        try? FileManager.default.createDirectory(at: runFolder, withIntermediateDirectories: true)
        let runWorkspaceFolder = home.root.lastPathComponent + "/" + runRelative

        teams[owner]?.phase = .working
        var results = [String](repeating: "", count: members.count)
        var costs = 0.0
        await withTaskGroup(of: (Int, String, Double).self) { group in
            var next = 0
            func launch() {
                guard next < members.count else { return }
                let index = next
                next += 1
                let member = members[index]
                group.addTask { @MainActor in
                    let (text, cost) = await self.runMember(member, index: index, prompt: TeamTools.helperPrompt(team: title, goal: goal, part: member.name),
                                                            message: member.task, folder: runWorkspaceFolder + "/" + Self.fileSafe(member.name),
                                                            colorHex: agent.colorHex, owner: owner)
                    return (index, text, cost)
                }
            }
            for _ in 0..<team.parallel { launch() }
            for await (index, text, cost) in group {
                results[index] = text
                costs += cost
                launch()
            }
        }
        row.costUSD += costs
        try Task.checkCancellation()

        // Every helper's full answer next to its notes, for the lead and for later.
        for (member, text) in zip(members, results) {
            try? text.write(to: runFolder.appendingPathComponent(Self.fileSafe(member.name) + ".md"), atomically: true, encoding: .utf8)
        }
        let failed = members.indices.filter { if case .failed = teams[owner]?.members[$0].state { true } else { false } }
        guard failed.count < members.count else {
            row.text += " – nicht geklappt"
            row.icon = "exclamationmark.triangle"
            throw ToolError("Kein Helfer konnte arbeiten:\n" + results.joined(separator: "\n"))
        }

        teams[owner]?.phase = .leading
        let briefing = zip(members, results).map { member, text in
            let capped = text.count > 14_000 ? String(text.prefix(14_000)) + "\n[… gekürzt, vollständig in \(Self.fileSafe(member.name)).md]" : text
            return "# Helfer „\(member.name)“\nAuftrag: \(member.task)\n\n\(capped)"
        }.joined(separator: "\n\n---\n\n")
        let (report, leadCost) = await runMember(lead, index: nil, prompt: TeamTools.leadPrompt(team: title, goal: goal),
                                                 message: "Ergebnisse deiner Helfer:\n\n\(briefing)\n\nSchreib jetzt den Bericht.",
                                                 folder: runWorkspaceFolder, colorHex: agent.colorHex, owner: owner)
        row.costUSD += leadCost
        try Task.checkCancellation()
        if case .failed = teams[owner]?.lead.state {
            // No report: hand the helpers' results back so the work isn't lost.
            return "Die Teamleitung konnte nicht abschließen (\(report)). Hier die Ergebnisse der Helfer – führe sie selbst zusammen:\n\n\(briefing)"
        }

        let reportFolder = home.knowledge.appendingPathComponent("Recherchen", isDirectory: true)
        try? FileManager.default.createDirectory(at: reportFolder, withIntermediateDirectories: true)
        let reportFile = reportFolder.appendingPathComponent("\(runName).md")
        try? "# \(title)\n\n\(report)\n".write(to: reportFile, atomically: true, encoding: .utf8)
        let reportPath = home.relative(reportFile)
        row.detail = reportPath

        var answer = "Bericht der Teamleitung (gespeichert unter \(reportPath), Rohnotizen der Helfer unter \(runRelative)/):\n\n\(report)"
        if !failed.isEmpty {
            answer += "\n\nNicht geklappt: " + failed.map { members[$0].name }.joined(separator: ", ") + "."
        }
        if !unknownSkills.isEmpty { answer += "\nDiese Skills gibt es nicht: \(unknownSkills.joined(separator: ", "))." }
        return answer
    }

    /// Runs one helper (or the lead, `index == nil`) in memory and returns its answer and what it cost.
    private func runMember(_ member: TeamRun.Member, index: Int?, prompt: String, message: String, folder: String,
                           colorHex: String, owner: UUID) async -> (String, Double) {
        func mark(_ state: TeamRun.Member.State) {
            if let index { teams[owner]?.members[index].state = state } else { teams[owner]?.lead.state = state }
        }
        let context = scratch
        let helper = Agent(name: member.name, role: index == nil ? "Teamleitung" : "Helfer im Team", systemPrompt: prompt,
                           colorHex: colorHex, modelID: member.modelID, monthlyBudgetUSD: 0)
        helper.id = member.id
        helper.webSearch = true
        helper.allowWrites = true
        helper.skillIDs = member.skills
        helper.workspaceFolder = folder
        context.insert(helper)
        let chat = Chat(title: "Auftrag")
        context.insert(chat)
        chat.agent = helper
        let task = Message(role: .user, text: message)
        context.insert(task)
        task.chat = chat
        Self.helperIDs.insert(helper.id)
        defer {
            Self.helperIDs.remove(helper.id)
            step[helper.id] = nil
            activity[helper.id] = nil
            errors[helper.id] = nil
            context.delete(helper)
            try? context.save()
        }

        if Task.isCancelled { mark(.failed("abgebrochen")); return ("\(member.name): abgebrochen.", 0) }
        let route: Route
        switch prepare(agent: helper, text: message, context: context) {
        case .success(let value): route = value
        case .failure(let error):
            mark(.failed(error.message))
            return ("\(member.name): \(error.message)", 0)
        }
        mark(.working)
        set(.thinking, for: helper.id)
        let (outcome, _) = await run(agent: helper, chat: chat, context: context, route: route, owner: owner)
        let cost = chat.messages.reduce(0) { $0 + $1.costUSD }
        if outcome.cancelled {
            mark(.failed("abgebrochen"))
            return ("\(member.name): abgebrochen.", cost)
        }
        if let failure = outcome.failure, outcome.text.isEmpty {
            let text = (failure as? ClaudeAPIError)?.message ?? failure.localizedDescription
            mark(.failed(text))
            return ("\(member.name): \(text)", cost)
        }
        mark(.done)
        return (outcome.text.isEmpty ? "\(member.name) hat nichts gefunden." : outcome.text, cost)
    }

    /// A name usable as a file or folder name.
    static func fileSafe(_ name: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_.äöüÄÖÜß"))
        let cleaned = String(name.unicodeScalars.map { allowed.contains($0) ? Character($0) : "-" }).trimmingCharacters(in: .whitespaces)
        return cleaned.isEmpty ? "Team" : String(cleaned.prefix(60))
    }
}

// MARK: - Arbeitskette

/// `start_chain`: work that builds on itself (research → concept → script → picture plan …): steps run one after
/// another, each with the goal and every earlier step's result. The user sees the plan first, like with a team.
enum ChainTools {
    static let name = "start_chain"
    static let minSteps = 2
    static let maxSteps = 8
    /// An earlier step's result is cut to this many characters in a later step's task (the full text is in its file).
    static let carryLimit = 24_000

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: """
                 Startet eine Arbeitskette: 2–\(maxSteps) Schritte arbeiten nacheinander, jeder baut auf den Ergebnissen aller vorigen auf \
                 (z. B. „Format-Recherche“ → „Themenrecherche“ → „Story & Skript“ → „Bild- und Szenenplan“). Nimm das für Arbeit, die aufeinander aufbaut; \
                 für unabhängige Teile, die gleichzeitig laufen können, nimm start_team. Jeder Schritt ist ein eigener Helfer mit Websuche, \
                 der dieses Gespräch nicht sieht – sein Auftrag muss für sich vollständig sein. Helfer können keine Befehle ausführen, \
                 nichts rendern und keine Sprecher aufnehmen: das machst du danach selbst mit den Ergebnissen. Der Nutzer sieht vorher den Plan.
                 """,
                 properties: [
                    "title": ["type": "string", "description": "Kurzer Titel, z. B. „Doku: Die Geschichte des Kaffees“ (wird zum Ordnernamen)"],
                    "goal": ["type": "string", "description": "Was am Ende herauskommen soll, mit Zielgruppe, Länge, Ton und Form"],
                    "steps": ["type": "array", "description": "Die Schritte in Reihenfolge, 2 bis \(maxSteps)",
                              "items": ["type": "object",
                                        "properties": [
                                            "name": ["type": "string", "description": "Kurzer Name der Rolle, z. B. „Story-Autor“"],
                                            "task": ["type": "string", "description": "Vollständiger Auftrag: was dieser Schritt mit den vorigen Ergebnissen macht und was genau er abliefert (z. B. das ganze Sprecherskript, nicht nur eine Beschreibung)"],
                                            "level": ["type": "string", "enum": ModelPick.Level.allCases.map(\.rawValue),
                                                      "description": "„leicht“ für Sammeln, „normal“ für Recherche (Standard), „stark“ für Story, Struktur und schwierige Analyse"],
                                            "skills": ["type": "array", "items": ["type": "string"], "description": "Passende Skills aus list_skills, sonst leer"],
                                        ],
                                        "required": ["name", "task", "level", "skills"],
                                        "additionalProperties": false]],
                 ],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        let count = (args["steps"] as? [Any])?.count ?? 0
        return ("arrow.triangle.branch", String(localized: "Startet eine Arbeitskette: \(args["title"] as? String ?? "?") (\(count) Schritte)"))
    }

    static func promptHint(viaClaudeCode: Bool) -> String {
        let prefix = viaClaudeCode ? "mcp__piko__" : ""
        return """
        Arbeitsketten: Baut eine große Aufgabe Schritt für Schritt auf sich auf (erst Format klären, dann Thema recherchieren, dann Story schreiben, \
        dann Bilder planen …), nimm \(prefix)\(name): jeder Schritt bekommt die Ergebnisse der vorigen. Gleichzeitig lösbare Teile gehören in \(prefix)start_team. \
        Plane die Schritte so, dass jeder ein klares, vollständiges Ergebnis abliefert, das der nächste direkt nutzen kann. \
        Danach führst du die Ergebnisse selbst weiter (z. B. rendern oder Sprecher aufnehmen) und sagst dem Nutzer, wo alles liegt.
        """
    }

    static func stepPrompt(chain: String, goal: String, index: Int, names: [String]) -> String {
        let before = names.prefix(index).joined(separator: ", ")
        let after = names.dropFirst(index + 1).joined(separator: ", ")
        return """
        Du bist „\(names[index])“, Schritt \(index + 1) von \(names.count) in der Arbeitskette „\(chain)“. Gesamtziel: \(goal)
        \(before.isEmpty ? "Du bist der erste Schritt." : "Vor dir haben gearbeitet: \(before). Ihre Ergebnisse stehen in deinem Auftrag.")
        \(after.isEmpty ? "Du bist der letzte Schritt: dein Ergebnis ist das Endergebnis der Kette." : "Nach dir kommen: \(after). Sie arbeiten nur mit dem, was du ablieferst.")
        So arbeitest du:
        - Bau auf den vorigen Ergebnissen auf. Weichst du ab, sag kurz, warum.
        - Recherchiere im Web, wo dein Auftrag Fakten braucht; notiere Quellen. Erfinde nichts, kennzeichne Vermutungen.
        - Liefere dein Ergebnis vollständig und direkt verwendbar ab (z. B. das ganze Skript, die ganze Szenenliste), so lang wie nötig.
        - Längere Zwischennotizen darfst du mit write_file in deinem Ordner ablegen.
        Antworte am Ende nur mit deinem Ergebnis als Markdown auf Deutsch, ohne Einleitung. Ganz unten: „## Offen“ mit dem, was du nicht klären konntest.
        """
    }
}

extension AgentRuntime {
    func runChain(_ call: ToolCall, row: Message, agent: Agent, context: ModelContext, owner: UUID) async throws -> String {
        guard let args = call.arguments else { throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON.")) }
        let title = (args["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let goal = (args["goal"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, !goal.isEmpty else { throw ToolError("Titel und Ziel werden gebraucht.") }
        let raw = (args["steps"] as? [[String: Any]] ?? []).compactMap { entry -> (String, String, ModelPick.Level, [String])? in
            let name = (entry["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let task = (entry["task"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, !task.isEmpty else { return nil }
            return (name, task, ModelPick.Level(rawValue: entry["level"] as? String ?? "") ?? .normal, entry["skills"] as? [String] ?? [])
        }
        guard raw.count >= ChainTools.minSteps else { throw ToolError("Eine Arbeitskette braucht mindestens \(ChainTools.minSteps) Schritte. Für einen Schritt arbeite selbst.") }
        guard raw.count <= ChainTools.maxSteps else { throw ToolError("Höchstens \(ChainTools.maxSteps) Schritte – fasse Schritte zusammen.") }
        guard Set(raw.map { $0.0.lowercased() }).count == raw.count else { throw ToolError("Jeder Schritt braucht einen eigenen Namen.") }
        if let reason = Budget.blockReason(for: agent, context: context) { throw ToolError(reason) }
        guard teams[owner] == nil else { throw ToolError("In diesem Chat arbeitet schon ein Team oder eine Kette. Warte, bis es fertig ist.") }

        var unknownSkills: [String] = []
        let steps = raw.map { name, task, level, skillNames in
            let (skills, missing) = SkillLibrary.shared.resolve(skillNames)
            unknownSkills += missing
            return TeamRun.Member(id: UUID(), name: name, task: task, modelID: ModelPick.model(for: level), skills: skills.map(\.id))
        }
        // A chain has no lead; the field stays empty and the cards leave it out.
        let none = TeamRun.Member(id: UUID(), name: "", task: "", modelID: steps[0].modelID, skills: [])
        var chain = TeamRun(title: title, goal: goal, colorHex: agent.colorHex, members: steps, lead: none, parallel: 1)
        chain.isChain = true
        teams[owner] = chain
        defer { teams[owner] = nil }

        switch await askPlan(actor: agent, owner: owner) {
        case .cancel:
            row.text += " – abgebrochen"
            row.icon = "xmark.circle"
            return "Der Nutzer hat die Arbeitskette abgebrochen. Frag kurz nach, ob du es anders angehen sollst."
        case .adjust:
            row.text += " – Plan wird angepasst"
            row.icon = "pencil"
            return "Der Nutzer möchte den Plan anpassen. Frag ihn knapp, was er ändern will, und rufe \(ChainTools.name) danach mit dem geänderten Plan neu auf. Starte jetzt nichts."
        case .start:
            break
        }
        try Task.checkCancellation()

        // Files: ~/Piko/<Agent>/Kette/<date> <title>/<NN step>.md plus Ergebnis.md with everything in order.
        let home = agent.workspace
        let runName = "\(Date.now.formatted(.iso8601.year().month().day())) \(Self.fileSafe(title))"
        let runRelative = "Kette/\(runName)"
        let runFolder = home.root.appendingPathComponent(runRelative, isDirectory: true)
        try? FileManager.default.createDirectory(at: runFolder, withIntermediateDirectories: true)
        let runWorkspaceFolder = home.root.lastPathComponent + "/" + runRelative

        teams[owner]?.phase = .working
        let names = steps.map(\.name)
        var results: [String] = []
        var files: [URL] = []
        var stopped: String?
        for (index, step) in steps.enumerated() {
            try Task.checkCancellation()
            let earlier = zip(steps.prefix(index), results).enumerated().map { number, pair in
                let (done, text) = pair
                let capped = text.count > ChainTools.carryLimit ? String(text.prefix(ChainTools.carryLimit)) + "\n[… gekürzt]" : text
                return "# Schritt \(number + 1): \(done.name)\n\n\(capped)"
            }.joined(separator: "\n\n---\n\n")
            let message = "Dein Auftrag: \(step.task)" + (earlier.isEmpty ? "" : "\n\nErgebnisse der vorigen Schritte:\n\n\(earlier)")
            let fileName = String(format: "%02d ", index + 1) + Self.fileSafe(step.name)
            let (text, cost) = await runMember(step, index: index,
                                               prompt: ChainTools.stepPrompt(chain: title, goal: goal, index: index, names: names),
                                               message: message, folder: runWorkspaceFolder + "/" + fileName,
                                               colorHex: agent.colorHex, owner: owner)
            row.costUSD += cost
            if case .failed(let why) = teams[owner]?.members[index].state {
                stopped = "Schritt \(index + 1) „\(step.name)“ hat nicht geklappt (\(why))."
                break
            }
            let file = runFolder.appendingPathComponent(fileName + ".md")
            try? "# \(step.name)\n\n\(text)\n".write(to: file, atomically: true, encoding: .utf8)
            files.append(file)
            results.append(text)
        }
        try Task.checkCancellation()
        guard !results.isEmpty else {
            row.text += " – nicht geklappt"
            row.icon = "exclamationmark.triangle"
            throw ToolError(stopped ?? "Die Arbeitskette hat nichts geliefert.")
        }

        let all = zip(steps, results).enumerated().map { (number: Int, pair: (TeamRun.Member, String)) -> String in
            "## \(number + 1). \(pair.0.name)\n\n\(pair.1)"
        }.joined(separator: "\n\n---\n\n")
        let summaryFile = runFolder.appendingPathComponent("Ergebnis.md")
        try? "# \(title)\n\nZiel: \(goal)\n\n\(all)\n".write(to: summaryFile, atomically: true, encoding: .utf8)
        row.detail = home.relative(summaryFile)

        // The model needs the last result in full; earlier ones briefly (they are in their files).
        let last = results[results.count - 1]
        var briefs: [String] = []
        for (step, text) in zip(steps, results).dropLast() {
            let body: String = text.count > 3_000 ? String(text.prefix(3_000)) + "\n[… vollständig in der Datei]" : text
            briefs.append("### \(step.name)\n\(body)")
        }
        let earlierBrief = briefs.joined(separator: "\n\n")
        let earlierPart = earlierBrief.isEmpty ? "" : "Frühere Schritte (gekürzt):\n\n\(earlierBrief)\n\n"
        let lastCapped = last.count > 40_000 ? String(last.prefix(40_000)) + "\n[… vollständig in der Datei]" : last
        var answer = """
        Arbeitskette fertig. Alles zusammen: \(home.relative(summaryFile)) (absolut: \(summaryFile.path)).
        Einzelne Schritte: \(files.map { home.relative($0) }.joined(separator: ", ")).

        \(earlierPart)Ergebnis des letzten Schritts „\(steps[results.count - 1].name)“:

        \(lastCapped)
        """
        if let stopped {
            answer += "\n\nAbgebrochen: \(stopped) Die folgenden Schritte liefen nicht: " + steps.dropFirst(results.count + 1).map(\.name).joined(separator: ", ") + ". Erledige sie selbst oder starte die Kette ab dort neu."
        }
        if !unknownSkills.isEmpty { answer += "\nDiese Skills gibt es nicht: \(unknownSkills.joined(separator: ", "))." }
        return answer
    }
}
