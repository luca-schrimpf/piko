import Foundation

/// Tools only the main agent (Piko) gets: see the team, hand tasks to an agent, create a new one.
enum Orchestrator {
    static let specs: [ToolSpec] = [
        ToolSpec(name: "list_agents",
                 description: "Listet alle anderen Agenten mit Rolle, Modell und Status.",
                 properties: [:],
                 needsApproval: false),
        ToolSpec(name: "ask_agent",
                 description: "Gibt einem anderen Agenten einen Auftrag und liefert seine Antwort zurück. Der Agent sieht dieses Gespräch nicht – beschreibe den Auftrag vollständig mit allen nötigen Angaben.",
                 properties: ["agent": ["type": "string", "description": "Name des Agenten"],
                              "task": ["type": "string", "description": "Vollständiger Auftrag"]],
                 needsApproval: false),
        ToolSpec(name: "ask_agents",
                 description: "Gibt mehreren Agenten gleichzeitig je einen eigenen Auftrag und liefert alle Antworten zusammen zurück. Nimm das statt mehrerer ask_agent, wenn die Teilaufgaben unabhängig voneinander sind – das geht deutlich schneller. Jeder Agent nur einmal; keiner sieht dieses Gespräch oder die anderen Aufträge.",
                 properties: ["tasks": ["type": "array", "description": "Ein Eintrag pro Agent",
                                        "items": ["type": "object",
                                                  "properties": ["agent": ["type": "string", "description": "Name des Agenten"],
                                                                 "task": ["type": "string", "description": "Vollständiger Auftrag"]],
                                                  "required": ["agent", "task"],
                                                  "additionalProperties": false]]],
                 needsApproval: false),
        ToolSpec(name: "list_skills",
                 description: "Listet alle Skills in Pikos Bibliothek mit Beschreibung. Nimm das, bevor du mit create_agent oder start_team Skills vergibst.",
                 properties: [:],
                 needsApproval: false),
        ToolSpec(name: "find_folder",
                 description: "Sucht auf dem Mac nach Ordnern, deren Name den Suchbegriff enthält (Schreibtisch, Dokumente, Projekte …). Code-Projekte stehen vorne. Für create_agent mit project_path.",
                 properties: ["name": ["type": "string", "description": "Teil des Ordnernamens, z. B. „vibedrive“"]],
                 needsApproval: false),
        ToolSpec(name: "create_folder",
                 description: "Legt einen Ordner in Pikos Seitenleiste an, in dem Agenten zu einem Thema gruppiert werden. Die Agenten darin teilen sich Wissen und ein gemeinsames Gedächtnis. Das ist kein Dateiordner – für Dateien nimm write_file. Gibt es den Ordner schon, wird er nicht doppelt angelegt.",
                 properties: ["name": ["type": "string", "description": "Name des Ordners, z. B. „App Entwicklung“"]],
                 needsApproval: false),
        ToolSpec(name: "move_agent_to_folder",
                 description: "Verschiebt einen Agenten in einen Ordner der Seitenleiste (von create_folder) oder mit leerem folder wieder heraus.",
                 properties: ["agent": ["type": "string", "description": "Name des Agenten"],
                              "folder": ["type": "string", "description": "Name des Ordners, leer zum Herausnehmen"]],
                 needsApproval: false),
        ToolSpec(name: "create_agent",
                 description: "Legt einen neuen Agenten an. Der Nutzer muss das bestätigen. Mit project_path wird es ein Coding-Agent, der wie Claude Code direkt in diesem Projektordner arbeitet (Dateien lesen und ändern, Befehle ausführen – Änderungen gibt der Nutzer frei). Mit folder landet er in diesem Ordner der Seitenleiste.",
                 properties: ["name": ["type": "string", "description": "Kurzer Name, z. B. „Fitness“ oder „Vibedrive-Coder“"],
                              "role": ["type": "string", "description": "Rolle in wenigen Worten"],
                              "instructions": ["type": "string", "description": "Anweisungen für den Agenten (Systemprompt), leer wenn keine"],
                              "project_path": ["type": "string", "description": "Absoluter Pfad des Code-Projekts (von find_folder) für einen Coding-Agenten, sonst leer"],
                              "folder": ["type": "string", "description": "Ordner in der Seitenleiste (wird angelegt, falls es ihn nicht gibt), sonst leer"],
                              "skills": ["type": "array", "items": ["type": "string"],
                                         "description": "Namen passender Skills aus list_skills, die der Agent bekommt; leer wenn keiner passt"],
                              "can_create_agents": ["type": "boolean",
                                                    "description": "true nur für einen Dirigenten, der selbst Agenten anlegen, beauftragen und mit Skills ausstatten soll (z. B. der Leiter eines Ordners); sonst false"],
                              "purpose": ["type": "string", "enum": ["", "story", "video"],
                                          "description": "Nur in einem TikTok-Projekt: „story“ für Ideen, Recherche und Skripte, „video“ für den Helfer, der die Videos als Coding-Agent im Code baut (Piko setzt dann Modell und Projektordner); sonst leer"],
                              "model": ["type": "string", "enum": [ModelCatalog.autoID] + ModelCatalog.all.map(\.id),
                                        "description": "Modell nach der Arbeit des Agenten: abo:claude-opus-5-5 für Code und schweres Denken, abo:claude-sonnet-5-5 für Recherche und Texte, abo:claude-haiku-5-5 für einfache Routine; „auto“ wenn unklar"]],
                 needsApproval: true),
        ToolSpec(name: "give_skills",
                 description: "Schaltet bei einem vorhandenen Agenten (oder bei dir selbst) dauerhaft Skills aus Pikos Bibliothek an. Der Nutzer muss das bestätigen. Namen aus list_skills.",
                 properties: ["agent": ["type": "string", "description": "Name des Agenten, oder dein eigener Name"],
                              "skills": ["type": "array", "items": ["type": "string"], "description": "Namen der Skills aus list_skills"]],
                 needsApproval: true),
    ]

    static func handles(_ name: String) -> Bool { specs.contains { $0.name == name } }

    /// What other agents get from this set: a look at the skill library (to equip team helpers).
    static let skillSpecs = specs.filter { $0.name == "list_skills" }

    /// What an agent with "Darf Agenten anlegen" gets: the conductor's tools without the sidebar housekeeping.
    static let leadSpecs = specs.filter { ["list_agents", "ask_agent", "ask_agents", "list_skills", "find_folder", "create_agent", "give_skills"].contains($0.name) }

    /// The conductor's tools for an agent: all for the main agent, the lead set with "Darf Agenten anlegen", else just the skill list.
    static func specs(for agent: Agent) -> [ToolSpec] {
        agent.isMain ? specs : agent.canCreateAgents ? leadSpecs : skillSpecs
    }

    /// For the system prompt of an agent that may create agents.
    static func leadHint(for agent: Agent, viaClaudeCode: Bool) -> String {
        let p = viaClaudeCode ? "mcp__piko__" : ""
        let place = agent.folder.map { " Neue Agenten landen ohne Angabe in deinem Ordner „\($0.name)“." } ?? ""
        return """
        Du darfst andere Agenten leiten: \(p)list_agents zeigt, wer da ist; \(p)ask_agent und \(p)ask_agents geben ihnen Aufträge \
        (vollständig beschreiben – sie sehen dieses Gespräch nicht). Mit \(p)create_agent legst du einen neuen dauerhaften Agenten an, \
        wenn der Nutzer das möchte\(place) Gib ihm passende Skills mit (\(p)list_skills) und wähle das Modell nach seiner Arbeit, \
        bevorzugt über das Claude-Abo. Mit \(p)give_skills schaltest du bei vorhandenen Agenten oder bei dir selbst Skills an. \
        Neue Agenten und Skill-Änderungen bestätigt der Nutzer. Für einmalige Aufgaben brauchst du keinen neuen Agenten: \
        dafür gibt es Teams und Arbeitsketten mit Helfern, denen du Skills mitgibst.
        """
    }

    static func describe(_ agent: Agent) -> String {
        "- \(agent.name): \(agent.role) (Modell: \(ModelCatalog.displayName(for: agent.modelID))\(agent.isCoder ? ", Coding-Agent für \(agent.projectDisplayPath)" : "")\(agent.folder.map { ", Ordner: \($0.name)" } ?? "")\(agent.skillIDs.isEmpty ? "" : ", Skills: " + agent.skillIDs.joined(separator: ", "))\(agent.canCreateAgents ? ", darf Agenten anlegen" : "")\(agent.status == .paused ? ", pausiert" : ""))"
    }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        switch call.name {
        case "list_agents":
            return ("person.3", String(localized: "Schaut, welche Agenten es gibt"))
        case "ask_agent":
            let task = (args["task"] as? String ?? "").replacingOccurrences(of: "\n", with: " ")
            return ("paperplane", String(localized: "Fragt \(args["agent"] as? String ?? "?"): \(task.count > 90 ? String(task.prefix(90)) + " …" : task)"))
        case "ask_agents":
            let names = (args["tasks"] as? [[String: Any]] ?? []).compactMap { $0["agent"] as? String }
            return ("person.3.sequence", String(localized: "Fragt gleichzeitig: \(ListFormatter.localizedString(byJoining: names))"))
        case "list_skills":
            return ("puzzlepiece.extension", String(localized: "Schaut, welche Skills es gibt"))
        case "find_folder":
            return ("folder.badge.questionmark", String(localized: "Sucht den Ordner „\(args["name"] as? String ?? "?")“"))
        case "create_folder":
            return ("folder.badge.plus", String(localized: "Legt den Ordner „\(args["name"] as? String ?? "?")“ an"))
        case "move_agent_to_folder":
            let folder = (args["folder"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            return ("folder", folder.isEmpty ? String(localized: "Nimmt \(args["agent"] as? String ?? "?") aus dem Ordner")
                : String(localized: "Verschiebt \(args["agent"] as? String ?? "?") nach „\(folder)“"))
        case "create_agent":
            return ("sparkles", String(localized: "Legt den Agenten „\(args["name"] as? String ?? "?")“ an"))
        case "give_skills":
            let names = (args["skills"] as? [String] ?? []).joined(separator: ", ")
            return ("puzzlepiece.extension", String(localized: "Gibt \(args["agent"] as? String ?? "?") Skills: \(names)"))
        default:
            return ("wrench.and.screwdriver", call.name)
        }
    }
}
