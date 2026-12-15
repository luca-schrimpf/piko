import Foundation

/// Coding agents: they work in a code project through Claude Code's own tools (Read, Edit, Write, Bash, …).
/// This turns those tool calls into readable rows and approval cards, and finds project folders for Piko.
enum CodingTools {
    /// Claude Code asks Piko through this MCP tool before editing a file or running a command
    /// (`--permission-prompt-tool mcp__piko__permission_prompt`).
    static let permissionToolName = "permission_prompt"
    static let permissionSpec = ToolSpec(
        name: permissionToolName,
        description: "Intern: Claude Code fragt hierüber den Nutzer um Erlaubnis. Nicht selbst aufrufen.",
        properties: ["tool_name": ["type": "string"], "input": ["type": "object"], "tool_use_id": ["type": "string"]],
        needsApproval: false)

    /// Tools that only read; they run without asking.
    static let readOnly: Set<String> = ["Read", "Glob", "Grep", "LS", "TodoWrite", "NotebookRead", "WebSearch", "WebFetch", "ToolSearch"]
    static let fileTools: Set<String> = ["Edit", "MultiEdit", "Write", "NotebookEdit"]

    enum Kind { case file, command, browser, other }

    static let browserPrefix = "mcp__claude-in-chrome__"
    /// Browser tools that only look (tabs, page text, console, network); everything else acts in the browser.
    static let browserReadOnly: Set<String> = ["tabs_context_mcp", "read_page", "get_page_text", "find", "read_console_messages",
                                               "read_network_requests", "list_connected_browsers", "shortcuts_list"]

    static func kind(of tool: String) -> Kind {
        if tool.hasPrefix(browserPrefix) { return .browser }
        if fileTools.contains(tool) { return .file }
        if tool == "Bash" || tool == "BashOutput" || tool == "KillShell" || tool == "KillBash" { return .command }
        return .other
    }

    /// "/Users/x/proj/app/page.tsx" → "app/page.tsx".
    static func relative(_ path: String, in project: URL?) -> String {
        guard let root = project?.standardizedFileURL.path, path.hasPrefix(root + "/") else {
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            return path.hasPrefix(home) ? "~" + path.dropFirst(home.count) : path
        }
        return String(path.dropFirst(root.count + 1))
    }

    private static func short(_ text: String, _ limit: Int) -> String {
        let line = text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        return line.count > limit ? String(line.prefix(limit)) + " …" : line
    }

    /// A compact unified-looking diff for an Edit: removed lines with "−", added lines with "+".
    static func diff(old: String, new: String, limit: Int = 4_000) -> String {
        let removed = old.split(separator: "\n", omittingEmptySubsequences: false).map { "− " + $0 }
        let added = new.split(separator: "\n", omittingEmptySubsequences: false).map { "+ " + $0 }
        let text = (old.isEmpty ? [] : removed).joined(separator: "\n") + (old.isEmpty ? "" : "\n") + added.joined(separator: "\n")
        return text.count > limit ? String(text.prefix(limit)) + "\n…" : text
    }

    /// Diff text for a file tool's input (Edit, MultiEdit, Write).
    static func diff(tool: String, input: [String: Any]) -> String {
        switch tool {
        case "Edit":
            return diff(old: input["old_string"] as? String ?? "", new: input["new_string"] as? String ?? "")
        case "MultiEdit":
            let edits = input["edits"] as? [[String: Any]] ?? []
            return edits.map { diff(old: $0["old_string"] as? String ?? "", new: $0["new_string"] as? String ?? "", limit: 1_500) }
                .joined(separator: "\n⋯\n")
        case "Write":
            return diff(old: "", new: input["content"] as? String ?? "")
        case "NotebookEdit":
            return diff(old: "", new: input["new_source"] as? String ?? "")
        default:
            return ""
        }
    }

    /// Row text, SF Symbol and unfoldable detail for one Claude Code tool call.
    static func summary(tool: String, input: [String: Any], project: URL?) -> (icon: String, text: String, detail: String) {
        let path = relative(input["file_path"] as? String ?? input["notebook_path"] as? String ?? input["path"] as? String ?? "", in: project)
        switch tool {
        case "Read":
            return ("doc.text.magnifyingglass", String(localized: "Liest \(path)"), "")
        case "Glob":
            return ("magnifyingglass", String(localized: "Sucht Dateien: \(input["pattern"] as? String ?? "")"), "")
        case "Grep":
            return ("text.magnifyingglass", String(localized: "Durchsucht den Code nach „\(short(input["pattern"] as? String ?? "", 60))“"), "")
        case "LS":
            return ("folder", String(localized: "Schaut in \(path.isEmpty ? "den Ordner" : path)"), "")
        case "Edit", "MultiEdit":
            return ("pencil", String(localized: "Bearbeitet \(path)"), diff(tool: tool, input: input))
        case "Write":
            return ("doc.badge.plus", String(localized: "Schreibt \(path)"), diff(tool: tool, input: input))
        case "NotebookEdit":
            return ("pencil", String(localized: "Bearbeitet \(path)"), diff(tool: tool, input: input))
        case "Bash":
            let command = input["command"] as? String ?? ""
            let description = input["description"] as? String ?? ""
            return ("terminal", description.isEmpty ? String(localized: "Führt aus: \(short(command, 80))") : short(description, 90), "$ " + command)
        case "TodoWrite":
            let todos = input["todos"] as? [[String: Any]] ?? []
            let list = todos.map { todo -> String in
                let mark = switch todo["status"] as? String { case "completed": "✓"; case "in_progress": "▸"; default: "○" }
                return "\(mark) \(todo["content"] as? String ?? "")"
            }.joined(separator: "\n")
            return ("checklist", String(localized: "Plant die Schritte (\(todos.count))"), list)
        case "WebSearch":
            return ("globe", String(localized: "Sucht im Web: \(short(input["query"] as? String ?? "", 70))"), "")
        case "WebFetch":
            return ("globe", String(localized: "Liest \(short(input["url"] as? String ?? "", 70))"), "")
        case _ where tool.hasPrefix(browserPrefix):
            return browserSummary(String(tool.dropFirst(browserPrefix.count)), input: input)
        case "Task", "Agent":
            return ("person.2", String(localized: "Gibt eine Teilaufgabe ab: \(short(input["description"] as? String ?? "", 70))"), input["prompt"] as? String ?? "")
        default:
            return ("wrench.and.screwdriver", tool, "")
        }
    }

    private static func browserSummary(_ name: String, input: [String: Any]) -> (icon: String, text: String, detail: String) {
        switch name {
        case "navigate":
            let url = input["url"] as? String ?? ""
            return ("safari", url == "back" || url == "forward" ? String(localized: "Geht im Browser \(url == "back" ? "zurück" : "vor")")
                    : String(localized: "Öffnet im Browser: \(short(url, 70))"), "")
        case "tabs_create_mcp":
            return ("plus.square.on.square", String(localized: "Öffnet einen neuen Browser-Tab"), "")
        case "tabs_close_mcp":
            return ("xmark.square", String(localized: "Schließt einen Browser-Tab"), "")
        case "tabs_context_mcp", "list_connected_browsers", "select_browser", "switch_browser":
            return ("safari", String(localized: "Schaut, welche Browser-Tabs offen sind"), "")
        case "read_page", "get_page_text", "find":
            return ("doc.text.magnifyingglass", String(localized: "Liest die Seite im Browser"), "")
        case "read_network_requests":
            return ("network", String(localized: "Prüft die Netzwerk-Anfragen\((input["urlPattern"] as? String).map { " (\($0))" } ?? "")"), "")
        case "read_console_messages":
            return ("exclamationmark.bubble", String(localized: "Liest die Browser-Konsole"), "")
        case "javascript_tool":
            return ("curlybraces", String(localized: "Führt JavaScript im Browser aus"), input["text"] as? String ?? "")
        case "form_input":
            return ("character.cursor.ibeam", String(localized: "Füllt ein Feld im Browser aus"), "")
        case "resize_window":
            return ("rectangle.expand.vertical", String(localized: "Ändert die Fenstergröße"), "")
        case "gif_creator":
            return ("film", String(localized: "Nimmt den Ablauf als GIF auf"), "")
        case "computer", "browser_batch":
            let action = input["action"] as? String ?? ""
            if let summary = input["action_summary"] as? String, !summary.isEmpty {
                return ("cursorarrow.click", short(summary, 90), "")
            }
            if action == "screenshot" || action == "zoom" { return ("camera.viewfinder", String(localized: "Macht einen Screenshot im Browser"), "") }
            if action == "scroll" || action == "scroll_to" { return ("arrow.up.arrow.down", String(localized: "Scrollt im Browser"), "") }
            if action == "type" { return ("keyboard", String(localized: "Tippt im Browser: \(short(input["text"] as? String ?? "", 50))"), "") }
            if action == "key" { return ("keyboard", String(localized: "Drückt \(input["text"] as? String ?? "") im Browser"), "") }
            if name == "browser_batch" { return ("cursorarrow.click.2", String(localized: "Mehrere Schritte im Browser"), "") }
            return ("cursorarrow.click", String(localized: "Klickt im Browser"), "")
        default:
            return ("safari", String(localized: "Browser: \(name)"), "")
        }
    }

    /// The approval card for a permission prompt.
    static func approval(tool: String, input: [String: Any], agentName: String, project: URL?) -> (title: String, detail: String, preview: String?) {
        let path = relative(input["file_path"] as? String ?? input["notebook_path"] as? String ?? "", in: project)
        switch kind(of: tool) {
        case .file:
            let verb = tool == "Write" ? String(localized: "eine Datei schreiben") : String(localized: "eine Datei bearbeiten")
            let preview = diff(tool: tool, input: input)
            return (String(localized: "\(agentName) möchte \(verb)"), path, preview.isEmpty ? nil : preview)
        case .command:
            let command = input["command"] as? String ?? ""
            let description = input["description"] as? String ?? ""
            return (String(localized: "\(agentName) möchte einen Befehl ausführen"),
                    description.isEmpty ? (project.map { relative($0.path, in: nil) } ?? "") : description,
                    "$ " + command)
        case .browser:
            let step = browserSummary(String(tool.dropFirst(browserPrefix.count)), input: input).text
            return (String(localized: "\(agentName) möchte in deinem Chrome testen"),
                    String(localized: "Erster Schritt: \(step)"),
                    String(localized: "Erlaubst du es, darf \(agentName) für diese Aufgabe Seiten öffnen, klicken, Formulare ausfüllen und JavaScript ausführen – in einem eigenen Tab. Konsole und Netzwerk-Anfragen liest er ohne Nachfrage."))
        case .other:
            let json = (try? JSONSerialization.data(withJSONObject: input, options: [.prettyPrinted, .sortedKeys]))
                .map { String(decoding: $0, as: UTF8.self) } ?? ""
            return (String(localized: "\(agentName) möchte „\(tool)“ nutzen"), project.map { relative($0.path, in: nil) } ?? "",
                    json.count > 1_500 ? String(json.prefix(1_500)) + " …" : json)
        }
    }

    /// Answer for Claude Code's permission prompt.
    static func permissionAnswer(allow: Bool, input: [String: Any]) -> String {
        let object: [String: Any] = allow
            ? ["behavior": "allow", "updatedInput": input]
            : ["behavior": "deny", "message": "Der Nutzer hat das abgelehnt. Halte an und frag ihn, was er stattdessen möchte."]
        return (try? JSONSerialization.data(withJSONObject: object)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    // MARK: Finding projects

    /// Folders under the home directory whose name contains `query`, project-like ones first.
    static func findFolders(_ query: String, limit: Int = 12) -> [String] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        guard needle.count >= 2 else { return [] }
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        let skip: Set<String> = ["node_modules", ".git", "Library", ".Trash", "build", "dist", ".next", "DerivedData", "Pods", "venv", ".venv"]
        let roots = ["Desktop", "Documents", "Developer", "Projects", "Projekte", "Code", "code", "dev", "Sites", "GitHub", "repos", "Downloads"]
            .map { home.appendingPathComponent($0) }
            .filter { fm.fileExists(atPath: $0.path) }
        var found: [URL] = []
        var queue: [(URL, Int)] = roots.map { ($0, 0) }
        var visited = 0
        while !queue.isEmpty, visited < 20_000 {
            let (dir, depth) = queue.removeFirst()
            visited += 1
            guard let children = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey, .isPackageKey],
                                                             options: [.skipsHiddenFiles]) else { continue }
            for child in children {
                let values = try? child.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])
                guard values?.isDirectory == true, values?.isPackage != true, !skip.contains(child.lastPathComponent) else { continue }
                let name = child.lastPathComponent.lowercased()
                if name.contains(needle) || name.replacingOccurrences(of: "-", with: "").contains(needle.replacingOccurrences(of: " ", with: "")) {
                    found.append(child)
                }
                if depth < 4 { queue.append((child, depth + 1)) }
            }
        }
        let markers = ["package.json", ".git", "Package.swift", "pyproject.toml", "Cargo.toml", "go.mod", "composer.json", "CLAUDE.md"]
        func isProject(_ url: URL) -> Bool { markers.contains { fm.fileExists(atPath: url.appendingPathComponent($0).path) } }
        return found
            .sorted { (isProject($0) ? 0 : 1, $0.path.count) < (isProject($1) ? 0 : 1, $1.path.count) }
            .prefix(limit)
            .map { $0.path + (isProject($0) ? "  (Code-Projekt)" : "") }
    }

    /// A usable project folder: exists, is a directory, lies in the home folder and isn't the home folder itself.
    static func validProject(_ raw: String) -> String? {
        var path = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let range = path.range(of: "  (Code-Projekt)") { path.removeSubrange(range) }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        if path.hasPrefix("~") { path = home + path.dropFirst() }
        let url = URL(fileURLWithPath: path).standardizedFileURL
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue,
              url.path.hasPrefix(home + "/"), !url.path.hasPrefix(home + "/Library") else { return nil }
        return url.path
    }
}
