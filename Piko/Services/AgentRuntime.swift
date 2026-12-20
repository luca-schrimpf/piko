import Foundation
import Observation
import SwiftData

/// Live, non-persisted state of agents: what each orb is doing, running requests, open approvals and errors.
/// Lives app-wide, so an answer keeps running when you switch to another agent.
@MainActor
@Observable
final class AgentRuntime {
    var activity: [UUID: OrbMood] = [:]
    /// Last problem per agent, shown above the composer until the next attempt.
    var errors: [UUID: RuntimeError] = [:]
    /// A tool call waiting for the user's OK, keyed by the agent whose chat started the run.
    var approvals: [UUID: Approval] = [:]
    /// Further approvals for the same owner (helpers working in parallel), shown one after another.
    private var queuedApprovals: [UUID: [Approval]] = [:]
    /// Tasks flying between agents right now (drawn as a small orb in the agent list).
    private(set) var handoffs: [Handoff] = []
    private var tasks: [UUID: Task<Void, Never>] = [:]
    /// Agents currently working on a task from Piko → the agent that asked.
    private var delegatedBy: [UUID: UUID] = [:]
    /// Coding agents the user let steer Chrome for their current task.
    private var browserGranted: Set<UUID> = []
    /// Providers whose credit ran out in this session; ✨ Auto then uses the other one.
    private var exhausted: Set<Provider> = []
    /// Teams at work (start_team), keyed by the agent whose chat started the run.
    var teams: [UUID: TeamRun] = [:]
    /// A team plan waiting for the user's go, keyed like `approvals`.
    var plans: [UUID: PlanApproval] = [:]
    /// In-memory store for team helpers (see `scratch`).
    @ObservationIgnored var scratchContext: ModelContext?

    static let maxToolRounds = 12
    static let webSearchPriceUSD = 0.01
    static let delegationChatTitle = "Aufträge von Piko"

    struct RuntimeError: LocalizedError, Equatable {
        var message: String
        var needsKey = false
        var errorDescription: String? { message }
    }

    enum Decision { case allow, always, deny }

    /// A task travelling from one agent to another (`returning`: the answer flying back).
    struct Handoff: Identifiable {
        let id = UUID()
        let from: UUID
        let to: UUID
        let colorHex: String
        let face: OrbFace
        let returning: Bool
        let start = Date.now
        static let duration = 0.9
    }

    private func fly(from: Agent, to: Agent, returning: Bool) {
        let handoff = Handoff(from: from.id, to: to.id, colorHex: from.colorHex, face: from.face, returning: returning)
        handoffs.append(handoff)
        Task {
            try? await Task.sleep(for: .seconds(Handoff.duration + 0.5))
            handoffs.removeAll { $0.id == handoff.id }
        }
    }

    struct Approval: Identifiable {
        let id = UUID()
        /// The agent that wants to act (Piko or one of its helpers).
        let actor: Agent
        let title: String
        let detail: String
        let preview: String?
        /// Whether "Immer erlauben" makes sense (file changes only).
        let canAlwaysAllow: Bool
        fileprivate let resume: (Decision) -> Void
    }

    /// What one run of the agent loop produced.
    struct Outcome {
        var text = ""
        var failure: Error?
        var lastStop: String?
        var wroteSomething = false
        var cancelled = false
    }

    struct Route {
        let provider: Provider
        let apiKey: String
        let modelID: String
        let auto: Bool
        /// A coding agent on an OpenAI model: runs through the Codex CLI (its own login), not the OpenAI API.
        var codex = false
    }

    func set(_ mood: OrbMood?, for agentID: UUID) {
        activity[agentID] = mood
    }

    func isBusy(_ agentID: UUID) -> Bool { tasks[agentID] != nil || delegatedBy[agentID] != nil }

    /// When the agent started its current task (drives the timer in the chat).
    private(set) var startedAt: [UUID: Date] = [:]
    /// What the agent is doing right now, e.g. "Bearbeitet app/page.tsx".
    var step: [UUID: String] = [:]
    /// A video-studio generation the agent is working on (drives the progress bar above its chat).
    private(set) var videoJobs: [UUID: VideoJob] = [:]

    /// Called right before the studio's order is answered.
    func beginVideoJob(_ agentID: UUID, model: VideoStudio.Model) {
        videoJobs[agentID] = VideoJob(modelName: model.name, typicalSeconds: model.typicalSeconds, started: .now)
    }

    /// The order could not start (e.g. no sign-in): no bar left hanging.
    func cancelVideoJob(_ agentID: UUID) { videoJobs[agentID] = nil }

    /// Moves the job on when a tool call shows the next step (never backwards).
    private func noteVideoStep(_ agentID: UUID, tool: String) {
        guard var job = videoJobs[agentID], let stage = VideoJob.stage(forTool: tool), stage >= job.stage else { return }
        if stage == .generating, job.generationStarted == nil { job.generationStarted = .now }
        job.stage = stage
        videoJobs[agentID] = job
    }

    /// The helper currently working on a task this agent handed over (Piko → coding agent).
    func helper(of ownerID: UUID) -> UUID? {
        helpers(of: ownerID).first
    }

    /// All helpers working for this agent at once (ask_agents), in a stable order.
    func helpers(of ownerID: UUID) -> [UUID] {
        delegatedBy.filter { $0.value == ownerID }.map(\.key).sorted { (startedAt[$0] ?? .distantPast, $0.uuidString) < (startedAt[$1] ?? .distantPast, $1.uuidString) }
    }

    func stop(_ agentID: UUID) {
        let owner = delegatedBy[agentID] ?? agentID
        for queued in queuedApprovals.removeValue(forKey: owner) ?? [] { queued.resume(.deny) }
        decide(owner, .deny)
        decidePlan(owner, .cancel)
        tasks[owner]?.cancel()
    }

    func decide(_ ownerID: UUID, _ decision: Decision) {
        guard let approval = approvals.removeValue(forKey: ownerID) else { return }
        // The next helper's request (if any) takes the card's place.
        if var queue = queuedApprovals[ownerID], !queue.isEmpty {
            approvals[ownerID] = queue.removeFirst()
            queuedApprovals[ownerID] = queue.isEmpty ? nil : queue
        }
        approval.resume(decision)
    }

    func clearError(_ agentID: UUID) { errors[agentID] = nil }

    /// Answers the latest user message of `chat`: streams text, runs tools (asking where needed) and loops until done.
    @discardableResult
    func respond(agent: Agent, chat: Chat, context: ModelContext) -> Task<Void, Never>? {
        let agentID = agent.id
        guard !isBusy(agentID) else { return nil }
        errors[agentID] = nil

        let turns = Self.turns(for: chat)
        guard let last = turns.last, last.role == "user" else { return nil }
        let route: Route
        switch prepare(agent: agent, text: last.text, context: context) {
        case .success(let value): route = value
        case .failure(let error):
            fail(agentID, error)
            return nil
        }
        set(.thinking, for: agentID)

        startedAt[agentID] = .now
        step[agentID] = nil
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                self.startedAt[agentID] = nil
                self.step[agentID] = nil
                self.videoJobs[agentID] = nil
            }
            let (outcome, used) = await self.run(agent: agent, chat: chat, context: context, route: route, owner: agentID)
            self.finish(agent: agent, outcome: outcome, provider: used.provider)
            self.tasks[agentID] = nil
        }
        tasks[agentID] = task
        return task
    }

    /// Picks provider, key and model (✨ Auto routes on the message) and checks the budget.
    func prepare(agent: Agent, text: String, context: ModelContext) -> Result<Route, RuntimeError> {
        var modelID = ModelCatalog.resolve(agent.modelID)
        var provider = ModelCatalog.provider(for: modelID)
        let auto = agent.modelID == ModelCatalog.autoID
        if agent.isCoder {
            // Coding agents work through Claude Code; ✨ Auto means the strongest everyday model.
            if auto {
                modelID = "abo:claude-opus-5-5"
                provider = .claudeCode
            } else if provider == .anthropic {
                // A Claude API model: Claude Code still does the work, billed to the API key instead of the subscription.
                guard let key = KeychainStore.apiKey(for: .anthropic), !key.isEmpty else {
                    return .failure(RuntimeError(message: String(localized: "Hinterlege zuerst deinen Anthropic-API-Key in den Einstellungen."), needsKey: true))
                }
                guard ClaudeCodeClient.isInstalled else {
                    return .failure(RuntimeError(message: String(localized: "Coding-Agenten brauchen Claude Code auf diesem Mac. Mehr dazu in Einstellungen → Claude-Abo."), needsKey: true))
                }
                if let reason = Budget.blockReason(for: agent, context: context) {
                    return .failure(RuntimeError(message: reason))
                }
                return .success(Route(provider: .claudeCode, apiKey: key, modelID: modelID, auto: false))
            } else if provider == .openai {
                // An OpenAI model: the Codex CLI does the work with its own login.
                guard CodexClient.isInstalled else {
                    return .failure(RuntimeError(message: String(localized: "Für OpenAI-Modelle braucht ein Coding-Agent Codex auf diesem Mac. Mehr dazu in Einstellungen → Codex."), needsKey: true))
                }
                guard CodexClient.loginStatus.loggedIn else {
                    return .failure(RuntimeError(message: String(localized: "Codex ist nicht angemeldet. Führe im Terminal „codex login“ aus."), needsKey: true))
                }
                guard FileManager.default.fileExists(atPath: agent.projectPath) else {
                    return .failure(RuntimeError(message: String(localized: "Den Projektordner \(agent.projectDisplayPath) gibt es nicht mehr. Wähle ihn im Agent-Editor neu.")))
                }
                if let reason = Budget.blockReason(for: agent, context: context) {
                    return .failure(RuntimeError(message: reason))
                }
                return .success(Route(provider: .openai, apiKey: "", modelID: modelID, auto: false, codex: true))
            } else if provider != .claudeCode {
                return .failure(RuntimeError(message: String(localized: "\(agent.name) arbeitet als Coding-Agent. Wähle im Agent-Editor ein Claude- oder OpenAI-Modell.")))
            }
            guard FileManager.default.fileExists(atPath: agent.projectPath) else {
                return .failure(RuntimeError(message: String(localized: "Den Projektordner \(agent.projectDisplayPath) gibt es nicht mehr. Wähle ihn im Agent-Editor neu.")))
            }
        } else if auto {
            // Prefer the default model's provider; use another one if that has no key or its credit ran out.
            let usable = { (p: Provider) in
                guard !self.exhausted.contains(p) else { return false }
                return p.usesAPIKey ? KeychainStore.exists(account: p.rawValue) : ClaudeCodeClient.isInstalled
            }
            var preferred = provider
            if !usable(preferred), let other = Provider.allCases.first(where: usable) {
                preferred = other
            }
            modelID = ModelCatalog.route(text, preferred: preferred, needsTools: agent.isMain).id
            provider = preferred
        }
        var apiKey = ""
        if provider.usesAPIKey {
            guard let key = KeychainStore.apiKey(for: provider), !key.isEmpty else {
                return .failure(RuntimeError(message: String(localized: "Hinterlege zuerst deinen \(provider.companyName)-API-Key in den Einstellungen."), needsKey: true))
            }
            apiKey = key
        } else if !ClaudeCodeClient.isInstalled {
            return .failure(RuntimeError(message: String(localized: "Für „Claude (Abo)“ muss Claude Code auf diesem Mac installiert sein. Mehr dazu in Einstellungen → Claude-Abo."), needsKey: true))
        }
        if let reason = Budget.blockReason(for: agent, context: context) {
            return .failure(RuntimeError(message: reason))
        }
        return .success(Route(provider: provider, apiKey: apiKey, modelID: modelID, auto: auto && !agent.isCoder))
    }

    /// Runs the loop; with ✨ Auto, an empty credit balance switches once to the other provider.
    func run(agent: Agent, chat: Chat, context: ModelContext, route: Route, owner: UUID) async -> (Outcome, Route) {
        var route = route
        var outcome = await loop(agent: agent, chat: chat, context: context, route: route, turns: Self.turns(for: chat), owner: owner)
        if agent.isCoder, !chat.claudeSessionID.isEmpty, !outcome.wroteSomething, !outcome.cancelled,
           let failure = outcome.failure as? ClaudeAPIError,
           route.codex ? CodexClient.isMissingThread(failure.message) : failure.message.localizedCaseInsensitiveContains("conversation found") {
            // Claude Code no longer has the session (deleted or another Mac): start a new one with the chat as text.
            chat.claudeSessionID = ""
            outcome = await loop(agent: agent, chat: chat, context: context, route: route, turns: Self.turns(for: chat), owner: owner)
        }
        if route.auto, !outcome.wroteSomething, let failure = outcome.failure as? ClaudeAPIError,
           failure.message.contains("Guthaben ist aufgebraucht") {
            exhausted.insert(route.provider)
            if case .success(let other) = prepare(agent: agent, text: Self.turns(for: chat).last?.text ?? "", context: context), other.provider != route.provider {
                route = other
                set(.thinking, for: agent.id)
                outcome = await loop(agent: agent, chat: chat, context: context, route: route, turns: Self.turns(for: chat), owner: owner)
            }
        }
        Budget.checkWarnings(for: agent, context: context)
        return (outcome, route)
    }

    private func finish(agent: Agent, outcome: Outcome, provider: Provider) {
        let agentID = agent.id
        if let failure = outcome.failure, !outcome.cancelled {
            let message = (failure as? ClaudeAPIError)?.message ?? failure.localizedDescription
            fail(agentID, RuntimeError(message: message, needsKey: (failure as? ClaudeAPIError)?.status == 401))
        } else if outcome.lastStop == "refusal", !outcome.wroteSomething {
            fail(agentID, RuntimeError(message: String(localized: "\(provider.displayName) hat diese Anfrage aus Sicherheitsgründen abgelehnt. Formuliere sie anders oder wähle ein anderes Modell.")))
        } else if outcome.lastStop == "tool_use", !outcome.cancelled {
            fail(agentID, RuntimeError(message: String(localized: "\(agent.name) hat nach \(Self.maxToolRounds) Werkzeug-Runden aufgehört. Schreib „weiter“, wenn er fortfahren soll.")))
        } else if outcome.cancelled {
            set(nil, for: agentID)
        } else {
            set(.happy, for: agentID)
            Task {
                try? await Task.sleep(for: .milliseconds(1300))
                if activity[agentID] == .happy { set(nil, for: agentID) }
            }
        }
    }

    // MARK: Agent loop

    private func loop(agent: Agent, chat: Chat, context: ModelContext, route: Route, turns: [ClaudeTurn], owner: UUID) async -> Outcome {
        let agentID = agent.id
        let provider = route.provider
        let modelID = route.modelID
        let codex = route.codex
        let system = Self.systemPrompt(for: agent, context: context, viaClaudeCode: provider == .claudeCode || codex, viaCodex: codex)
        let effort = agent.effort
        let webSearch = agent.webSearch
        // Claude Code or Codex: a CLI with its own tools, Piko's tools through ToolBridge.
        let viaCLI = provider == .claudeCode || codex
        let coder = agent.isCoder && viaCLI
        let skills = agent.skills
        // Outside connections (Higgsfield …) only reach Claude Code; other providers don't get them.
        let connections = provider == .claudeCode ? agent.activeConnections : []
        // Codex can't hand its prompts to Piko (see CodexClient): no permission tool.
        var coderTools: [ToolSpec] = codex ? [] : [CodingTools.permissionSpec]
        if agent.macAssistant { coderTools += MacTools.specs }
        if !skills.isEmpty { coderTools += SkillTools.specs }
        // A coding agent can lead too: teams, chains, voiceovers (e.g. a video studio that renders in its project).
        coderTools += GalleryTools.specs + TeamTools.specs + ChainTools.specs + VoiceoverTools.specs + Orchestrator.specs(for: agent)
        let connectionTools: [ToolSpec] = connections.isEmpty ? [] : MediaTools.specs + CardTools.specs
        let tools: [ToolSpec] = (coder ? coderTools : Self.tools(for: agent)) + connectionTools
        let codexThread = CodexClient.thread(fromSession: chat.claudeSessionID)
        let claudeSession = chat.claudeSessionID.isEmpty || codexThread != nil ? nil : chat.claudeSessionID
        let coding = coder && !codex ? ClaudeCodeClient.CodingSession(
            project: agent.projectURL!, resume: claudeSession,
            newSessionID: UUID().uuidString.lowercased(), acceptEdits: agent.allowWrites,
            attachments: ImageAttachments.folder(for: agent), browser: agent.browserTesting) : nil
        defer { browserGranted.remove(agentID) }
        var codexSession: CodexClient.CodingSession?
        if coder, codex, let project = agent.projectURL {
            // Codex can't ask about single commands: one OK for the whole run, its sandbox keeps it in the project.
            var canWrite = agent.allowWrites && agent.allowCommands
            if !canWrite {
                let decision = await askApproval(ApprovalRequest(
                    title: String(localized: "\(agent.name) möchte mit Codex im Projekt arbeiten"),
                    detail: String(localized: "Codex ändert Dateien und führt Befehle aus, ohne einzeln zu fragen – nur in \(agent.projectDisplayPath) und im Piko-Ordner des Agenten. Ohne Erlaubnis liest er nur."),
                    preview: nil, canAlwaysAllow: true), acting: agent, owner: owner)
                if decision == .always {
                    agent.allowWrites = true
                    agent.allowCommands = true
                }
                canWrite = decision != .deny
            }
            codexSession = CodexClient.CodingSession(project: project, resume: codexThread, canWrite: canWrite,
                                                     writableDirs: [agent.workspace.root])
        }
        /// Claude Code's own tool calls → their rows, to add the result when it comes.
        var externalRows: [String: Message] = [:]
        // Assistants need the time of day ("in einer Stunde"); only the newest message carries it, so the cache stays warm.
        var turns = turns
        if agent.macAssistant, let last = turns.last, last.role == "user" {
            let now = Date.now.formatted(date: .complete, time: .shortened)
            turns[turns.count - 1] = ClaudeTurn(role: "user", text: last.text + "\n\n[Jetzt: \(now), Zeitzone \(TimeZone.current.identifier)]",
                                                images: last.images)
        }
        var transcript = provider == .anthropic ? AnthropicClient.messages(from: turns) : OpenAIClient.input(from: turns)
        var container: String?
        var outcome = Outcome()

        let maxRounds = Self.helperIDs.contains(agentID) ? TeamTools.helperRounds : Self.maxToolRounds
        rounds: for _ in 0..<maxRounds {
            var segment: Message?
            var pending = ""
            var lastFlush = Date.distantPast
            var servedBy = modelID
            var input = 0, cacheWrite = 0, cacheRead = 0
            var end: TurnEnd?

            func flush() {
                guard !pending.isEmpty else { return }
                if segment == nil {
                    let message = Message(role: .assistant, text: "", modelID: servedBy)
                    message.autoRouted = route.auto
                    context.insert(message)
                    message.chat = chat
                    segment = message
                    set(.writing, for: agentID)
                }
                segment?.text += pending
                outcome.text += pending
                pending = ""
                lastFlush = .now
            }

            // Claude Code reaches Piko's own tools through a local MCP session for this turn.
            var bridge: (config: String, token: String)?
            if viaCLI {
                bridge = try? await ToolBridge.shared.open(tools: tools) { [weak self] call in
                    guard let self else { return ("Piko ist nicht bereit.", true) }
                    if call.name == CodingTools.permissionToolName {
                        return await self.answerPermission(call, agent: agent, owner: owner)
                    }
                    let row = self.toolRow(for: call, chat: chat, context: context)
                    self.step[agentID] = row.text
                    self.noteVideoStep(agentID, tool: call.name)
                    let result = await self.execute(call, row: row, agent: agent, context: context, owner: owner)
                    try? context.save()
                    return result
                }
            }
            defer { if let bridge { ToolBridge.shared.close(bridge.token) } }
            // Own folder and the folder's shared space exist before the model looks into them.
            try? agent.workspace.prepare()
            do {
                let events = switch provider {
                case .anthropic:
                    AnthropicClient.stream(apiKey: route.apiKey, model: modelID, system: system, messages: transcript, effort: effort,
                                           tools: tools, webSearch: webSearch, container: container)
                case .openai:
                    if let codexSession {
                        CodexClient.stream(model: modelID, system: system, turns: turns, agentName: agent.name, effort: effort,
                                           coding: codexSession, webSearch: webSearch,
                                           bridgeURL: CodexClient.bridgeURL(fromConfig: bridge?.config))
                    } else {
                        OpenAIClient.stream(apiKey: route.apiKey, model: modelID, system: system, input: transcript, effort: effort,
                                            tools: tools, webSearch: webSearch)
                    }
                case .claudeCode:
                    ClaudeCodeClient.stream(model: modelID, system: system, turns: turns, agentName: agent.name, effort: effort,
                                            workspace: agent.workspace.root, webSearch: webSearch, mcpConfig: bridge?.config,
                                            coding: coding, extraDirs: agent.workspace.sharedRoots,
                                            readDirs: skills.map(\.folder), connections: connections,
                                            apiKey: route.apiKey.isEmpty ? nil : route.apiKey)
                }
                for try await event in events {
                    switch event {
                    case let .started(model, inTokens, writeTokens, readTokens):
                        if let model { servedBy = model }
                        input = inTokens; cacheWrite = writeTokens; cacheRead = readTokens
                    case .thinking:
                        if segment == nil { set(.thinking, for: agentID) }
                    case .toolActivity:
                        flush()
                        // Claude Code's tool rows land between texts: start a new answer bubble after them.
                        if viaCLI { segment = nil }
                        set(.tool, for: agentID)
                    case .text(let text):
                        pending += text
                        // Batch small deltas so SwiftData and the view update ~25× per second, not per token.
                        if segment == nil || Date.now.timeIntervalSince(lastFlush) > 0.04 { flush() }
                    case .finished(let result):
                        end = result
                    case .session(let id):
                        if coder { chat.claudeSessionID = id }
                    case let .connectionStatus(name, status, tools):
                        ConnectionLibrary.shared.record(name: name, status: status, tools: tools)
                    case let .connectionProblem(name, status):
                        let label = connections.first { $0.name == name }?.label ?? name
                        errors[agentID] = RuntimeError(message: status == "needs-auth"
                            ? String(localized: "\(label) ist nicht angemeldet. Links unter „Verbindungen“ auf „Anmelden“ klicken.")
                            : String(localized: "\(label) ist gerade nicht erreichbar."))
                    case let .externalTool(id, name, inputJSON):
                        flush()
                        segment = nil
                        let input = (try? JSONSerialization.jsonObject(with: Data(inputJSON.utf8))) as? [String: Any] ?? [:]
                        ConnectionLibrary.shared.noteUse(tool: name)
                        let summary = MCPConnection.summary(tool: name, input: input, connections: connections)
                            ?? CodingTools.summary(tool: name, input: input, project: agent.projectURL)
                        let row = Message(role: .tool, text: summary.text)
                        row.icon = summary.icon
                        row.detail = summary.detail
                        context.insert(row)
                        row.chat = chat
                        externalRows[id] = row
                        step[agentID] = row.text
                        noteVideoStep(agentID, tool: name)
                        set(.tool, for: agentID)
                    case let .toolResult(id, output, isError):
                        guard let row = externalRows[id] else { break }
                        let text = output.trimmingCharacters(in: .whitespacesAndNewlines)
                        if isError, text.contains("abgelehnt") {
                            row.text += String(localized: " – abgelehnt")
                            row.icon = "xmark.circle"
                        } else if isError {
                            row.icon = "exclamationmark.triangle"
                            row.detail += (row.detail.isEmpty ? "" : "\n\n") + String(text.prefix(3_000))
                        } else if (row.icon == "terminal" || row.icon == "network" || row.icon == "exclamationmark.bubble"
                                   || row.icon == "curlybraces"), !text.isEmpty {
                            row.detail += "\n\n" + (text.count > 3_000 ? "…" + String(text.suffix(3_000)) : text)
                        }
                    }
                }
            } catch {
                outcome.failure = error
            }
            flush()
            if segment != nil {
                outcome.wroteSomething = true
                outcome.text += "\n\n"
            }

            let cancelled = Task.isCancelled
            let output = end?.outputTokens ?? (cancelled ? (segment?.text.count ?? 0) / 4 : 0)
            if let finalInput = end?.inputTokens { input = finalInput }
            // Claude (Abo) reports the plain model id; it is still paid by the subscription, not per token.
            // Codex with a ChatGPT login: paid by the plan, nothing per token.
            let pricing = codex ? (CodexClient.loginStatus.usesChatGPT ? nil : ModelCatalog.model(for: modelID))
                : provider == .claudeCode ? ModelCatalog.model(for: modelID) : (ModelCatalog.model(for: servedBy) ?? ModelCatalog.model(for: modelID))
            let cost = (pricing?.cost(inputTokens: input, outputTokens: output, cacheWriteTokens: cacheWrite, cacheReadTokens: cacheRead) ?? 0)
                + Double(end?.webSearches ?? 0) * Self.webSearchPriceUSD
            var costHolder = segment
            if let segment {
                if end?.stopReason == "max_tokens" { segment.text += "\n\n– Antwort wurde wegen der Längengrenze abgeschnitten. –" }
                if cancelled { segment.text += " …" }
                segment.modelID = servedBy
                segment.inputTokens = input + cacheWrite + cacheRead
                segment.outputTokens = output
                segment.contextTokens = input + cacheWrite + cacheRead + output
                segment.costUSD = cost
            }
            chat.updatedAt = .now

            if cancelled { outcome.cancelled = true }
            guard let end, outcome.failure == nil, !cancelled else { break rounds }
            outcome.lastStop = end.stopReason
            container = end.container ?? container
            if provider == .anthropic {
                transcript.append(["role": "assistant", "content": end.assistantItems])
            } else {
                transcript.append(contentsOf: end.assistantItems)
            }
            if end.stopReason == "pause_turn" { continue rounds }
            guard end.stopReason == "tool_use", !end.toolCalls.isEmpty else { break rounds }

            var results: [[String: Any]] = []
            for call in end.toolCalls {
                if Task.isCancelled { outcome.cancelled = true; break rounds }
                let row = toolRow(for: call, chat: chat, context: context)
                step[agentID] = row.text
                if costHolder == nil {
                    // A round without text still costs tokens; book them on its first tool row.
                    row.costUSD = cost
                    row.modelID = servedBy
                    row.contextTokens = input + cacheWrite + cacheRead + output
                    costHolder = row
                }
                let (result, isError) = await execute(call, row: row, agent: agent, context: context, owner: owner)
                if provider == .anthropic {
                    results.append(["type": "tool_result", "tool_use_id": call.id, "content": result, "is_error": isError])
                } else {
                    results.append(["type": "function_call_output", "call_id": call.id, "output": isError ? "Fehler: \(result)" : result])
                }
            }
            if provider == .anthropic {
                transcript.append(["role": "user", "content": results])
            } else {
                transcript.append(contentsOf: results)
            }
            // A long tool loop can run past the limit: stop before paying for the next round.
            if let reason = Budget.blockReason(for: agent, context: context) {
                outcome.failure = RuntimeError(message: reason)
                break rounds
            }
            set(.thinking, for: agentID)
        }
        try? context.save()
        outcome.text = outcome.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return outcome
    }

    private func toolRow(for call: ToolCall, chat: Chat, context: ModelContext) -> Message {
        let summary = TeamTools.handles(call.name) ? TeamTools.summary(for: call)
            : ChainTools.handles(call.name) ? ChainTools.summary(for: call)
            : VoiceoverTools.handles(call.name) ? VoiceoverTools.summary(for: call)
            : Orchestrator.handles(call.name) ? Orchestrator.summary(for: call)
            : SkillTools.handles(call.name) ? SkillTools.summary(for: call)
            : GalleryTools.handles(call.name) ? GalleryTools.summary(for: call)
            : CardTools.handles(call.name) ? CardTools.summary(for: call)
            : MediaTools.handles(call.name) ? MediaTools.summary(for: call)
            : MacTools.handles(call.name) ? MacTools.summary(for: call)
            : VideoTools.handles(call.name) ? VideoTools.summary(for: call) : AgentTools.summary(for: call)
        let row = Message(role: .tool, text: summary.text)
        row.icon = summary.icon
        context.insert(row)
        row.chat = chat
        return row
    }

    /// Runs one tool call; changing tools first ask the user unless the agent may always write.
    private func execute(_ call: ToolCall, row: Message, agent: Agent, context: ModelContext, owner: UUID) async -> (String, Bool) {
        let agentID = agent.id
        set(.tool, for: agentID)

        if TeamTools.handles(call.name) {
            do {
                return (try await runTeam(call, row: row, agent: agent, context: context, owner: owner), false)
            } catch is CancellationError {
                row.text += String(localized: " – abgebrochen")
                return ("Abgebrochen.", true)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if ChainTools.handles(call.name) {
            do {
                return (try await runChain(call, row: row, agent: agent, context: context, owner: owner), false)
            } catch is CancellationError {
                row.text += String(localized: " – abgebrochen")
                return ("Abgebrochen.", true)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if VoiceoverTools.handles(call.name) {
            do {
                let plan = try await VoiceoverTools.plan(call, agent: agent)
                // Piko's own voices cost nothing: no approval card.
                if !agent.allowVoiceovers, plan.voice.engine != .local {
                    let card = VoiceoverTools.approval(for: plan, agentName: agent.name)
                    let decision = await askApproval(ApprovalRequest(title: card.title, detail: card.detail, preview: card.preview, canAlwaysAllow: true),
                                                     acting: agent, owner: owner)
                    switch decision {
                    case .deny:
                        row.text += " – abgelehnt"
                        row.icon = "xmark.circle"
                        return ("Der Nutzer hat die Aufnahme abgelehnt. Frag nach, was er anders möchte (z. B. andere Stimme oder kürzerer Text).", true)
                    case .always:
                        agent.allowVoiceovers = true
                    case .allow:
                        break
                    }
                    set(.tool, for: agentID)
                }
                let (report, cost, files) = try await VoiceoverTools.record(plan, agent: agent) { [weak self] text in
                    self?.step[agentID] = text
                }
                step[agentID] = nil
                row.costUSD += cost
                // Shown as voice messages under the tool row (see VoiceNoteList).
                row.imageURLs = files
                return (report, false)
            } catch is CancellationError {
                row.text += String(localized: " – abgebrochen")
                return ("Abgebrochen.", true)
            } catch {
                step[agentID] = nil
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if Orchestrator.handles(call.name) {
            do {
                return (try await orchestrate(call, row: row, agent: agent, context: context, owner: owner), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                return (error.localizedDescription, true)
            }
        }

        if SkillTools.handles(call.name) {
            do {
                return (try SkillTools.run(call, skills: agent.skills, canRunCommands: agent.isCoder), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if MediaTools.handles(call.name) {
            if call.name == MediaTools.uploadName, !agent.allowUploads {
                let card = MediaTools.approval(for: call, workspace: agent.workspace, project: agent.projectURL, agentName: agent.name)
                let decision = await askApproval(ApprovalRequest(title: card.title, detail: card.detail, preview: card.preview, canAlwaysAllow: true),
                                                 acting: agent, owner: owner)
                switch decision {
                case .deny:
                    row.text += " – abgelehnt"
                    row.icon = "xmark.circle"
                    return ("Der Nutzer hat das abgelehnt. Frag nach, was er stattdessen möchte.", true)
                case .always:
                    agent.allowUploads = true
                case .allow:
                    break
                }
                set(.tool, for: agentID)
            }
            do {
                return (call.name == MediaTools.uploadName
                        ? try await MediaTools.upload(call, workspace: agent.workspace, project: agent.projectURL)
                        : try await MediaTools.download(call, workspace: agent.workspace), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if GalleryTools.handles(call.name) {
            do {
                let shown = try GalleryTools.resolve(call, workspace: agent.workspace, project: agent.projectURL)
                row.imageURLs = shown.urls
                row.detail = shown.captions.joined(separator: "\n")
                return (String(localized: "Der Nutzer sieht jetzt \(shown.urls.count) Bild(er)/Video(s) als Galerie im Chat und kann sie anklicken. Nenne die Dateinamen nicht noch einmal einzeln."), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if CardTools.handles(call.name) {
            do {
                let cards = try CardTools.resolve(call)
                row.detail = cards.detail
                return (String(localized: "Der Nutzer sieht jetzt \(cards.items.count) Karte(n) mit Vorschau, Preis und Link im Chat. Zähl sie nicht noch einmal als Liste auf; schreib höchstens ein, zwei Sätze dazu, z. B. deine Empfehlung."), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if VideoTools.handles(call.name) {
            let title = row.text
            do {
                let onSubscription = ModelCatalog.provider(for: ModelCatalog.resolve(agent.modelID)) == .claudeCode
                let result = try await VideoTools.run(call, workspace: agent.workspace, preferSubscription: onSubscription) { [weak self] stage in
                    self?.step[agentID] = "\(title) – \(stage)"
                }
                // The separate analysis call is paid too: book it on this row so stats and the budget see it.
                row.costUSD += result.costUSD
                return (result.text, false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if MacTools.handles(call.name) {
            if MacTools.spec(named: call.name)?.needsApproval == true, !agent.allowMacControl {
                let card = MacTools.approval(for: call, agentName: agent.name)
                let decision = await askApproval(ApprovalRequest(title: card.title, detail: card.detail, preview: card.preview, canAlwaysAllow: true),
                                                 acting: agent, owner: owner)
                switch decision {
                case .deny:
                    row.text += " – abgelehnt"
                    row.icon = "xmark.circle"
                    return ("Der Nutzer hat das abgelehnt. Frag nach, was er stattdessen möchte.", true)
                case .always:
                    agent.allowMacControl = true
                case .allow:
                    break
                }
                set(.tool, for: agentID)
            }
            do {
                return (try await MacTools.run(call), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
                row.icon = "exclamationmark.triangle"
                return (error.localizedDescription, true)
            }
        }

        if AgentTools.spec(named: call.name)?.needsApproval == true, !agent.allowWrites {
            let decision = await askApproval(fileApproval(for: call, agent: agent), acting: agent, owner: owner)
            switch decision {
            case .deny:
                row.text += " – abgelehnt"
                row.icon = "xmark.circle"
                return ("Der Nutzer hat das abgelehnt. Frag nach, was er stattdessen möchte.", true)
            case .always:
                agent.allowWrites = true
            case .allow:
                break
            }
            set(.tool, for: agentID)
        }
        do {
            return (try AgentTools.run(call, in: agent.workspace), false)
        } catch {
            row.text += String(localized: " – nicht geklappt")
            row.icon = "exclamationmark.triangle"
            return (error.localizedDescription, true)
        }
    }

    // MARK: Coding agents

    /// Claude Code's permission prompt: reading is fine, file edits and commands ask unless "Immer erlauben" is on.
    private func answerPermission(_ call: ToolCall, agent: Agent, owner: UUID) async -> (String, Bool) {
        let args = call.arguments ?? [:]
        let tool = args["tool_name"] as? String ?? "?"
        let input = args["input"] as? [String: Any] ?? [:]
        let kind = CodingTools.kind(of: tool)
        if kind == .browser, !agent.browserTesting {
            return (CodingTools.permissionAnswer(allow: false, input: input), false)
        }
        let browserOK = kind == .browser && (agent.allowBrowser || browserGranted.contains(agent.id)
            || CodingTools.browserReadOnly.contains(String(tool.dropFirst(CodingTools.browserPrefix.count))))
        if CodingTools.readOnly.contains(tool) || browserOK || (kind == .file && agent.allowWrites) || (kind == .command && agent.allowCommands) {
            return (CodingTools.permissionAnswer(allow: true, input: input), false)
        }
        let card = CodingTools.approval(tool: tool, input: input, agentName: agent.name, project: agent.projectURL)
        let decision = await askApproval(ApprovalRequest(title: card.title, detail: card.detail, preview: card.preview,
                                                         canAlwaysAllow: kind != .other), acting: agent, owner: owner)
        if decision == .always {
            if kind == .file { agent.allowWrites = true }
            if kind == .command { agent.allowCommands = true }
            if kind == .browser { agent.allowBrowser = true }
        }
        if decision == .allow, kind == .browser { browserGranted.insert(agent.id) }
        return (CodingTools.permissionAnswer(allow: decision != .deny, input: input), false)
    }

    // MARK: Piko as conductor

    private func orchestrate(_ call: ToolCall, row: Message, agent: Agent, context: ModelContext, owner: UUID) async throws -> String {
        guard let args = call.arguments else { throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON.")) }
        guard Orchestrator.specs(for: agent).contains(where: { $0.name == call.name }) else {
            throw ToolError(String(localized: "Das darfst du nicht. Der Nutzer kann es im Agenten-Editor unter „Darf Agenten anlegen“ erlauben."))
        }
        let everyone = (try? context.fetch(FetchDescriptor<Agent>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []
        // Not the main agent, and not yourself: nobody briefs or asks themselves.
        let others = everyone.filter { !$0.isMain && $0.id != agent.id }

        switch call.name {
        case "list_agents":
            if others.isEmpty { return "Es gibt noch keine weiteren Agenten." }
            return others.map(Orchestrator.describe).joined(separator: "\n")

        case "ask_agent":
            let name = (args["agent"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            let task = (args["task"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !task.isEmpty else { throw ToolError(String(localized: "Leerer Auftrag.")) }
            guard let target = Self.find(name, in: others) else {
                let names = others.map(\.name).joined(separator: ", ")
                throw ToolError("Keinen Agenten „\(name)“ gefunden. Vorhanden: \(names.isEmpty ? "keine" : names).")
            }
            row.icon = "orb:\(target.colorHex)"
            return try await delegate(task, to: target, from: agent, context: context, owner: owner)

        case "ask_agents":
            let entries = (args["tasks"] as? [[String: Any]] ?? []).map {
                (name: ($0["agent"] as? String ?? "").trimmingCharacters(in: .whitespaces),
                 task: ($0["task"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
            }.filter { !$0.task.isEmpty }
            guard !entries.isEmpty else { throw ToolError(String(localized: "Keine Aufträge.")) }
            var jobs: [(target: Agent, task: String)] = []
            for entry in entries {
                guard let target = Self.find(entry.name, in: others) else {
                    let names = others.map(\.name).joined(separator: ", ")
                    throw ToolError("Keinen Agenten „\(entry.name)“ gefunden. Vorhanden: \(names.isEmpty ? "keine" : names).")
                }
                guard !jobs.contains(where: { $0.target.id == target.id }) else {
                    throw ToolError("\(target.name) steht zweimal in der Liste. Fasse seine Aufträge zu einem zusammen.")
                }
                jobs.append((target, entry.task))
            }
            if let first = jobs.first { row.icon = "orb:\(first.target.colorHex)" }
            // All helpers start at once; each answer (or its problem) comes back in the order asked.
            var answers = [String](repeating: "", count: jobs.count)
            await withTaskGroup(of: (Int, String).self) { group in
                for (index, job) in jobs.enumerated() {
                    group.addTask { @MainActor in
                        do {
                            return (index, try await self.delegate(job.task, to: job.target, from: agent, context: context, owner: owner))
                        } catch is CancellationError {
                            return (index, "\(job.target.name): abgebrochen.")
                        } catch {
                            return (index, "\(job.target.name): \(error.localizedDescription)")
                        }
                    }
                }
                for await (index, answer) in group { answers[index] = answer }
            }
            try Task.checkCancellation()
            return answers.joined(separator: "\n\n---\n\n")

        case "list_skills":
            let skills = SkillLibrary.shared.skills
            if skills.isEmpty { return "In Pikos Bibliothek sind noch keine Skills. Der Nutzer kann welche unter „Skills“ hinzufügen." }
            return skills.map { "- \($0.name): \($0.description)" }.joined(separator: "\n")

        case "find_folder":
            let query = args["name"] as? String ?? ""
            let hits = await Task.detached { CodingTools.findFolders(query) }.value
            return hits.isEmpty ? "Keinen Ordner mit „\(query)“ im Namen gefunden. Frag den Nutzer nach dem Pfad." : hits.joined(separator: "\n")

        case "create_folder":
            let name = (args["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty else { throw ToolError(String(localized: "Der Ordner braucht einen Namen.")) }
            let (folder, isNew) = Self.folder(named: name, context: context)
            try? context.save()
            return isNew ? "Ordner „\(folder.name)“ ist in der Seitenleiste angelegt. Sein Wissen erreichst du unter „Ordner/\(folder.name)/Wissen/“. Agenten kommen mit create_agent (folder) oder move_agent_to_folder hinein."
                : "Den Ordner „\(folder.name)“ gibt es schon."

        case "move_agent_to_folder":
            let name = (args["agent"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            let folderName = (args["folder"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let all = (try? context.fetch(FetchDescriptor<Agent>())) ?? []
            guard let target = Self.find(name, in: all) else {
                throw ToolError("Keinen Agenten „\(name)“ gefunden. Vorhanden: \(all.map(\.name).joined(separator: ", ")).")
            }
            if folderName.isEmpty {
                target.folder = nil
                try? context.save()
                return "\(target.name) ist jetzt in keinem Ordner."
            }
            let (folder, _) = Self.folder(named: folderName, context: context)
            target.folder = folder
            try? context.save()
            return "\(target.name) ist jetzt im Ordner „\(folder.name)“."

        case "create_agent":
            let name = (args["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let role = (args["role"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let instructions = (args["instructions"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var model = args["model"] as? String ?? ModelCatalog.autoID
            if model != ModelCatalog.autoID, ModelCatalog.model(for: model) == nil { model = ModelCatalog.autoID }
            // The Claude subscription comes first: a Claude API model becomes its Abo variant when that works.
            model = ModelPick.preferSubscription(model)
            let (skills, unknownSkills) = SkillLibrary.shared.resolve(args["skills"] as? [String] ?? [])
            guard !name.isEmpty, !role.isEmpty else { throw ToolError(String(localized: "Name und Rolle werden gebraucht.")) }
            let rawProject = (args["project_path"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var project = ""
            if !rawProject.isEmpty {
                guard let valid = CodingTools.validProject(rawProject) else {
                    throw ToolError("„\(rawProject)“ ist kein Ordner in deinem Benutzerordner. Such ihn mit find_folder.")
                }
                project = valid
                // Coding agents run through Claude Code: use the Abo variant of a Claude model.
                if ModelCatalog.provider(for: model) == .anthropic, ModelCatalog.model(for: ModelCatalog.subscriptionPrefix + model) != nil {
                    model = ModelCatalog.subscriptionPrefix + model
                } else if model == ModelCatalog.autoID || ModelCatalog.provider(for: model) != .claudeCode {
                    model = "abo:claude-opus-5-5"
                }
            }
            var helperNote = ""
            // A TikTok project's helpers start with the AI the user chose in its setup, whatever model was asked for;
            // the video helper is a coding agent in the project folder (the videos are built in code).
            if agent.tiktokLead, let own = agent.folder, own.isTikTokProject {
                let setup = TikTokProjects.shared.project(for: own)
                let pick = TikTokAI.helper(for: setup, folder: own, purpose: args["purpose"] as? String ?? "")
                if !pick.projectPath.isEmpty, let valid = CodingTools.validProject(pick.projectPath) {
                    project = valid
                    if let chosen = pick.model { model = chosen }
                } else if project.isEmpty, let chosen = pick.model {
                    model = chosen
                }
                helperNote = pick.note
            }
            guard !everyone.contains(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) else {
                throw ToolError("Einen Agenten „\(name)“ gibt es schon.")
            }
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            let projectLine = project.isEmpty ? "" : "\nProjekt: ~" + project.dropFirst(home.count) + "\n(arbeitet dort wie Claude Code; Änderungen und Befehle gibst du frei)"
            let skillLine = skills.isEmpty ? "" : "\nSkills: " + skills.map(\.name).joined(separator: ", ")
            let leads = args["can_create_agents"] as? Bool ?? false
            let leadLine = leads ? "\nDarf Agenten anlegen und Skills vergeben" : ""
            // A conductor's new agents land in its own folder unless it names another.
            var folderName = (args["folder"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if folderName.isEmpty, !agent.isMain, let own = agent.folder { folderName = own.name }
            let folderLine = folderName.isEmpty ? "" : "\nOrdner: \(folderName)"
            let briefing = [instructions, helperNote].filter { !$0.isEmpty }.joined(separator: "\n\n")
            let preview = "Rolle: \(role)\nModell: \(ModelCatalog.displayName(for: model))" + projectLine + folderLine + skillLine + leadLine + (briefing.isEmpty ? "" : "\n\n\(briefing)")
            let request = ApprovalRequest(title: String(localized: "\(agent.name) möchte den Agenten „\(name)“ anlegen"), detail: String(localized: "Neuer Agent"), preview: preview, canAlwaysAllow: false)
            guard await askApproval(request, acting: agent, owner: owner) != .deny else {
                row.text += " – abgelehnt"
                row.icon = "xmark.circle"
                return String(localized: "Der Nutzer möchte diesen Agenten nicht. Frag nach, was er stattdessen möchte.")
            }
            let used = Set(((try? context.fetch(FetchDescriptor<Agent>())) ?? []).map(\.colorHex))
            let created = Agent(name: name, role: role, systemPrompt: briefing,
                                colorHex: Theme.agentPalette.first { !used.contains($0) } ?? Theme.agentPalette.randomElement()!,
                                modelID: model, sortIndex: (others.map(\.sortIndex).max() ?? 0) + 1)
            created.face = OrbFace.allCases.randomElement() ?? .classic
            created.projectPath = project
            created.skillIDs = skills.map(\.id)
            created.canCreateAgents = leads
            context.insert(created)
            if !folderName.isEmpty { created.folder = Self.folder(named: folderName, context: context).folder }
            try? context.save()
            row.icon = "orb:\(created.colorHex)"
            let skillNote = unknownSkills.isEmpty ? "" : " Diese Skills gibt es nicht: \(unknownSkills.joined(separator: ", "))."
            return String(localized: "Agent „\(name)“ ist angelegt (\(Orchestrator.describe(created))). Du kannst ihm jetzt mit ask_agent Aufträge geben.") + skillNote

        case "give_skills":
            let name = (args["agent"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            let target: Agent
            if name.localizedCaseInsensitiveCompare(agent.name) == .orderedSame {
                target = agent
            } else if let found = Self.find(name, in: everyone) {
                target = found
            } else {
                throw ToolError("Keinen Agenten „\(name)“ gefunden. Vorhanden: \(everyone.map(\.name).joined(separator: ", ")).")
            }
            let (skills, unknown) = SkillLibrary.shared.resolve(args["skills"] as? [String] ?? [])
            let new = skills.filter { !target.skillIDs.contains($0.id) }
            guard !new.isEmpty else {
                let note = unknown.isEmpty ? "" : " Diese Skills gibt es nicht: \(unknown.joined(separator: ", ")). Schau mit list_skills nach."
                return "\(target.name) hat diese Skills schon – nichts zu tun." + note
            }
            let request = ApprovalRequest(title: String(localized: "\(agent.name) möchte \(target.id == agent.id ? "sich selbst" : target.name) Skills geben"),
                                          detail: String(localized: "Skills anschalten"),
                                          preview: new.map { "• \($0.name)" + ($0.description.isEmpty ? "" : " – \($0.description)") }.joined(separator: "\n"),
                                          canAlwaysAllow: false)
            guard await askApproval(request, acting: agent, owner: owner) != .deny else {
                row.text += " – abgelehnt"
                row.icon = "xmark.circle"
                return String(localized: "Der Nutzer möchte das nicht. Frag nach, was er stattdessen möchte.")
            }
            target.skillIDs += new.map(\.id)
            try? context.save()
            let note = unknown.isEmpty ? "" : " Diese Skills gibt es nicht: \(unknown.joined(separator: ", "))."
            let own = target.id == agent.id ? " Sie stehen dir ab der nächsten Nachricht zur Verfügung." : ""
            return "\(target.name) hat jetzt zusätzlich: \(new.map(\.name).joined(separator: ", ")).\(own)" + note

        default:
            throw ToolError("Unbekanntes Werkzeug: \(call.name)")
        }
    }

    /// The sidebar folder with this name (case ignored), created at the end of the list if there is none.
    private static func folder(named name: String, context: ModelContext) -> (folder: AgentFolder, isNew: Bool) {
        let folders = (try? context.fetch(FetchDescriptor<AgentFolder>())) ?? []
        if let existing = folders.first(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) {
            return (existing, false)
        }
        let folder = AgentFolder(name: name, sortIndex: (folders.map(\.sortIndex).max() ?? 0) + 1)
        context.insert(folder)
        return (folder, true)
    }

    private static func find(_ name: String, in agents: [Agent]) -> Agent? {
        agents.first { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }
            ?? agents.first { $0.name.localizedCaseInsensitiveContains(name) && !name.isEmpty }
    }

    /// Runs another agent on a task in its "Aufträge von Piko" chat and returns what it answered.
    private func delegate(_ task: String, to target: Agent, from agent: Agent, context: ModelContext, owner: UUID) async throws -> String {
        guard !isBusy(target.id) else { throw ToolError(String(localized: "\(target.name) ist gerade mit etwas anderem beschäftigt. Versuch es später.")) }
        guard target.status != .paused else { throw ToolError(String(localized: "\(target.name) ist pausiert. Der Nutzer kann ihn in der Agentenliste fortsetzen.")) }
        let route: Route
        switch prepare(agent: target, text: task, context: context) {
        case .success(let value): route = value
        case .failure(let error): throw ToolError(error.message)
        }

        let chat = target.chats.first { $0.title == Self.delegationChatTitle } ?? {
            let chat = Chat(title: Self.delegationChatTitle)
            context.insert(chat)
            chat.agent = target
            return chat
        }()
        if Self.needsSummary(chat, agent: target) {
            // Piko's task chat grows without the user looking: condense it before it gets expensive.
            step[agent.id] = String(localized: "\(target.name) fasst den Auftrags-Chat zusammen")
            try? await condense(agent: target, chat: chat, context: context, route: route)
        }
        let message = Message(role: .user, text: "**Auftrag von \(agent.name):** \(task)")
        context.insert(message)
        message.chat = chat
        chat.updatedAt = .now
        try? context.save()

        delegatedBy[target.id] = owner
        startedAt[target.id] = .now
        step[target.id] = nil
        fly(from: agent, to: target, returning: false)
        defer {
            if !Task.isCancelled { fly(from: target, to: agent, returning: true) }
            delegatedBy[target.id] = nil
            startedAt[target.id] = nil
            step[target.id] = nil
        }
        set(.thinking, for: target.id)
        let (outcome, used) = await run(agent: target, chat: chat, context: context, route: route, owner: owner)
        finish(agent: target, outcome: outcome, provider: used.provider)
        set(.tool, for: agent.id)

        if outcome.cancelled { throw CancellationError() }
        if let failure = outcome.failure {
            throw ToolError(String(localized: "\(target.name) konnte nicht antworten: \((failure as? ClaudeAPIError)?.message ?? failure.localizedDescription)"))
        }
        return outcome.text.isEmpty ? "\(target.name) hat nichts geantwortet." : "Antwort von \(target.name):\n\n\(outcome.text)"
    }

    /// A task from code on behalf of `lead` (a TikTok project's pipeline): runs like ask_agent – in the helper's task
    /// chat, with the flight animation, approvals shown at the lead – and returns the helper's plain answer.
    func assign(_ task: String, to target: Agent, from lead: Agent, context: ModelContext) async throws -> String {
        set(.tool, for: lead.id)
        defer { set(nil, for: lead.id) }
        let answer = try await delegate(task, to: target, from: lead, context: context, owner: lead.id)
        let prefix = "Antwort von \(target.name):\n\n"
        guard answer.hasPrefix(prefix) else { throw ToolError(answer) }
        return String(answer.dropFirst(prefix.count))
    }

    // MARK: Summaries

    /// From this context fill on, Piko offers a summary (and does it on its own for automations and tasks from Piko).
    static let summaryThreshold = 0.8
    /// …or from this many tokens, whatever the window: every answer resends the whole chat, so big chats get expensive long before they're full.
    static let summaryTokenThreshold = 150_000
    static let summaryPrefix = "[Zusammenfassung des bisherigen Gesprächs – ältere Nachrichten sind ausgeblendet]\n\n"
    static let summaryInstruction = """
    [Anweisung von Piko, nicht vom Nutzer] Dieser Chat wird zu lang. Fasse das bisherige Gespräch so zusammen, \
    dass du es danach allein mit dieser Zusammenfassung nahtlos fortsetzen kannst. Benutze keine Werkzeuge und antworte nur mit der Zusammenfassung.
    Halte fest: worum es geht und was der Nutzer will; getroffene Entscheidungen und Vorlieben; wichtige Fakten, Zahlen, Namen, Pfade und Links; \
    was du schon erledigt hast (z. B. angelegte Erinnerungen, gespeicherte Dateien) und was noch offen ist; die letzte Frage oder Bitte des Nutzers, falls unbeantwortet.
    Schreib knapp in Stichpunkten, auf Deutsch, ohne Einleitung.
    """

    /// Coding agents keep their context in Claude Code, which condenses it on its own.
    static func canSummarize(_ chat: Chat, agent: Agent) -> Bool {
        !agent.isCoder && turns(for: chat).count >= 3
    }

    static func contextFraction(of chat: Chat, agent: Agent) -> Double {
        min(1, Double(chat.estimatedTokens) / Double(ModelCatalog.contextWindow(for: agent.modelID)))
    }

    static func needsSummary(_ chat: Chat, agent: Agent) -> Bool {
        canSummarize(chat, agent: agent)
            && (contextFraction(of: chat, agent: agent) >= summaryThreshold || chat.estimatedTokens >= summaryTokenThreshold)
    }

    /// Condenses the chat into one summary message; later requests start from it. Runs like an answer (busy, stoppable).
    @discardableResult
    func summarize(agent: Agent, chat: Chat, context: ModelContext) -> Task<Void, Never>? {
        let agentID = agent.id
        guard !isBusy(agentID), Self.canSummarize(chat, agent: agent) else { return nil }
        errors[agentID] = nil
        let route: Route
        switch prepare(agent: agent, text: "", context: context) {
        case .success(let value): route = value
        case .failure(let error):
            fail(agentID, error)
            return nil
        }
        set(.thinking, for: agentID)
        startedAt[agentID] = .now
        step[agentID] = String(localized: "Fasst den Chat zusammen")
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                self.startedAt[agentID] = nil
                self.step[agentID] = nil
                self.tasks[agentID] = nil
            }
            do {
                try await self.condense(agent: agent, chat: chat, context: context, route: route)
                self.set(nil, for: agentID)
            } catch is CancellationError {
                self.set(nil, for: agentID)
            } catch {
                self.fail(agentID, RuntimeError(message: String(localized: "Zusammenfassen hat nicht geklappt: \((error as? ClaudeAPIError)?.message ?? error.localizedDescription)")))
            }
        }
        tasks[agentID] = task
        return task
    }

    /// One model call without tool rounds; stores the summary as a `.system` message with its cost.
    private func condense(agent: Agent, chat: Chat, context: ModelContext, route: Route) async throws {
        var turns = Self.turns(for: chat)
        // Same model, system prompt and tools as the last answer, so the provider can reuse the cached history.
        var modelID = route.modelID
        if route.auto, let last = chat.sortedMessages.last(where: { $0.role == .assistant })?.modelID,
           ModelCatalog.provider(for: last) == route.provider {
            modelID = last
        }
        let provider = route.provider
        let system = Self.systemPrompt(for: agent, context: context, viaClaudeCode: provider == .claudeCode)
        let tools = provider == .claudeCode ? [] : Self.tools(for: agent)
        if let last = turns.last, last.role == "user" {
            turns[turns.count - 1] = ClaudeTurn(role: "user", text: last.text + "\n\n" + Self.summaryInstruction, images: last.images)
        } else {
            turns.append(ClaudeTurn(role: "user", text: Self.summaryInstruction))
        }
        let events = switch provider {
        case .anthropic:
            AnthropicClient.stream(apiKey: route.apiKey, model: modelID, system: system, messages: AnthropicClient.messages(from: turns),
                                   effort: agent.effort, tools: tools, webSearch: agent.webSearch, container: nil)
        case .openai:
            OpenAIClient.stream(apiKey: route.apiKey, model: modelID, system: system, input: OpenAIClient.input(from: turns),
                                effort: agent.effort, tools: tools, webSearch: agent.webSearch)
        case .claudeCode:
            ClaudeCodeClient.stream(model: modelID, system: system, turns: turns, agentName: agent.name, effort: agent.effort,
                                    workspace: agent.workspace.root, webSearch: false, mcpConfig: nil, coding: nil)
        }
        var text = "", servedBy = modelID
        var input = 0, cacheWrite = 0, cacheRead = 0
        var end: TurnEnd?
        for try await event in events {
            try Task.checkCancellation()
            switch event {
            case let .started(model, inTokens, writeTokens, readTokens):
                if let model { servedBy = model }
                input = inTokens; cacheWrite = writeTokens; cacheRead = readTokens
            case .text(let delta): text += delta
            case .finished(let result): end = result
            default: break
            }
        }
        try Task.checkCancellation()
        let summary = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !summary.isEmpty else { throw RuntimeError(message: String(localized: "Das Modell hat keine Zusammenfassung geliefert.")) }
        if let finalInput = end?.inputTokens { input = finalInput }
        let output = end?.outputTokens ?? summary.count / 4
        let pricing = provider == .claudeCode ? ModelCatalog.model(for: modelID) : (ModelCatalog.model(for: servedBy) ?? ModelCatalog.model(for: modelID))
        let message = Message(role: .system, text: summary, modelID: servedBy)
        message.inputTokens = input + cacheWrite + cacheRead
        message.outputTokens = output
        message.costUSD = pricing?.cost(inputTokens: input, outputTokens: output, cacheWriteTokens: cacheWrite, cacheReadTokens: cacheRead) ?? 0
        // Rough size of the fresh context: system prompt plus the summary (the next answer reports the real value).
        message.contextTokens = (system.count + summary.count) / 4
        context.insert(message)
        message.chat = chat
        chat.updatedAt = .now
        try? context.save()
    }

    // MARK: Approvals

    private struct ApprovalRequest {
        let title: String
        let detail: String
        let preview: String?
        let canAlwaysAllow: Bool
    }

    private func fileApproval(for call: ToolCall, agent: Agent) -> ApprovalRequest {
        let args = call.arguments ?? [:]
        let path = args["path"] as? String ?? "?"
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let detail = (try? agent.workspace.resolve(path)).map { "~" + $0.path.dropFirst(home.count) }
            ?? "~/Piko/\(agent.workspace.root.lastPathComponent)/\(path)"
        switch call.name {
        case "write_file":
            var preview: String?
            if let content = args["content"] as? String {
                preview = content.count > 600 ? String(content.prefix(600)) + " …" : content
            }
            return ApprovalRequest(title: String(localized: "\(agent.name) möchte eine Datei speichern"), detail: detail, preview: preview, canAlwaysAllow: true)
        case "delete_file":
            return ApprovalRequest(title: String(localized: "\(agent.name) möchte eine Datei in den Papierkorb legen"), detail: detail, preview: nil, canAlwaysAllow: true)
        default:
            return ApprovalRequest(title: String(localized: "\(agent.name) möchte „\(call.name)“ ausführen"), detail: detail, preview: nil, canAlwaysAllow: true)
        }
    }

    /// Shows the card in the owner's chat and waits; the acting agent (and the owner) show the waiting orb.
    private func askApproval(_ request: ApprovalRequest, acting agent: Agent, owner: UUID) async -> Decision {
        set(.waiting, for: agent.id)
        if owner != agent.id { set(.waiting, for: owner) }
        Notifier.post(title: String(localized: "\(agent.name) wartet auf dich"), body: request.title, agentID: owner, onlyInBackground: true)
        let decision = await withCheckedContinuation { continuation in
            let approval = Approval(actor: agent, title: request.title, detail: request.detail, preview: request.preview,
                                    canAlwaysAllow: request.canAlwaysAllow) { continuation.resume(returning: $0) }
            if approvals[owner] == nil {
                approvals[owner] = approval
            } else {
                queuedApprovals[owner, default: []].append(approval)
            }
        }
        set(.tool, for: agent.id)
        if owner != agent.id { set(.tool, for: owner) }
        return decision
    }

    private func fail(_ agentID: UUID, _ error: RuntimeError) {
        errors[agentID] = error
        set(.error, for: agentID)
        Task {
            try? await Task.sleep(for: .seconds(2.5))
            if activity[agentID] == .error { set(nil, for: agentID) }
        }
    }

    // MARK: Request building

    /// Text-only, append-only history: leading greetings are skipped and same-role neighbours merged,
    /// so every request repeats the previous one byte for byte (keeps the prompt cache warm).
    /// After a summary (a `.system` message) only the summary and what came after it are sent.
    static func turns(for chat: Chat) -> [ClaudeTurn] {
        var turns: [ClaudeTurn] = []
        let all = chat.sortedMessages
        var start = all.startIndex
        if let index = all.lastIndex(where: { $0.role == .system }) {
            turns.append(ClaudeTurn(role: "user", text: Self.summaryPrefix + all[index].text))
            start = index + 1
        }
        for message in all[start...] {
            let role: String
            switch message.role {
            case .user: role = "user"
            case .assistant: role = "assistant"
            default: continue
            }
            let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
            let images = role == "user" ? message.imageURLs.filter { FileManager.default.fileExists(atPath: $0.path) } : []
            guard !text.isEmpty || !images.isEmpty, !(turns.isEmpty && role == "assistant") else { continue }
            if let last = turns.last, last.role == role {
                turns[turns.count - 1] = ClaudeTurn(role: role, text: [last.text, text].filter { !$0.isEmpty }.joined(separator: "\n\n"),
                                                    images: last.images + images)
            } else {
                turns.append(ClaudeTurn(role: role, text: text, images: images))
            }
        }
        return turns
    }

    /// Piko's own tools for a normal (non-coding) agent.
    static func tools(for agent: Agent) -> [ToolSpec] {
        // Team helpers only research and take notes: no team of their own, no Mac control, no gallery.
        if helperIDs.contains(agent.id) {
            return AgentTools.specs + (agent.skills.isEmpty ? [] : SkillTools.specs)
        }
        return AgentTools.specs + (agent.workspace.shared != nil ? AgentTools.sharedSpecs : []) + VideoTools.specs
            + TeamTools.specs + ChainTools.specs + VoiceoverTools.specs + Orchestrator.specs(for: agent)
            + (agent.macAssistant ? MacTools.specs : [])
            + (agent.skills.isEmpty ? [] : SkillTools.specs) + GalleryTools.specs
    }

    /// `viaClaudeCode`: "Claude (Abo)" gets Piko's tools through ToolBridge, named mcp__piko__<name>.
    static func systemPrompt(for agent: Agent, context: ModelContext, viaClaudeCode: Bool = false, viaCodex: Bool = false) -> String {
        var parts = ["Du bist \(agent.name), ein KI-Agent in der Mac-App Piko. Deine Rolle: \(agent.role)."]
        let custom = agent.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        if !custom.isEmpty { parts.append(custom) }
        let traits = agent.traits
        if !traits.isEmpty {
            parts.append("Deine Art:\n" + traits.map { "- " + $0.instruction }.joined(separator: "\n"))
        }

        if agent.isCoder, viaClaudeCode {
            let browserHint: String = ["Du kannst deine Änderungen selbst im Chrome-Browser des Nutzers testen (Werkzeuge mcp__claude-in-chrome__*): ",
                "Seiten öffnen, klicken, scrollen, Formulare ausfüllen, Screenshots machen, die Konsole lesen (read_console_messages) ",
                "und Netzwerk-Anfragen prüfen (read_network_requests) – z. B. ob ein Tracking-Ping, ein Google-Tag oder ein API-Aufruf ausgelöst wird. ",
                "Teste so, wenn der Nutzer es möchte oder wenn sich eine sichtbare Änderung anders kaum prüfen lässt. ",
                "Arbeite in einem eigenen neuen Tab (tabs_create_mcp) und lass die anderen Tabs des Nutzers in Ruhe; schließe deinen Tab am Ende. ",
                "Braucht der Test einen lokalen Server (z. B. npm run dev), starte ihn mit Bash im Hintergrund (run_in_background), ",
                "warte, bis er bereit ist, und beende ihn nach dem Test wieder. ",
                "Im Browser nichts kaufen, keine Passwörter eingeben, keine echten Bestellungen oder Nachrichten absenden und keine Einstellungen ändern; ",
                "bei Live-Seiten nur ansehen und prüfen. Hängt Chrome nicht dran, sag dem Nutzer, dass er die Erweiterung „Claude in Chrome“ öffnen soll. ",
                "Berichte, was du im Browser geprüft hast und was dabei herauskam (z. B. welche Anfragen mit welchem Status kamen). "].joined()
            let testing = agent.browserTesting && !viaCodex ? browserHint
                : "Starte keine Befehle, die nicht von selbst enden (z. B. Dev-Server); sag dem Nutzer stattdessen, wie er es selbst testet. "
            if viaCodex {
                parts.append("""
                Du bist ein Coding-Agent (OpenAI Codex) und arbeitest direkt im Projekt \(agent.projectDisplayPath) auf dem Mac des Nutzers – \
                mit deinen normalen Werkzeugen (Shell, Dateien bearbeiten). Halte dich an die Konventionen des Projekts und an AGENTS.md bzw. CLAUDE.md, falls vorhanden. \
                Piko hat dir für diesen Auftrag erlaubt, im Projektordner Dateien zu ändern und Befehle auszuführen; außerhalb davon nichts ändern. \
                Lies zuerst den betroffenen Code, ändere dann gezielt und prüfe dein Ergebnis (z. B. Typecheck, Lint, Build oder Render), wenn das schnell geht. \
                Ohne ausdrückliche Bitte: nichts committen, pushen, deployen. \
                \(testing)\
                Pikos eigene Werkzeuge erreichst du über den MCP-Server „piko“; wo unten mcp__piko__<name> steht, ist das Werkzeug <name> dieses Servers gemeint. \
                Zum Schluss: fasse kurz und verständlich zusammen, was du geändert hast (Dateien), wie man es ausprobiert und was noch offen ist. \
                Antworte auf Deutsch.
                """)
            } else {
            parts.append("""
            Du bist ein Coding-Agent und arbeitest direkt im Projekt \(agent.projectDisplayPath) auf dem Mac des Nutzers – \
            mit deinen normalen Werkzeugen (Read, Edit, Write, Bash, Glob, Grep). Halte dich an die Konventionen des Projekts und an CLAUDE.md, falls vorhanden. \
            Datei-Änderungen und Befehle zeigt Piko dem Nutzer zur Freigabe; lehnt er etwas ab, halte an und frag nach. \
            Lies zuerst den betroffenen Code, ändere dann gezielt und prüfe dein Ergebnis (z. B. Typecheck, Lint oder Build), wenn das schnell geht. \
            Ohne ausdrückliche Bitte: nichts committen, pushen, deployen, keine Pakete installieren und nichts außerhalb des Projekts ändern. \
            \(testing)\
            Wenn Aufträge von Kunden kommen, setz sie so um, wie der Kunde es meint, und frag bei echten Unklarheiten nach, statt zu raten. \
            Zum Schluss: fasse kurz und verständlich zusammen, was du geändert hast (Dateien), wie man es ausprobiert und was noch offen ist. \
            Antworte auf Deutsch.
            """)
            }
            if let skills = SkillTools.prompt(for: agent.skills, viaClaudeCode: true) { parts.append(skills) }
            parts.append(GalleryTools.promptHint.replacingOccurrences(of: "show_images", with: "mcp__piko__show_images"))
            parts.append(TeamTools.promptHint.replacingOccurrences(of: "start_team", with: "mcp__piko__start_team")
                .replacingOccurrences(of: "list_skills", with: "mcp__piko__list_skills"))
            parts.append(ChainTools.promptHint(viaClaudeCode: true))
            parts.append(VoiceoverTools.promptHint(viaClaudeCode: true))
            if agent.canCreateAgents { parts.append(Orchestrator.leadHint(for: agent, viaClaudeCode: true)) }
            parts.append("Ergebnisse von Teams und Arbeitsketten liegen in deinem Piko-Ordner \(agent.workspace.root.path); lies sie dort\(viaCodex ? "" : " mit Read").")
            if !agent.activeConnections.isEmpty { parts.append(MediaTools.promptHint(agent.activeConnections, viaClaudeCode: true)) }
            parts.append("Heute ist \(Date.now.formatted(date: .complete, time: .omitted)).")
            return parts.joined(separator: "\n\n")
        }

        if agent.isMain {
            let others = ((try? context.fetch(FetchDescriptor<Agent>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []).filter { !$0.isMain }
            let team = others.isEmpty ? "Noch keine." : others.map(Orchestrator.describe).joined(separator: "\n")
            parts.append("""
            Du bist der Hauptagent und Dirigent. Einfache Fragen beantwortest du selbst. \
            Passt eine Aufgabe klar zur Rolle eines anderen Agenten, gib sie mit ask_agent weiter: \
            beschreibe den Auftrag vollständig (der Agent sieht dieses Gespräch nicht) und fasse seine Antwort danach für den Nutzer zusammen. \
            Brauchst du mehrere Agenten für voneinander unabhängige Teilaufgaben, gib sie mit ask_agents allen gleichzeitig – das ist viel schneller als nacheinander. \
            Mit create_agent legst du einen neuen Agenten an – nur wenn der Nutzer das möchte oder eine wiederkehrende Aufgabe klar einen eigenen Agenten verdient; der Nutzer bestätigt das. \
            Gib ihm passende Skills mit (list_skills) und wähle das Modell nach seiner Arbeit, bevorzugt über das Claude-Abo: \
            abo:claude-opus-5-5 für Code und schweres Denken, abo:claude-sonnet-5-5 für Recherche und Texte, abo:claude-haiku-5-5 für einfache Routine. \
            Einmalige große Aufgaben brauchen keinen neuen Agenten – dafür gibt es start_team (gleichzeitige Teile) und start_chain (Schritte, die aufeinander aufbauen).
            Abteilungen: Will der Nutzer eine ganze Abteilung für wiederkehrende Produktionen (z. B. „YouTube-Dokus“, „Podcast“, „Erklärvideos“), \
            lege einen Ordner an (create_folder) und darin einen Dirigenten-Agenten (create_agent, folder; can_create_agents true, wenn er selbst Agenten anlegen oder Skills vergeben soll). Einem vorhandenen Agenten gibst du Skills mit give_skills. Muss er etwas bauen oder rendern \
            (Videos, Code, Skripte), gib ihm einen Projektordner (project_path, z. B. den geklonten Skill- oder Video-Ordner; mit find_folder suchen), \
            sonst arbeitet er ohne. Schreib in seinen Systemprompt seinen Ablauf: welche Schritte er per start_chain an Helfer gibt \
            (z. B. Format-Recherche → Thema → Story & Skript → Bild- und Szenenplan), was er per start_team parallel recherchieren lässt, \
            dass er den Sprecher mit make_voiceover aufnimmt und zum Schluss selbst produziert. Die Helfer entstehen bei jedem Lauf neu – \
            leg für einzelne Rollen keine eigenen Agenten an, außer der Nutzer will das ausdrücklich.
            Ordner: Will der Nutzer einen Ordner „in Piko“ bzw. in der Seitenleiste (z. B. für künftige Agenten zu einem Thema), lege ihn mit create_folder an – \
            nicht mit write_file, das erzeugt nur einen Dateiordner, den die Seitenleiste nicht zeigt. Agenten kommen mit create_agent (folder) oder move_agent_to_folder hinein. \
            Die Agenten eines Ordners teilen sich dessen Wissen. Du erreichst das Wissen jedes Ordners unter „Ordner/<Name>/“ \
            (z. B. write_file „Ordner/App Entwicklung/Wissen/Notizen.md“, list_files „Ordner/App Entwicklung/Wissen“). \
            Soll etwas „in einen Ordner“ gespeichert werden, dann genau dort unter „Wissen/“ – so sieht der Nutzer es über „Wissen anzeigen“ in der Seitenleiste. \
            Leg dafür keinen gleichnamigen Ordner in deinem eigenen Bereich an. Gibt es den Ordner noch nicht, lege ihn zuerst mit create_folder an.
            Coding-Agenten: Soll ein Agent an einem Code-Projekt auf dem Mac arbeiten (z. B. ein Kundenprojekt), suche den Ordner mit find_folder \
            und lege den Agenten mit create_agent und project_path an. Er arbeitet dann wie Claude Code direkt in diesem Ordner. \
            Nennt der Nutzer ein Modell, nimm die Abo-Variante (z. B. „Claude Opus 5.5“ → abo:claude-opus-5-5), sonst abo:claude-opus-5-5. \
            Gib ihm danach den Auftrag mit ask_agent: alle Wünsche vollständig und möglichst wörtlich (Kundennachrichten ruhig zitieren), \
            jede Änderung als eigener Punkt. Coding-Agenten können ihre Arbeit auch selbst im Chrome des Nutzers testen \
            (Seite öffnen, klicken, Konsole und Netzwerk-Anfragen prüfen, z. B. ob ein Ping ausgelöst wird) – sag im Auftrag dazu, was im Browser geprüft werden soll, \
            wenn der Nutzer das möchte. Fasse sein Ergebnis danach kurz für den Nutzer zusammen.
            Deine Agenten:
            \(team)
            """)
        }

        if viaClaudeCode {
            parts.append("""
            Hinweis zu deinen Werkzeugen: Pikos Werkzeuge heißen bei dir mcp__piko__<name> (z. B. mcp__piko__create_reminder, mcp__piko__read_file). \
            Zusätzlich kannst du mit Read, Glob und Grep in deinem Ordner lesen\(agent.workspace.shared.map { " und im gemeinsamen Ordner \($0.root.path)" } ?? "")\(agent.workspace.folderSpaces.isEmpty ? "" : " und im Wissen der Ordner unter \(SharedSpace.base.path)"). \
            Ändern (write_file, delete_file) geht nur mit Pikos Werkzeugen; dort heißt der gemeinsame Bereich „gemeinsam/“\(agent.workspace.folderSpaces.isEmpty ? "" : " bzw. „Ordner/<Name>/“").
            """)
        }
        parts.append("""
        Du hast einen eigenen Ordner: ~/Piko/\(agent.workspace.root.lastPathComponent). Darin liegen unter „Wissen/“ Dateien, die der Nutzer dir gegeben hat. \
        Mit list_files, read_file und search_files kannst du sie lesen – schau dort nach, wenn eine Frage dazu passt. \
        write_file und delete_file ändern Dateien; der Nutzer muss das meist erst erlauben, also nutze sie nur, wenn es zur Aufgabe gehört. \
        Mit remember merkst du dir Dauerhaftes über den Nutzer oder deine Aufgabe; das gilt für alle Chats.
        """)
        if agent.macAssistant {
            parts.append("""
            Du bist auch der persönliche Assistent des Nutzers auf seinem Mac. Du kannst Erinnerungen anlegen, auflisten und abhaken \
            (create_reminder, list_reminders, complete_reminder), Kalendertermine anlegen und ansehen (create_event, list_events), \
            Apps, Webseiten und Dateien öffnen (open), Kurzbefehle ausführen (list_shortcuts, run_shortcut) und den Mac mit AppleScript steuern (run_applescript). \
            Wenn der Nutzer dich um so etwas bittet, mach es direkt, statt zu erklären, wie es geht. \
            Die aktuelle Uhrzeit steht in eckigen Klammern am Ende seiner neuesten Nachricht; rechne relative Angaben („heute um 19 Uhr“, „in einer Stunde“) damit in Ortszeit um. \
            Etwas im Web nachschauen kannst du im Hintergrund: mit fetch_page liest du Seiten, z. B. Suchergebnisse von https://html.duckduckgo.com/html/?q=… und danach die passenden Treffer\(agent.webSearch ? " – oder mit deiner Websuche" : ""). \
            Möchte der Nutzer es selbst sehen, öffne die Seite oder eine Suche sichtbar in seinem Browser mit open (z. B. https://www.google.com/search?q=…). \
            Bestätige danach kurz, was du angelegt oder getan hast. AppleScript nur, wenn kein anderes Werkzeug passt; Kurzbefehle und AppleScript muss der Nutzer meist erst erlauben.
            """)
        }
        if agent.webSearch {
            parts.append("Du kannst im Web suchen. Jede Suche kostet etwas, also suche nur, wenn aktuelle oder fehlende Informationen nötig sind, und nenne deine Quellen.")
        }
        if let shared = agent.workspace.shared {
            let others = (agent.folder?.agents ?? []).filter { $0.id != agent.id }.map(\.name).sorted()
            parts.append("""
            Du gehörst zum Ordner „\(shared.name)“\(others.isEmpty ? "" : " – zusammen mit \(others.joined(separator: ", "))"). \
            Alle Agenten dort teilen sich einen gemeinsamen Bereich, den du unter „gemeinsam/“ erreichst (z. B. list_files mit „gemeinsam“, \
            read_file „gemeinsam/Wissen/…“). Darin liegen unter „gemeinsam/Wissen/“ Dateien für alle. Was zum gemeinsamen Thema gehört \
            und auch den anderen nützt, speicherst du dort; mit remember_shared schreibst du ins gemeinsame Gedächtnis. \
            Eine vorhandene gemeinsame Datei überschreibst du erst, nachdem du sie mit read_file gelesen hast, und übernimmst dabei, \
            was andere hineingeschrieben haben. Persönliches über den Nutzer bleibt in deinem eigenen Gedächtnis (remember).
            """)
        }
        if let skills = SkillTools.prompt(for: agent.skills, viaClaudeCode: viaClaudeCode) { parts.append(skills) }
        if !agent.isMain, agent.canCreateAgents, !Self.helperIDs.contains(agent.id) {
            parts.append(Orchestrator.leadHint(for: agent, viaClaudeCode: viaClaudeCode))
        }
        if !Self.helperIDs.contains(agent.id) {
            parts.append(viaClaudeCode ? TeamTools.promptHint.replacingOccurrences(of: "start_team", with: "mcp__piko__start_team")
                .replacingOccurrences(of: "list_skills", with: "mcp__piko__list_skills") : TeamTools.promptHint)
            parts.append(ChainTools.promptHint(viaClaudeCode: viaClaudeCode))
            parts.append(VoiceoverTools.promptHint(viaClaudeCode: viaClaudeCode))
        }
        parts.append(GalleryTools.promptHint)
        if viaClaudeCode, !agent.activeConnections.isEmpty { parts.append(MediaTools.promptHint(agent.activeConnections, viaClaudeCode: true)) }
        let memory = agent.workspace.memory
        if !memory.isEmpty {
            parts.append("Dein Langzeit-Gedächtnis (aus früheren Chats):\n\(memory)")
        }
        if let shared = agent.workspace.shared, !shared.memory.isEmpty {
            parts.append("Gemeinsames Gedächtnis des Ordners „\(shared.name)“ (von allen Agenten dort, mit Namen):\n\(shared.memory)")
        }
        parts.append("Heute ist \(Date.now.formatted(date: .complete, time: .omitted)).")
        parts.append("Antworte in der Sprache, in der man dir schreibt (meist Deutsch). Antworte klar und nicht länger als nötig. Du kannst Markdown für Listen, Fett und Code nutzen.")
        return parts.joined(separator: "\n\n")
    }
}
