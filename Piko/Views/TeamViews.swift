import SwiftUI

// MARK: - Countdown ring

/// A thin ring that empties linearly until the plan starts on its own, with the seconds inside.
/// Paused (pointer on the card) it holds still and the figure dims.
struct CountdownRing: View {
    let remaining: TimeInterval
    let total: TimeInterval
    let paused: Bool
    var size: CGFloat = 30

    private var fraction: Double { total > 0 ? min(1, max(0, remaining / total)) : 0 }

    var body: some View {
        ZStack {
            Circle()
                .stroke(Theme.text.opacity(0.10), lineWidth: 2.5)
            Circle()
                .trim(from: 0, to: fraction)
                .stroke(Theme.accent.opacity(paused ? 0.45 : 1), style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if paused {
                Image(systemName: "pause.fill")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Theme.secondary)
                    .transition(.opacity)
            } else {
                Text("\(Int(remaining.rounded(.up)))")
                    .font(.figure(11, .medium))
                    .foregroundStyle(Theme.text)
                    .contentTransition(.numericText(countsDown: true))
                    .transition(.opacity)
            }
        }
        .frame(width: size, height: size)
        .animation(Theme.ease, value: paused)
        .accessibilityElement()
        .accessibilityLabel(paused ? Text("Countdown pausiert") : Text("Startet in \(Int(remaining.rounded(.up))) Sekunden"))
    }
}

// MARK: - Plan card

/// The team plan before it starts: who does what with which model, and a countdown to the automatic start.
struct PlanCard: View {
    let plan: PlanApproval
    let team: TeamRun
    let hold: (Bool) -> Void
    let decide: (PlanApproval.Decision) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(team.members.enumerated()), id: \.element.id) { index, member in
                    memberRow(number: "\(index + 1)", name: member.name, text: member.task,
                              modelID: member.modelID, skills: member.skills)
                    if !team.isChain || index < team.members.count - 1 {
                        Rectangle().fill(Theme.hairline).frame(height: 1)
                    }
                }
                if !team.isChain {
                    memberRow(number: "∑", name: team.lead.name,
                              text: String(localized: "Führt die Ergebnisse zusammen, prüft sie gegen und schreibt den Bericht."),
                              modelID: team.lead.modelID, skills: [])
                }
            }
            .padding(.horizontal, 12)
            .background(Theme.raised.opacity(0.5), in: RoundedRectangle(cornerRadius: Theme.radiusControl + 2, style: .continuous))
            if let note = team.note {
                Label(note, systemImage: "gauge.with.dots.needle.67percent")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
            }
            footer
        }
        .padding(16)
        .card(radius: 14)
        .onHover { inside in
            hovering = inside
            hold(inside)
        }
        .onDisappear { hold(false) }
        .accessibilityElement(children: .contain)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            GhostView(agent: plan.actor, mood: .waiting, size: 34)
                .frame(width: 38, height: 38)
            VStack(alignment: .leading, spacing: 3) {
                Text(team.isChain ? "\(plan.actor.name) möchte eine Arbeitskette starten: \(team.title)"
                     : "\(plan.actor.name) möchte ein Team starten: \(team.title)")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(team.goal)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(3)
                    .textSelection(.enabled)
            }
        }
    }

    private func memberRow(number: String, name: String, text: String, modelID: String, skills: [String]) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(number)
                .font(.figure(11))
                .foregroundStyle(Theme.muted)
                .frame(width: 14, alignment: .trailing)
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(text)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(2)
                    .help(text)
                if !skills.isEmpty {
                    Label(skills.joined(separator: ", "), systemImage: "puzzlepiece.extension")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            RoleTag(text: ModelCatalog.displayName(for: modelID))
        }
        .padding(.vertical, 9)
    }

    private var footer: some View {
        // Reduced motion: the ring steps once a second instead of gliding.
        TimelineView(.animation(minimumInterval: reduceMotion ? 1 : 1.0 / 30, paused: plan.pausedRemaining != nil)) { context in
            let remaining = plan.remaining(at: context.date)
            let paused = plan.pausedRemaining != nil
            HStack(spacing: 8) {
                Text(paused ? String(localized: "Pausiert, solange du liest")
                     : String(localized: "Startet in \(Int(remaining.rounded(.up))) s von selbst"))
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .monospacedDigit()
                    .contentTransition(.opacity)
                Spacer(minLength: 12)
                Button("Abbrechen") { decide(.cancel) }
                    .keyboardShortcut(.escape, modifiers: [])
                Button("Anpassen") { decide(.adjust) }
                    .help("Schreib im Chat, was am Plan anders sein soll.")
                HStack(spacing: 8) {
                    CountdownRing(remaining: remaining, total: plan.total, paused: paused)
                    Button("Plan freigeben") { decide(.start) }
                        .buttonStyle(.primary)
                        .keyboardShortcut(.return, modifiers: [.command])
                }
            }
            .controlSize(.regular)
        }
    }
}

// MARK: - Team at work

/// Live view of a running team: every helper with its orb, what it does right now, and the lead.
struct TeamProgressCard: View {
    let team: TeamRun
    @Environment(AgentRuntime.self) private var runtime

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: team.isChain ? "arrow.triangle.branch" : "person.3.sequence")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Text(team.isChain ? "Kette „\(team.title)“" : "Team „\(team.title)“")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(phaseText)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .contentTransition(.opacity)
                Spacer(minLength: 8)
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(ChatView.elapsed(since: team.started, now: context.date))
                        .font(.figure(12))
                        .foregroundStyle(Theme.muted)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(team.members) { member in
                    row(member)
                }
                if !team.isChain { row(team.lead, isLead: true) }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .card()
        .animation(Theme.ease, value: team.members.map(\.state))
        .animation(Theme.ease, value: team.lead.state)
        .accessibilityElement(children: .contain)
    }

    private var phaseText: String {
        let done = team.members.filter { $0.state == .done }.count
        if team.isChain, team.phase == .working {
            return String(localized: "Schritt \(min(done + 1, team.members.count)) von \(team.members.count)")
        }
        switch team.phase {
        case .planning: return String(localized: "wartet auf Freigabe")
        case .working: return String(localized: "\(done) von \(team.members.count) fertig")
        case .leading: return String(localized: "Teamleitung führt zusammen")
        }
    }

    private func row(_ member: TeamRun.Member, isLead: Bool = false) -> some View {
        let mood: GhostMood = switch member.state {
        case .queued: .idle
        case .done: .happy
        case .failed: .error
        case .working: runtime.activity[member.id] ?? .thinking
        }
        let status: String = switch member.state {
        case .queued: isLead ? String(localized: "wartet auf die Helfer")
            : team.isChain ? String(localized: "wartet auf den Schritt davor") : String(localized: "wartet")
        case .done: String(localized: "fertig")
        case .failed(let why): why
        case .working: runtime.step[member.id] ?? String(localized: "recherchiert")
        }
        return HStack(spacing: 10) {
            GhostView(color: Color(hex: team.colorHex), mood: mood, size: 18, animated: member.state == .working,
                      seed: Double(abs(member.id.hashValue % 97)))
                .frame(width: 20, height: 20)
                .opacity(member.state == .queued ? 0.45 : 1)
            Text(member.name)
                .font(.system(size: 12.5, weight: isLead ? .semibold : .medium))
                .foregroundStyle(member.state == .queued ? Theme.muted : Theme.text)
                .lineLimit(1)
                .layoutPriority(1)
            Text(status)
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .lineLimit(1)
                .truncationMode(.middle)
                .help(status)
                .contentTransition(.opacity)
            Spacer(minLength: 6)
            Group {
                switch member.state {
                case .working: AILoader(variant: .dots, size: 3)
                case .done: Image(systemName: "checkmark").foregroundStyle(Theme.ready)
                case .failed: Image(systemName: "exclamationmark.triangle").foregroundStyle(Theme.error)
                case .queued: EmptyView()
                }
            }
            .font(.system(size: 11, weight: .semibold))
            RoleTag(text: ModelCatalog.displayName(for: member.modelID))
        }
    }
}
