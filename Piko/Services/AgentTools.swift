import AppKit
import Foundation
import PDFKit

/// An agent's own folder: ~/Piko/<Name>/ with "Wissen/" for knowledge files and "Gedächtnis.md" for memory.
struct Workspace {
    let root: URL

    static let base = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Piko", isDirectory: true)

    var knowledge: URL { root.appendingPathComponent("Wissen", isDirectory: true) }
    var memoryFile: URL { root.appendingPathComponent("Gedächtnis.md") }

    /// Creates the folders on first use.
    func prepare() throws {
        try FileManager.default.createDirectory(at: knowledge, withIntermediateDirectories: true)
    }

    var memory: String {
        (try? String(contentsOf: memoryFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    /// Resolves a path the model gave (relative to the root) and refuses anything outside the folder.
    func resolve(_ path: String) throws -> URL {
        let cleaned = path.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "~/Piko/", with: "")
        let candidate: URL
        if cleaned.hasPrefix("/") {
            candidate = URL(fileURLWithPath: cleaned)
        } else {
            candidate = root.appendingPathComponent(cleaned.isEmpty ? "." : cleaned)
        }
        let resolved = candidate.standardizedFileURL.resolvingSymlinksInPath()
        let rootPath = root.standardizedFileURL.resolvingSymlinksInPath().path
        guard resolved.path == rootPath || resolved.path.hasPrefix(rootPath + "/") else {
            throw ToolError(String(localized: "Zugriff verweigert: \(path) liegt außerhalb deines Ordners."))
        }
        return resolved
    }

    func relative(_ url: URL) -> String {
        let rootPath = root.standardizedFileURL.resolvingSymlinksInPath().path
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        return path == rootPath ? "." : String(path.dropFirst(rootPath.count + 1))
    }

    /// Readable text of a file: plain text directly, PDFs through PDFKit.
    static func text(of url: URL) -> String? {
        if url.pathExtension.lowercased() == "pdf" {
            return PDFDocument(url: url)?.string
        }
        if let text = try? String(contentsOf: url, encoding: .utf8) { return text }
        return try? String(contentsOf: url, encoding: .isoLatin1)
    }
}

extension Agent {
    /// Folder name under ~/Piko, fixed on first use so renaming the agent keeps its files.
    var workspace: Workspace {
        if workspaceFolder.isEmpty {
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_"))
            var name = String(name.unicodeScalars.filter { allowed.contains($0) }).trimmingCharacters(in: .whitespaces)
            if name.isEmpty { name = "Agent" }
            var candidate = name
            var n = 2
            while FileManager.default.fileExists(atPath: Workspace.base.appendingPathComponent(candidate).path) {
                candidate = "\(name) \(n)"; n += 1
            }
            workspaceFolder = candidate
        }
        return Workspace(root: Workspace.base.appendingPathComponent(workspaceFolder, isDirectory: true))
    }
}

struct ToolError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

/// One tool the model can call. `needsApproval` tools wait for the user's OK unless the agent may write freely.
struct ToolSpec {
    let name: String
    let description: String
    let properties: [String: [String: Any]]
    let needsApproval: Bool

    /// Strict JSON schema: every property required, no extras (both providers accept this form).
    var schema: [String: Any] {
        ["type": "object", "properties": properties, "required": Array(properties.keys).sorted(), "additionalProperties": false]
    }
}

struct ToolCall {
    let id: String
    let name: String
    let argumentsJSON: String

    var arguments: [String: Any]? {
        guard let data = argumentsJSON.data(using: .utf8), !argumentsJSON.isEmpty else { return argumentsJSON.isEmpty ? [:] : nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

enum AgentTools {
    static let specs: [ToolSpec] = [
        ToolSpec(name: "list_files",
                 description: "Listet Dateien und Unterordner in deinem Agent-Ordner. path ist relativ zum Ordner, \".\" für die oberste Ebene, \"Wissen\" für deine Wissensdateien.",
                 properties: ["path": ["type": "string", "description": "Relativer Pfad, z. B. \".\" oder \"Wissen\""]],
                 needsApproval: false),
        ToolSpec(name: "read_file",
                 description: "Liest eine Text- oder PDF-Datei aus deinem Agent-Ordner und gibt ihren Text zurück (höchstens 60.000 Zeichen).",
                 properties: ["path": ["type": "string", "description": "Relativer Pfad zur Datei"]],
                 needsApproval: false),
        ToolSpec(name: "search_files",
                 description: "Durchsucht alle Text- und PDF-Dateien in deinem Agent-Ordner nach einem Begriff (ohne Groß-/Kleinschreibung) und liefert Fundstellen mit etwas Kontext.",
                 properties: ["query": ["type": "string", "description": "Suchbegriff"]],
                 needsApproval: false),
        ToolSpec(name: "write_file",
                 description: "Speichert Text in einer Datei in deinem Agent-Ordner (legt sie an oder überschreibt sie). Der Nutzer muss das meist erst erlauben.",
                 properties: ["path": ["type": "string", "description": "Relativer Pfad, z. B. \"Notizen/Einkauf.md\""],
                              "content": ["type": "string", "description": "Vollständiger Inhalt der Datei"]],
                 needsApproval: true),
        ToolSpec(name: "delete_file",
                 description: "Legt eine Datei aus deinem Agent-Ordner in den Papierkorb. Der Nutzer muss das meist erst erlauben.",
                 properties: ["path": ["type": "string", "description": "Relativer Pfad zur Datei"]],
                 needsApproval: true),
        ToolSpec(name: "remember",
                 description: "Merkt sich eine wichtige, dauerhafte Information über den Nutzer oder die Aufgabe in deinem Langzeit-Gedächtnis (gilt für alle Chats). Nur für Dinge, die später noch nützlich sind.",
                 properties: ["note": ["type": "string", "description": "Kurze Notiz in einem Satz"]],
                 needsApproval: false),
    ]

    static func spec(named name: String) -> ToolSpec? { specs.first { $0.name == name } }

    /// What the user sees in the chat while/after a tool runs.
    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        let path = args["path"] as? String ?? ""
        switch call.name {
        case "list_files": return ("folder", path.isEmpty || path == "." ? String(localized: "Schaut in den Ordner") : String(localized: "Schaut in \(path)"))
        case "read_file": return ("doc.text", String(localized: "Liest \(path)"))
        case "search_files": return ("magnifyingglass", String(localized: "Sucht nach „\(args["query"] as? String ?? "")“"))
        case "write_file": return ("square.and.pencil", String(localized: "Speichert \(path)"))
        case "delete_file": return ("trash", String(localized: "Legt \(path) in den Papierkorb"))
        case "remember": return ("brain", String(localized: "Merkt sich: \(args["note"] as? String ?? "")"))
        default: return ("wrench.and.screwdriver", call.name)
        }
    }

    static func run(_ call: ToolCall, in workspace: Workspace) throws -> String {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        func string(_ key: String) throws -> String {
            guard let value = args[key] as? String else { throw ToolError(String(localized: "Feld „\(key)“ fehlt.")) }
            return value
        }
        try workspace.prepare()
        let fm = FileManager.default

        switch call.name {
        case "list_files":
            let dir = try workspace.resolve(try string("path"))
            let items = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey], options: [.skipsHiddenFiles])
            if items.isEmpty { return "(leer)" }
            return items.sorted { $0.lastPathComponent < $1.lastPathComponent }.map { url in
                let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
                if values?.isDirectory == true { return workspace.relative(url) + "/" }
                let size = ByteCountFormatter.string(fromByteCount: Int64(values?.fileSize ?? 0), countStyle: .file)
                return "\(workspace.relative(url)) (\(size))"
            }.joined(separator: "\n")

        case "read_file":
            let url = try workspace.resolve(try string("path"))
            guard fm.fileExists(atPath: url.path) else { throw ToolError(String(localized: "Datei nicht gefunden: \(workspace.relative(url))")) }
            guard let text = Workspace.text(of: url) else { throw ToolError(String(localized: "Diese Datei enthält keinen lesbaren Text.")) }
            return text.count > 60_000 ? String(text.prefix(60_000)) + "\n… (gekürzt)" : text

        case "search_files":
            let query = try string("query").trimmingCharacters(in: .whitespaces)
            guard !query.isEmpty else { throw ToolError("Leerer Suchbegriff.") }
            var hits: [String] = []
            let enumerator = fm.enumerator(at: workspace.root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
            while let url = enumerator?.nextObject() as? URL, hits.count < 30 {
                guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
                      let text = Workspace.text(of: url) else { continue }
                var searchRange = text.startIndex..<text.endIndex
                var perFile = 0
                while let found = text.range(of: query, options: .caseInsensitive, range: searchRange), perFile < 3 {
                    let start = text.index(found.lowerBound, offsetBy: -80, limitedBy: text.startIndex) ?? text.startIndex
                    let end = text.index(found.upperBound, offsetBy: 80, limitedBy: text.endIndex) ?? text.endIndex
                    let snippet = text[start..<end].replacingOccurrences(of: "\n", with: " ")
                    hits.append("\(workspace.relative(url)): …\(snippet)…")
                    perFile += 1
                    searchRange = found.upperBound..<text.endIndex
                }
            }
            return hits.isEmpty ? "Keine Treffer für „\(query)“." : hits.joined(separator: "\n")

        case "write_file":
            let url = try workspace.resolve(try string("path"))
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try string("content").write(to: url, atomically: true, encoding: .utf8)
            return String(localized: "Gespeichert: \(workspace.relative(url))")

        case "delete_file":
            let url = try workspace.resolve(try string("path"))
            guard url.path != workspace.root.path else { throw ToolError(String(localized: "Der ganze Ordner kann nicht gelöscht werden.")) }
            guard fm.fileExists(atPath: url.path) else { throw ToolError(String(localized: "Datei nicht gefunden: \(workspace.relative(url))")) }
            try fm.trashItem(at: url, resultingItemURL: nil)
            return "In den Papierkorb gelegt: \(workspace.relative(url))"

        case "remember":
            let note = try string("note").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !note.isEmpty else { throw ToolError("Leere Notiz.") }
            let date = Date.now.formatted(date: .numeric, time: .omitted)
            let line = "- \(note) (\(date))\n"
            if fm.fileExists(atPath: workspace.memoryFile.path), let handle = try? FileHandle(forWritingTo: workspace.memoryFile) {
                defer { try? handle.close() }
                try handle.seekToEnd()
                try handle.write(contentsOf: Data(line.utf8))
            } else {
                try ("# Gedächtnis\n\n" + line).write(to: workspace.memoryFile, atomically: true, encoding: .utf8)
            }
            return String(localized: "Gemerkt.")

        default:
            throw ToolError("Unbekanntes Werkzeug: \(call.name)")
        }
    }
}
