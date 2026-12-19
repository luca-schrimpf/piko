import Foundation
import Observation

/// The Higgsfield credit balance for the header of agents with the Higgsfield connection.
/// It comes from Higgsfield's own `balance` tool: either when an agent calls it anyway, or with a tiny
/// Haiku request that only calls that tool (costs no Higgsfield credits, only a sip of the Claude subscription).
@MainActor @Observable
final class HiggsfieldBalance {
    static let shared = HiggsfieldBalance()

    /// Credits left; nil = not known yet or not readable.
    private(set) var credits: Double?
    /// The tool's answer, shortened, for the popover.
    private(set) var summary: String?
    private(set) var updatedAt: Date?
    private(set) var refreshing = false
    var problem: String?

    static let toolName = "mcp__higgsfield__balance"
    private static let storeKey = "higgsfieldBalance"
    private struct Stored: Codable { var credits: Double?; var summary: String?; var updatedAt: Date? }

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.storeKey),
           let stored = try? JSONDecoder().decode(Stored.self, from: data) {
            credits = stored.credits
            summary = stored.summary
            updatedAt = stored.updatedAt
        }
    }

    var isLow: Bool { (credits ?? 1) < 5 }

    /// Reads the output of a `balance` call.
    func update(fromToolOutput output: String) {
        let text = output.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        credits = Self.credits(in: text)
        summary = Self.readable(text)
        updatedAt = .now
        problem = nil
        if let data = try? JSONEncoder().encode(Stored(credits: credits, summary: summary, updatedAt: updatedAt)) {
            UserDefaults.standard.set(data, forKey: Self.storeKey)
        }
    }

    /// Fresh values when the last ones are older than `maxAge` seconds.
    func refreshIfStale(maxAge: TimeInterval = 300) {
        guard !refreshing, (updatedAt.map { -$0.timeIntervalSinceNow > maxAge } ?? true) else { return }
        Task { await refresh() }
    }

    func refresh() async {
        guard !refreshing else { return }
        refreshing = true
        problem = nil
        defer { refreshing = false }
        let before = updatedAt
        do {
            let events = ClaudeCodeClient.stream(
                model: "claude-haiku-5-5",
                system: "Rufe genau einmal das Werkzeug \(Self.toolName) ohne Argumente auf. Danach antworte nur mit OK.",
                turns: [ClaudeTurn(role: "user", text: "Kontostand?")], agentName: "Piko",
                effort: .low, workspace: FileManager.default.temporaryDirectory, webSearch: false,
                connections: [.higgsfield])
            for try await event in events {
                if case .connectionProblem = event {
                    problem = String(localized: "Higgsfield ist nicht angemeldet. Melde dich im Agenten unter Verbindungen an.")
                }
            }
        } catch {
            problem = error.localizedDescription
        }
        if updatedAt == before, problem == nil {
            problem = String(localized: "Higgsfield hat keinen Kontostand geliefert.")
        }
    }

    // MARK: - Reading the answer

    /// Credits from the tool's text: JSON with a credit-like key, or a number next to "credit".
    nonisolated static func credits(in text: String) -> Double? {
        if let data = text.data(using: .utf8), let json = try? JSONSerialization.jsonObject(with: data) {
            if let value = number(in: json) { return value }
        }
        let lower = text.lowercased()
        if lower.contains("out of credits") || lower.contains("no credits") { return 0 }
        let patterns = [#"credits?[^0-9\n]{0,30}?(\d[\d.,]*)"#, #"(\d[\d.,]*)\s*credits?"#, #"guthaben[^0-9\n]{0,30}?(\d[\d.,]*)"#]
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                  let range = Range(match.range(at: 1), in: text) else { continue }
            if let value = parse(String(text[range])) { return value }
        }
        return nil
    }

    /// Prefers keys like "credits", "balance", "available", "remaining"; skips used/spent/total figures.
    nonisolated private static func number(in json: Any) -> Double? {
        func value(_ raw: Any) -> Double? {
            if let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() { return n.doubleValue }
            if let s = raw as? String { return parse(s) }
            return nil
        }
        var best: (score: Int, value: Double)?
        func walk(_ node: Any, path: String) {
            if let dict = node as? [String: Any] {
                for (key, child) in dict {
                    let key = key.lowercased()
                    let full = path + "." + key
                    if let v = value(child), !(child is [Any]) {
                        let skip = ["used", "spent", "total", "limit", "price", "cost", "max", "monthly", "plan", "refill", "id", "free"]
                        guard !skip.contains(where: { key.contains($0) }) else { continue }
                        var score = 0
                        if key.contains("credit") || full.contains("credit") { score += 3 }
                        if key.contains("balance") || full.contains("balance") { score += 2 }
                        if key.contains("available") || key.contains("remaining") || key.contains("left") || key == "amount" { score += 2 }
                        if score > 0, score > (best?.score ?? 0) { best = (score, v) }
                    } else {
                        walk(child, path: full)
                    }
                }
            } else if let list = node as? [Any] {
                for child in list { walk(child, path: path) }
            }
        }
        walk(json, path: "")
        return best?.value
    }

    nonisolated private static func parse(_ raw: String) -> Double? {
        var s = raw.trimmingCharacters(in: CharacterSet(charactersIn: " .,"))
        // "1.234,5" / "1,234.5" / "1234"
        if s.contains(","), s.contains(".") {
            s = s.lastIndex(of: ",")! > s.lastIndex(of: ".")! ? s.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
                                                               : s.replacingOccurrences(of: ",", with: "")
        } else {
            s = s.replacingOccurrences(of: ",", with: ".")
        }
        return Double(s)
    }

    /// Pretty JSON or plain text, at most ~600 characters.
    nonisolated private static func readable(_ text: String) -> String {
        var result = text
        if let data = text.data(using: .utf8), let json = try? JSONSerialization.jsonObject(with: data),
           let pretty = try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys]) {
            result = String(decoding: pretty, as: UTF8.self)
        }
        return result.count > 600 ? String(result.prefix(600)) + " …" : result
    }

    /// For the header: "1.234" or "12,5".
    static func format(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...1)))
    }
}
