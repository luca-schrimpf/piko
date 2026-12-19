import Foundation

/// One result to show as a card: a preview, a title, a line of text, whether it costs something, and a link.
struct ResultCard: Codable, Hashable {
    var title: String
    var subtitle: String = ""
    /// https address of a preview: PNG, JPG, WebP, GIF, SVG, or MP4/WebM for animated previews.
    var image: String = ""
    /// SVG markup when the service returns the picture itself (e.g. icons).
    var svg: String = ""
    /// "free", "premium" or "" when unknown.
    var price: String = ""
    var link: String = ""

    var isFree: Bool { price == "free" }
    var isPremium: Bool { price == "premium" }
    var isVideo: Bool {
        let path = (URL(string: image)?.path ?? image).lowercased()
        return path.hasSuffix(".mp4") || path.hasSuffix(".webm") || path.hasSuffix(".mov")
    }
}

/// A set of cards in the chat. `style` sets the tile: square for icons, wide for components and templates.
struct ResultCards: Codable, Hashable {
    enum Style: String, Codable { case icons, wide }
    var style: Style
    /// Icons drawn in one color take the text color, so black SVGs show on the dark chat.
    var monochrome: Bool
    var items: [ResultCard]

    /// Tool rows keep the cards in `detail`, behind this marker (like the studio order).
    static let marker = "piko-cards:"

    static func from(detail: String) -> ResultCards? {
        guard detail.hasPrefix(marker) else { return nil }
        return try? JSONDecoder().decode(ResultCards.self, from: Data(detail.dropFirst(marker.count).utf8))
    }

    var detail: String {
        let data = (try? JSONEncoder().encode(self)) ?? Data()
        return Self.marker + String(decoding: data, as: UTF8.self)
    }
}

/// `show_cards`: shows search results from a connection (icons, components, templates, fonts …) as cards with a
/// preview, instead of a list of links.
enum CardTools {
    static let name = "show_cards"
    static let maxItems = 24

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: """
                 Zeigt dem Nutzer Suchergebnisse eines Dienstes (z. B. Craftwork-Icons, Komponenten, Vorlagen, Schriften, Mockups) als Karten im Chat: \
                 Vorschaubild oben, darunter Titel, kurzer Text, ob es kostenlos ist, und ein Link. Nutze das immer, wenn du mehrere Ergebnisse \
                 zum Aussuchen zeigst, statt einer Textliste. Übernimm Vorschau-Adressen und Links genau so, wie der Dienst sie liefert; \
                 erfinde keine Adressen und verbrauche kein Kontingent nur für eine Vorschau. Höchstens \(maxItems) Karten.
                 """,
                 properties: [
                    "style": ["type": "string", "enum": ["icons", "wide"],
                              "description": "\"icons\" für Icons und kleine Symbole (quadratische Kacheln), \"wide\" für Komponenten, Vorlagen, Mockups, Schriften und alles mit breiter Vorschau"],
                    "monochrome": ["type": "boolean",
                                   "description": "true bei einfarbigen Icons (outline, solid, line …), damit sie im dunklen Chat in Textfarbe erscheinen; false bei farbigen Bildern"],
                    "items": ["type": "array", "description": "Die Ergebnisse in der Reihenfolge, in der du sie empfiehlst",
                              "items": ["type": "object", "additionalProperties": false,
                                        "required": ["title", "subtitle", "image_url", "svg", "price", "link"],
                                        "properties": [
                                            "title": ["type": "string", "description": "Kurzer Name des Ergebnisses, ohne Kategorie oder Stil (z. B. \"Rocket\")"],
                                            "subtitle": ["type": "string", "description": "Eine kurze Zeile: Stil, Kategorie, Paket oder wofür es passt (z. B. \"Interface · Solid\"), ohne Preis – der steht in price; sonst \"\""],
                                            "image_url": ["type": "string", "description": "https-Adresse des Vorschaubilds (Poster, Cover, Preview; PNG, JPG, WebP, GIF, SVG, MP4); sonst \"\""],
                                            "svg": ["type": "string", "description": "SVG-Code, falls der Dienst das Bild direkt liefert (z. B. bei Icons); sonst \"\""],
                                            "price": ["type": "string", "enum": ["free", "premium", ""],
                                                      "description": "\"free\" wenn kostenlos, \"premium\" wenn es Kontingent oder Geld kostet, \"\" wenn unbekannt"],
                                            "link": ["type": "string", "description": "https-Link zur Seite des Ergebnisses beim Dienst; sonst \"\""],
                                        ]]],
                 ],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let count = (call.arguments?["items"] as? [Any])?.count ?? 0
        return ("square.grid.2x2", count == 1 ? String(localized: "Zeigt ein Ergebnis") : String(localized: "Zeigt \(count) Ergebnisse"))
    }

    static func resolve(_ call: ToolCall) throws -> ResultCards {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        let raw = args["items"] as? [[String: Any]] ?? []
        let items: [ResultCard] = raw.compactMap { item in
            func text(_ key: String) -> String { (item[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
            let title = text("title")
            guard !title.isEmpty else { return nil }
            let image = text("image_url")
            let link = text("link")
            // Only web addresses: a card never opens or loads anything else.
            let safeImage = image.hasPrefix("https://") || image.hasPrefix("http://") ? image : ""
            let safeLink = link.hasPrefix("https://") || link.hasPrefix("http://") ? link : ""
            let svg = text("svg")
            return ResultCard(title: title, subtitle: text("subtitle"), image: safeImage,
                              svg: svg.count <= 60_000 && svg.contains("<svg") ? svg : "",
                              price: ["free", "premium"].contains(text("price")) ? text("price") : "", link: safeLink)
        }
        guard !items.isEmpty else { throw ToolError(String(localized: "Gib mindestens eine Karte mit Titel an.")) }
        guard items.count <= maxItems else { throw ToolError(String(localized: "Höchstens \(maxItems) Karten auf einmal.")) }
        let style = ResultCards.Style(rawValue: args["style"] as? String ?? "") ?? .wide
        return ResultCards(style: style, monochrome: args["monochrome"] as? Bool ?? (style == .icons), items: items)
    }
}
