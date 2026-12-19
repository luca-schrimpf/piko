import Foundation
import Observation

/// One skill in Piko's library: a folder with a SKILL.md (name and description in its front matter, the
/// instructions below) and optionally more files such as references or scripts. Same format as Claude's skills.
struct Skill: Identifiable, Hashable {
    /// The folder name in the library; agents store it to switch the skill on.
    let id: String
    let name: String
    let description: String
    let folder: URL
    /// Paths of all other files, relative to the folder.
    let files: [String]
    let hasScripts: Bool
    /// Where it came from (folder, GitHub link, "~/.claude/skills"), from `.piko-source`.
    let source: String

    var manifest: URL { folder.appendingPathComponent("SKILL.md") }

    /// SKILL.md without its front matter.
    var instructions: String {
        guard let text = try? String(contentsOf: manifest, encoding: .utf8) else { return "" }
        return SkillFile.parse(text).body
    }
}

/// A skill found in a folder, a ZIP or a GitHub repository, before it is installed.
struct SkillCandidate: Identifiable, Hashable {
    var id: URL { folder }
    let folder: URL
    let name: String
    let description: String
    let files: [String]
    let hasScripts: Bool
    let instructions: String
    let source: String
}

/// SKILL.md front matter: the `name:` and `description:` lines between the leading `---` lines.
enum SkillFile {
    static func parse(_ text: String) -> (fields: [String: String], body: String) {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---",
              let end = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) else {
            return ([:], text)
        }
        var fields: [String: String] = [:]
        var index = 1
        while index < end {
            let line = lines[index]
            index += 1
            // Only top-level keys; nested ones (metadata: …) are indented.
            guard let first = line.first, !first.isWhitespace, let colon = line.firstIndex(of: ":") else { continue }
            let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces).lowercased()
            var value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            let block = [">", "|", ">-", "|-", ">+", "|+"].contains(value)
            if value.isEmpty || block {
                // The indented lines that follow: a block scalar's text, or a nested map (ignored).
                var parts: [String] = []
                while index < end, lines[index].isEmpty || lines[index].first?.isWhitespace == true {
                    parts.append(lines[index].trimmingCharacters(in: .whitespaces))
                    index += 1
                }
                value = block ? parts.filter { !$0.isEmpty }.joined(separator: " ") : ""
            }
            if value.count >= 2, let q = value.first, q == "\"" || q == "'", value.last == q {
                value = String(value.dropFirst().dropLast())
                if q == "\"" { value = value.replacingOccurrences(of: "\\\"", with: "\"") }
            }
            fields[key] = value
        }
        let body = lines[(end + 1)...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return (fields, body)
    }
}

/// Piko's skill library under ~/Library/Application Support/Piko/Skills. Each agent uses only the skills
/// switched on for it (`Agent.skillIDs`); the model loads one with the `use_skill` tool when a task fits.
@MainActor @Observable
final class SkillLibrary {
    static let shared = SkillLibrary()

    private(set) var skills: [Skill] = []

    nonisolated static var root: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Piko/Skills", isDirectory: true)
    }

    private init() { reload() }

    func reload() {
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.root, withIntermediateDirectories: true)
        let folders = (try? fm.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        skills = folders.compactMap(Self.load).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    func skill(_ id: String) -> Skill? { skills.first { $0.id == id } }

    /// The installed skills among `ids`, in library order.
    func skills(_ ids: [String]) -> [Skill] {
        let wanted = Set(ids)
        return skills.filter { wanted.contains($0.id) }
    }

    nonisolated private static func load(_ folder: URL) -> Skill? {
        let manifest = folder.appendingPathComponent("SKILL.md")
        guard let text = try? String(contentsOf: manifest, encoding: .utf8) else { return nil }
        let fields = SkillFile.parse(text).fields
        let files = listFiles(in: folder)
        let source = (try? String(contentsOf: folder.appendingPathComponent(".piko-source"), encoding: .utf8))?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return Skill(id: folder.lastPathComponent,
                     name: fields["name"].flatMap { $0.isEmpty ? nil : $0 } ?? folder.lastPathComponent,
                     description: fields["description"] ?? "",
                     folder: folder, files: files, hasScripts: hasScripts(files, in: folder), source: source)
    }

    // MARK: Finding skills

    private nonisolated static let skipped: Set<String> = [".git", "node_modules", ".venv", "venv", "__pycache__", ".DS_Store", ".piko-source"]
    private nonisolated static let scriptExtensions: Set<String> = ["sh", "bash", "zsh", "py", "js", "mjs", "cjs", "ts", "rb", "pl", "php", "swift", "applescript", "scpt"]

    /// Every file below `folder` except SKILL.md, relative, sorted.
    nonisolated static func listFiles(in folder: URL) -> [String] {
        let base = folder.standardizedFileURL.path
        guard let walker = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        var files: [String] = []
        for case let url as URL in walker {
            if skipped.contains(url.lastPathComponent) { walker.skipDescendants(); continue }
            guard (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { continue }
            let path = url.standardizedFileURL.path
            guard path.hasPrefix(base + "/") else { continue }
            let relative = String(path.dropFirst(base.count + 1))
            if relative != "SKILL.md" { files.append(relative) }
            if files.count >= 500 { break }
        }
        return files.sorted()
    }

    nonisolated static func hasScripts(_ files: [String], in folder: URL) -> Bool {
        files.contains { file in
            scriptExtensions.contains((file as NSString).pathExtension.lowercased())
                || FileManager.default.isExecutableFile(atPath: folder.appendingPathComponent(file).path)
        }
    }

    /// Skill folders inside `folder`: the folder itself if it has a SKILL.md, otherwise the ones below it
    /// (e.g. a plugin's `skills/*/` or a repository with several skills).
    nonisolated static func candidates(in folder: URL, source: String, depth: Int = 6) -> [SkillCandidate] {
        let fm = FileManager.default
        // ~/.claude/skills often holds symlinks; work with the real folder (and copy that, not the link).
        let folder = folder.resolvingSymlinksInPath()
        let manifest = folder.appendingPathComponent("SKILL.md")
        if let text = try? String(contentsOf: manifest, encoding: .utf8) {
            let parsed = SkillFile.parse(text)
            let files = listFiles(in: folder)
            let name = parsed.fields["name"].flatMap { $0.isEmpty ? nil : $0 } ?? folder.lastPathComponent
            return [SkillCandidate(folder: folder, name: name, description: parsed.fields["description"] ?? "",
                                   files: files, hasScripts: hasScripts(files, in: folder), instructions: parsed.body, source: source)]
        }
        guard depth > 0 else { return [] }
        let children = (try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
        return children
            .filter { !skipped.contains($0.lastPathComponent) }
            .map { $0.resolvingSymlinksInPath() }
            .filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .flatMap { candidates(in: $0, source: source, depth: depth - 1) }
    }

    /// Skills already on this Mac for Claude Code: ~/.claude/skills and the installed plugins.
    nonisolated static func onThisMac() -> [SkillCandidate] {
        let claude = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude", isDirectory: true)
        var found = candidates(in: claude.appendingPathComponent("skills", isDirectory: true), source: "~/.claude/skills", depth: 2)
        let index = claude.appendingPathComponent("plugins/installed_plugins.json")
        if let data = try? Data(contentsOf: index),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let plugins = json["plugins"] as? [String: [[String: Any]]] {
            for (plugin, installs) in plugins.sorted(by: { $0.key < $1.key }) {
                guard let path = installs.first?["installPath"] as? String else { continue }
                let skills = URL(fileURLWithPath: path, isDirectory: true).appendingPathComponent("skills", isDirectory: true)
                found += candidates(in: skills, source: "Plugin " + (plugin.split(separator: "@").first.map(String.init) ?? plugin), depth: 2)
            }
        }
        return found
    }

    // MARK: Importing

    struct ImportError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// Unpacks a ZIP into a new temporary folder.
    nonisolated static func unzip(_ zip: URL) async throws -> URL {
        let target = FileManager.default.temporaryDirectory.appendingPathComponent("PikoSkillImport-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
        let status: Int32 = await Task.detached {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            process.arguments = ["-x", "-k", zip.path, target.path]
            process.standardOutput = Pipe()
            process.standardError = Pipe()
            guard (try? process.run()) != nil else { return -1 }
            process.waitUntilExit()
            return process.terminationStatus
        }.value
        guard status == 0 else { throw ImportError(message: String(localized: "Die ZIP-Datei ließ sich nicht entpacken.")) }
        return target
    }

    /// Downloads a GitHub repository (or one folder of it: …/tree/<branch>/<path>) and unpacks it.
    /// Returns the folder to look for skills in.
    nonisolated static func download(gitHub link: String) async throws -> URL {
        let invalid = ImportError(message: String(localized: "Das ist kein GitHub-Link wie https://github.com/<besitzer>/<repo>."))
        var text = link.trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), let host = url.host?.lowercased(), host == "github.com" || host == "www.github.com" else { throw invalid }
        let parts = url.pathComponents.filter { $0 != "/" }
        guard parts.count >= 2 else { throw invalid }
        let owner = parts[0], repo = parts[1].replacingOccurrences(of: ".git", with: "")
        var ref = "", subpath: [String] = []
        if parts.count >= 4, parts[2] == "tree" || parts[2] == "blob" {
            ref = parts[3]
            subpath = Array(parts.dropFirst(4))
            // A link straight to SKILL.md means its folder.
            if subpath.last?.lowercased() == "skill.md" { subpath.removeLast() }
        }
        guard let zipURL = URL(string: "https://api.github.com/repos/\(owner)/\(repo)/zipball" + (ref.isEmpty ? "" : "/\(ref)")) else { throw invalid }
        var request = URLRequest(url: zipURL)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Piko", forHTTPHeaderField: "User-Agent")
        let (file, response) = try await URLSession.shared.download(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw ImportError(message: code == 404
                ? String(localized: "Das Repository wurde nicht gefunden (oder ist privat).")
                : String(localized: "GitHub antwortete mit Fehler \(code)."))
        }
        let zip = FileManager.default.temporaryDirectory.appendingPathComponent("PikoSkill-\(UUID().uuidString).zip")
        try FileManager.default.moveItem(at: file, to: zip)
        defer { try? FileManager.default.removeItem(at: zip) }
        let unpacked = try await unzip(zip)
        // GitHub wraps everything in one "<owner>-<repo>-<sha>" folder.
        let top = (try? FileManager.default.contentsOfDirectory(at: unpacked, includingPropertiesForKeys: nil))?
            .filter { !$0.lastPathComponent.hasPrefix(".") && !$0.lastPathComponent.hasPrefix("__MACOSX") } ?? []
        var folder = top.count == 1 ? top[0] : unpacked
        for part in subpath { folder.appendPathComponent(part, isDirectory: true) }
        guard FileManager.default.fileExists(atPath: folder.path) else {
            throw ImportError(message: String(localized: "Den Ordner „\(subpath.joined(separator: "/"))“ gibt es in dem Repository nicht."))
        }
        return folder
    }

    /// Folder name in the library for a skill name: lowercase letters, digits and dashes.
    nonisolated static func slug(for name: String, fallback: String) -> String {
        let lowered = name.lowercased().replacingOccurrences(of: "ß", with: "ss").folding(options: .diacriticInsensitive, locale: .current)
        var slug = ""
        for scalar in lowered.unicodeScalars {
            if CharacterSet.alphanumerics.contains(scalar) && scalar.isASCII { slug.unicodeScalars.append(scalar) }
            else if !slug.hasSuffix("-") { slug += "-" }
        }
        slug = slug.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return slug.isEmpty ? (fallback.isEmpty ? "skill" : fallback) : String(slug.prefix(64))
    }

    /// Copies the chosen skills into the library. A skill with the same name is replaced (an update),
    /// so the agents that use it keep it.
    @discardableResult
    func install(_ chosen: [SkillCandidate]) throws -> [Skill] {
        let fm = FileManager.default
        try fm.createDirectory(at: Self.root, withIntermediateDirectories: true)
        var ids: [String] = []
        for candidate in chosen {
            let id = Self.slug(for: candidate.name, fallback: candidate.folder.lastPathComponent)
            let target = Self.root.appendingPathComponent(id, isDirectory: true)
            let staging = Self.root.appendingPathComponent(".\(id)-\(UUID().uuidString)", isDirectory: true)
            try fm.copyItem(at: candidate.folder, to: staging)
            // Drop what a skill doesn't need (version control, installed packages).
            for junk in [".git", "node_modules", ".venv", "venv"] {
                try? fm.removeItem(at: staging.appendingPathComponent(junk))
            }
            try? candidate.source.write(to: staging.appendingPathComponent(".piko-source"), atomically: true, encoding: .utf8)
            if fm.fileExists(atPath: target.path) { try fm.trashItem(at: target, resultingItemURL: nil) }
            try fm.moveItem(at: staging, to: target)
            ids.append(id)
        }
        reload()
        return skills(ids)
    }

    /// Moves a skill to the Trash and switches it off for every agent.
    func remove(_ skill: Skill, from agents: [Agent]) throws {
        try FileManager.default.trashItem(at: skill.folder, resultingItemURL: nil)
        for agent in agents where agent.skillIDs.contains(skill.id) {
            agent.skillIDs.removeAll { $0 == skill.id }
        }
        reload()
    }

    /// Removes temporary import folders (from `unzip` and `download`).
    nonisolated static func cleanUp(_ folder: URL?) {
        guard var folder else { return }
        let temp = FileManager.default.temporaryDirectory.standardizedFileURL.path
        while folder.deletingLastPathComponent().standardizedFileURL.path != temp, folder.pathComponents.count > 2 {
            folder = folder.deletingLastPathComponent()
        }
        if folder.lastPathComponent.hasPrefix("PikoSkillImport-") { try? FileManager.default.removeItem(at: folder) }
    }
}

extension Agent {
    /// The skills switched on for this agent (library folder names).
    var skillIDs: [String] {
        get { skillsRaw.split(separator: ",").map(String.init) }
        set { skillsRaw = newValue.joined(separator: ",") }
    }

    /// Its skills that are still installed.
    @MainActor var skills: [Skill] { SkillLibrary.shared.skills(skillIDs) }
}
