import Foundation
import Observation
import SwiftData

/// Live, non-persisted state of agents: what each ghost is doing, running requests, open approvals and errors.
/// Lives app-wide, so an answer keeps running when you switch to another agent.
@MainActor
@Observable
final class AgentRuntime {
    var activity: [UUID: GhostMood] = [:]
    /// Last problem per agent, shown above the composer until the next attempt.
    var errors: [UUID: RuntimeError] = [:]
    /// A tool call waiting for the user's OK, keyed by the agent whose chat started the run.
    var approvals: [UUID: Approval] = [:]
    /// Further approvals for the same owner (helpers working in parallel), shown one after another.
    private var queuedApprovals: [UUID: [Approval]] = [:]
    /// Tasks flying between agents right now (drawn as a small ghost in the agent list).
    private(set) var handoffs: [Handoff] = []
    private var tasks: [UUID: Task<Void, Never>] = [:]
    /// Agents currently working on a task from Piko → the agent that asked.
    private var delegatedBy: [UUID: UUID] = [:]
    /// Coding agents the user let steer Chrome for their current task.
    private var browserGranted: Set<UUID> = []
    /// Providers whose credit ran out in this session; ✨ Auto then uses the other one.
    private var exhausted: Set<Provider> = []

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
        let face: GhostFace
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

    private struct Route {
        let provider: Provider
        let apiKey: String
        let modelID: String
        let auto: Bool
    }

    func set(_ mood: GhostMood?, for agentID: UUID) {
        activity[agentID] = mood
    }

    func isBusy(_ agentID: UUID) -> Bool { tasks[agentID] != nil || delegatedBy[agentID] != nil }

    /// When the agent started its current task (drives the timer in the chat).
    private(set) var startedAt: [UUID: Date] = [:]
    /// What the agent is doing right now, e.g. "Bearbeitet app/page.tsx".
    private(set) var step: [UUID: String] = [:]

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
            }
            let (outcome, used) = await self.run(agent: agent, chat: chat, context: context, route: route, owner: agentID)
            self.finish(agent: agent, outcome: outcome, provider: used.provider)
            self.tasks[agentID] = nil
        }
        tasks[agentID] = task
        return task
    }

    /// Picks provider, key and model (✨ Auto routes on the message) and checks the budget.
    private func prepare(agent: Agent, text: String, context: ModelContext) -> Result<Route, RuntimeError> {
        var modelID = ModelCatalog.resolve(agent.modelID)
        var provider = ModelCatalog.provider(for: modelID)
        let auto = agent.modelID == ModelCatalog.autoID
        if agent.isCoder {
            // Coding agents work through Claude Code; ✨ Auto means the strongest everyday model.
            if auto {
                modelID = "abo:claude-opus-5-5"
                provider = .claudeCode
            } else if provider != .claudeCode {
                return .failure(RuntimeError(message: String(localized: "\(agent.name) arbeitet als Coding-Agent über Claude Code. Wähle im Agent-Editor ein Modell mit „· Abo“.")))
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
    private func run(agent: Agent, chat: Chat, context: ModelContext, route: Route, owner: UUID) async -> (Outcome, Route) {
        var route = route
        var outcome = await loop(agent: agent, chat: chat, context: context, route: route, turns: Self.turns(for: chat), owner: owner)
        if agent.isCoder, !chat.claudeSessionID.isEmpty, !outcome.wroteSomething, !outcome.cancelled,
           let failure = outcome.failure as? ClaudeAPIError, failure.message.localizedCaseInsensitiveContains("conversation found") {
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
        let system = Self.systemPrompt(for: agent, context: context, viaClaudeCode: provider == .claudeCode)
        let effort = agent.effort
        let webSearch = agent.webSearch
        let coder = agent.isCoder && provider == .claudeCode
        let tools = coder ? [CodingTools.permissionSpec] + (agent.macAssistant ? MacTools.specs : []) : Self.tools(for: agent)
        let coding = coder ? ClaudeCodeClient.CodingSession(
            project: agent.projectURL!, resume: chat.claudeSessionID.isEmpty ? nil : chat.claudeSessionID,
            newSessionID: UUID().uuidString.lowercased(), acceptEdits: agent.allowWrites,
            attachments: ImageAttachments.folder(for: agent), browser: agent.browserTesting) : nil
        defer { browserGranted.remove(agentID) }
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

        rounds: for _ in 0..<Self.maxToolRounds {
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
            if provider == .claudeCode {
                bridge = try? await ToolBridge.shared.open(tools: tools) { [weak self] call in
                    guard let self else { return ("Piko ist nicht bereit.", true) }
                    if call.name == CodingTools.permissionToolName {
                        return await self.answerPermission(call, agent: agent, owner: owner)
                    }
                    let row = self.toolRow(for: call, chat: chat, context: context)
                    self.step[agentID] = row.text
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
                    OpenAIClient.stream(apiKey: route.apiKey, model: modelID, system: system, input: transcript, effort: effort,
                                        tools: tools, webSearch: webSearch)
                case .claudeCode:
                    ClaudeCodeClient.stream(model: modelID, system: system, turns: turns, agentName: agent.name, effort: effort,
                                            workspace: agent.workspace.root, webSearch: webSearch, mcpConfig: bridge?.config,
                                            coding: coding, extraDirs: agent.workspace.sharedRoots)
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
                        if provider == .claudeCode { segment = nil }
                        set(.tool, for: agentID)
                    case .text(let text):
                        pending += text
                        // Batch small deltas so SwiftData and the view update ~25× per second, not per token.
                        if segment == nil || Date.now.timeIntervalSince(lastFlush) > 0.04 { flush() }
                    case .finished(let result):
                        end = result
                    case .session(let id):
                        if coder { chat.claudeSessionID = id }
                    case let .externalTool(id, name, inputJSON):
                        flush()
                        segment = nil
                        let input = (try? JSONSerialization.jsonObject(with: Data(inputJSON.utf8))) as? [String: Any] ?? [:]
                        let summary = CodingTools.summary(tool: name, input: input, project: agent.projectURL)
                        let row = Message(role: .tool, text: summary.text)
                        row.icon = summary.icon
                        row.detail = summary.detail
                        context.insert(row)
                        row.chat = chat
                        externalRows[id] = row
                        step[agentID] = row.text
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
            let pricing = provider == .claudeCode ? ModelCatalog.model(for: modelID) : (ModelCatalog.model(for: servedBy) ?? ModelCatalog.model(for: modelID))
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
        let summary = Orchestrator.handles(call.name) ? Orchestrator.summary(for: call)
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

        if Orchestrator.handles(call.name) {
            do {
                return (try await orchestrate(call, row: row, agent: agent, context: context, owner: owner), false)
            } catch {
                row.text += String(localized: " – nicht geklappt")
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
        let others = ((try? context.fetch(FetchDescriptor<Agent>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []).filter { !$0.isMain }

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
            row.icon = "ghost:\(target.colorHex)"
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
            if let first = jobs.first { row.icon = "ghost:\(first.target.colorHex)" }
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
            guard !others.contains(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) else {
                throw ToolError("Einen Agenten „\(name)“ gibt es schon.")
            }
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            let projectLine = project.isEmpty ? "" : "\nProjekt: ~" + project.dropFirst(home.count) + "\n(arbeitet dort wie Claude Code; Änderungen und Befehle gibst du frei)"
            let preview = "Rolle: \(role)\nModell: \(ModelCatalog.displayName(for: model))" + projectLine + (instructions.isEmpty ? "" : "\n\n\(instructions)")
            let request = ApprovalRequest(title: String(localized: "\(agent.name) möchte den Agenten „\(name)“ anlegen"), detail: String(localized: "Neuer Agent"), preview: preview, canAlwaysAllow: false)
            guard await askApproval(request, acting: agent, owner: owner) != .deny else {
                row.text += " – abgelehnt"
                row.icon = "xmark.circle"
                return String(localized: "Der Nutzer möchte diesen Agenten nicht. Frag nach, was er stattdessen möchte.")
            }
            let used = Set(((try? context.fetch(FetchDescriptor<Agent>())) ?? []).map(\.colorHex))
            let created = Agent(name: name, role: role, systemPrompt: instructions,
                                colorHex: Theme.agentPalette.first { !used.contains($0) } ?? Theme.agentPalette.randomElement()!,
                                modelID: model, sortIndex: (others.map(\.sortIndex).max() ?? 0) + 1)
            created.face = GhostFace.allCases.randomElement() ?? .classic
            created.projectPath = project
            if !project.isEmpty { created.accessory = .glasses }
            context.insert(created)
            let folderName = (args["folder"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !folderName.isEmpty { created.folder = Self.folder(named: folderName, context: context).folder }
            try? context.save()
            row.icon = "ghost:\(created.colorHex)"
            return String(localized: "Agent „\(name)“ ist angelegt (\(Orchestrator.describe(created))). Du kannst ihm jetzt mit ask_agent Aufträge geben.")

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

    /// Shows the card in the owner's chat and waits; the acting agent (and the owner) show the waiting ghost.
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
        AgentTools.specs + (agent.workspace.shared != nil ? AgentTools.sharedSpecs : []) + VideoTools.specs
            + (agent.macAssistant ? MacTools.specs : []) + (agent.isMain ? Orchestrator.specs : [])
    }

    /// `viaClaudeCode`: "Claude (Abo)" gets Piko's tools through ToolBridge, named mcp__piko__<name>.
    static func systemPrompt(for agent: Agent, context: ModelContext, viaClaudeCode: Bool = false) -> String {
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
            let testing = agent.browserTesting ? browserHint
                : "Starte keine Befehle, die nicht von selbst enden (z. B. Dev-Server); sag dem Nutzer stattdessen, wie er es selbst testet. "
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
            Für neue Agenten ist das Modell „auto“ meist richtig.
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
