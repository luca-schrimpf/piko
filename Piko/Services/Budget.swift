import Foundation
import SwiftData
import SwiftUI

/// Monthly limits: per agent (Agent.monthlyBudgetUSD) and optionally for all of Piko (Settings).
/// Below 80 % all is fine, from 80 % Piko warns, at 100 % it stops new requests and running tool loops.
@MainActor
enum Budget {
    static let warnAt = 0.8

    /// Limit for all agents together; 0 = none.
    static var totalLimitUSD: Double { UserDefaults.standard.double(forKey: "totalBudgetUSD") }

    nonisolated static var monthStart: Date { Calendar.current.dateInterval(of: .month, for: .now)?.start ?? .distantPast }

    static func totalSpentThisMonth(in context: ModelContext) -> Double {
        let start = monthStart
        let descriptor = FetchDescriptor<Message>(predicate: #Predicate { $0.createdAt >= start && $0.costUSD > 0 })
        return ((try? context.fetch(descriptor)) ?? []).reduce(0) { $0 + $1.costUSD }
    }

    /// Why `agent` may not start (or continue) a request, if it may not.
    static func blockReason(for agent: Agent, context: ModelContext) -> String? {
        if agent.monthlyBudgetUSD > 0, agent.spentThisMonthUSD >= agent.monthlyBudgetUSD {
            return String(localized: "\(agent.name) hat das Monatsbudget von \(format(agent.monthlyBudgetUSD)) erreicht. Erhöhe es im Agent-Editor, um weiterzumachen.")
        }
        let total = totalLimitUSD
        if total > 0, totalSpentThisMonth(in: context) >= total {
            return String(localized: "Das Gesamtbudget von \(format(total)) für diesen Monat ist erreicht. Du kannst es in den Einstellungen erhöhen.")
        }
        return nil
    }

    /// Sends one notification per month and level (80 %, 100 %) for the agent and for the total.
    static func checkWarnings(for agent: Agent, context: ModelContext) {
        if agent.monthlyBudgetUSD > 0 {
            warn(key: agent.id.uuidString, fraction: agent.spentThisMonthUSD / agent.monthlyBudgetUSD,
                 name: agent.name, limit: agent.monthlyBudgetUSD, agentID: agent.id)
        }
        let total = totalLimitUSD
        if total > 0 {
            warn(key: "total", fraction: totalSpentThisMonth(in: context) / total, name: "Piko insgesamt", limit: total, agentID: nil)
        }
    }

    private static func warn(key: String, fraction: Double, name: String, limit: Double, agentID: UUID?) {
        let level = fraction >= 1 ? 2 : (fraction >= warnAt ? 1 : 0)
        guard level > 0 else { return }
        let month = Date.now.formatted(.dateTime.year().month(.twoDigits))
        let storeKey = "budgetWarned.\(key).\(month)"
        guard UserDefaults.standard.integer(forKey: storeKey) < level else { return }
        UserDefaults.standard.set(level, forKey: storeKey)
        if level == 2 {
            Notifier.post(title: String(localized: "Budget erreicht: \(name)"), body: String(localized: "\(format(limit)) für diesen Monat sind aufgebraucht. Neue Anfragen sind gestoppt, bis du das Budget erhöhst."), agentID: agentID)
        } else {
            Notifier.post(title: String(localized: "Budget fast aufgebraucht: \(name)"), body: String(localized: "\(Int(fraction * 100)) % von \(format(limit)) für diesen Monat sind verbraucht."), agentID: agentID)
        }
    }

    static func format(_ usd: Double) -> String {
        usd.formatted(.number.precision(.fractionLength(usd < 10 ? 2 : 0))) + " $"
    }

    /// Green, orange from 80 %, red at the limit.
    static func color(for fraction: Double) -> Color {
        fraction >= 1 ? Theme.error : (fraction >= warnAt ? Theme.waiting : Theme.secondary)
    }
}
