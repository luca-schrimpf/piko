import Foundation
import Observation

/// How much of the Claude subscription is used: the 5-hour window and the weekly window.
/// Claude Code reports both with every answer (`rate_limit_event`); Piko keeps the latest values.
@MainActor @Observable
final class SubscriptionUsage {
    static let shared = SubscriptionUsage()

    struct Window: Codable, Equatable {
        /// 0…1
        var utilization: Double
        var resetsAt: Date

        /// After the reset the window starts empty again.
        var current: Double { resetsAt < .now ? 0 : min(1, max(0, utilization)) }
    }

    private(set) var fiveHour: Window?
    private(set) var weekly: Window?
    private(set) var updatedAt: Date?
    var refreshing = false
    var refreshProblem: String?

    private static let storeKey = "subscriptionUsage"
    private struct Stored: Codable { var fiveHour: Window?; var weekly: Window?; var updatedAt: Date? }

    private init() {
        if let data = UserDefaults.standard.data(forKey: Self.storeKey),
           let stored = try? JSONDecoder().decode(Stored.self, from: data) {
            fiveHour = stored.fiveHour
            weekly = stored.weekly
            updatedAt = stored.updatedAt
        }
    }

    /// Reads a `rate_limit_info` object from Claude Code.
    func update(from info: [String: Any]) {
        func window(_ raw: Any?) -> Window? {
            guard let raw = raw as? [String: Any], let used = raw["utilization"] as? Double else { return nil }
            let reset = (raw["resetsAt"] as? Double).map { Date(timeIntervalSince1970: $0) } ?? .distantFuture
            return Window(utilization: used, resetsAt: reset)
        }
        let windows = info["unifiedWindows"] as? [String: Any] ?? [:]
        var five = window(windows["five_hour"])
        var week = window(windows["seven_day"])
        // Older format: one window at the top level.
        if five == nil, week == nil, let single = window(info) {
            if info["rateLimitType"] as? String == "seven_day" { week = single } else { five = single }
        }
        if let five { fiveHour = five }
        if let week { weekly = week }
        guard five != nil || week != nil else { return }
        updatedAt = .now
        if let data = try? JSONEncoder().encode(Stored(fiveHour: fiveHour, weekly: weekly, updatedAt: updatedAt)) {
            UserDefaults.standard.set(data, forKey: Self.storeKey)
        }
    }

    /// Asks Claude Code for a one-word answer with the smallest model, just to get fresh limit values.
    func refresh() async {
        guard !refreshing else { return }
        refreshing = true
        refreshProblem = nil
        defer { refreshing = false }
        do {
            let events = ClaudeCodeClient.stream(model: "claude-haiku-5-5", system: "Antworte nur mit OK.",
                                                 turns: [ClaudeTurn(role: "user", text: "OK?")], agentName: "Piko",
                                                 effort: .low, workspace: FileManager.default.temporaryDirectory, webSearch: false)
            for try await _ in events {}
        } catch {
            refreshProblem = error.localizedDescription
        }
    }
}
