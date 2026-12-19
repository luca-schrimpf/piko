import SwiftUI

/// Header pill for agents with the Higgsfield connection: credits left. Click for details and refresh.
struct HiggsfieldPill: View {
    private var balance: HiggsfieldBalance { HiggsfieldBalance.shared }
    var compact = false
    @State private var open = false

    private var color: Color {
        guard let credits = balance.credits else { return Theme.muted }
        return credits <= 0 ? Theme.error : balance.isLow ? Theme.waiting : Theme.accent
    }

    private var figure: String {
        balance.credits.map(HiggsfieldBalance.format) ?? (balance.refreshing ? "…" : "–")
    }

    var body: some View {
        Button { open.toggle() } label: {
            HStack(spacing: 6) {
                Image(systemName: "sparkles")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(color)
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(figure)
                        .font(.figure(12, .medium))
                        .foregroundStyle(balance.credits == 0 ? Theme.error : Theme.text)
                        .contentTransition(.numericText())
                    if !compact {
                        Text("Credits")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.muted)
                    }
                }
            }
            .fixedSize()
            .padding(.horizontal, compact ? 10 : 12)
            .frame(height: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .raised(in: .rect(cornerRadius: 8))
        .animation(Theme.ease, value: balance.credits)
        .help(String(localized: "Higgsfield-Credits: ") + figure)
        .accessibilityLabel(Text("Higgsfield-Credits: \(figure)"))
        .popover(isPresented: $open, arrowEdge: .bottom) { details }
        .task { balance.refreshIfStale() }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Higgsfield")
                .font(.display(16, .medium))
                .foregroundStyle(Theme.textStrong)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(figure)
                    .font(.figure(28, .medium))
                    .foregroundStyle(balance.credits == 0 ? Theme.error : Theme.text)
                Text("Credits übrig")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }
            if balance.credits == 0 {
                Text("Keine Credits mehr – neue Videos gehen erst wieder, wenn dein Abo nachlädt oder du Credits kaufst.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
            } else if balance.isLow {
                Text("Fast leer – ein 10-s-Video kostet meist 10 Credits oder mehr.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.waiting)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let summary = balance.summary {
                ScrollView {
                    Text(summary)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.secondary)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxHeight: 140)
            }
            if let updated = balance.updatedAt {
                Text("Stand: \(updated.formatted(.relative(presentation: .named)))")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            } else if !balance.refreshing {
                Text("Noch kein Kontostand abgerufen.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
            if let problem = balance.problem {
                Text(problem)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Button(balance.refreshing ? "Aktualisiere …" : "Aktualisieren") {
                    Task { await balance.refresh() }
                }
                .disabled(balance.refreshing)
                .help("Fragt Higgsfield nach dem Kontostand (kostet keine Credits, nur eine winzige Abo-Anfrage)")
                Spacer()
                Link("Auf Higgsfield ansehen", destination: URL(string: "https://higgsfield.ai/pricing")!)
                    .font(.system(size: 12))
            }
        }
        .padding(20)
        .frame(width: 320)
    }
}
