import AppKit
import Foundation
import FoundationModels
import SwiftData

/// Who tidies up dictated text.
enum CleanupEngine: String, CaseIterable, Identifiable {
    /// Apple Intelligence on this Mac: free, private, under a second.
    case mac
    /// Claude Haiku with the Anthropic API key: smarter, about a second, costs a fraction of a cent.
    case claudeAPI
    /// Claude Haiku through the Claude subscription: no API key needed, but a few seconds.
    case claudeAbo

    var id: String { rawValue }

    var label: String {
        switch self {
        case .mac: String(localized: "Auf dem Mac (Apple Intelligence)")
        case .claudeAPI: String(localized: "Claude Haiku (API-Schlüssel)")
        case .claudeAbo: String(localized: "Claude Haiku (Abo, langsamer)")
        }
    }

    /// How long Piko waits before it inserts the raw text instead.
    var timeout: Double {
        switch self {
        case .mac: 3
        case .claudeAPI: 6
        case .claudeAbo: 15
        }
    }
}

/// Settings for smart dictation (Settings → Diktieren).
enum SmartDictation {
    static let enabledKey = "smartDictation"
    static let engineKey = "smartDictationEngine"
    static let appStyleKey = "smartDictationAppStyle"
    static let vocabularyKey = "smartDictationVocabulary"
    static let claudeModel = "claude-haiku-5-5"

    static var isEnabled: Bool { UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true }
    static var engine: CleanupEngine { CleanupEngine(rawValue: UserDefaults.standard.string(forKey: engineKey) ?? "") ?? .mac }
    static var usesAppStyle: Bool { UserDefaults.standard.object(forKey: appStyleKey) as? Bool ?? true }

    /// Why Apple Intelligence can't be used right now, or nil when it can.
    static var macProblem: String? {
        switch SystemLanguageModel.default.availability {
        case .available:
            return nil
        case .unavailable(.deviceNotEligible):
            return String(localized: "Dieser Mac unterstützt Apple Intelligence nicht.")
        case .unavailable(.appleIntelligenceNotEnabled):
            return String(localized: "Apple Intelligence ist aus. Schalte es in Systemeinstellungen → Apple Intelligence & Siri ein.")
        case .unavailable(.modelNotReady):
            return String(localized: "Das Apple-Intelligence-Modell lädt noch herunter.")
        case .unavailable:
            return String(localized: "Apple Intelligence ist gerade nicht verfügbar.")
        }
    }

    /// Names the recognizer and the model should know: Piko, the agents, and the user's own list.
    @MainActor
    static func vocabulary(in context: ModelContext) -> [String] {
        let agents = (try? context.fetch(FetchDescriptor<Agent>()))?.map(\.name) ?? []
        let own = DictationRules.parseVocabulary(UserDefaults.standard.string(forKey: vocabularyKey) ?? "")
        var seen = Set<String>()
        return (["Piko"] + agents + own).filter { seen.insert($0.lowercased()).inserted }
    }
}

/// Turns what the speech recognizer heard into what was meant: drops fillers, applies self-corrections,
/// fixes grammar and punctuation. Never answers or rewrites; when in doubt it returns the raw text.
@MainActor
final class DictationCleanup {
    private var prepared: LanguageModelSession?

    /// Call when listening starts, so the on-device model is loaded by the time the user lets go.
    func prepare() {
        guard SmartDictation.isEnabled, SmartDictation.engine == .mac, SmartDictation.macProblem == nil else { return }
        let session = LanguageModelSession(instructions: DictationRules.fullInstructions)
        session.prewarm()
        prepared = session
    }

    /// Whether `clean` will ask a model for this text (the UI shows "denkt nach" only then).
    func willClean(_ raw: String, appBundleID: String?) -> Bool {
        SmartDictation.isEnabled && DictationRules.worthCleaning(raw) && style(for: appBundleID) != .literal
    }

    /// The tidied text, or `raw` (with only the name fixes) when smart dictation is off, fails or takes too long.
    func clean(_ raw: String, appBundleID: String?, vocabulary: [String]) async -> String {
        let named = DictationRules.applyVocabulary(raw, words: vocabulary)
        let session = prepared
        prepared = nil
        guard willClean(raw, appBundleID: appBundleID) else { return named }
        let engine = SmartDictation.engine
        let prompt = DictationRules.prompt(for: named, style: style(for: appBundleID), vocabulary: vocabulary)
        let answer = await Self.withTimeout(engine.timeout) {
            switch engine {
            case .mac: try await Self.askMac(prompt, session: session)
            case .claudeAPI: try await Self.askClaudeAPI(prompt)
            case .claudeAbo: try await Self.askClaudeAbo(prompt)
            }
        }
        guard let answer, let cleaned = DictationRules.accept(raw: named, cleaned: answer) else { return named }
        return DictationRules.applyVocabulary(cleaned, words: vocabulary)
    }

    private func style(for bundleID: String?) -> DictationRules.Style {
        let style = DictationRules.style(forBundleID: bundleID)
        // Code and terminals always stay word for word; the other styles only when the user wants them.
        return style == .literal || SmartDictation.usesAppStyle ? style : .neutral
    }

    // MARK: Engines

    private static func askMac(_ prompt: String, session: LanguageModelSession?) async throws -> String {
        guard SmartDictation.macProblem == nil else { throw CancellationError() }
        let session = session ?? LanguageModelSession(instructions: DictationRules.fullInstructions)
        return try await session.respond(to: prompt, options: GenerationOptions(sampling: .greedy)).content
    }

    private static func askClaudeAPI(_ prompt: String) async throws -> String {
        guard let key = KeychainStore.apiKey(for: .anthropic) else { throw CancellationError() }
        var request = URLRequest(url: AnthropicClient.endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(key, forHTTPHeaderField: "x-api-key")
        request.setValue(AnthropicClient.apiVersion, forHTTPHeaderField: "anthropic-version")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "model": SmartDictation.claudeModel,
            "max_tokens": 2048,
            "system": DictationRules.fullInstructions,
            "messages": [["role": "user", "content": prompt]],
        ])
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let content = json["content"] as? [[String: Any]] else { throw CancellationError() }
        return content.compactMap { $0["text"] as? String }.joined()
    }

    private static func askClaudeAbo(_ prompt: String) async throws -> String {
        let events = ClaudeCodeClient.stream(model: SmartDictation.claudeModel, system: DictationRules.fullInstructions,
                                             turns: [ClaudeTurn(role: "user", text: prompt)], agentName: "Piko",
                                             effort: .low, workspace: FileManager.default.temporaryDirectory, webSearch: false)
        var text = ""
        for try await event in events {
            if case .text(let delta) = event { text += delta }
        }
        return text
    }

    /// The work's answer, or nil when it fails or `seconds` pass first.
    private static func withTimeout(_ seconds: Double, _ work: @escaping @MainActor () async throws -> String) async -> String? {
        await withTaskGroup(of: String?.self) { group in
            group.addTask { @MainActor in try? await work() }
            group.addTask {
                try? await Task.sleep(for: .seconds(seconds))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}
