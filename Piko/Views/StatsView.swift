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
            VStack(alignment: .leading, spacing: 20) {
                HStack {
                    Text("Statistik")
                        .font(.display(24, .black))
                        .foregroundStyle(Theme.textStrong)
                    Spacer()
                    Picker("Zeitraum", selection: $range) {
                        ForEach(StatsRange.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .frame(width: 380)
                }

                tiles(records: records, total: total)

                if records.isEmpty {
                    card {
                        VStack(spacing: 10) {
                            GhostView(color: Theme.accent, mood: .sleeping, size: 44)
                            Text("In diesem Zeitraum gab es noch keine Kosten.")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.muted)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 30)
                    }
                } else {
                    card {
                        VStack(alignment: .leading, spacing: 12) {
                            cardTitle("Kosten pro Tag")
                            dailyChart(records)
                        }
                    }
                    HStack(alignment: .top, spacing: 14) {
                        card { agentBreakdown(records, total: total) }
                        card { modelBreakdown(records, total: total) }
                    }
                }

                card { budgets }
            }
            .padding(28)
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        .frostedPanel()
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
            tile("Kosten", money(total), icon: "dollarsign.circle", color: Theme.ready)
            tile("Antworten & Werkzeug-Runden", answers.formatted(), icon: "bubble.left.and.bubble.right", color: Theme.accentSoft)
            tile("Tokens", tokens >= 10_000 ? "\((Double(tokens) / 1000).formatted(.number.precision(.fractionLength(0)))) Tsd." : tokens.formatted(),
                 icon: "text.word.spacing", color: Color(hex: "#B48CFF"))
            if let forecast {
                tile("Hochrechnung Monat", forecast, icon: "chart.line.uptrend.xyaxis", color: Theme.waiting)
            } else {
                tile("Ø pro Antwort", answers > 0 ? money(total / Double(answers)) : "–", icon: "divide.circle", color: Theme.waiting)
            }
        }
    }

    private func tile(_ title: String, _ value: String, icon: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(title, systemImage: icon)
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .labelStyle(TintedIconLabel(color: color))
            Text(value)
                .font(.display(24, .black))
                .foregroundStyle(Theme.textStrong)
                .monospacedDigit()
                .contentTransition(.numericText())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.white.opacity(0.04)))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.07)))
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
                .cornerRadius(3)
        }
        .chartForegroundStyleScale(domain: names, range: colors)
        .chartXScale(domain: start...calendar.startOfDay(for: .now).addingTimeInterval(86_400))
        .chartYAxis {
            AxisMarks(position: .leading) { value in
                AxisGridLine().foregroundStyle(Color.white.opacity(0.06))
                AxisValueLabel {
                    if let usd = value.as(Double.self) {
                        // Small amounts get more decimals so the axis doesn't read "< 0,01 $".
                        Text(usd == 0 ? "0 $" : usd.formatted(.number.precision(.fractionLength(usd < 0.01 ? 3 : 2))) + " $")
                            .foregroundStyle(Theme.faint)
                    }
                }
            }
        }
        .chartXAxis {
            AxisMarks(values: .stride(by: .day, count: range == .week ? 1 : 7)) { _ in
                AxisValueLabel(format: .dateTime.day().month(.abbreviated)).foregroundStyle(Theme.faint)
            }
        }
        .chartLegend(position: .bottom, alignment: .leading, spacing: 12)
        .frame(height: 220)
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
                    color: model.map { Color(hex: $0.colorHex) } ?? Theme.muted)
            }
        }
    }

    private func shareRow(leading: AnyView, name: String, detail: String, cost: Double, share: Double, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                leading
                VStack(alignment: .leading, spacing: 1) {
                    Text(name)
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.text)
                    Text(detail)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.faint)
                }
                Spacer()
                Text(money(cost))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .monospacedDigit()
                Text("\(Int((share * 100).rounded())) %")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.faint)
                    .frame(width: 38, alignment: .trailing)
                    .monospacedDigit()
            }
            bar(share, color: color)
        }
    }

    // MARK: Budgets

    private var budgets: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                cardTitle("Budgets diesen Monat")
                Spacer()
                Text("ab 80 % Warnung · bei 100 % Stopp")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.faint)
            }
            if totalBudget > 0 {
                let spent = billed.filter { $0.createdAt >= Budget.monthStart }.reduce(0) { $0 + $1.costUSD }
                budgetRow(name: "Piko insgesamt", leading: AnyView(Image(systemName: "sum").foregroundStyle(Theme.accentSoft)),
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
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(width: 140, alignment: .leading)
            bar(min(fraction, 1), color: Budget.color(for: fraction))
            Text(limit > 0 ? "\(money(spent)) / \(Budget.format(limit))" : "\(money(spent)) · kein Limit")
                .font(.system(size: 12.5))
                .foregroundStyle(limit > 0 && fraction >= Budget.warnAt ? Budget.color(for: fraction) : Theme.secondary)
                .monospacedDigit()
                .frame(width: 150, alignment: .trailing)
        }
    }

    // MARK: Pieces

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color.white.opacity(0.035)))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Color.white.opacity(0.07)))
    }

    private func cardTitle(_ text: String) -> some View {
        Text(text)
            .font(.display(15, .black))
            .foregroundStyle(Theme.textStrong)
    }

    private func bar(_ fraction: Double, color: Color) -> some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.07))
                Capsule().fill(color).frame(width: max(4, proxy.size.width * fraction))
            }
        }
        .frame(height: 6)
    }

    private func money(_ usd: Double) -> String {
        if usd == 0 { return "0 $" }
        if usd < 0.01 { return "< 0,01 $" }
        return usd.formatted(.number.precision(.fractionLength(usd < 100 ? 2 : 0))) + " $"
    }
}

private struct TintedIconLabel: LabelStyle {
    let color: Color
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon.foregroundStyle(color)
            configuration.title
        }
    }
}
