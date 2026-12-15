import Foundation

/// Minimal OpenAI Responses API client (POST /v1/responses) with SSE streaming.
/// Emits the same events as `AnthropicClient`, so the runtime treats both providers alike.
enum OpenAIClient {
    static let endpoint = URL(string: "https://api.openai.com/v1/responses")!

    static func input(from turns: [ClaudeTurn]) -> [[String: Any]] {
        turns.map { turn in
            guard !turn.images.isEmpty, turn.role == "user" else { return ["role": turn.role, "content": turn.text] }
            var content: [[String: Any]] = turn.images.compactMap(ImageAttachments.encoded).map {
                ["type": "input_image", "image_url": "data:\($0.mediaType);base64,\($0.base64)"]
            }
            if !turn.text.isEmpty { content.append(["type": "input_text", "text": turn.text]) }
            return ["role": turn.role, "content": content]
        }
    }

    static func makeRequest(apiKey: String, model: String, system: String, input: [[String: Any]], effort: Effort,
                            tools: [ToolSpec], webSearch: Bool) throws -> URLRequest {
        var body: [String: Any] = [
            "model": model,
            "stream": true,
            // Stateless: Piko keeps the history; reasoning items then carry encrypted content to send back.
            "store": false,
            "max_output_tokens": 64_000,
            "input": input,
        ]
        if !system.isEmpty { body["instructions"] = system }
        if let value = effort.apiValue { body["reasoning"] = ["effort": value] }
        var toolList: [[String: Any]] = tools.map {
            ["type": "function", "name": $0.name, "description": $0.description, "parameters": $0.schema, "strict": true]
        }
        if webSearch { toolList.append(["type": "web_search"]) }
        if !toolList.isEmpty { body["tools"] = toolList }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 600
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return request
    }

    static func stream(apiKey: String, model: String, system: String, input: [[String: Any]], effort: Effort,
                       tools: [ToolSpec], webSearch: Bool) -> AsyncThrowingStream<ClaudeStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let request = try makeRequest(apiKey: apiKey, model: model, system: system, input: input, effort: effort,
                                                  tools: tools, webSearch: webSearch)
                    let bytes = try await open(request)
                    var announcedThinking = false

                    for try await line in bytes.lines {
                        guard line.hasPrefix("data:") else { continue }
                        let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                        guard payload != "[DONE]",
                              let data = payload.data(using: .utf8),
                              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                              let type = object["type"] as? String else { continue }
                        let response = object["response"] as? [String: Any]

                        switch type {
                        case "response.output_text.delta":
                            if let text = object["delta"] as? String { continuation.yield(.text(text)) }
                        case let t where t.hasPrefix("response.reasoning") && !announcedThinking:
                            announcedThinking = true
                            continuation.yield(.thinking)
                        case "response.output_item.added":
                            let itemType = (object["item"] as? [String: Any])?["type"] as? String ?? ""
                            if itemType == "function_call" || itemType == "web_search_call" { continuation.yield(.toolActivity) }
                        case "response.completed", "response.incomplete":
                            let usage = response?["usage"] as? [String: Any]
                            let input = usage?["input_tokens"] as? Int ?? 0
                            let cached = (usage?["input_tokens_details"] as? [String: Any])?["cached_tokens"] as? Int ?? 0
                            let output = usage?["output_tokens"] as? Int ?? 0
                            // OpenAI counts cached tokens inside input_tokens; split them like Anthropic does.
                            continuation.yield(.started(model: response?["model"] as? String,
                                                        inputTokens: max(0, input - cached),
                                                        cacheWriteTokens: 0, cacheReadTokens: cached))
                            var reason: String? = "end_turn"
                            if type == "response.incomplete" {
                                let why = (response?["incomplete_details"] as? [String: Any])?["reason"] as? String
                                reason = why == "max_output_tokens" ? "max_tokens" : (why == "content_filter" ? "refusal" : why)
                            }
                            // The finished output items are the source of truth for tool calls and the transcript.
                            let items = response?["output"] as? [[String: Any]] ?? []
                            var end = TurnEnd(stopReason: reason, outputTokens: output, assistantItems: items)
                            for item in items {
                                switch item["type"] as? String {
                                case "function_call":
                                    end.toolCalls.append(ToolCall(id: item["call_id"] as? String ?? "",
                                                                  name: item["name"] as? String ?? "",
                                                                  argumentsJSON: item["arguments"] as? String ?? "{}"))
                                case "web_search_call":
                                    end.webSearches += 1
                                default:
                                    break
                                }
                            }
                            if reason == "end_turn", !end.toolCalls.isEmpty { end.stopReason = "tool_use" }
                            continuation.yield(.finished(end))
                        case "response.failed":
                            let error = response?["error"] as? [String: Any]
                            throw ClaudeAPIError(status: nil, message: friendlyMessage(
                                status: nil, code: error?["code"] as? String, detail: error?["message"] as? String))
                        case "error":
                            let nested = object["error"] as? [String: Any]
                            throw ClaudeAPIError(status: nil, message: friendlyMessage(
                                status: nil, code: (object["code"] ?? nested?["code"]) as? String,
                                detail: (object["message"] ?? nested?["message"]) as? String))
                        default:
                            break
                        }
                    }
                    continuation.finish()
                } catch let error as URLError where error.code != .cancelled {
                    continuation.finish(throwing: ClaudeAPIError(status: nil, message: String(localized: "Keine Verbindung zu OpenAI: \(error.localizedDescription)")))
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// Opens the stream; retries overload and short rate-limit answers twice with backoff.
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
            let error = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["error"] as? [String: Any]
            let code = error?["code"] as? String
            let quotaProblem = code == "insufficient_quota" || code == "credit_balance_exhausted"
            if [429, 500, 502, 503].contains(http.statusCode), !quotaProblem, attempt < 2 {
                attempt += 1
                let retryAfter = http.value(forHTTPHeaderField: "retry-after").flatMap(Double.init)
                try await Task.sleep(for: .seconds(min(retryAfter ?? pow(2, Double(attempt)), 20)))
                continue
            }
            throw ClaudeAPIError(status: http.statusCode, message: friendlyMessage(
                status: http.statusCode, code: code, detail: error?["message"] as? String))
        }
    }

    static func friendlyMessage(status: Int?, code: String?, detail: String?) -> String {
        let detail = detail ?? ""
        if code == "insufficient_quota" || code == "credit_balance_exhausted" || detail.localizedCaseInsensitiveContains("quota") {
            return String(localized: "Dein OpenAI-Guthaben ist aufgebraucht. Lade es auf platform.openai.com unter „Billing“ auf, dann klappt es.")
        }
        switch (status, code) {
        case (401, _):
            return String(localized: "Dein OpenAI-Key wurde abgelehnt. Prüfe ihn in den Einstellungen (⌘,).")
        case (403, _):
            return String(localized: "OpenAI erlaubt diese Anfrage nicht. \(detail)")
        case (404, _), (_, "model_not_found"):
            return String(localized: "Dein OpenAI-Konto hat keinen Zugriff auf dieses Modell. \(detail)")
        case (429, _):
            return String(localized: "Gerade zu viele Anfragen an OpenAI. Warte kurz und versuch es nochmal.")
        case (503, _), (_, "server_is_overloaded"):
            return String(localized: "OpenAI ist gerade überlastet. Versuch es gleich nochmal.")
        case (400, _):
            return String(localized: "OpenAI hat die Anfrage abgelehnt: \(detail)")
        default:
            let prefix = status.map { "Fehler \($0)" } ?? "Fehler"
            return detail.isEmpty ? "\(prefix) bei OpenAI." : "\(prefix): \(detail)"
        }
    }
}
