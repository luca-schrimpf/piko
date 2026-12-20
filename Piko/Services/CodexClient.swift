import Foundation

/// OpenAI Codex as a second backend for coding agents: runs the locally installed Codex CLI in exec mode
/// (`codex exec --json`) in the agent's project folder. Piko never sees the login: Codex keeps it in ~/.codex.
///
/// `codex exec` can't stop and ask about single commands. So Piko asks once per run (approval card), and Codex's
/// sandbox keeps writes inside the project (plus the agent's Piko folder); without the OK it only reads.
enum CodexClient {
    /// Where `codex` usually lives. GUI apps don't get the shell's PATH, so look in the common places.
    static var executable: URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = ["\(home)/.local/bin/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
                          "\(home)/.npm-global/bin/codex", "\(home)/.bun/bin/codex", "\(home)/.volta/bin/codex",
                          "/Applications/Codex.app/Contents/Resources/codex"]
        return candidates.lazy.map { URL(fileURLWithPath: $0) }
            .first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    static var isInstalled: Bool { executable != nil }

    static let installCommand = "npm install -g @openai/codex"
    static let loginCommand = "codex login"

    /// How Codex is signed in, read from ~/.codex/auth.json (only the kind of login, never the tokens).
    struct LoginStatus {
        var loggedIn: Bool
        /// Signed in with a ChatGPT plan (not an API key): no cost per token in Piko.
        var usesChatGPT: Bool
    }

    static var home: URL {
        if let custom = ProcessInfo.processInfo.environment["CODEX_HOME"], !custom.isEmpty { return URL(fileURLWithPath: custom) }
        return FileManager.default.homeDirectoryForCurrentUser.appending(path: ".codex")
    }

    static var loginStatus: LoginStatus {
        guard let data = try? Data(contentsOf: home.appending(path: "auth.json")),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return LoginStatus(loggedIn: false, usesChatGPT: false)
        }
        let key = (json["OPENAI_API_KEY"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let tokens = json["tokens"] as? [String: Any]
        let chatGPT = tokens?["refresh_token"] != nil || tokens?["access_token"] != nil || tokens?["id_token"] != nil
        return LoginStatus(loggedIn: chatGPT || !key.isEmpty, usesChatGPT: chatGPT)
    }

    /// CLI installed and signed in: coding agents may use OpenAI models.
    static var isConnected: Bool { isInstalled && loginStatus.loggedIn }

    /// Piko keeps the Codex thread in the chat's session field with this prefix, so a Claude session id is never
    /// handed to Codex (or the other way round) when the agent's model changes.
    static let sessionPrefix = "codex:"

    static func thread(fromSession id: String) -> String? {
        id.hasPrefix(sessionPrefix) ? String(id.dropFirst(sessionPrefix.count)) : nil
    }

    /// True when a resumed thread no longer exists (deleted, other Mac).
    static func isMissingThread(_ message: String) -> Bool {
        let lower = message.lowercased()
        return (lower.contains("thread") || lower.contains("session") || lower.contains("rollout") || lower.contains("conversation"))
            && (lower.contains("not found") || lower.contains("no such") || lower.contains("does not exist") || lower.contains("nicht gefunden"))
    }

    struct CodingSession {
        let project: URL
        /// Codex thread to continue; nil starts a new one.
        let resume: String?
        /// The user allowed changes and commands for this run (else Codex only reads).
        let canWrite: Bool
        /// Further writable folders (the agent's Piko folder, so team results land there).
        var writableDirs: [URL] = []
    }

    static func text(of turn: ClaudeTurn) -> String {
        guard !turn.images.isEmpty else { return turn.text }
        let list = turn.images.map { "[Angehängtes Bild: \($0.path)]" }.joined(separator: "\n")
        return turn.text.isEmpty ? list : turn.text + "\n\n" + list
    }

    /// The first message of a thread carries Piko's instructions (exec has no extra system prompt) and the chat so far.
    static func prompt(system: String, turns: [ClaudeTurn], agentName: String, resume: Bool) -> String {
        guard let last = turns.last else { return "" }
        if resume { return text(of: last) }
        var parts = ["<piko_anweisungen>\n\(system)\n</piko_anweisungen>"]
        let earlier = turns.dropLast().suffix(40)
        if !earlier.isEmpty {
            var history = earlier.map { "\($0.role == "user" ? "Nutzer" : agentName): \(text(of: $0))" }.joined(separator: "\n\n")
            if history.count > 60_000 { history = "…" + history.suffix(60_000) }
            parts.append("<bisheriger_verlauf>\n\(history)\n</bisheriger_verlauf>")
        }
        parts.append(text(of: last))
        return parts.joined(separator: "\n\n")
    }

    /// A TOML value for `-c key=value`: JSON strings are valid TOML basic strings once "/" stays unescaped.
    private static func toml(_ string: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [string], options: [.withoutEscapingSlashes])) ?? Data("[\"\"]".utf8)
        return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
    }

    /// The URL of Piko's ToolBridge session from its Claude Code `--mcp-config` JSON.
    static func bridgeURL(fromConfig config: String?) -> String? {
        guard let config, let json = try? JSONSerialization.jsonObject(with: Data(config.utf8)) as? [String: Any] else { return nil }
        return ((json["mcpServers"] as? [String: Any])?["piko"] as? [String: Any])?["url"] as? String
    }

    static func stream(model modelID: String, system: String, turns: [ClaudeTurn], agentName: String, effort: Effort,
                       coding: CodingSession, webSearch: Bool, bridgeURL: String?) -> AsyncThrowingStream<ClaudeStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            guard let exe = executable else {
                continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Codex ist auf diesem Mac nicht installiert. Mehr dazu in Einstellungen → Codex.")))
                return
            }
            var args = ["exec", "--json", "--skip-git-repo-check", "--model", modelID, "-C", coding.project.path,
                        "--sandbox", coding.canWrite ? "workspace-write" : "read-only",
                        "-c", "approval_policy=\"never\""]
            if coding.canWrite {
                // Skills are cloned from GitHub and renders may fetch fonts: allow the network inside the sandbox.
                args += ["-c", "sandbox_workspace_write.network_access=true"]
                for dir in coding.writableDirs where FileManager.default.fileExists(atPath: dir.path) { args += ["--add-dir", dir.path] }
            }
            args += ["-c", webSearch ? "web_search=\"live\"" : "web_search=\"disabled\""]
            switch effort {
            case .standard: break
            case .low: args += ["-c", "model_reasoning_effort=\"low\""]
            case .medium: args += ["-c", "model_reasoning_effort=\"medium\""]
            case .high: args += ["-c", "model_reasoning_effort=\"high\""]
            }
            if let bridgeURL {
                // Piko's own tools; they may wait for the user's OK or a helper's whole task, so give them time.
                args += ["-c", "mcp_servers.piko.url=\(toml(bridgeURL))",
                         "-c", "mcp_servers.piko.startup_timeout_sec=20",
                         "-c", "mcp_servers.piko.tool_timeout_sec=7200"]
            }
            if let resume = coding.resume { args += ["resume", resume] }
            // The prompt comes on stdin.
            args.append("-")

            let process = Process()
            process.executableURL = exe
            process.arguments = args
            process.currentDirectoryURL = coding.project
            var env = ProcessInfo.processInfo.environment
            // The npm build is a Node script: Node must be on the PATH even in a GUI app.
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
                if data.isEmpty { handle.readabilityHandler = nil } else { parser.feed(data) }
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
                let text = prompt(system: system, turns: turns, agentName: agentName, resume: coding.resume != nil)
                stdin.fileHandleForWriting.write(Data(text.utf8))
                try? stdin.fileHandleForWriting.close()
            } catch {
                continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Codex konnte nicht starten: \(error.localizedDescription)")))
            }
        }
    }

    /// Turns `codex exec --json` lines (thread.started, item.*, turn.completed …) into Piko's stream events.
    private final class LineParser: @unchecked Sendable {
        private let continuation: AsyncThrowingStream<ClaudeStreamEvent, Error>.Continuation
        private let lock = NSLock()
        private var buffer = Data()
        private var sawText = false
        private var done = false
        private var lastError = ""
        /// Items already reported as a tool row (started before completed).
        private var reported = Set<String>()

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
            let reason = lastError.isEmpty ? stderr.trimmingCharacters(in: .whitespacesAndNewlines) : lastError
            continuation.finish(throwing: ClaudeAPIError(status: nil, message: reason.isEmpty
                ? String(localized: "Codex hat ohne Antwort aufgehört (Code \(exitCode)).")
                : Self.friendly(String(reason.suffix(300)))))
        }

        private func yieldTool(_ id: String, _ name: String, _ input: [String: Any]) {
            let json = (try? JSONSerialization.data(withJSONObject: input)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
            continuation.yield(.toolActivity)
            continuation.yield(.externalTool(id: id, name: name, inputJSON: json))
        }

        private func handle(_ line: Data) {
            guard !done, let json = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else { return }
            switch json["type"] as? String {
            case "thread.started":
                continuation.yield(.started(model: nil, inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0))
                if let id = json["thread_id"] as? String { continuation.yield(.session(CodexClient.sessionPrefix + id)) }
            case "item.started", "item.updated", "item.completed":
                guard let item = json["item"] as? [String: Any] else { return }
                handleItem(item, completed: json["type"] as? String == "item.completed")
            case "turn.completed":
                done = true
                let usage = json["usage"] as? [String: Any] ?? [:]
                var end = TurnEnd(stopReason: "end_turn")
                end.outputTokens = usage["output_tokens"] as? Int ?? 0
                end.inputTokens = usage["input_tokens"] as? Int ?? 0
                continuation.yield(.finished(end))
                continuation.finish()
            case "turn.failed":
                done = true
                let message = (json["error"] as? [String: Any])?["message"] as? String ?? lastError
                continuation.finish(throwing: ClaudeAPIError(status: nil, message: Self.friendly(message)))
            case "error":
                // Often a passing note ("Reconnecting…"); it only counts if the run ends without an answer.
                lastError = json["message"] as? String ?? lastError
            default:
                break
            }
        }

        private func handleItem(_ item: [String: Any], completed: Bool) {
            let id = item["id"] as? String ?? UUID().uuidString
            switch item["type"] as? String ?? item["item_type"] as? String {
            case "agent_message", "assistant_message":
                guard completed, let text = item["text"] as? String, !text.isEmpty else { return }
                continuation.yield(.text(sawText ? "\n\n" + text : text))
                sawText = true
            case "reasoning":
                continuation.yield(.thinking)
            case "command_execution":
                if reported.insert(id).inserted { yieldTool(id, "Bash", ["command": item["command"] as? String ?? ""]) }
                if completed {
                    let exit = item["exit_code"] as? Int ?? 0
                    let failed = exit != 0 || (item["status"] as? String) == "failed" || (item["status"] as? String) == "declined"
                    continuation.yield(.toolResult(id: id, output: item["aggregated_output"] as? String ?? "", isError: failed))
                }
            case "file_change":
                guard completed else { return }
                for (index, change) in (item["changes"] as? [[String: Any]] ?? []).enumerated() {
                    let kind = change["kind"] as? String ?? "update"
                    yieldTool("\(id)-\(index)", kind == "add" ? "Write" : "Edit", ["file_path": change["path"] as? String ?? ""])
                }
            case "mcp_tool_call":
                let server = item["server"] as? String ?? ""
                // Piko's own tools show up through ToolBridge.
                guard server != "piko" else { return }
                if reported.insert(id).inserted {
                    yieldTool(id, "mcp__\(server)__\(item["tool"] as? String ?? "")", item["arguments"] as? [String: Any] ?? [:])
                }
                if completed {
                    let failed = (item["status"] as? String) == "failed"
                    let error = (item["error"] as? [String: Any])?["message"] as? String ?? ""
                    continuation.yield(.toolResult(id: id, output: error, isError: failed))
                }
            case "web_search":
                if reported.insert(id).inserted { yieldTool(id, "WebSearch", ["query": item["query"] as? String ?? ""]) }
            case "todo_list":
                // One row for the plan, when it first shows up.
                guard reported.insert(id).inserted else { return }
                let todos = (item["items"] as? [[String: Any]] ?? []).map {
                    ["content": $0["text"] as? String ?? "", "status": ($0["completed"] as? Bool ?? false) ? "completed" : "pending"]
                }
                yieldTool(id, "TodoWrite", ["todos": todos])
            case "error":
                lastError = item["message"] as? String ?? lastError
            default:
                break
            }
        }

        private static func friendly(_ message: String) -> String {
            let lower = message.lowercased()
            if lower.contains("login") || lower.contains("unauthorized") || lower.contains("401") || lower.contains("auth") {
                return String(localized: "Codex ist nicht (mehr) angemeldet. Führe im Terminal „codex login“ aus.")
            }
            if lower.contains("usage limit") || lower.contains("rate limit") || lower.contains("quota") {
                return String(localized: "Dein Codex-Limit ist gerade erreicht: \(message)")
            }
            return String(localized: "Codex: \(message)")
        }
    }
}
