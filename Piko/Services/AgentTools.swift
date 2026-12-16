import AppKit
import Foundation
import PDFKit
import SwiftData

/// The knowledge all agents in one sidebar folder share: ~/Piko/Ordner (gemeinsam)/<Ordner>/ with "Wissen/" and
/// "Gemeinsames Gedächtnis.md". Agents see it as "gemeinsam/" inside their own folder.
struct SharedSpace {
    let root: URL
    /// The folder's name in the sidebar.
    let name: String

    /// Parentheses can't occur in an agent's folder name, so this never collides with one.
    static let base = Workspace.base.appendingPathComponent("Ordner (gemeinsam)", isDirectory: true)
    /// How agents address the shared space in paths.
    static let prefix = "gemeinsam"

    var knowledge: URL { root.appendingPathComponent("Wissen", isDirectory: true) }
    var memoryFile: URL { root.appendingPathComponent("Gemeinsames Gedächtnis.md") }

    var memory: String {
        (try? String(contentsOf: memoryFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    func prepare() throws {
        try FileManager.default.createDirectory(at: knowledge, withIntermediateDirectories: true)
    }
}

/// An agent's own folder: ~/Piko/<Name>/ with "Wissen/" for knowledge files and "Gedächtnis.md" for memory.
/// In a sidebar folder the agent also reaches the folder's shared space under "gemeinsam/".
struct Workspace {
    let root: URL
    var shared: SharedSpace? = nil
    /// Signs entries in the shared memory.
    var agentName = ""
    /// The main agent reaches every sidebar folder's shared space as "Ordner/<Name>/…".
    var folderSpaces: [SharedSpace] = []

    /// How the main agent addresses the sidebar folders in paths.
    static let foldersPrefix = "Ordner"

    static let base = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Piko", isDirectory: true)

    var knowledge: URL { root.appendingPathComponent("Wissen", isDirectory: true) }
    var memoryFile: URL { root.appendingPathComponent("Gedächtnis.md") }

    /// Creates the folders on first use.
    func prepare() throws {
        try FileManager.default.createDirectory(at: knowledge, withIntermediateDirectories: true)
        try shared?.prepare()
    }

    var memory: String {
        (try? String(contentsOf: memoryFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    /// Resolves a path the model gave (relative to the root; "gemeinsam/…" for the shared space)
    /// and refuses anything outside the two folders.
    func resolve(_ path: String) throws -> URL {
        let cleaned = path.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "~/Piko/", with: "")
        let candidate: URL
        if cleaned.hasPrefix("/") {
            candidate = URL(fileURLWithPath: cleaned)
        } else if cleaned.hasPrefix(SharedSpace.base.lastPathComponent + "/") {
            // "~/Piko/Ordner (gemeinsam)/…" written out: the real shared folder, not one inside the agent's own.
            candidate = Workspace.base.appendingPathComponent(cleaned)
        } else if let (space, rest) = folderSpace(for: cleaned) {
            candidate = rest.isEmpty ? space.root : space.root.appendingPathComponent(rest)
        } else if !folderSpaces.isEmpty, cleaned == Self.foldersPrefix || cleaned == Self.foldersPrefix + "/" {
            throw ToolError("Ordner in der Seitenleiste: " + folderSpaces.map { "\(Self.foldersPrefix)/\($0.name)" }.joined(separator: ", "))
        } else if let shared, cleaned == SharedSpace.prefix || cleaned.hasPrefix(SharedSpace.prefix + "/") {
            candidate = shared.root.appendingPathComponent(String(cleaned.dropFirst(SharedSpace.prefix.count)))
        } else {
            candidate = root.appendingPathComponent(cleaned.isEmpty ? "." : cleaned)
        }
        let resolved = candidate.standardizedFileURL.resolvingSymlinksInPath()
        guard Self.isInside(resolved, root) || sharedRoots.contains(where: { Self.isInside(resolved, $0) }) else {
            throw ToolError(String(localized: "Zugriff verweigert: \(path) liegt außerhalb deines Ordners."))
        }
        return resolved
    }

    /// Every shared space this agent reaches: its own folder's, or for the main agent all sidebar folders'.
    var sharedRoots: [URL] { (shared.map { [$0.root] } ?? []) + folderSpaces.map(\.root) }

    /// Whether the file belongs to a shared space.
    func isShared(_ url: URL) -> Bool {
        sharedRoots.contains { Self.isInside(url.standardizedFileURL.resolvingSymlinksInPath(), $0) }
    }

    /// "Ordner/<Name>/rest" → that folder's shared space and "rest" (the name is matched without regard to case).
    private func folderSpace(for cleaned: String) -> (SharedSpace, String)? {
        let prefix = Self.foldersPrefix + "/"
        guard !folderSpaces.isEmpty, cleaned.lowercased().hasPrefix(prefix.lowercased()) else { return nil }
        let rest = String(cleaned.dropFirst(prefix.count))
        for space in folderSpaces.sorted(by: { $0.name.count > $1.name.count }) {
            for name in [space.name, space.root.lastPathComponent] {
                if rest.localizedCaseInsensitiveCompare(name) == .orderedSame || rest.localizedCaseInsensitiveCompare(name + "/") == .orderedSame {
                    return (space, "")
                }
                if rest.lowercased().hasPrefix(name.lowercased() + "/") {
                    return (space, String(rest.dropFirst(name.count + 1)))
                }
            }
        }
        return nil
    }

    func relative(_ url: URL) -> String {
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        if let shared, Self.isInside(url.standardizedFileURL.resolvingSymlinksInPath(), shared.root) {
            let sharedPath = shared.root.standardizedFileURL.resolvingSymlinksInPath().path
            return path == sharedPath ? SharedSpace.prefix : SharedSpace.prefix + "/" + path.dropFirst(sharedPath.count + 1)
        }
        for space in folderSpaces where Self.isInside(url.standardizedFileURL.resolvingSymlinksInPath(), space.root) {
            let spacePath = space.root.standardizedFileURL.resolvingSymlinksInPath().path
            let base = Self.foldersPrefix + "/" + space.name
            return path == spacePath ? base : base + "/" + path.dropFirst(spacePath.count + 1)
        }
        let rootPath = root.standardizedFileURL.resolvingSymlinksInPath().path
        return path == rootPath ? "." : String(path.dropFirst(rootPath.count + 1))
    }

    private static func isInside(_ resolved: URL, _ folder: URL) -> Bool {
        let folderPath = folder.standardizedFileURL.resolvingSymlinksInPath().path
        return resolved.path == folderPath || resolved.path.hasPrefix(folderPath + "/")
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
        // Coding agents work in their project; the main agent is never in a folder.
        let shared = isCoder || isMain ? nil : folder?.shared
        var workspace = Workspace(root: Workspace.base.appendingPathComponent(workspaceFolder, isDirectory: true),
                                  shared: shared, agentName: name)
        if isMain, let modelContext {
            let folders = (try? modelContext.fetch(FetchDescriptor<AgentFolder>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []
            workspace.folderSpaces = folders.map(\.shared)
        }
        return workspace
    }
}

extension AgentFolder {
    /// The shared space of this sidebar folder; its directory name is fixed on first use so renaming keeps the files.
    var shared: SharedSpace {
        if workspaceFolder.isEmpty {
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_"))
            var base = String(name.unicodeScalars.filter { allowed.contains($0) }).trimmingCharacters(in: .whitespaces)
            if base.isEmpty { base = "Ordner" }
            var candidate = base
            var n = 2
            while FileManager.default.fileExists(atPath: SharedSpace.base.appendingPathComponent(candidate).path) {
                candidate = "\(base) \(n)"; n += 1
            }
            workspaceFolder = candidate
        }
        return SharedSpace(root: SharedSpace.base.appendingPathComponent(workspaceFolder, isDirectory: true), name: name)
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

    /// Only for agents in a sidebar folder: the shared memory of all agents there.
    static let sharedSpecs: [ToolSpec] = [
        ToolSpec(name: "remember_shared",
                 description: "Schreibt eine Information ins gemeinsame Gedächtnis deines Ordners, das alle Agenten im Ordner sehen. Für Wissen, das auch den anderen hilft (Erkenntnisse zum gemeinsamen Thema, Entscheidungen, Quellen); Persönliches über den Nutzer gehört in remember.",
                 properties: ["note": ["type": "string", "description": "Kurze Notiz in einem Satz"]],
                 needsApproval: false),
    ]

    static func spec(named name: String) -> ToolSpec? { (specs + sharedSpecs).first { $0.name == name } }
    static func handles(_ name: String) -> Bool { spec(named: name) != nil }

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
        case "remember_shared": return ("person.3", String(localized: "Merkt sich für alle: \(args["note"] as? String ?? "")"))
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
            var lines = items.sorted { $0.lastPathComponent < $1.lastPathComponent }.map { url in
                let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
                if values?.isDirectory == true { return workspace.relative(url) + "/" }
                let size = ByteCountFormatter.string(fromByteCount: Int64(values?.fileSize ?? 0), countStyle: .file)
                return "\(workspace.relative(url)) (\(size))"
            }
            if let shared = workspace.shared, workspace.relative(dir) == "." {
                lines.append("\(SharedSpace.prefix)/ (geteilt mit allen Agenten im Ordner „\(shared.name)“)")
            }
            if workspace.relative(dir) == "." {
                for space in workspace.folderSpaces {
                    lines.append("\(Workspace.foldersPrefix)/\(space.name)/ (Wissen des Ordners „\(space.name)“ in der Seitenleiste)")
                }
            }
            return lines.isEmpty ? "(leer)" : lines.joined(separator: "\n")

        case "read_file":
            let url = try workspace.resolve(try string("path"))
            guard fm.fileExists(atPath: url.path) else { throw ToolError(String(localized: "Datei nicht gefunden: \(workspace.relative(url))")) }
            guard let text = Workspace.text(of: url) else { throw ToolError(String(localized: "Diese Datei enthält keinen lesbaren Text.")) }
            if workspace.isShared(url) { SharedEdits.markRead(url, by: workspace) }
            return text.count > 60_000 ? String(text.prefix(60_000)) + "\n… (gekürzt)" : text

        case "search_files":
            let query = try string("query").trimmingCharacters(in: .whitespaces)
            guard !query.isEmpty else { throw ToolError("Leerer Suchbegriff.") }
            var hits: [String] = []
            let roots = [workspace.root] + workspace.sharedRoots
            let files = roots.flatMap { root in
                (fm.enumerator(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])?.allObjects as? [URL]) ?? []
            }
            for url in files where hits.count < 30 {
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
            if workspace.isShared(url) { try SharedEdits.checkUnchanged(url, by: workspace) }
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try string("content").write(to: url, atomically: true, encoding: .utf8)
            if workspace.isShared(url) { SharedEdits.markRead(url, by: workspace) }
            return String(localized: "Gespeichert: \(workspace.relative(url))")

        case "delete_file":
            let url = try workspace.resolve(try string("path"))
            guard url.path != workspace.root.path, !workspace.sharedRoots.contains(where: { $0.standardizedFileURL.resolvingSymlinksInPath().path == url.path }) else {
                throw ToolError(String(localized: "Der ganze Ordner kann nicht gelöscht werden."))
            }
            if workspace.isShared(url) { try SharedEdits.checkUnchanged(url, by: workspace) }
            guard fm.fileExists(atPath: url.path) else { throw ToolError(String(localized: "Datei nicht gefunden: \(workspace.relative(url))")) }
            try fm.trashItem(at: url, resultingItemURL: nil)
            return "In den Papierkorb gelegt: \(workspace.relative(url))"

        case "remember":
            let note = try string("note").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !note.isEmpty else { throw ToolError("Leere Notiz.") }
            let date = Date.now.formatted(date: .numeric, time: .omitted)
            try SharedEdits.append("- \(note) (\(date))\n", to: workspace.memoryFile, header: "# Gedächtnis\n\n")
            return String(localized: "Gemerkt.")

        case "remember_shared":
            guard let shared = workspace.shared else {
                throw ToolError(String(localized: "Du bist in keinem Ordner; nimm remember."))
            }
            let note = try string("note").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !note.isEmpty else { throw ToolError("Leere Notiz.") }
            let date = Date.now.formatted(date: .numeric, time: .omitted)
            // Only ever appended, so two agents can't wipe each other's entries.
            try SharedEdits.append("- \(note) (\(workspace.agentName), \(date))\n", to: shared.memoryFile,
                                   header: "# Gemeinsames Gedächtnis – \(shared.name)\n\n")
            return String(localized: "Für alle im Ordner gemerkt.")

        default:
            throw ToolError("Unbekanntes Werkzeug: \(call.name)")
        }
    }
}

/// Shared files can be changed by several agents. An agent may overwrite or delete one only if it read it before and
/// nobody changed it since, so it never silently throws away another agent's work. (Kept in memory: a restart means reading again.)
enum SharedEdits {
    private static var readStamps: [String: Date] = [:]
    private static let lock = NSLock()

    private static func key(_ url: URL, _ workspace: Workspace) -> String {
        workspace.root.path + "|" + url.standardizedFileURL.resolvingSymlinksInPath().path
    }

    private static func modified(_ url: URL) -> Date? {
        try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    }

    static func markRead(_ url: URL, by workspace: Workspace) {
        lock.lock(); defer { lock.unlock() }
        readStamps[key(url, workspace)] = modified(url)
    }

    static func checkUnchanged(_ url: URL, by workspace: Workspace) throws {
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        lock.lock(); defer { lock.unlock() }
        let seen = readStamps[key(url, workspace)]
        guard let seen, seen == modified(url) else {
            throw ToolError(seen == nil
                ? String(localized: "\(workspace.relative(url)) gehört allen Agenten im Ordner. Lies sie zuerst mit read_file, damit du nichts von den anderen überschreibst.")
                : String(localized: "\(workspace.relative(url)) wurde inzwischen geändert, vermutlich von einem anderen Agenten. Lies sie neu mit read_file und übernimm deren Änderungen in deine Fassung."))
        }
    }

    /// Appends a line, creating the file with `header` first; locked so parallel agents don't interleave.
    static func append(_ line: String, to file: URL, header: String) throws {
        lock.lock(); defer { lock.unlock() }
        let fm = FileManager.default
        try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        if fm.fileExists(atPath: file.path) {
            let handle = try FileHandle(forWritingTo: file)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: Data(line.utf8))
        } else {
            try (header + line).write(to: file, atomically: true, encoding: .utf8)
        }
    }
}
