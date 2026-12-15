import SwiftData
import SwiftUI

enum AppSection: String, CaseIterable, Identifiable {
    case chats, knowledge, automations, stats, history

    var id: String { rawValue }

    var title: String {
        switch self {
        case .chats: String(localized: "Chats")
        case .knowledge: String(localized: "Dateien & Wissen")
        case .automations: String(localized: "Automationen")
        case .stats: String(localized: "Statistik")
        case .history: String(localized: "Verlauf")
        }
    }

    var icon: String {
        switch self {
        case .chats: "bubble.left.and.text.bubble.right"
        case .knowledge: "folder"
        case .automations: "clock"
        case .stats: "chart.bar"
        case .history: "clock.arrow.circlepath"
        }
    }
}

struct RootView: View {
    @Environment(\.modelContext) private var context
    @Environment(\.openWindow) private var openWindow
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @State private var section: AppSection = .chats
    @State private var selectedAgentID: UUID?
    /// The agent list gets narrower with the window, so the chat keeps room.
    @State private var windowWidth: CGFloat = 1320

    private var listWidth: CGFloat {
        windowWidth >= 1250 ? 330 : windowWidth >= 1050 ? 290 : 250
    }

    private var selectedAgent: Agent? {
        agents.first { $0.id == selectedAgentID } ?? agents.first { $0.isMain }
    }

    var body: some View {
        ZStack {
            AmbientBackground()

            HStack(spacing: 12) {
                RailView(section: $section)

                if section == .chats {
                    AgentListView(selectedAgentID: $selectedAgentID)
                        .frame(width: listWidth)

                    if let agent = selectedAgent {
                        ChatView(agent: agent)
                            .id(agent.id)
                    } else {
                        Color.clear.frostedPanel()
                    }
                } else if section == .knowledge {
                    KnowledgeView(selectedAgentID: $selectedAgentID)
                } else if section == .automations {
                    AutomationsView { agent in
                        selectedAgentID = agent.id
                        section = .chats
                    }
                } else if section == .stats {
                    StatsView()
                } else {
                    HistoryView { chat in
                        AppRouter.shared.openChatID = chat.id
                        selectedAgentID = chat.agent?.id
                        section = .chats
                    }
                }
            }
            .padding(12)
            .animation(.spring(duration: 0.3, bounce: 0), value: listWidth)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { windowWidth = $0 }
        // Use the full window height: the hidden title bar would otherwise keep a ~30 pt strip on top.
        .ignoresSafeArea(.container, edges: .top)
        .task {
            for agent in agents where ModelCatalog.migrated(agent.modelID) != agent.modelID {
                agent.modelID = ModelCatalog.migrated(agent.modelID)
            }
            // "Antworten automatisch vorlesen" used to be one global switch; now it's per agent.
            if UserDefaults.standard.bool(forKey: "autoSpeak") {
                for agent in agents { agent.speakReplies = true }
                UserDefaults.standard.removeObject(forKey: "autoSpeak")
            }
            let main = SeedData.ensureMainAgent(in: context)
            // Piko itself becomes the personal assistant once; it can be switched off in the editor.
            if !UserDefaults.standard.bool(forKey: "mainAssistantEnabled"), let main {
                main.macAssistant = true
                UserDefaults.standard.set(true, forKey: "mainAssistantEnabled")
            }
            // Piko offers to do things itself and may look things up on the web (free with the Claude subscription).
            if !UserDefaults.standard.bool(forKey: "mainHelperTraits"), let main {
                if !main.traits.contains(.offersHelp) { main.traits.append(.offersHelp) }
                if ModelCatalog.migrated(main.modelID).hasPrefix(ModelCatalog.subscriptionPrefix) { main.webSearch = true }
                UserDefaults.standard.set(true, forKey: "mainHelperTraits")
            }
            if selectedAgentID == nil { selectedAgentID = main?.id }
            AppRouter.shared.openMainWindow = { [openWindow] in openWindow(id: "main") }
            applyRoute()
        }
        // Notifications and the menu bar can ask to show a specific agent.
        .onChange(of: AppRouter.shared.openAgentID) { applyRoute() }
        .onChange(of: AppRouter.shared.openSection) { applyRoute() }
    }
}

extension RootView {
    private func applyRoute() {
        let router = AppRouter.shared
        if let target = router.openSection {
            section = target
            router.openSection = nil
        }
        if let id = router.openAgentID {
            selectedAgentID = id
            router.openAgentID = nil
        }
    }
}

struct RailView: View {
    @Binding var section: AppSection

    var body: some View {
        VStack(spacing: 6) {
            WindowControls()
                .padding(.top, 2)
                .padding(.bottom, 18)

            // Piko's white logo ghost, the same as the app icon.
            GhostView.logo(size: 32)
            .padding(.bottom, 14)

            ForEach(AppSection.allCases) { item in
                Button {
                    section = item
                } label: {
                    railIcon(item.icon, active: section == item)
                }
                .buttonStyle(PressableStyle())
                .help(item.title)
                .accessibilityLabel(item.title)
            }

            Spacer()

            SettingsLink {
                railIcon("slider.horizontal.3", active: false)
            }
            .buttonStyle(PressableStyle())
            .help("Einstellungen")
            .accessibilityLabel("Einstellungen")
        }
        .padding(.vertical, 14)
        .frame(width: 72)
        .frame(maxHeight: .infinity)
        .frostedPanel()
    }

    private func railIcon(_ name: String, active: Bool) -> some View {
        Image(systemName: name)
            .font(.system(size: 17, weight: .medium))
            .foregroundStyle(active ? Theme.accentSoft : Theme.faint)
            .frame(width: 44, height: 44)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(active ? Theme.accent.opacity(0.16) : .clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
