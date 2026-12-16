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
                              "model": ["type": "string", "enum": [ModelCatalog.autoID] + ModelCatalog.all.map(\.id),
                                        "description": "„auto“ (empfohlen) oder eine Modell-ID"]],
                 needsApproval: true),
    ]

    static func handles(_ name: String) -> Bool { specs.contains { $0.name == name } }

    static func describe(_ agent: Agent) -> String {
        "- \(agent.name): \(agent.role) (Modell: \(ModelCatalog.displayName(for: agent.modelID))\(agent.isCoder ? ", Coding-Agent für \(agent.projectDisplayPath)" : "")\(agent.folder.map { ", Ordner: \($0.name)" } ?? "")\(agent.status == .paused ? ", pausiert" : ""))"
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
        default:
            return ("wrench.and.screwdriver", call.name)
        }
    }
}
