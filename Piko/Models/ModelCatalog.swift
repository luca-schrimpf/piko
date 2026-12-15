import Foundation

enum Provider: String, CaseIterable, Identifiable, Codable {
    case anthropic, openai, claudeCode

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .anthropic: "Claude"
        case .openai: "OpenAI"
        case .claudeCode: String(localized: "Claude (Abo)")
        }
    }

    /// Providers billed per token through an API key; "Claude (Abo)" uses the Claude Code login instead.
    var usesAPIKey: Bool { self != .claudeCode }
    static let keyed: [Provider] = [.anthropic, .openai]

    var companyName: String {
        switch self {
        case .anthropic: "Anthropic"
        case .openai: "OpenAI"
        case .claudeCode: "Claude Code"
        }
    }

    var keyPlaceholder: String {
        switch self {
        case .anthropic: "sk-ant-…"
        case .openai: "sk-…"
        case .claudeCode: ""
        }
    }

    var consoleURL: URL {
        switch self {
        case .anthropic: URL(string: "https://console.anthropic.com/settings/keys")!
        case .openai: URL(string: "https://platform.openai.com/api-keys")!
        case .claudeCode: URL(string: "https://claude.ai/settings/usage")!
        }
    }
}

/// One selectable model card. Ratings are 1–5 dots (power, speed, thrift).
struct AIModel: Identifiable, Hashable {
    let id: String
    let provider: Provider
    /// Model line shown on the card ("Opus"); `version` is picked in the card's menu ("5.5").
    let family: String
    var version: String = ""
    let blurb: String
    let colorHex: String
    let power: Int
    let speed: Int
    let thrift: Int
    /// USD per 1M input / output tokens.
    let inputPerMTok: Double
    let outputPerMTok: Double
    /// USD per 1M tokens read from the prompt cache. Writes cost 1.25× input (5-minute cache).
    let cacheReadPerMTok: Double
    let contextWindow: Int
    /// Above this prompt size the long-context price applies, per MTok.
    var longPrompt: (threshold: Int, input: Double, output: Double, cacheRead: Double)? = nil

    var name: String { version.isEmpty ? family : "\(family) \(version)" }

    static func == (a: AIModel, b: AIModel) -> Bool { a.id == b.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    func cost(inputTokens: Int, outputTokens: Int, cacheWriteTokens: Int = 0, cacheReadTokens: Int = 0) -> Double {
        var inPrice = inputPerMTok, outPrice = outputPerMTok, readPrice = cacheReadPerMTok
        if let longPrompt, inputTokens + cacheWriteTokens + cacheReadTokens > longPrompt.threshold {
            inPrice = longPrompt.input
            outPrice = longPrompt.output
            readPrice = longPrompt.cacheRead
        }
        let perToken = 1.0 / 1_000_000
        return Double(inputTokens) * inPrice * perToken
            + Double(cacheWriteTokens) * inPrice * 1.25 * perToken
            + Double(cacheReadTokens) * readPrice * perToken
            + Double(outputTokens) * outPrice * perToken
    }

    /// Typical answer: ~2,000 tokens in, ~800 out.
    var typicalAnswerCost: Double { cost(inputTokens: 2_000, outputTokens: 800) }
}

enum ModelCatalog {
    static let autoID = "auto"

    // Claude prices as of Nov 2026 (Anthropic first-party API); cache reads as listed or 0.1× input.
    // Haiku 5.5: prompts up to 100K tokens. Newest version of each line comes first.
    static let claudeAPI: [AIModel] = [
        AIModel(id: "claude-fable-5-2", provider: .anthropic, family: "Fable", version: "5.2",
                blurb: "Am stärksten. Für schwere, lange Aufgaben.", colorHex: "#B48CFF",
                power: 5, speed: 2, thrift: 1, inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, contextWindow: 1_000_000),
        AIModel(id: "claude-fable-5-1", provider: .anthropic, family: "Fable", version: "5.1",
                blurb: "Vorgänger von Fable 5.2, teurer.", colorHex: "#B48CFF",
                power: 5, speed: 2, thrift: 1, inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1.0, contextWindow: 1_000_000),
        AIModel(id: "claude-fable-5", provider: .anthropic, family: "Fable", version: "5",
                blurb: "Erstes Fable-Modell.", colorHex: "#B48CFF",
                power: 5, speed: 2, thrift: 1, inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1.0, contextWindow: 1_000_000),
        AIModel(id: "claude-opus-5-5", provider: .anthropic, family: "Opus", version: "5.5",
                blurb: "Stark und gründlich.", colorHex: "#6FA8FF",
                power: 4, speed: 3, thrift: 2, inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, contextWindow: 1_000_000),
        AIModel(id: "claude-opus-5", provider: .anthropic, family: "Opus", version: "5",
                blurb: "Vorgänger von Opus 5.5.", colorHex: "#6FA8FF",
                power: 4, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, contextWindow: 1_000_000),
        AIModel(id: "claude-opus-4-8", provider: .anthropic, family: "Opus", version: "4.8",
                blurb: "Ältere Generation.", colorHex: "#6FA8FF",
                power: 4, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, contextWindow: 1_000_000),
        AIModel(id: "claude-opus-4-7", provider: .anthropic, family: "Opus", version: "4.7",
                blurb: "Ältere Generation.", colorHex: "#6FA8FF",
                power: 4, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, contextWindow: 1_000_000),
        AIModel(id: "claude-opus-4-6", provider: .anthropic, family: "Opus", version: "4.6",
                blurb: "Ältere Generation.", colorHex: "#6FA8FF",
                power: 3, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, contextWindow: 1_000_000),
        AIModel(id: "claude-sonnet-5-5", provider: .anthropic, family: "Sonnet", version: "5.5",
                blurb: "Schnell. Für den Alltag.", colorHex: "#4FD1C5",
                power: 3, speed: 4, thrift: 3, inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, contextWindow: 1_000_000),
        AIModel(id: "claude-sonnet-5", provider: .anthropic, family: "Sonnet", version: "5",
                blurb: "Vorgänger von Sonnet 5.5.", colorHex: "#4FD1C5",
                power: 3, speed: 4, thrift: 3, inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.2, contextWindow: 1_000_000),
        AIModel(id: "claude-sonnet-4-6", provider: .anthropic, family: "Sonnet", version: "4.6",
                blurb: "Ältere Generation.", colorHex: "#4FD1C5",
                power: 3, speed: 4, thrift: 2, inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, contextWindow: 1_000_000),
        AIModel(id: "claude-haiku-5-5", provider: .anthropic, family: "Haiku", version: "5.5",
                blurb: "Am schnellsten, verbraucht am wenigsten.", colorHex: "#7CE38B",
                power: 2, speed: 5, thrift: 5, inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, contextWindow: 1_000_000,
                longPrompt: (100_000, 0.5, 2.5, 0.05)),
        AIModel(id: "claude-haiku-4-5", provider: .anthropic, family: "Haiku", version: "4.5",
                blurb: "Ältere Generation.", colorHex: "#7CE38B",
                power: 2, speed: 5, thrift: 4, inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.1, contextWindow: 200_000),
    ]
    static let openAI: [AIModel] = [
        // OpenAI prices as of Dec 2026 (developers.openai.com/api/docs/pricing, Standard tier).
        // Prompts above 272K tokens: the "Long" rates. Newest version of each line comes first.
        // Context windows: 1.05M for the current four (models page); older versions aren't listed there,
        // so they get a careful 400K (only used for the context bar and summary offers).
        AIModel(id: "gpt-6.3-astra", provider: .openai, family: "Astra", version: "6.3",
                blurb: "OpenAIs stärkstes Modell. Für schwere Aufgaben.", colorHex: "#FFB86B",
                power: 5, speed: 2, thrift: 1, inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.40, contextWindow: 1_050_000,
                longPrompt: (272_000, 16, 60, 0.80)),
        AIModel(id: "gpt-6.2-astra", provider: .openai, family: "Astra", version: "6.2",
                blurb: "Vorgänger von Astra 6.3, gleicher Preis.", colorHex: "#FFB86B",
                power: 5, speed: 2, thrift: 1, inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.40, contextWindow: 400_000,
                longPrompt: (272_000, 16, 60, 0.80)),
        AIModel(id: "gpt-6-astra", provider: .openai, family: "Astra", version: "6",
                blurb: "Erstes Astra-Modell, teurer.", colorHex: "#FFB86B",
                power: 4, speed: 2, thrift: 1, inputPerMTok: 10, outputPerMTok: 50, cacheReadPerMTok: 1.00, contextWindow: 400_000,
                longPrompt: (272_000, 20, 75, 2.00)),
        AIModel(id: "gpt-6.2-sol", provider: .openai, family: "Sol", version: "6.2",
                blurb: "Ausgewogen zwischen Können und Preis.", colorHex: "#FFD84D",
                power: 4, speed: 3, thrift: 3, inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.10, contextWindow: 1_050_000,
                longPrompt: (272_000, 4, 15, 0.20)),
        AIModel(id: "gpt-6.1-sol", provider: .openai, family: "Sol", version: "6.1",
                blurb: "Vorgänger von Sol 6.2, gleicher Preis.", colorHex: "#FFD84D",
                power: 4, speed: 3, thrift: 3, inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.10, contextWindow: 400_000,
                longPrompt: (272_000, 4, 15, 0.20)),
        AIModel(id: "gpt-6-sol", provider: .openai, family: "Sol", version: "6",
                blurb: "Erstes Sol-Modell.", colorHex: "#FFD84D",
                power: 3, speed: 3, thrift: 3, inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.20, contextWindow: 400_000,
                longPrompt: (272_000, 4, 15, 0.40)),
        AIModel(id: "gpt-5.6-sol", provider: .openai, family: "Sol", version: "5.6",
                blurb: "Ältere Generation, teurer.", colorHex: "#FFD84D",
                power: 3, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 0.50, contextWindow: 400_000,
                longPrompt: (272_000, 10, 45, 1.00)),
        AIModel(id: "gpt-6.1-terra", provider: .openai, family: "Terra", version: "6.1",
                blurb: "Schnell und günstig. Für den Alltag.", colorHex: "#6FD6A8",
                power: 3, speed: 4, thrift: 4, inputPerMTok: 1, outputPerMTok: 5, cacheReadPerMTok: 0.05, contextWindow: 1_050_000,
                longPrompt: (272_000, 2, 7.50, 0.10)),
        AIModel(id: "gpt-5.6-terra", provider: .openai, family: "Terra", version: "5.6",
                blurb: "Ältere Generation, teurer.", colorHex: "#6FD6A8",
                power: 3, speed: 4, thrift: 3, inputPerMTok: 2, outputPerMTok: 12, cacheReadPerMTok: 0.20, contextWindow: 400_000,
                longPrompt: (272_000, 4, 18, 0.40)),
        AIModel(id: "gpt-6-luna", provider: .openai, family: "Luna", version: "6",
                blurb: "Am günstigsten. Für viele kleine Fragen.", colorHex: "#B9C6FF",
                power: 2, speed: 5, thrift: 5, inputPerMTok: 0.10, outputPerMTok: 0.50, cacheReadPerMTok: 0.01, contextWindow: 1_050_000,
                longPrompt: (272_000, 0.20, 0.75, 0.02)),
        AIModel(id: "gpt-5.6-luna", provider: .openai, family: "Luna", version: "5.6",
                blurb: "Ältere Generation, doppelt so teuer.", colorHex: "#B9C6FF",
                power: 2, speed: 5, thrift: 4, inputPerMTok: 0.20, outputPerMTok: 1.20, cacheReadPerMTok: 0.02, contextWindow: 400_000,
                longPrompt: (272_000, 0.40, 1.80, 0.04)),
        // The GPT-5 line before the named families.
        AIModel(id: "gpt-5.5", provider: .openai, family: "GPT", version: "5.5",
                blurb: "Ältere Generation ohne Beinamen.", colorHex: "#C9CED6",
                power: 3, speed: 3, thrift: 2, inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 0.50, contextWindow: 400_000,
                longPrompt: (272_000, 10, 45, 1.00)),
        AIModel(id: "gpt-5.4", provider: .openai, family: "GPT", version: "5.4",
                blurb: "Ältere Generation ohne Beinamen.", colorHex: "#C9CED6",
                power: 3, speed: 3, thrift: 2, inputPerMTok: 2.50, outputPerMTok: 15, cacheReadPerMTok: 0.25, contextWindow: 400_000,
                longPrompt: (272_000, 5, 22.50, 0.50)),
        AIModel(id: "gpt-5.2", provider: .openai, family: "GPT", version: "5.2",
                blurb: "Ältere Generation ohne Beinamen.", colorHex: "#C9CED6",
                power: 3, speed: 3, thrift: 2, inputPerMTok: 1.75, outputPerMTok: 14, cacheReadPerMTok: 0.175, contextWindow: 272_000),
    ]

    /// Claude (Abo): the same Claude models through the local Claude Code login. No per-token price:
    /// it counts against the subscription's 5-hour and weekly limits.
    static let claudeSubscription: [AIModel] = claudeAPI.map { m in
        AIModel(id: subscriptionPrefix + m.id, provider: .claudeCode, family: m.family, version: m.version,
                blurb: m.blurb, colorHex: m.colorHex, power: m.power, speed: m.speed, thrift: m.thrift,
                inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, contextWindow: min(m.contextWindow, 200_000))
    }
    static let subscriptionPrefix = "abo:"

    static let all: [AIModel] = claudeAPI + openAI + claudeSubscription

    static let defaultModelID = "claude-sonnet-5-5"

    static func model(for id: String) -> AIModel? { all.first { $0.id == id } }

    /// Ids from earlier versions of Piko ("cc-opus" was the first Claude (Abo) model) → current ids.
    static func migrated(_ id: String) -> String {
        let legacy = ["cc-opus": "abo:claude-opus-5-5", "cc-sonnet": "abo:claude-sonnet-5-5", "cc-haiku": "abo:claude-haiku-5-5"]
        return legacy[id] ?? id
    }

    /// The concrete model for a fixed choice; "Auto" falls back to the default model from Settings (the runtime routes per message).
    static func resolve(_ id: String) -> String {
        if model(for: id) != nil { return id }
        let preferred = migrated(UserDefaults.standard.string(forKey: "defaultModelID") ?? defaultModelID)
        return model(for: preferred) != nil ? preferred : defaultModelID
    }

    /// ✨ Auto: picks a light, normal or strong model of the preferred provider for one message.
    /// A free local heuristic (no extra API call): short small talk → light, tools or ordinary questions → normal,
    /// long, analytical or code-heavy requests → strong. The top models (Fable, Astra) are only used when chosen by hand.
    static func route(_ text: String, preferred: Provider, needsTools: Bool) -> (id: String, reason: String) {
        let lower = text.lowercased()
        let heavyWords = ["analys", "strategie", "konzept", "architektur", "programmier", "code", "debug", "fehler im",
                          "beweis", "vergleich", "recherch", "ausführlich", "detailliert", "schritt für schritt",
                          "bewerte", "entwirf", "entwickle", "optimier", "businessplan", "gutachten", "aufsatz", "essay"]
        let toolWords = ["speicher", "datei", "merk", "such", "lies", "ordner", "frag ", "agent", "leg ", "erstell", "lösch"]
        let tier: Int
        let reason: String
        if text.count > 1_500 || lower.contains("```") || heavyWords.contains(where: lower.contains) {
            tier = 2; reason = "anspruchsvoll"
        } else if text.count < 140 && !needsTools && !toolWords.contains(where: lower.contains) {
            tier = 0; reason = "kurz & einfach"
        } else {
            tier = 1; reason = "normal"
        }
        let ladder: [String] = switch preferred {
        case .anthropic: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]
        case .openai: ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"]
        case .claudeCode: ["abo:claude-haiku-5-5", "abo:claude-sonnet-5-5", "abo:claude-opus-5-5"]
        }
        return (ladder[tier], reason)
    }

    static func displayName(for id: String) -> String {
        guard id != autoID else { return "Auto" }
        guard let model = model(for: id) else { return id }
        return model.provider == .claudeCode ? String(localized: "\(model.name) · Abo") : model.name
    }

    static func provider(for id: String) -> Provider {
        model(for: id)?.provider ?? .anthropic
    }

    static func contextWindow(for id: String) -> Int {
        model(for: resolve(id))?.contextWindow ?? 1_000_000
    }
}
