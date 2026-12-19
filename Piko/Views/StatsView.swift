import Charts
import SwiftData
import SwiftUI

enum StatsRange: String, CaseIterable, Identifiable {
    case week, thirtyDays, month, all

    var id: String { rawValue }

    var label: String {
        switch self {
        case .week: String(localized: "7 Tage")
        case .thirtyDays: String(localized: "30 Tage")
        case .month: String(localized: "Dieser Monat")
        case .all: String(localized: "Gesamt")
        }
    }

    var start: Date {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: .now)
        switch self {
        case .week: return calendar.date(byAdding: .day, value: -6, to: today) ?? today
        case .thirtyDays: return calendar.date(byAdding: .day, value: -29, to: today) ?? today
        case .month: return Budget.monthStart
        case .all: return .distantPast
        }
    }
}

/// "Statistik": what Piko cost, per day, agent and model, with each agent's budget.
struct StatsView: View {
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @Query(filter: #Predicate<Message> { $0.costUSD > 0 }, sort: \Message.createdAt) private var billed: [Message]
    @AppStorage("totalBudgetUSD") private var totalBudget = 0.0
    @State private var range: StatsRange = .month

    private struct Record {
        let date: Date
        let cost: Double
        let input: Int
        let output: Int
        let agent: Agent?
        let modelID: String
    }

    private struct DayValue: Identifiable {
        let day: Date
        let agent: String
        let cost: Double
        var id: String { "\(day.timeIntervalSince1970)-\(agent)" }
    }

    private var records: [Record] {
        let start = range.start
        return billed.filter { $0.createdAt >= start }.map {
            Record(date: $0.createdAt, cost: $0.costUSD, input: $0.inputTokens, output: $0.outputTokens,
                   agent: $0.chat?.agent, modelID: $0.modelID ?? "?")
        }
    }

    var body: some View {
        let records = records
        let total = records.reduce(0) { $0 + $1.cost }
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Statistik")
                        .font(.display(28, .medium))
                        .foregroundStyle(Theme.text)
                    Spacer()
                    SegmentedPicker(selection: $range, options: StatsRange.allCases.map { ($0, $0.label) })
                }

                tiles(records: records, total: total)

                if records.isEmpty {
                    card {
                        VStack(spacing: 10) {
                            GhostView(color: Theme.text, mood: .sleeping, size: 44)
                            Text("Keine Kosten in diesem Zeitraum")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.muted)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                    }
                } else {
                    card {
                        VStack(alignment: .leading, spacing: 12) {
                            cardTitle("Kosten pro Tag")
                            dailyChart(records)
                        }
                    }
                    HStack(alignment: .top, spacing: 12) {
                        card { agentBreakdown(records, total: total) }
                        card { modelBreakdown(records, total: total) }
                    }
                }

                card { budgets }
            }
            .padding(32)
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        .panel()
    }

    // MARK: Tiles

    private func tiles(records: [Record], total: Double) -> some View {
        let tokens = records.reduce(0) { $0 + $1.input + $1.output }
        let answers = records.count
        var forecast: String?
        if range == .month, total > 0 {
            let calendar = Calendar.current
            let day = calendar.component(.day, from: .now)
            let days = calendar.range(of: .day, in: .month, for: .now)?.count ?? 30
            forecast = money(total / Double(day) * Double(days))
        }
        return HStack(spacing: 12) {
            tile("Kosten", money(total), key: true)
            tile("Antworten und Werkzeug-Runden", answers.formatted())
            tile("Tokens", tokens >= 10_000 ? "\((Double(tokens) / 1000).formatted(.number.precision(.fractionLength(0)))) Tsd." : tokens.formatted())
            if let forecast {
                tile("Hochrechnung Monat", forecast)
            } else {
                tile("Ø pro Antwort", answers > 0 ? money(total / Double(answers)) : "–")
            }
        }
    }

    /// A stat is a number: its label and the figure. The key figure carries the accent.
    private func tile(_ title: String, _ value: String, key: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(Theme.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 28, weight: .medium))
                .foregroundStyle(key ? Theme.accent : Theme.text)
                .monospacedDigit()
                .contentTransition(.numericText())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .card()
    }

    // MARK: Chart

    private func dailyChart(_ records: [Record]) -> some View {
        let calendar = Calendar.current
        var sums: [String: [Date: Double]] = [:]
        for record in records {
            let day = calendar.startOfDay(for: record.date)
            sums[record.agent?.name ?? "Gelöscht", default: [:]][day, default: 0] += record.cost
        }
        let values = sums.flatMap { agent, days in days.map { DayValue(day: $0.key, agent: agent, cost: $0.value) } }
            .sorted { $0.day < $1.day }
        // Agents in list order, each in its own ghost colour.
        let names = agents.map(\.name).filter { sums[$0] != nil } + (sums["Gelöscht"] != nil ? ["Gelöscht"] : [])
        let colors = names.map { name in agents.first { $0.name == name }?.color ?? Theme.muted }
        let start = range == .all ? (values.first?.day ?? .now) : range.start

        return Chart(values) { value in
            BarMark(x: .value("Tag", value.day, unit: .day), y: .value("Kosten", value.cost))
                .foregroundStyle(by: .value("Agent", value.agent))
                .cornerRadius(2)
        }
        .chartForegroundStyleScale(domain: names, range: colors)
        .chartXScale(domain: start...calendar.startOfDay(for: .now).addingTimeInterval(86_400))
        .chartYAxis {
            AxisMarks(position: .leading) { value in
                AxisGridLine().foregroundStyle(Theme.hairline)
                AxisValueLabel {
                    if let usd = value.as(Double.self) {
                        // Small amounts get more decimals so the axis doesn't read "< 0,01 $".
                        Text(usd == 0 ? "0 $" : usd.formatted(.number.precision(.fractionLength(usd < 0.01 ? 3 : 2))) + " $")
                            .font(.figure(11))
                            .foregroundStyle(Theme.muted)
                    }
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: .day, count: range == .week ? 1 : 7)) { _ in
                AxisValueLabel(format: .dateTime.day().month(.abbreviated)).font(.figure(11)).foregroundStyle(Theme.muted)
            }
        }
        .chartLegend(position: .bottom, alignment: .leading, spacing: 12)
        .frame(height: 280)
    }

    // MARK: Breakdowns

    private func agentBreakdown(_ records: [Record], total: Double) -> some View {
        let byAgent = Dictionary(grouping: records) { $0.agent?.id }
        let rows = byAgent.map { id, items in
            (agent: items.first?.agent, cost: items.reduce(0) { $0 + $1.cost }, count: items.count, id: id)
        }.sorted { $0.cost > $1.cost }
        return VStack(alignment: .leading, spacing: 12) {
            cardTitle("Nach Agent")
            ForEach(rows, id: \.id) { row in
                shareRow(
                    leading: AnyView(Group {
                        if let agent = row.agent {
                            GhostView(agent: agent, mood: .idle, size: 22, animated: false)
                        } else {
                            Image(systemName: "trash").foregroundStyle(Theme.faint)
                        }
                    }.frame(width: 26, height: 26)),
                    name: row.agent?.name ?? "Gelöschte Agenten",
                    detail: "\(row.count) Antworten",
                    cost: row.cost, share: total > 0 ? row.cost / total : 0,
                    color: row.agent?.color ?? Theme.muted)
            }
        }
    }

    private func modelBreakdown(_ records: [Record], total: Double) -> some View {
        let byModel = Dictionary(grouping: records, by: \.modelID)
        let rows = byModel.map { id, items in
            (id: id, cost: items.reduce(0) { $0 + $1.cost }, tokens: items.reduce(0) { $0 + $1.input + $1.output })
        }.sorted { $0.cost > $1.cost }
        return VStack(alignment: .leading, spacing: 12) {
            cardTitle("Nach Modell")
            ForEach(rows, id: \.id) { row in
                let model = ModelCatalog.model(for: row.id)
                shareRow(
                    leading: AnyView(Group {
                        if let model { ProviderLogo(provider: model.provider, size: 16) }
                    }.frame(width: 26, height: 26)),
                    name: model?.name ?? row.id,
                    detail: "\(row.tokens.formatted()) Tokens",
                    cost: row.cost, share: total > 0 ? row.cost / total : 0,
                    color: Theme.secondary)
            }
        }
    }

    private func shareRow(leading: AnyView, name: String, detail: String, cost: Double, share: Double, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                leading
                VStack(alignment: .leading, spacing: 1) {
                    Text(name)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer()
                Text(money(cost))
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .monospacedDigit()
                Text("\(Int((share * 100).rounded())) %")
                    .font(.figure(12))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 38, alignment: .trailing)
                    .monospacedDigit()
            }
            bar(share, color: color)
        }
    }

    // MARK: Budgets

    private var budgets: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                cardTitle("Budgets diesen Monat")
                Spacer()
                Text("ab 80 % Warnung · bei 100 % Stopp")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
            if totalBudget > 0 {
                let spent = billed.filter { $0.createdAt >= Budget.monthStart }.reduce(0) { $0 + $1.costUSD }
                budgetRow(name: "Piko insgesamt", leading: AnyView(Image(systemName: "sum").foregroundStyle(Theme.secondary)),
                          spent: spent, limit: totalBudget)
            }
            ForEach(agents) { agent in
                budgetRow(name: agent.name,
                          leading: AnyView(GhostView(agent: agent, mood: .idle, size: 22, animated: false)),
                          spent: agent.spentThisMonthUSD, limit: agent.monthlyBudgetUSD)
            }
        }
    }

    private func budgetRow(name: String, leading: AnyView, spent: Double, limit: Double) -> some View {
        let fraction = limit > 0 ? spent / limit : 0
        return HStack(spacing: 12) {
            leading.frame(width: 26, height: 26)
            Text(name)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Theme.text)
                .frame(width: 140, alignment: .leading)
            bar(min(fraction, 1), color: Budget.color(for: fraction))
            Text(limit > 0 ? "\(money(spent)) / \(Budget.format(limit))" : "\(money(spent)) · kein Limit")
                .font(.figure(12))
                .foregroundStyle(limit > 0 && fraction >= Budget.warnAt ? Budget.color(for: fraction) : Theme.secondary)
                .monospacedDigit()
                .frame(width: 150, alignment: .trailing)
        }
    }

    // MARK: Pieces

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(radius: 14)
    }

    private func cardTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Theme.text)
    }

    private func bar(_ fraction: Double, color: Color) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 2).fill(Theme.raised)
                RoundedRectangle(cornerRadius: 2).fill(color).frame(width: max(4, proxy.size.width * fraction))
            }
        }
        .frame(height: 4)
    }

    private func money(_ usd: Double) -> String {
        if usd == 0 { return "0 $" }
        if usd < 0.01 { return "< 0,01 $" }
        return usd.formatted(.number.precision(.fractionLength(usd < 100 ? 2 : 0))) + " $"
    }
}

