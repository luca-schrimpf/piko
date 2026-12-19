import AppKit
import Foundation
import Observation

/// A ready-made server in the "Verbindungen" catalog.
struct ConnectionPreset: Identifiable {
    let connection: MCPConnection
    let label: String
    let blurb: String
    let icon: String
    let website: String
    /// A SKILL.md the service publishes for its server, offered alongside it.
    var skillURL: URL? = nil
    /// What to do once on the Mac before it works (local servers: install the app, switch its MCP server on).
    var setup: String? = nil
    /// Shown when the program is missing: how to get it.
    var install: String? = nil
    /// The service's own logo in the asset catalog (Logos/), drawn in place of `icon`.
    var logo: String? = nil

    var id: String { connection.name }
}

extension MCPConnection {
    static let craftwork = MCPConnection(name: "craftwork", url: "https://craftwork.design/api/mcp")
    /// Built into Roblox Studio (docs: create.roblox.com/docs/studio/mcp).
    static let roblox = MCPConnection(name: "roblox", url: "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP")
    /// Blender Lab's official server; talks to the MCP add-on inside a running Blender.
    /// The Python package sits in the repository's mcp/ folder.
    static let blender = MCPConnection(name: "blender", url: "uvx --from git+https://projects.blender.org/lab/blender_mcp.git#subdirectory=mcp blender-mcp")

    /// Catalog commands that were wrong in an earlier Piko, with what replaces them.
    static let replaced: [String: String] = [
        "uvx --from git+https://projects.blender.org/lab/blender_mcp.git blender-mcp": blender.url,
    ]

    /// The same connection with an outdated catalog command brought up to date.
    var current: MCPConnection {
        guard let newer = Self.replaced[url] else { return self }
        return MCPConnection(name: name, url: newer)
    }
    /// ElevenLabs' hosted server: sign in once in the browser, no API key.
    static let elevenlabs = MCPConnection(name: "elevenlabs", url: "https://api.elevenlabs.io/v1/mcp")

    static let catalog: [ConnectionPreset] = [
        ConnectionPreset(connection: .higgsfield, label: "Higgsfield",
                         blurb: String(localized: "Videos, Bilder und Stimmen – auch aus deinen Referenzvideos und Fotos. Kostet Credits aus deinem Higgsfield-Abo."),
                         icon: "film", website: "https://higgsfield.ai", logo: "LogoHiggsfield"),
        ConnectionPreset(connection: .craftwork, label: "Craftwork",
                         blurb: String(localized: "Design-Ressourcen: UI-Kits, Icons, Schriften, Mockups, 3D und animierte React-Komponenten. Kostenloses Konto: 5 Premium-Downloads im Monat."),
                         icon: "paintpalette", website: "https://craftwork.design/mcp",
                         skillURL: URL(string: "https://craftwork.design/SKILL.md"), logo: "LogoCraftwork"),
        ConnectionPreset(connection: .roblox, label: "Roblox Studio",
                         blurb: String(localized: "Dein Spiel in Roblox Studio: Skripte schreiben, Objekte bauen, Modelle und Sounds einfügen oder hochladen, Luau ausführen und im Play-Modus testen."),
                         icon: "gamecontroller", website: "https://create.roblox.com/docs/studio/mcp",
                         setup: String(localized: "Einmal in Roblox Studio: Assistant öffnen → „…“ → „Manage MCP Servers“ → „Enable Studio as MCP server“ anschalten. Studio muss offen sein, während der Agent arbeitet. Damit er eigene Modelle hochladen darf: unten rechts „MCP“ → „MCP Permissions“ und dort einen Upload-Ordner freigeben."),
                         install: String(localized: "Roblox Studio ist nicht installiert. Lade es auf create.roblox.com herunter und öffne es einmal."),
                         logo: "LogoRobloxStudio"),
        ConnectionPreset(connection: .blender, label: "Blender",
                         blurb: String(localized: "3D-Objekte in Blender bauen und ändern, Materialien setzen, rendern und als FBX oder OBJ exportieren – zum Beispiel für Roblox."),
                         icon: "cube", website: "https://www.blender.org/lab/mcp-server/",
                         setup: String(localized: "Einmal in Blender (ab 5.1): Einstellungen → „Get Extensions“ → Repository „https://lab.blender.org/“ hinzufügen, dann das Add-on „MCP“ installieren und anschalten. Blender muss offen sein, während der Agent arbeitet."),
                         install: String(localized: "Für Blender braucht Piko das Programm „uv“. Im Terminal: brew install uv – danach „Erneut prüfen“."),
                         logo: "LogoBlender"),
        ConnectionPreset(connection: .elevenlabs, label: "ElevenLabs",
                         blurb: String(localized: "Soundeffekte, Musik, Stimmen und Sprachausgabe – zum Beispiel Sounds für dein Spiel. Kostet Credits aus deinem ElevenLabs-Konto."),
                         icon: "waveform", website: "https://elevenlabs.io/mcp", logo: "LogoElevenLabs"),
    ]

    static func preset(_ name: String) -> ConnectionPreset? { catalog.first { $0.connection.name == name } }
}

/// One server in Piko's list. Agents keep their own list of names (`Agent.connections`); this holds the rest.
struct ConnectionEntry: Codable, Identifiable, Hashable {
    var name: String
    var url: String
    /// Paused: no agent gets it until it is switched back on.
    var paused = false
    var added = Date.now

    var id: String { name }
    var connection: MCPConnection { MCPConnection(name: name, url: url) }
    var preset: ConnectionPreset? { MCPConnection.preset(name) }
    var label: String { connection.label }
    var icon: String { preset?.icon ?? "link" }
    var logo: String? { preset?.logo }
}

enum ConnectionState: String, Codable {
    case unknown, connected, needsAuth, failed

    init(claudeStatus: String) {
        switch claudeStatus {
        case "connected": self = .connected
        case "needs-auth": self = .needsAuth
        case "failed": self = .failed
        default: self = .unknown
        }
    }
}

/// What Piko last learned about a server: from "Prüfen" or from the start of any chat that uses it.
struct ConnectionInfo: Codable {
    var state: ConnectionState = .unknown
    /// Tool names without the mcp__<name>__ prefix.
    var tools: [String] = []
    var checked: Date?
    /// Calls per tool, counted in chats.
    var uses: [String: Int] = [:]
}

/// The servers in the "Verbindungen" section, saved in ~/Library/Application Support/Piko/Connections.json.
/// Claude Code does the connecting and keeps each sign-in in the Keychain; Piko only asks it how things stand.
@MainActor @Observable
final class ConnectionLibrary {
    static let shared = ConnectionLibrary()

    private(set) var servers: [ConnectionEntry] = []
    private(set) var info: [String: ConnectionInfo] = [:]
    private(set) var checking: Set<String> = []
    /// Servers whose sign-in was opened in Terminal: checked again when Piko comes back to the front.
    private var signingIn: Set<String> = []

    private struct Stored: Codable {
        var servers: [ConnectionEntry]
        var info: [String: ConnectionInfo]
    }

    nonisolated static var file: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Piko/Connections.json")
    }

    private init() {
        if let data = try? Data(contentsOf: Self.file), let stored = try? JSONDecoder().decode(Stored.self, from: data) {
            servers = stored.servers
            info = stored.info
            var fixed = false
            for index in servers.indices {
                let newer = servers[index].connection.current.url
                if newer != servers[index].url {
                    servers[index].url = newer
                    info[servers[index].name] = nil
                    fixed = true
                }
            }
            if fixed { save() }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in ConnectionLibrary.shared.recheckSignIns() }
        }
    }

    private func save() {
        try? FileManager.default.createDirectory(at: Self.file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(Stored(servers: servers, info: info)) { try? data.write(to: Self.file, options: .atomic) }
    }

    func entry(_ name: String) -> ConnectionEntry? { servers.first { $0.name == name } }
    func isPaused(_ name: String) -> Bool { entry(name)?.paused ?? false }
    func state(_ name: String) -> ConnectionState { info[name]?.state ?? .unknown }

    /// Adds servers agents already use (before this list existed, or set up by a template).
    func adopt(_ connections: [MCPConnection]) {
        var changed = false
        for connection in connections where entry(connection.name) == nil {
            servers.append(ConnectionEntry(name: connection.name, url: connection.url))
            changed = true
        }
        if changed { save() }
    }

    @discardableResult
    func add(_ connection: MCPConnection) -> ConnectionEntry {
        if let existing = entry(connection.name) { return existing }
        let entry = ConnectionEntry(name: connection.name, url: connection.url)
        servers.append(entry)
        save()
        Task { await check(entry.name) }
        return entry
    }

    func setPaused(_ name: String, _ paused: Bool) {
        guard let index = servers.firstIndex(where: { $0.name == name }) else { return }
        servers[index].paused = paused
        save()
    }

    /// Takes the server off every agent and out of the list, and drops Claude Code's entry for it in ~/Piko.
    func remove(_ name: String, from agents: [Agent]) {
        for agent in agents where agent.connections.contains(where: { $0.name == name }) {
            agent.connections.removeAll { $0.name == name }
        }
        servers.removeAll { $0.name == name }
        info[name] = nil
        save()
        guard let claude = ClaudeCodeClient.executable else { return }
        let process = Process()
        process.executableURL = claude
        process.arguments = ["mcp", "remove", "--scope", "local", name]
        process.currentDirectoryURL = Workspace.base
        process.environment = ClaudeCodeClient.environment()
        process.standardOutput = Pipe()
        process.standardError = Pipe()
        try? process.run()
    }

    /// From the start of a chat: how Claude Code found the server and which tools it offers.
    func record(name: String, status: String, tools: [String]) {
        guard entry(name) != nil else { return }
        var current = info[name] ?? ConnectionInfo()
        current.state = ConnectionState(claudeStatus: status)
        if current.state == .connected { current.tools = tools }
        current.checked = .now
        info[name] = current
        save()
    }

    /// Counts a call to one of a server's tools (`mcp__<name>__<tool>`).
    func noteUse(tool: String) {
        guard tool.hasPrefix("mcp__") else { return }
        for entry in servers where tool.hasPrefix(entry.connection.toolPrefix) {
            let short = String(tool.dropFirst(entry.connection.toolPrefix.count))
            info[entry.name, default: ConnectionInfo()].uses[short, default: 0] += 1
            save()
            return
        }
    }

    /// Opens the sign-in in Terminal and checks again once Piko is back in front.
    func signIn(_ name: String) {
        guard let entry = entry(name) else { return }
        signingIn.insert(name)
        entry.connection.openLogin()
    }

    private func recheckSignIns() {
        let names = signingIn
        guard !names.isEmpty else { return }
        Task {
            for name in names {
                await check(name)
                if state(name) == .connected { signingIn.remove(name) }
            }
        }
    }

    func check(_ name: String) async {
        guard let entry = entry(name), !checking.contains(name) else { return }
        checking.insert(name)
        defer { checking.remove(name) }
        guard let result = await Self.probe(entry.connection) else {
            info[name, default: ConnectionInfo()].state = .failed
            info[name, default: ConnectionInfo()].checked = .now
            save()
            return
        }
        record(name: name, status: result.status, tools: result.tools)
    }

    /// Checks the servers Piko knows nothing about yet.
    func checkUnknown() {
        for entry in servers where info[entry.name]?.checked == nil {
            Task { await check(entry.name) }
        }
    }

    // MARK: Asking Claude Code

    /// Starts Claude Code with just this server and reads its first event, which says whether the server came up
    /// and which tools it offers; then stops it, before the model answers.
    nonisolated static func probe(_ connection: MCPConnection) async -> (status: String, tools: [String])? {
        guard let exe = ClaudeCodeClient.executable, connection.missingProgram == nil,
              let config = MCPConnection.config([connection], merging: nil) else { return nil }
        return await withCheckedContinuation { continuation in
            let once = Once(continuation)
            let process = Process()
            process.executableURL = exe
            process.arguments = ["-p", "--output-format", "stream-json", "--verbose", "--model", "haiku",
                                 "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
                                 "--system-prompt", "Antworte nur mit OK.", "--permission-mode", "dontAsk",
                                 "--mcp-config", config]
            try? FileManager.default.createDirectory(at: Workspace.base, withIntermediateDirectories: true)
            process.currentDirectoryURL = Workspace.base
            var env = ClaudeCodeClient.environment()
            // A local server may first download itself (uvx, npx).
            env["MCP_TIMEOUT"] = connection.isLocal ? "40000" : "20000"
            env["PATH"] = [exe.deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
                           env["PATH"] ?? ""].joined(separator: ":")
            process.environment = env
            let stdin = Pipe(), stdout = Pipe()
            process.standardInput = stdin
            process.standardOutput = stdout
            process.standardError = Pipe()
            let prefix = connection.toolPrefix
            stdout.fileHandleForReading.readabilityHandler = { handle in
                let data = handle.availableData
                guard !data.isEmpty else { handle.readabilityHandler = nil; return }
                for line in once.lines(data) {
                    guard let json = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
                          json["type"] as? String == "system", json["subtype"] as? String == "init" else { continue }
                    let server = (json["mcp_servers"] as? [[String: Any]] ?? []).first { $0["name"] as? String == connection.name }
                    let tools = (json["tools"] as? [String] ?? []).filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) }
                    once.finish((server?["status"] as? String ?? "failed", tools))
                    handle.readabilityHandler = nil
                    if process.isRunning { process.terminate() }
                    return
                }
            }
            process.terminationHandler = { _ in once.finish(nil) }
            do {
                try process.run()
                stdin.fileHandleForWriting.write(Data("OK".utf8))
                try? stdin.fileHandleForWriting.close()
            } catch {
                once.finish(nil)
                return
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + (connection.isLocal ? 60 : 45)) {
                if process.isRunning { process.terminate() }
                once.finish(nil)
            }
        }
    }

    /// Resumes the probe exactly once and splits stdout into lines. Used from background threads.
    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<(status: String, tools: [String])?, Never>?
        private var buffer = Data()

        init(_ continuation: CheckedContinuation<(status: String, tools: [String])?, Never>) { self.continuation = continuation }

        func finish(_ value: (status: String, tools: [String])?) {
            lock.lock()
            let pending = continuation
            continuation = nil
            lock.unlock()
            pending?.resume(returning: value)
        }

        func lines(_ data: Data) -> [Data] {
            lock.lock(); defer { lock.unlock() }
            buffer.append(data)
            var lines: [Data] = []
            while let newline = buffer.firstIndex(of: 0x0A) {
                lines.append(Data(buffer[buffer.startIndex..<newline]))
                buffer.removeSubrange(buffer.startIndex...newline)
            }
            return lines
        }
    }

    // MARK: Adding your own

    struct CheckError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// Asks an address whether it is an MCP server: one that wants a sign-in answers 401, an open one answers.
    nonisolated static func looksLikeServer(_ url: String) async throws {
        guard let address = URL(string: url) else { throw CheckError(message: String(localized: "Das ist keine gültige Adresse.")) }
        var request = URLRequest(url: address, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        request.httpBody = Data(#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"Piko","version":"1"}}}"#.utf8)
        let response: URLResponse
        do {
            (_, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw CheckError(message: String(localized: "Die Adresse ist nicht erreichbar: \(error.localizedDescription)"))
        }
        let http = response as? HTTPURLResponse
        let code = http?.statusCode ?? 0
        let type = (http?.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
        let wantsSignIn = code == 401 && http?.value(forHTTPHeaderField: "WWW-Authenticate") != nil
        let answers = (200..<300).contains(code) && (type.contains("json") || type.contains("event-stream"))
        guard wantsSignIn || answers else {
            throw CheckError(message: String(localized: "Unter dieser Adresse antwortet kein MCP-Server (Antwort \(code)). Oft steht die richtige Adresse in der Anleitung des Dienstes und endet auf /mcp."))
        }
    }

    /// Downloads a service's SKILL.md into a temporary skill folder, to show in the import sheet.
    nonisolated static func downloadSkill(_ url: URL) async throws -> SkillCandidate {
        let (data, response) = try await URLSession.shared.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200, let text = String(data: data, encoding: .utf8),
              text.hasPrefix("---") else {
            throw CheckError(message: String(localized: "Der Skill ließ sich gerade nicht laden."))
        }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("PikoSkillImport-\(UUID().uuidString)/skill", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try text.write(to: folder.appendingPathComponent("SKILL.md"), atomically: true, encoding: .utf8)
        guard let candidate = SkillLibrary.candidates(in: folder, source: url.absoluteString, depth: 0).first else {
            throw CheckError(message: String(localized: "Der Skill ließ sich gerade nicht laden."))
        }
        return candidate
    }
}

extension Agent {
    /// Its connections that are not paused: the ones a chat gets.
    @MainActor var activeConnections: [MCPConnection] {
        connections.filter { !ConnectionLibrary.shared.isPaused($0.name) }
    }

    var usesSubscription: Bool { ModelCatalog.provider(for: modelID) == .claudeCode }

    /// Connections run through Claude Code: the Abo variant of its model.
    func switchToSubscription() {
        guard !usesSubscription else { return }
        modelID = ModelCatalog.model(for: ModelCatalog.subscriptionPrefix + modelID) != nil
            ? ModelCatalog.subscriptionPrefix + modelID : "abo:claude-opus-5-5"
    }
}
