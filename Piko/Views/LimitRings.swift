import SwiftUI

/// Header pill for Claude (Abo): two rings for the 5-hour and the weekly limit. Click for details.
struct LimitRings: View {
    private var usage: SubscriptionUsage { SubscriptionUsage.shared }
    /// Narrow windows: only the two rings, the numbers are in the popover and the tooltip.
    var compact = false
    @State private var open = false

    var body: some View {
        Button { open.toggle() } label: {
            HStack(spacing: compact ? 6 : 10) {
                ring(usage.fiveHour, label: "5 Std.")
                ring(usage.weekly, label: "Woche")
            }
            .padding(.horizontal, compact ? 10 : 12)
            .frame(height: 36)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .capsule)
        .help(String(localized: "Claude-Abo: verbraucht im 5-Stunden-Fenster und in dieser Woche") + percentHint)
        .popover(isPresented: $open, arrowEdge: .bottom) { details }
    }

    private var percentHint: String {
        func pct(_ w: SubscriptionUsage.Window?) -> String { w.map { "\(Int(($0.current * 100).rounded())) %" } ?? "–" }
        return " (\(pct(usage.fiveHour)) · \(pct(usage.weekly)))"
    }

    private func ring(_ window: SubscriptionUsage.Window?, label: LocalizedStringKey) -> some View {
        let value = window?.current
        return HStack(spacing: 6) {
            LimitRing(value: value ?? 0, known: value != nil, size: 20, lineWidth: 3.2)
            if !compact {
            VStack(alignment: .leading, spacing: -1) {
                Text(value.map { "\(Int(($0 * 100).rounded())) %" } ?? "–")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .monospacedDigit()
                Text(label)
                    .font(.system(size: 9.5))
                    .foregroundStyle(Theme.muted)
            }
            }
        }
        .fixedSize()
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Claude-Abo")
                .font(.display(16, .black))
                .foregroundStyle(Theme.textStrong)
            HStack(spacing: 22) {
                detail(usage.fiveHour, title: "5-Stunden-Fenster")
                detail(usage.weekly, title: "Diese Woche")
            }
            if let updated = usage.updatedAt {
                Text("Stand: \(updated.formatted(.relative(presentation: .named)))")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.muted)
            } else {
                Text("Noch keine Werte – sie kommen mit der ersten Antwort über das Abo.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let problem = usage.refreshProblem {
                Text(problem)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Button(usage.refreshing ? "Aktualisiere …" : "Aktualisieren") {
                    Task { await usage.refresh() }
                }
                .disabled(usage.refreshing)
                .help("Holt die aktuellen Werte mit einer winzigen Anfrage an Haiku")
                Spacer()
                Link("Auf claude.ai ansehen", destination: Provider.claudeCode.consoleURL)
                    .font(.system(size: 12))
            }
        }
        .padding(18)
        .frame(width: 320)
    }

    private func detail(_ window: SubscriptionUsage.Window?, title: LocalizedStringKey) -> some View {
        let value = window?.current
        return VStack(alignment: .leading, spacing: 8) {
            ZStack {
                LimitRing(value: value ?? 0, known: value != nil, size: 64, lineWidth: 7)
                Text(value.map { "\(Int(($0 * 100).rounded())) %" } ?? "–")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.textStrong)
                    .monospacedDigit()
            }
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.text)
            if let window, window.resetsAt > .now, window.resetsAt < .distantFuture {
                Text("frei ab \(window.resetsAt.formatted(date: window.resetsAt.timeIntervalSinceNow > 86_400 ? .abbreviated : .omitted, time: .shortened))")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.muted)
            }
        }
    }
}

/// Circular progress: green, orange from 80 %, red when full.
struct LimitRing: View {
    let value: Double
    var known = true
    let size: CGFloat
    let lineWidth: CGFloat

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.12), lineWidth: lineWidth)
            if known {
                Circle()
                    .trim(from: 0, to: max(0.02, value))
                    .stroke(Budget.color(for: value), style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .animation(.spring(duration: 0.5, bounce: 0), value: value)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(known ? "\(Int((value * 100).rounded())) Prozent verbraucht" : "Unbekannt")
    }
}
