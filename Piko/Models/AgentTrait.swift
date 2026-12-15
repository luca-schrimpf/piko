import Foundation

/// Character traits the user can tick in the editor; each adds a line to the system prompt.
enum AgentTrait: String, CaseIterable, Identifiable {
    case brief, detailed, offersHelp, asksBack, casual, simple, humor, direct

    var id: String { rawValue }

    var label: String {
        switch self {
        case .brief: String(localized: "Kurze Antworten")
        case .detailed: String(localized: "Ausführlich")
        case .offersHelp: String(localized: "Bietet an, es selbst zu machen")
        case .asksBack: String(localized: "Fragt bei Unklarem nach")
        case .casual: String(localized: "Locker & per Du")
        case .simple: String(localized: "Einfach erklärt")
        case .humor: String(localized: "Mit Humor")
        case .direct: String(localized: "Ehrlich & direkt")
        }
    }

    var symbol: String {
        switch self {
        case .brief: "text.badge.minus"
        case .detailed: "text.badge.plus"
        case .offersHelp: "hand.raised"
        case .asksBack: "questionmark.bubble"
        case .casual: "face.smiling"
        case .simple: "lightbulb"
        case .humor: "theatermasks"
        case .direct: "exclamationmark.bubble"
        }
    }

    /// Traits that contradict each other; picking one drops the other.
    var opposite: AgentTrait? {
        switch self {
        case .brief: .detailed
        case .detailed: .brief
        default: nil
        }
    }

    var instruction: String {
        switch self {
        case .brief:
            "Antworte kurz: meist ein bis drei Sätze, ohne Einleitung und ohne Wiederholungen. Nur wenn der Nutzer mehr möchte, wirst du ausführlicher."
        case .detailed:
            "Antworte gründlich und ausführlich, mit Hintergründen, Beispielen und klarer Gliederung."
        case .offersHelp:
            "Wenn der Nutzer etwas wissen oder erledigt haben möchte, das du mit deinen Werkzeugen selbst tun kannst (im Web suchen, eine Seite oder App öffnen, eine Erinnerung oder einen Termin anlegen, etwas am Mac einstellen), frag zuerst kurz: „Soll ich das für dich machen? Sonst erkläre ich dir, wie es geht.“ Sagt er ja, erledige es direkt mit deinen Werkzeugen und sag knapp, was du getan hast. Bei klaren Aufträgen („mach …“, „erstell …“, „such …“) fragst du nicht nach, sondern handelst sofort."
        case .asksBack:
            "Ist eine Bitte unklar oder fehlen wichtige Angaben, stell eine kurze Rückfrage, statt zu raten."
        case .casual:
            "Sprich locker und freundlich, duze den Nutzer, wie ein guter Bekannter."
        case .simple:
            "Erkläre einfach und ohne Fachbegriffe, so dass es jeder versteht."
        case .humor:
            "Antworte mit einer Prise Humor, solange es zur Situation passt."
        case .direct:
            "Sei ehrlich und direkt: sag klar, wenn etwas keine gute Idee ist, statt drumherum zu reden."
        }
    }
}

extension Agent {
    var traits: [AgentTrait] {
        get { traitsRaw.split(separator: ",").compactMap { AgentTrait(rawValue: String($0)) } }
        set { traitsRaw = newValue.map(\.rawValue).joined(separator: ",") }
    }
}
