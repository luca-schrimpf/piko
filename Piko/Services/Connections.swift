import AppKit
import Foundation

/// An outside MCP server an agent can use (e.g. Higgsfield for video). Only with "Claude (Abo)": Claude Code connects
/// to it and keeps the sign-in (OAuth) itself, so Piko never sees a token. Sign in once in Terminal:
/// `claude mcp add --transport http <name> <url>`, then `claude` → `/mcp` → Authenticate.
/// A local server (Roblox Studio, Blender) is a program on this Mac instead: `url` then holds its command line,
/// and Claude Code starts it over stdio. It needs no sign-in.
struct MCPConnection: Hashable, Identifiable {
    var name: String
    /// An https address, or for a local server the command line ("uvx some-server --flag").
    var url: String

    var id: String { name }

    /// Claude Code names the tools mcp__<name>__<tool>.
    var toolPrefix: String { "mcp__\(name)__" }

    static let higgsfield = MCPConnection(name: "higgsfield", url: "https://mcp.higgsfield.ai/mcp")
    /// Shown name: the catalog's ("Higgsfield", "Craftwork"), the name otherwise.
    var label: String { Self.preset(name)?.label ?? name }

    /// Lower-case letters, digits, - and _ only (Claude Code's server names), at most 40.
    static func cleanName(_ raw: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789-_")
        return String(raw.lowercased().replacingOccurrences(of: " ", with: "-").filter { allowed.contains($0) }.prefix(40))
    }

    /// A usable connection: a name other than Piko's own and an https address or a command line.
    static func make(name: String, url: String) -> MCPConnection? {
        let name = cleanName(name)
        let url = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name != "piko", !url.isEmpty, !url.contains("\n") else { return nil }
        if !isCommandLine(url) {
            guard let parsed = URL(string: url), parsed.scheme == "https", parsed.host() != nil else { return nil }
        } else {
            guard !commandParts(url).isEmpty else { return nil }
        }
        return MCPConnection(name: name, url: url)
    }

    /// A program on this Mac, started over stdio, rather than a server on the internet.
    var isLocal: Bool { Self.isCommandLine(url) }

    /// An address starts with a scheme ("https://…"); anything else is a command line, which may still contain
    /// addresses as arguments ("uvx --from git+https://…").
    static func isCommandLine(_ text: String) -> Bool {
        let first = text.split(separator: " ", maxSplits: 1).first.map(String.init) ?? text
        guard let range = first.range(of: "://") else { return true }
        let scheme = first[..<range.lowerBound]
        return scheme.isEmpty || !scheme.allSatisfy { $0.isLetter || $0.isNumber || "+-.".contains($0) } || scheme.contains("+")
    }

    /// The command line split into program and arguments; "…" and '…' keep spaces, a leading ~ is the home folder.
    static func commandParts(_ line: String) -> [String] {
        var parts: [String] = [], current = "", quote: Character?, started = false
        for char in line {
            if let open = quote {
                if char == open { quote = nil } else { current.append(char) }
            } else if char == "\"" || char == "'" {
                quote = char
                started = true
            } else if char == " " || char == "\t" {
                if started || !current.isEmpty { parts.append(current) }
                current = ""
                started = false
            } else {
                current.append(char)
            }
        }
        if started || !current.isEmpty { parts.append(current) }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return parts.map { $0 == "~" ? home : $0.hasPrefix("~/") ? home + $0.dropFirst() : $0 }
    }

    /// Where programs live that a Mac app's own PATH leaves out (Homebrew, uv, npm, cargo).
    static var searchPath: [String] {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ["/opt/homebrew/bin", "/usr/local/bin", "\(home)/.local/bin", "\(home)/.cargo/bin", "\(home)/.bun/bin",
                "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    }

    /// The local server's program as a full path, or nil when it isn't on this Mac.
    var program: URL? {
        guard isLocal, let first = Self.commandParts(url).first else { return nil }
        let manager = FileManager.default
        if first.contains("/") { return manager.isExecutableFile(atPath: first) ? URL(fileURLWithPath: first) : nil }
        let dirs = Self.searchPath + (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init)
        return dirs.lazy.map { URL(fileURLWithPath: $0).appendingPathComponent(first) }.first { manager.isExecutableFile(atPath: $0.path) }
    }

    /// The program's name when a local server's program is missing (shown with the preset's install hint).
    var missingProgram: String? {
        guard isLocal, program == nil else { return nil }
        return Self.commandParts(url).first.map { ($0 as NSString).lastPathComponent }
    }

    /// Opens Terminal to sign in once: registers the server for ~/Piko and starts Claude Code, where `/mcp` signs in.
    /// Claude Code keeps the sign-in in the Keychain and reuses it whenever Piko connects to the same server.
    @MainActor func openLogin() {
        guard !isLocal, let claude = ClaudeCodeClient.executable else { return }
        let folder = Workspace.base.path
        let script = """
        #!/bin/zsh
        clear
        mkdir -p \(quoted(folder)) && cd \(quoted(folder))
        \(quoted(claude.path)) mcp add --scope local --transport http \(name) \(quoted(url)) >/dev/null 2>&1
        echo "\(label) anmelden: In Claude Code /mcp eintippen, „\(name)“ wählen, dann „Authenticate“."
        echo "Nach der Anmeldung im Browser mit /exit beenden und zurück zu Piko."
        echo
        \(quoted(claude.path))
        """
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("Piko \(label) anmelden.command")
        do {
            try script.write(to: file, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: file.path)
            NSWorkspace.shared.open(file)
        } catch {}
    }

    private func quoted(_ text: String) -> String { "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'" }

    /// Adds the connections to Piko's `--mcp-config` JSON (or makes one).
    static func config(_ connections: [MCPConnection], merging base: String?) -> String? {
        guard !connections.isEmpty else { return base }
        var root = base.flatMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] } ?? [:]
        var servers = root["mcpServers"] as? [String: Any] ?? [:]
        for connection in connections where servers[connection.name] == nil {
            if connection.isLocal {
                var parts = commandParts(connection.url)
                guard !parts.isEmpty else { continue }
                let command = connection.program?.path ?? parts.removeFirst()
                if connection.program != nil { parts.removeFirst() }
                // A Mac app starts with a short PATH; the server's own helpers (uv, node, git) need the usual places.
                let path = (searchPath + (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init))
                servers[connection.name] = ["type": "stdio", "command": command, "args": parts,
                                            "env": ["PATH": NSOrderedSet(array: path).array.compactMap { $0 as? String }.joined(separator: ":")]]
            } else {
                servers[connection.name] = ["type": "http", "url": connection.url]
            }
        }
        root["mcpServers"] = servers
        return (try? JSONSerialization.data(withJSONObject: root)).map { String(decoding: $0, as: UTF8.self) }
    }

    /// A row for one of the connection's tools in the chat, e.g. "Higgsfield: generate video".
    static func summary(tool: String, input: [String: Any], connections: [MCPConnection]) -> (icon: String, text: String, detail: String)? {
        guard tool.hasPrefix("mcp__"), !tool.hasPrefix("mcp__piko__"),
              let connection = connections.first(where: { tool.hasPrefix($0.toolPrefix) }) else { return nil }
        var name = String(tool.dropFirst(connection.toolPrefix.count))
        // Some servers repeat their name in every tool ("craftwork_find_icons"): "Craftwork: find icons".
        if name.hasPrefix(connection.name + "_") { name = String(name.dropFirst(connection.name.count + 1)) }
        let detail = (try? JSONSerialization.data(withJSONObject: input, options: [.prettyPrinted, .sortedKeys]))
            .map { String(decoding: $0, as: UTF8.self) } ?? ""
        let icon = switch name {
        case _ where name.hasPrefix("generate_video"): "film"
        case _ where name.hasPrefix("generate_image"): "photo"
        case _ where name.hasPrefix("generate_audio"), "create_voice": "waveform"
        case _ where name.hasPrefix("media_"): "arrow.up.doc"
        case _ where name.hasPrefix("estimate_"), "balance": "creditcard"
        case "jobs_wait", "job_display": "hourglass"
        default: "sparkles"
        }
        let text = switch name {
        case _ where name.hasPrefix("generate_video"): String(localized: "\(connection.label): erstellt ein Video")
        case _ where name.hasPrefix("generate_image"): String(localized: "\(connection.label): erstellt ein Bild")
        case _ where name.hasPrefix("estimate_"): String(localized: "\(connection.label): schätzt die Kosten")
        case "balance": String(localized: "\(connection.label): schaut nach den Credits")
        case "jobs_wait": String(localized: "\(connection.label): wartet auf das Ergebnis")
        case "models_explore": String(localized: "\(connection.label): sucht Modelle")
        case "media_upload", "media_confirm", "media_import_url": String(localized: "\(connection.label): nimmt eine Datei an")
        default: "\(connection.label): \(name.replacingOccurrences(of: "_", with: " "))"
        }
        return (icon, text, detail == "{\n\n}" ? "" : detail)
    }
}

extension Agent {
    /// Outside MCP servers (see `connectionsRaw`: one per line, "name url" or "name command line").
    var connections: [MCPConnection] {
        get {
            connectionsRaw.split(separator: "\n").compactMap { line in
                let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
                return parts.count == 2 ? MCPConnection.make(name: parts[0], url: parts[1])?.current : nil
            }
        }
        set { connectionsRaw = newValue.map { "\($0.name) \($0.url)" }.joined(separator: "\n") }
    }
}
