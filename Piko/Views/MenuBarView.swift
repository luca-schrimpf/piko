import SwiftData
import SwiftUI

/// The panel behind Piko's menu bar ghost: who's doing what, the next automations, open/quit.
struct MenuBarView: View {
    @Environment(AgentRuntime.self) private var runtime
    @Environment(Scheduler.self) private var scheduler
    @Environment(\.openWindow) private var openWindow
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @Query(sort: \Schedule.createdAt) private var schedules: [Schedule]

    private var upcoming: [Schedule] {
        schedules.filter { $0.isEnabled && $0.nextRunAt != nil }
            .sorted { ($0.nextRunAt ?? .distantFuture) < ($1.nextRunAt ?? .distantFuture) }
            .prefix(3).map { $0 }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                GhostView(color: Theme.accent, mood: agents.contains { runtime.isBusy($0.id) } ? .writing : .idle, size: 30)
                    .frame(width: 34, height: 34)
                Text("Piko")
                    .font(.display(17, .black))
                    .foregroundStyle(Theme.textStrong)
                Spacer()
            }

            VStack(spacing: 2) {
                ForEach(agents) { agent in
                    let presence = Presence.of(agent, activity: runtime.activity[agent.id])
                    Button {
                        open(agent)
                    } label: {
                        HStack(spacing: 10) {
                            GhostView(agent: agent, mood: presence.mood, size: 22, animated: runtime.isBusy(agent.id))
                                .frame(width: 26, height: 26)
                            Text(agent.name)
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(Theme.text)
                            Spacer()
                            Text(presence.shortLabel)
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.faint)
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }

            if !upcoming.isEmpty {
                Divider()
                VStack(alignment: .leading, spacing: 6) {
                    Text("Als Nächstes")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.faint)
                    ForEach(upcoming) { schedule in
                        HStack {
                            Image(systemName: scheduler.running.contains(schedule.id) ? "play.circle.fill" : "clock")
                                .foregroundStyle(schedule.agent?.color ?? Theme.accent)
                            Text(schedule.title)
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.text)
                                .lineLimit(1)
                            Spacer()
                            Text(schedule.nextRunAt?.formatted(.relative(presentation: .named)) ?? "")
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.faint)
                        }
                    }
                }
            }

            Divider()
            HStack {
                Button("Piko öffnen") { open(nil) }
                    .keyboardShortcut("o")
                Spacer()
                Button("Beenden") { NSApp.terminate(nil) }
                    .keyboardShortcut("q")
            }
            .controlSize(.small)
        }
        .padding(14)
        .frame(width: 300)
        .preferredColorScheme(.dark)
    }

    private func open(_ agent: Agent?) {
        if let agent {
            AppRouter.shared.openSection = .chats
            AppRouter.shared.openAgentID = agent.id
        }
        openWindow(id: "main")
        NSApp.activate()
    }
}
