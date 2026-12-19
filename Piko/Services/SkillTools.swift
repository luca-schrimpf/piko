import Foundation

/// `use_skill`: loads a skill's instructions (or one of its files) when a task fits. The system prompt only
/// lists name and description of the agent's skills, so the full text costs tokens only when it is needed.
/// Works the same for every provider; Claude Code reaches it as mcp__piko__use_skill.
enum SkillTools {
    static let name = "use_skill"

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: "Lädt einen deiner Skills: ohne file die Anleitung (SKILL.md) und die Liste seiner weiteren Dateien, mit file eine dieser Dateien (z. B. \"references/guide.md\"). Lade einen Skill, bevor du eine Aufgabe erledigst, zu der er passt, und folge dann seiner Anleitung.",
                 properties: ["skill": ["type": "string", "description": "Name des Skills, wie er in deiner Skill-Liste steht"],
                              "file": ["type": "string", "description": "Leer für die Anleitung, sonst der relative Pfad einer Datei des Skills"]],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        let skill = args["skill"] as? String ?? ""
        let file = (args["file"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        return ("puzzlepiece.extension", file.isEmpty || file == "SKILL.md"
                ? String(localized: "Nutzt den Skill „\(skill)“")
                : String(localized: "Liest \(file) aus dem Skill „\(skill)“"))
    }

    static func run(_ call: ToolCall, skills: [Skill], canRunCommands: Bool) throws -> String {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        let wanted = (args["skill"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let skill = skills.first(where: { $0.name.caseInsensitiveCompare(wanted) == .orderedSame || $0.id == wanted.lowercased() }) else {
            let names = skills.map(\.name).joined(separator: ", ")
            throw ToolError(String(localized: "Den Skill „\(wanted)“ hast du nicht. Deine Skills: \(names.isEmpty ? "keine" : names)."))
        }
        let file = (args["file"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        if file.isEmpty || file == "SKILL.md" {
            var text = "# Skill: \(skill.name)\n\n\(skill.instructions)"
            if text.count > 60_000 { text = String(text.prefix(60_000)) + "\n\n[… gekürzt]" }
            if !skill.files.isEmpty {
                let shown = skill.files.prefix(200).map { "- " + $0 }.joined(separator: "\n")
                text += "\n\n---\nWeitere Dateien des Skills (mit use_skill und file lesen):\n\(shown)"
                if skill.files.count > 200 { text += "\n- … und \(skill.files.count - 200) weitere" }
            }
            text += "\n\nOrdner des Skills: \(skill.folder.path)"
            if skill.hasScripts {
                text += canRunCommands
                    ? "\nSkripte des Skills startest du mit Bash aus diesem Ordner."
                    : "\nDu kannst die Skripte dieses Skills nicht ausführen. Erledige die Aufgabe mit deinen eigenen Werkzeugen nach der Anleitung, und sag dem Nutzer, wenn ein Schritt ein Skript bräuchte."
            }
            return text
        }

        let base = skill.folder.standardizedFileURL.resolvingSymlinksInPath()
        let target = base.appendingPathComponent(file).standardizedFileURL.resolvingSymlinksInPath()
        guard target.path.hasPrefix(base.path + "/") else {
            throw ToolError(String(localized: "Nur Dateien im Ordner des Skills sind lesbar."))
        }
        guard FileManager.default.fileExists(atPath: target.path) else {
            throw ToolError(String(localized: "Die Datei „\(file)“ gibt es im Skill „\(skill.name)“ nicht."))
        }
        guard var text = Workspace.text(of: target) else {
            throw ToolError(String(localized: "„\(file)“ ist keine Textdatei."))
        }
        if text.count > 60_000 { text = String(text.prefix(60_000)) + "\n\n[… gekürzt]" }
        return text
    }

    /// The part of the system prompt that lists the agent's skills.
    static func prompt(for skills: [Skill], viaClaudeCode: Bool) -> String? {
        guard !skills.isEmpty else { return nil }
        let list = skills.map { skill in
            let about = skill.description.isEmpty ? "" : ": " + String(skill.description.prefix(600))
            return "- \(skill.name)\(about)"
        }.joined(separator: "\n")
        let tool = viaClaudeCode ? "mcp__piko__\(name)" : name
        return """
        Du hast Skills – Anleitungen für bestimmte Aufgaben, die der Nutzer dir gegeben hat. \
        Passt eine Aufgabe zu einem Skill, lade ihn zuerst mit \(tool) (skill = Name, file leer) und folge seiner Anleitung; \
        braucht die Anleitung weitere Dateien des Skills, lies sie mit \(tool) und file. Lade nur Skills, die wirklich passen.
        Deine Skills:
        \(list)
        """
    }
}
