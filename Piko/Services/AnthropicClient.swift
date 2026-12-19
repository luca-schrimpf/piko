import Foundation

/// One text turn of the stored conversation.
struct ClaudeTurn {
    let role: String // "user" or "assistant"
    let text: String
    /// Pictures the user attached to this turn.
    var images: [URL] = []
}

/// How one model call ended: what to append to the transcript and which tools to run.
struct TurnEnd {
    var stopReason: String?
    var outputTokens = 0
    /// Final input count when the provider reports it only at the end.
    var inputTokens: Int?
    /// Anthropic: the assistant's content blocks. OpenAI: the response's output items.
    var assistantItems: [[String: Any]] = []
    var toolCalls: [ToolCall] = []
    var webSearches = 0
    var container: String?
}

enum ClaudeStreamEvent {
    case started(model: String?, inputTokens: Int, cacheWriteTokens: Int, cacheReadTokens: Int)
    case thinking
    /// A tool (local or server-side search) is being prepared.
    case toolActivity
    case text(String)
    case finished(TurnEnd)
    /// Claude Code (coding agents): one of its own tools was called (Read, Edit, Bash, …).
    case externalTool(id: String, name: String, inputJSON: String)
    /// Claude Code (coding agents): what that tool returned.
    case toolResult(id: String, output: String, isError: Bool)
    /// Claude Code: the session this run belongs to (for `--resume`).
    case session(String)
    /// Claude Code: an outside MCP connection (Higgsfield …) is not available, e.g. status "needs-auth".
    case connectionProblem(name: String, status: String)
    /// Claude Code: how an outside connection came up at the start, and its tools (without the mcp__<name>__ prefix).
    case connectionStatus(name: String, status: String, tools: [String])
}

struct ClaudeAPIError: LocalizedError {
    let status: Int?
    let message: String
    var errorDescription: String? { message }
}

/// Minimal Messages API client over URLSession with SSE streaming (there is no official Swift SDK).
enum AnthropicClient {
    static let endpoint = URL(string: "https://api.anthropic.com/v1/messages")!
    static let apiVersion = "2026-10-21"
    static let fallbackBeta = "server-side-fallback-2026-07-01"
    /// Models without server-side refusal fallback.
    /// Models that take the server-side refusal fallback (the beta covers only these).
    static let fallbackModels: Set<String> = ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]
    /// Older models without the effort setting or the newer web search tool.
    static let legacyModels: Set<String> = ["claude-haiku-4-5"]

    static func messages(from turns: [ClaudeTurn]) -> [[String: Any]] {
        turns.map { turn in
            guard !turn.images.isEmpty else { return ["role": turn.role, "content": turn.text] }
            var content: [[String: Any]] = turn.images.compactMap(ImageAttachments.encoded).map {
                ["type": "image", "source": ["type": "base64", "media_type": $0.mediaType, "data": $0.base64]]
            }
            if !turn.text.isEmpty { content.append(["type": "text", "text": turn.text]) }
            return ["role": turn.role, "content": content]
        }
    }

    static func makeRequest(apiKey: String, model: String, system: String, messages: [[String: Any]], effort: Effort,
                            tools: [ToolSpec], webSearch: Bool, container: String?) throws -> URLRequest {
        var body: [String: Any] = [
            "model": model,
            "max_tokens": 64_000,
            "stream": true,
            "messages": messages,
            // Auto-caching: the history is append-only, so later turns read the cached prefix.
            "cache_control": ["type": "ephemeral"],
        ]
        if !system.isEmpty { body["system"] = system }
        if let value = effort.apiValue, !legacyModels.contains(model) { body["output_config"] = ["effort": value] }
        var toolList: [[String: Any]] = tools.map {
            ["name": $0.name, "description": $0.description, "input_schema": $0.schema, "strict": true]
        }
        if webSearch {
            toolList.append(["type": legacyModels.contains(model) ? "web_search_20250305" : "web_search_20260318", "name": "web_search"])
        }
        if !toolList.isEmpty { body["tools"] = toolList }
        if let container { body["container"] = container }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 600
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(apiKey, forHTTPHeaderField: "x-api-key")
        request.setValue(apiVersion, forHTTPHeaderField: "anthropic-version")
        if fallbackModels.contains(model) {
            // If a safety classifier declines, the API re-runs the turn on a fallback model it picks.
            body["fallbacks"] = "default"
            request.setValue(fallbackBeta, forHTTPHeaderField: "anthropic-beta")
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return request
    }

    static func stream(apiKey: String, model: String, system: String, messages: [[String: Any]], effort: Effort,
                       tools: [ToolSpec], webSearch: Bool, container: String?) -> AsyncThrowingStream<ClaudeStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let request = try makeRequest(apiKey: apiKey, model: model, system: system, messages: messages, effort: effort,
                                                  tools: tools, webSearch: webSearch, container: container)
                    let bytes = try await open(request)
                    var end = TurnEnd()
                    // Content blocks by index, rebuilt from the stream so they can be sent back unchanged.
                    var blocks: [Int: [String: Any]] = [:]
                    var partialJSON: [Int: String] = [:]

                    for try await line in bytes.lines {
                        guard line.hasPrefix("data:") else { continue }
                        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                        guard let data = payload.data(using: .utf8),
                              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                              let type = object["type"] as? String else { continue }

                        switch type {
                        case "message_start":
                            let message = object["message"] as? [String: Any]
                            let usage = message?["usage"] as? [String: Any]
                            if let container = (message?["container"] as? [String: Any])?["id"] as? String { end.container = container }
                            continuation.yield(.started(
                                model: message?["model"] as? String,
                                inputTokens: usage?["input_tokens"] as? Int ?? 0,
                                cacheWriteTokens: usage?["cache_creation_input_tokens"] as? Int ?? 0,
                                cacheReadTokens: usage?["cache_read_input_tokens"] as? Int ?? 0))
                        case "content_block_start":
                            guard let index = object["index"] as? Int, let block = object["content_block"] as? [String: Any] else { break }
                            blocks[index] = block
                            let blockType = block["type"] as? String ?? ""
                            if blockType.contains("thinking") { continuation.yield(.thinking) }
                            if blockType == "tool_use" || blockType == "server_tool_use" {
                                partialJSON[index] = ""
                                continuation.yield(.toolActivity)
                            }
                        case "content_block_delta":
                            guard let index = object["index"] as? Int, let delta = object["delta"] as? [String: Any] else { break }
                            switch delta["type"] as? String {
                            case "text_delta":
                                let text = delta["text"] as? String ?? ""
                                let soFar = blocks[index]?["text"] as? String ?? ""
                                blocks[index]?["text"] = soFar + text
                                continuation.yield(.text(text))
                            case "thinking_delta":
                                let soFar = blocks[index]?["thinking"] as? String ?? ""
                                blocks[index]?["thinking"] = soFar + (delta["thinking"] as? String ?? "")
                            case "signature_delta":
                                blocks[index]?["signature"] = delta["signature"]
                            case "input_json_delta":
                                partialJSON[index, default: ""] += delta["partial_json"] as? String ?? ""
                            case "citations_delta":
                                if let citation = delta["citation"] {
                                    var list = blocks[index]?["citations"] as? [Any] ?? []
                                    list.append(citation)
                                    blocks[index]?["citations"] = list
                                }
                            default:
                                break
                            }
                        case "content_block_stop":
                            guard let index = object["index"] as? Int, let json = partialJSON[index] else { break }
                            let input = json.isEmpty ? [:] : ((try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any])
                            blocks[index]?["input"] = input ?? [:]
                            if blocks[index]?["type"] as? String == "tool_use" {
                                // Invalid JSON is passed on as such, so the tool answers with an error the model can fix.
                                end.toolCalls.append(ToolCall(id: blocks[index]?["id"] as? String ?? "",
                                                              name: blocks[index]?["name"] as? String ?? "",
                                                              argumentsJSON: input == nil ? "{invalid" : (json.isEmpty ? "{}" : json)))
                            }
                        case "message_delta":
                            let delta = object["delta"] as? [String: Any]
                            if let reason = delta?["stop_reason"] as? String { end.stopReason = reason }
                            if let container = (delta?["container"] as? [String: Any])?["id"] as? String { end.container = container }
                            if let usage = object["usage"] as? [String: Any] {
                                if let out = usage["output_tokens"] as? Int { end.outputTokens = out }
                                if let input = usage["input_tokens"] as? Int { end.inputTokens = input }
                                if let searches = (usage["server_tool_use"] as? [String: Any])?["web_search_requests"] as? Int {
                                    end.webSearches = searches
                                }
                            }
                        case "message_stop":
                            end.assistantItems = blocks.keys.sorted().compactMap { blocks[$0] }
                            continuation.yield(.finished(end))
                        case "error":
                            let error = object["error"] as? [String: Any]
                            throw ClaudeAPIError(status: nil, message: friendlyMessage(
                                status: nil, type: error?["type"] as? String, detail: error?["message"] as? String))
                        default:
                            break
                        }
                    }
                    continuation.finish()
                } catch let error as URLError where error.code != .cancelled {
                    continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Keine Verbindung zu Anthropic: \(error.localizedDescription)")))
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// Opens the stream; retries overload and rate-limit answers twice with backoff.
    private static func open(_ request: URLRequest) async throws -> URLSession.AsyncBytes {
        var attempt = 0
        while true {
            let (bytes, response) = try await URLSession.shared.bytes(for: request)
            guard let http = response as? HTTPURLResponse else {
                throw ClaudeAPIError(status: nil, message: String(localized: "Unerwartete Antwort vom Server."))
            }
            if http.statusCode == 200 { return bytes }

            var body = Data()
            for try await byte in bytes {
                body.append(byte)
                if body.count > 64_000 { break }
            }
            if [429, 500, 502, 503, 504, 529].contains(http.statusCode), attempt < 2 {
                attempt += 1
                let retryAfter = http.value(forHTTPHeaderField: "retry-after").flatMap(Double.init)
                try await Task.sleep(for: .seconds(min(retryAfter ?? pow(2, Double(attempt)), 20)))
                continue
            }
            let error = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["error"] as? [String: Any]
            throw ClaudeAPIError(status: http.statusCode, message: friendlyMessage(
                status: http.statusCode, type: error?["type"] as? String, detail: error?["message"] as? String))
        }
    }

    static func friendlyMessage(status: Int?, type: String?, detail: String?) -> String {
        let detail = detail ?? ""
        if detail.localizedCaseInsensitiveContains("credit balance") {
            return String(localized: "Dein Anthropic-Guthaben ist aufgebraucht. Lade es in der Anthropic-Console unter „Plans & Billing“ auf, dann klappt es.")
        }
        switch (status, type) {
        case (401, _), (_, "authentication_error"):
            return String(localized: "Dein Anthropic-Key wurde abgelehnt. Prüfe ihn in den Einstellungen (⌘,).")
        case (403, _), (_, "permission_error"):
            return String(localized: "Dein Key hat keinen Zugriff darauf. \(detail)")
        case (429, _), (_, "rate_limit_error"):
            return String(localized: "Gerade zu viele Anfragen. Warte kurz und versuch es nochmal.")
        case (529, _), (_, "overloaded_error"):
            return String(localized: "Claude ist gerade überlastet. Versuch es gleich nochmal.")
        case (400, _), (_, "invalid_request_error"):
            return String(localized: "Anthropic hat die Anfrage abgelehnt: \(detail)")
        default:
            let code = status.map { "Fehler \($0)" } ?? "Fehler"
            return detail.isEmpty ? "\(code) bei Anthropic." : "\(code): \(detail)"
        }
    }
}
