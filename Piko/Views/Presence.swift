import SwiftUI

/// What an agent shows in the list and chat header: ghost mood, status text and color.
struct Presence {
    let mood: GhostMood
    let label: String
    let color: Color

    static func of(_ agent: Agent, activity: GhostMood?) -> Presence {
        switch activity {
        case .none, .idle:
            of(mood: agent.status == .paused ? .sleeping : .idle)
        case .some(let mood):
            of(mood: mood)
        }
    }

    static func of(mood: GhostMood) -> Presence {
        switch mood {
        case .thinking: Presence(mood: .thinking, label: String(localized: "denkt nach"), color: Theme.secondary)
        case .writing: Presence(mood: .writing, label: String(localized: "schreibt …"), color: Theme.secondary)
        case .listening: Presence(mood: .listening, label: String(localized: "hört zu"), color: Theme.accent)
        case .tool: Presence(mood: .tool, label: String(localized: "arbeitet"), color: Theme.secondary)
        case .waiting: Presence(mood: .waiting, label: String(localized: "wartet auf dich"), color: Theme.waiting)
        case .happy: Presence(mood: .happy, label: String(localized: "fertig"), color: Theme.ready)
        case .error: Presence(mood: .error, label: String(localized: "Fehler"), color: Theme.error)
        case .sleeping: Presence(mood: .sleeping, label: String(localized: "pausiert"), color: Theme.muted)
        case .idle: Presence(mood: .idle, label: String(localized: "bereit"), color: Theme.muted)
        }
    }

    /// Status text for a mood on its own (e.g. the editor's preview).
    static func label(for mood: GhostMood) -> String { of(mood: mood).label }

    /// Short form for the narrow list rows.
    var shortLabel: String { mood == .waiting ? String(localized: "wartet") : label }
}

extension Agent {
    /// Stable per-agent offset for the ghost animation clock.
    var animationSeed: Double {
        Double(id.uuidString.unicodeScalars.reduce(0) { $0 + Int($1.value) } % 997) / 97
    }
}
