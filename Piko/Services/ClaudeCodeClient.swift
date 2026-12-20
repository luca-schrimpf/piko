import Foundation

/// "Claude (Abo)": runs the locally installed Claude Code CLI in print mode, so answers count against the
/// user's Claude subscription limits instead of API credit. Piko never sees the login: Claude Code keeps it.
///
/// Each message starts one short-lived `claude -p` process with no saved session. Piko passes its own system
/// prompt and the recent chat as text, and reads the streamed JSON events back. Claude Code may only read files
/// in the agent's folder (Read, Glob, Grep) and, if allowed, search the web; it can't change anything.
enum ClaudeCodeClient {
    /// Claude Code takes the full model id ("abo:claude-opus-5" → "claude-opus-5").
    static func alias(for modelID: String) -> String {
        modelID.hasPrefix(ModelCatalog.subscriptionPrefix) ? String(modelID.dropFirst(ModelCatalog.subscriptionPrefix.count)) : modelID
    }

    /// Where `claude` usually lives. GUI apps don't get the shell's PATH, so look in the common places.
    static var executable: URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = ["\(home)/.local/bin/claude", "\(home)/.claude/local/claude", "/opt/homebrew/bin/claude",
                          "/usr/local/bin/claude", "\(home)/.npm-global/bin/claude", "\(home)/.bun/bin/claude"]
        return candidates.lazy.map { URL(fileURLWithPath: $0) }
            .first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    static var isInstalled: Bool { executable != nil }

    /// Keychain account for the long-lived token from `claude setup-token`. With it Claude Code needs no
    /// refreshable login, which can expire ("OAuth session expired and could not be refreshed").
    static let tokenAccount = "claudeCodeOAuthToken"

    /// Environment for every `claude` process: subscription only, and Piko's saved token if there is one.
    static func environment(apiKey: String? = nil) -> [String: String] {
        var env = ProcessInfo.processInfo.environment
        // An API key in the environment would make Claude Code bill the API instead of the subscription.
        env.removeValue(forKey: "ANTHROPIC_API_KEY")
        if let apiKey {
            // A coding agent on a Claude API model: billed to the key, not to the subscription.
            env["ANTHROPIC_API_KEY"] = apiKey
            env.removeValue(forKey: "CLAUDE_CODE_OAUTH_TOKEN")
            return env
        }
        if let token = KeychainStore.read(account: tokenAccount)?.trimmingCharacters(in: .whitespacesAndNewlines), !token.isEmpty {
            env["CLAUDE_CODE_OAUTH_TOKEN"] = token
        }
        return env
    }

    /// True for errors that mean "sign in again", not a problem with the request.
    static func isLoginError(_ message: String) -> Bool {
        let lower = message.lowercased()
        return lower.contains("not logged in") || lower.contains("/login") || lower.contains("invalid api key")
            || lower.contains("failed to authenticate") || lower.contains("oauth") || lower.contains("authentication_error")
    }

    /// How Claude Code is signed in, from `claude auth status`.
    struct LoginStatus {
        var loggedIn: Bool
        /// True when it uses a Claude subscription (not a Console API key).
        var usesSubscription: Bool
        var detail: String
    }

    static func loginStatus() async -> LoginStatus? {
        guard let exe = executable else { return nil }
        return await Task.detached {
            let process = Process()
            process.executableURL = exe
            process.arguments = ["auth", "status"]
            process.environment = environment()
            let out = Pipe()
            process.standardOutput = out
            process.standardError = Pipe()
            guard (try? process.run()) != nil else { return nil }
            let data = out.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
            let method = (json["authMethod"] as? String ?? "").lowercased()
            let loggedIn = json["loggedIn"] as? Bool ?? false
            let subscription = loggedIn && !method.contains("api") && !method.contains("console")
            return LoginStatus(loggedIn: loggedIn, usesSubscription: subscription, detail: method)
        }.value
    }

    /// The chat as one prompt: earlier turns as a transcript, then the new message.
    /// Claude Code can't take pictures on stdin; it looks at them with Read.
    static func text(of turn: ClaudeTurn) -> String {
        guard !turn.images.isEmpty else { return turn.text }
        let list = turn.images.map { "[Angehängtes Bild: \($0.path) – sieh es dir mit Read an]" }.joined(separator: "\n")
        return turn.text.isEmpty ? list : turn.text + "\n\n" + list
    }

    static func prompt(from turns: [ClaudeTurn], agentName: String) -> String {
        guard let last = turns.last else { return "" }
        let earlier = turns.dropLast().suffix(40)
        guard !earlier.isEmpty else { return text(of: last) }
        var history = ""
        for turn in earlier {
            let who = turn.role == "user" ? "Nutzer" : agentName
            history += "\(who): \(text(of: turn))\n\n"
        }
        // Keep the newest part of a very long history.
        if history.count > 60_000 { history = "…" + history.suffix(60_000) }
        return """
        <bisheriger_verlauf>
        \(history.trimmingCharacters(in: .whitespacesAndNewlines))
        </bisheriger_verlauf>

        \(text(of: last))
        """
    }

    /// Coding agents run Claude Code like the Claude Code app does: in the project folder, with its own coding prompt
    /// and tools, a session that continues across messages, and Piko answering its permission prompts.
    struct CodingSession {
        let project: URL
        /// Session to continue; nil starts `newSessionID`.
        let resume: String?
        let newSessionID: String
        /// File edits without asking ("Immer erlauben").
        let acceptEdits: Bool
        /// Where attached pictures lie (outside the project), so Read may open them.
        var attachments: URL? = nil
        /// Test in the user's Chrome through Claude in Chrome (`--chrome`).
        var browser = false
    }

    static func stream(model modelID: String, system: String, turns: [ClaudeTurn], agentName: String, effort: Effort,
                       workspace: URL, webSearch: Bool, mcpConfig: String? = nil,
                       coding: CodingSession? = nil, extraDirs: [URL] = [],
                       readDirs: [URL] = [], connections: [MCPConnection] = [],
                       apiKey: String? = nil) -> AsyncThrowingStream<ClaudeStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            guard let exe = executable else {
                continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Claude Code ist auf diesem Mac nicht installiert. Mehr dazu in Einstellungen → Claude-Abo.")))
                return
            }
            let tools = ["Read", "Glob", "Grep"] + (webSearch ? ["WebSearch", "WebFetch"] : [])
            // Piko's own tools (via ToolBridge) are allowed as a whole; Piko asks the user itself where needed.
            // Outside connections (Higgsfield …) too: the agent's prompt has it ask before anything that costs credits.
            let servers = (mcpConfig == nil ? [] : ["mcp__piko"]) + connections.map { "mcp__\($0.name)" }
            let mcpConfig = MCPConnection.config(connections, merging: mcpConfig)
            let allowed = tools + servers
            var args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                        "--model", alias(for: modelID), "--strict-mcp-config", "--disable-slash-commands"]
            if let coding {
                // Claude Code's full toolset and coding prompt; Piko's part is appended. Reading never asks,
                // edits and commands go through Piko's approval card (permission_prompt).
                let readOnly = ["Read", "Glob", "Grep", "LS", "TodoWrite"] + (webSearch ? ["WebSearch", "WebFetch"] : [])
                args += ["--append-system-prompt", system,
                         "--allowedTools", (readOnly + servers).joined(separator: ","),
                         "--permission-mode", coding.acceptEdits ? "acceptEdits" : "default"]
                if servers.contains("mcp__piko") { args += ["--permission-prompt-tool", "mcp__piko__" + CodingTools.permissionToolName] }
                if !webSearch { args += ["--disallowedTools", "WebSearch,WebFetch"] }
                args += [coding.browser ? "--chrome" : "--no-chrome"]
                if let folder = coding.attachments, FileManager.default.fileExists(atPath: folder.path) { args += ["--add-dir", folder.path] }
                // Its Piko folder (team reports, chain results, knowledge): readable without a prompt.
                if FileManager.default.fileExists(atPath: workspace.path) { args += ["--add-dir", workspace.path] }
                if let resume = coding.resume { args += ["--resume", resume] } else { args += ["--session-id", coding.newSessionID] }
            } else {
                args += ["--system-prompt", system, "--no-session-persistence",
                         "--tools", tools.joined(separator: ","), "--allowedTools", allowed.joined(separator: ","),
                         "--permission-mode", "dontAsk"]
                // E.g. the shared folder of the agent's sidebar folder: readable like its own.
                for dir in extraDirs where FileManager.default.fileExists(atPath: dir.path) { args += ["--add-dir", dir.path] }
            }
            // Folders of the agent's skills: readable in both modes (coding agents can also run their scripts).
            for dir in readDirs where FileManager.default.fileExists(atPath: dir.path) { args += ["--add-dir", dir.path] }
            if let mcpConfig { args += ["--mcp-config", mcpConfig] }
            switch effort {
            case .standard: break
            case .low: args += ["--effort", "low"]
            case .medium: args += ["--effort", "medium"]
            case .high: args += ["--effort", "high"]
            }

            let process = Process()
            process.executableURL = exe
            process.arguments = args
            // A new agent's folder exists only after its first saved file; Claude Code needs it to start in.
            if coding == nil { try? FileManager.default.createDirectory(at: workspace, withIntermediateDirectories: true) }
            process.currentDirectoryURL = coding?.project ?? workspace
            var env = environment(apiKey: apiKey)
            // Tools may wait for the user's OK or for a helper agent's whole coding task; give them time.
            env["MCP_TOOL_TIMEOUT"] = "7200000"
            env["MCP_TIMEOUT"] = "20000"
            env["PATH"] = [exe.deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
                           env["PATH"] ?? ""].joined(separator: ":")
            process.environment = env

            let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
            process.standardInput = stdin
            process.standardOutput = stdout
            process.standardError = stderr

            let parser = LineParser(continuation: continuation)
            stdout.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                if data.isEmpty {
                    handle.readabilityHandler = nil
                } else {
                    parser.feed(data)
                }
            }
            process.terminationHandler = { proc in
                stdout.fileHandleForReading.readabilityHandler = nil
                parser.feed(stdout.fileHandleForReading.readDataToEndOfFile())
                let errText = String(data: stderr.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                parser.finish(exitCode: proc.terminationStatus, stderr: errText)
            }
            continuation.onTermination = { _ in
                if process.isRunning { process.terminate() }
            }

            do {
                try process.run()
                // A continued session already knows the earlier turns.
                let text = coding?.resume != nil ? turns.last.map(Self.text(of:)) ?? "" : prompt(from: turns, agentName: agentName)
                stdin.fileHandleForWriting.write(Data(text.utf8))
                try? stdin.fileHandleForWriting.close()
            } catch {
                continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Claude Code konnte nicht starten: \(error.localizedDescription)")))
            }
        }
    }

    /// Turns the CLI's JSON lines into Piko's stream events. Called from background threads, so it locks.
    private final class LineParser: @unchecked Sendable {
        private let continuation: AsyncThrowingStream<ClaudeStreamEvent, Error>.Continuation
        private let lock = NSLock()
        private var buffer = Data()
        private var sawText = false
        private var needsBreak = false
        private var done = false
        private var inputTokens = 0, cacheWrite = 0, cacheRead = 0
        /// Higgsfield `balance` calls, whose answers update the header; and whether this run spent credits.
        private var balanceCalls = Set<String>()
        private var spentHiggsfield = false
        private var balanceAfterSpend = false

        init(continuation: AsyncThrowingStream<ClaudeStreamEvent, Error>.Continuation) {
            self.continuation = continuation
        }

        func feed(_ data: Data) {
            lock.lock(); defer { lock.unlock() }
            buffer.append(data)
            while let newline = buffer.firstIndex(of: 0x0A) {
                let line = buffer[buffer.startIndex..<newline]
                buffer.removeSubrange(buffer.startIndex...newline)
                handle(line)
            }
        }

        func finish(exitCode: Int32, stderr: String) {
            lock.lock(); defer { lock.unlock() }
            if !buffer.isEmpty { handle(buffer); buffer.removeAll() }
            guard !done else { return }
            done = true
            let reason = stderr.trimmingCharacters(in: .whitespacesAndNewlines)
            continuation.finish(throwing: ClaudeAPIError(status: nil, message: reason.isEmpty
                ? String(localized: "Claude Code hat ohne Antwort aufgehört (Code \(exitCode)).")
                : Self.friendly(String(reason.suffix(300)))))
        }

        private func handle(_ line: Data) {
            guard !done, let json = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { return }
            switch json["type"] as? String {
            case "system":
                if json["subtype"] as? String == "init" {
                    continuation.yield(.started(model: json["model"] as? String, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0))
                    if let session = json["session_id"] as? String { continuation.yield(.session(session)) }
                    // Outside connections that did not come up (e.g. "needs-auth": not signed in yet).
                    let allTools = json["tools"] as? [String] ?? []
                    for server in json["mcp_servers"] as? [[String: Any]] ?? [] {
                        let name = server["name"] as? String ?? ""
                        let status = server["status"] as? String ?? ""
                        if name != "piko", !name.isEmpty {
                            let prefix = "mcp__\(name)__"
                            let tools = allTools.filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) }
                            continuation.yield(.connectionStatus(name: name, status: status, tools: tools))
                        }
                        if name != "piko", !name.isEmpty, status == "needs-auth" || status == "failed" {
                            continuation.yield(.connectionProblem(name: name, status: status))
                        }
                    }
                }
            case "assistant":
                // Complete messages: report Claude Code's own tool calls (Piko's mcp__ tools show up through ToolBridge).
                let content = (json["message"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
                for block in content where block["type"] as? String == "tool_use" {
                    let name = block["name"] as? String ?? ""
                    guard !name.hasPrefix("mcp__piko__") else { continue }
                    let id = block["id"] as? String ?? UUID().uuidString
                    if name == HiggsfieldBalance.toolName {
                        balanceCalls.insert(id)
                    } else if name.hasPrefix("mcp__higgsfield__"),
                              ["generate_", "upscale_", "execute_preset", "motion_control", "voice_change", "reframe", "outpaint", "remove_background"]
                                .contains(where: { name.dropFirst("mcp__higgsfield__".count).hasPrefix($0) }) {
                        spentHiggsfield = true
                        balanceAfterSpend = false
                    }
                    let input = block["input"] as? [String: Any] ?? [:]
                    let inputJSON = (try? JSONSerialization.data(withJSONObject: input)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
                    continuation.yield(.externalTool(id: id, name: name, inputJSON: inputJSON))
                }
            case "user":
                let content = (json["message"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
                for block in content where block["type"] as? String == "tool_result" {
                    let output: String
                    if let text = block["content"] as? String {
                        output = text
                    } else {
                        output = (block["content"] as? [[String: Any]] ?? []).compactMap { $0["text"] as? String }.joined(separator: "\n")
                    }
                    let resultID = block["tool_use_id"] as? String ?? ""
                    if balanceCalls.contains(resultID), block["is_error"] as? Bool != true {
                        balanceAfterSpend = true
                        Task { @MainActor in HiggsfieldBalance.shared.update(fromToolOutput: output) }
                    }
                    continuation.yield(.toolResult(id: resultID, output: output,
                                                   isError: block["is_error"] as? Bool ?? false))
                }
            case "stream_event":
                guard let event = json["event"] as? [String: Any] else { return }
                switch event["type"] as? String {
                case "message_start":
                    let usage = (event["message"] as? [String: Any])?["usage"] as? [String: Any] ?? [:]
                    inputTokens += usage["input_tokens"] as? Int ?? 0
                    cacheWrite += usage["cache_creation_input_tokens"] as? Int ?? 0
                    cacheRead += usage["cache_read_input_tokens"] as? Int ?? 0
                case "content_block_start":
                    let kind = (event["content_block"] as? [String: Any])?["type"] as? String ?? ""
                    if kind.contains("tool_use") {
                        needsBreak = sawText
                        continuation.yield(.toolActivity)
                    }
                    if kind.contains("thinking") { continuation.yield(.thinking) }
                case "content_block_delta":
                    let delta = event["delta"] as? [String: Any] ?? [:]
                    switch delta["type"] as? String {
                    case "text_delta":
                        if let text = delta["text"] as? String, !text.isEmpty {
                            // Text after a tool call starts a new paragraph.
                            continuation.yield(.text(needsBreak ? "\n\n" + text : text))
                            sawText = true
                            needsBreak = false
                        }
                    case "thinking_delta":
                        continuation.yield(.thinking)
                    default: break
                    }
                default: break
                }
            case "rate_limit_event":
                if let info = json["rate_limit_info"] as? [String: Any] {
                    nonisolated(unsafe) let info = info
                    Task { @MainActor in SubscriptionUsage.shared.update(from: info) }
                }
            case "result":
                done = true
                // Credits were spent and nobody looked afterwards: fetch the new balance for the header.
                if spentHiggsfield, !balanceAfterSpend {
                    Task { @MainActor in HiggsfieldBalance.shared.refreshIfStale(maxAge: 0) }
                }
                let usage = json["usage"] as? [String: Any] ?? [:]
                var result = json["result"] as? String ?? ""
                if result.isEmpty, let errors = json["errors"] as? [String] { result = errors.joined(separator: " ") }
                if json["is_error"] as? Bool == true {
                    continuation.finish(throwing: ClaudeAPIError(status: json["api_error_status"] as? Int, message: Self.friendly(result)))
                    return
                }
                if !sawText, !result.isEmpty { continuation.yield(.text(result)) }
                var end = TurnEnd(stopReason: "end_turn")
                end.outputTokens = usage["output_tokens"] as? Int ?? 0
                end.inputTokens = (usage["input_tokens"] as? Int ?? inputTokens)
                    + (usage["cache_creation_input_tokens"] as? Int ?? cacheWrite)
                    + (usage["cache_read_input_tokens"] as? Int ?? cacheRead)
                continuation.yield(.finished(end))
                continuation.finish()
            default:
                break
            }
        }

        private static func friendly(_ message: String) -> String {
            let lower = message.lowercased()
            if ClaudeCodeClient.isLoginError(message) {
                return String(localized: "Die Anmeldung von Claude Code bei deinem Claude-Abo ist abgelaufen. Damit das nicht wieder passiert: Führe im Terminal „claude setup-token“ aus und füge den Token in Einstellungen → API-Keys → Claude (Abo) ein.")
            }
            if lower.contains("limit") {
                return String(localized: "Dein Claude-Abo-Limit ist gerade erreicht: \(message)")
            }
            return String(localized: "Claude Code: \(message)")
        }
    }
}
