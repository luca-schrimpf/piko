import Foundation
import Network

/// A tiny MCP server on 127.0.0.1 so "Claude (Abo)" – the local Claude Code – can use Piko's own tools
/// (files, memory, reminders, Mac control, other agents). Every chat turn gets its own secret URL.
@MainActor
final class ToolBridge {
    static let shared = ToolBridge()

    struct Session {
        let tools: [ToolSpec]
        let run: @MainActor (ToolCall) async -> (String, Bool)
    }

    private var sessions: [String: Session] = [:]
    private var listener: NWListener?
    private var port: UInt16?
    private let queue = DispatchQueue(label: "app.piko.toolbridge")

    /// Opens a session and returns the `--mcp-config` JSON for Claude Code.
    func open(tools: [ToolSpec], run: @escaping @MainActor (ToolCall) async -> (String, Bool)) async throws -> (config: String, token: String) {
        let port = try await ensureListening()
        let token = UUID().uuidString + UUID().uuidString
        sessions[token] = Session(tools: tools, run: run)
        let config: [String: Any] = ["mcpServers": ["piko": ["type": "http", "url": "http://127.0.0.1:\(port)/mcp/\(token)"]]]
        let data = try JSONSerialization.data(withJSONObject: config)
        return (String(decoding: data, as: UTF8.self), token)
    }

    func close(_ token: String) {
        sessions[token] = nil
    }

    private func ensureListening() async throws -> UInt16 {
        if let port, listener != nil { return port }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { return }
            HTTPConnection(connection: connection, queue: self.queue) { request in
                await self.handle(request)
            }.start()
        }
        let port: UInt16 = try await withCheckedThrowingContinuation { continuation in
            var resumed = false
            listener.stateUpdateHandler = { state in
                guard !resumed else { return }
                switch state {
                case .ready:
                    resumed = true
                    continuation.resume(returning: listener.port?.rawValue ?? 0)
                case .failed(let error):
                    resumed = true
                    continuation.resume(throwing: error)
                default:
                    break
                }
            }
            listener.start(queue: queue)
        }
        self.listener = listener
        self.port = port
        return port
    }

    // MARK: MCP (JSON-RPC over HTTP POST, plain JSON answers)

    fileprivate func handle(_ request: HTTPRequest) async -> HTTPResponse {
        let parts = request.path.split(separator: "/")
        guard parts.count == 2, parts[0] == "mcp", let session = sessions[String(parts[1])] else {
            return HTTPResponse(status: 404, body: Data())
        }
        switch request.method {
        case "POST": break
        case "DELETE": return HTTPResponse(status: 200, body: Data())
        default: return HTTPResponse(status: 405, body: Data())
        }
        guard let json = try? JSONSerialization.jsonObject(with: request.body) else {
            return Self.json(["jsonrpc": "2.0", "id": NSNull(), "error": ["code": -32700, "message": "Parse error"]])
        }
        if let batch = json as? [[String: Any]] {
            var answers: [[String: Any]] = []
            for message in batch {
                if let answer = await answer(message, session: session) { answers.append(answer) }
            }
            return answers.isEmpty ? HTTPResponse(status: 202, body: Data()) : Self.json(answers)
        }
        guard let message = json as? [String: Any] else { return HTTPResponse(status: 400, body: Data()) }
        guard let answer = await answer(message, session: session) else { return HTTPResponse(status: 202, body: Data()) }
        return Self.json(answer)
    }

    private func answer(_ message: [String: Any], session: Session) async -> [String: Any]? {
        // Notifications and responses carry no id and need no answer.
        guard let id = message["id"], let method = message["method"] as? String else { return nil }
        let params = message["params"] as? [String: Any] ?? [:]
        func result(_ value: [String: Any]) -> [String: Any] { ["jsonrpc": "2.0", "id": id, "result": value] }

        switch method {
        case "initialize":
            return result([
                "protocolVersion": params["protocolVersion"] as? String ?? "2025-06-18",
                "capabilities": ["tools": ["listChanged": false]],
                "serverInfo": ["name": "piko", "version": "1.0"],
            ])
        case "ping":
            return result([:])
        case "tools/list":
            return result(["tools": session.tools.map { ["name": $0.name, "description": $0.description, "inputSchema": $0.schema] }])
        case "tools/call":
            let name = params["name"] as? String ?? ""
            guard session.tools.contains(where: { $0.name == name }) else {
                return result(["content": [["type": "text", "text": "Unbekanntes Werkzeug \(name)"]], "isError": true])
            }
            let arguments = params["arguments"] as? [String: Any] ?? [:]
            let argumentsJSON = (try? JSONSerialization.data(withJSONObject: arguments)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
            let (text, isError) = await session.run(ToolCall(id: UUID().uuidString, name: name, argumentsJSON: argumentsJSON))
            return result(["content": [["type": "text", "text": text]], "isError": isError])
        default:
            return ["jsonrpc": "2.0", "id": id, "error": ["code": -32601, "message": "Method not found: \(method)"]]
        }
    }

    private static func json(_ value: Any) -> HTTPResponse {
        let body = (try? JSONSerialization.data(withJSONObject: value)) ?? Data()
        return HTTPResponse(status: 200, body: body, contentType: "application/json")
    }
}

// MARK: Minimal HTTP/1.1 (keep-alive, Content-Length bodies)

fileprivate struct HTTPRequest: Sendable {
    let method: String
    let path: String
    let body: Data
}

fileprivate struct HTTPResponse: Sendable {
    let status: Int
    let body: Data
    var contentType: String?
}

fileprivate final class HTTPConnection: @unchecked Sendable {
    private let connection: NWConnection
    private let queue: DispatchQueue
    private let handler: @Sendable (HTTPRequest) async -> HTTPResponse
    private var buffer = Data()

    init(connection: NWConnection, queue: DispatchQueue, handler: @escaping @Sendable (HTTPRequest) async -> HTTPResponse) {
        self.connection = connection
        self.queue = queue
        self.handler = handler
    }

    func start() {
        connection.start(queue: queue)
        receive()
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [self] data, _, isComplete, error in
            if let data { buffer.append(data) }
            if isComplete || error != nil, buffer.range(of: Data("\r\n\r\n".utf8)) == nil {
                connection.cancel()
                return
            }
            process()
        }
    }

    /// Answers the next complete request, or waits for more data. Returns false if nothing was complete.
    @discardableResult
    private func process() -> Bool {
        guard let request = takeRequest() else {
            receive()
            return false
        }
        Task {
            let response = await handler(request)
            self.queue.async { self.send(response) }
        }
        return true
    }

    /// Parses one complete request from the buffer, if there is one.
    private func takeRequest() -> HTTPRequest? {
        guard let headerEnd = buffer.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let head = String(decoding: buffer[buffer.startIndex..<headerEnd.lowerBound], as: UTF8.self)
        let lines = head.components(separatedBy: "\r\n")
        let start = lines.first?.split(separator: " ") ?? []
        var length = 0
        for line in lines.dropFirst() {
            let pair = line.split(separator: ":", maxSplits: 1)
            if pair.count == 2, pair[0].lowercased() == "content-length" {
                length = Int(pair[1].trimmingCharacters(in: .whitespaces)) ?? 0
            }
        }
        let bodyStart = headerEnd.upperBound
        guard buffer.distance(from: bodyStart, to: buffer.endIndex) >= length else { return nil }
        let bodyEnd = buffer.index(bodyStart, offsetBy: length)
        let body = Data(buffer[bodyStart..<bodyEnd])
        buffer = Data(buffer[bodyEnd...])
        let path = start.count > 1 ? String(start[1]).components(separatedBy: "?")[0] : "/"
        return HTTPRequest(method: start.first.map(String.init) ?? "", path: path, body: body)
    }

    private func send(_ response: HTTPResponse) {
        let reason = [200: "OK", 202: "Accepted", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed"][response.status] ?? "OK"
        var head = "HTTP/1.1 \(response.status) \(reason)\r\nContent-Length: \(response.body.count)\r\nConnection: keep-alive\r\n"
        if let type = response.contentType { head += "Content-Type: \(type)\r\n" }
        if response.status == 405 { head += "Allow: POST, DELETE\r\n" }
        head += "\r\n"
        connection.send(content: Data(head.utf8) + response.body, completion: .contentProcessed { [self] error in
            if error != nil {
                connection.cancel()
            } else {
                process()
            }
        })
    }
}
