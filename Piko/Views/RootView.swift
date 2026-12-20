import SwiftData
import SwiftUI

enum AppSection: String, CaseIterable, Identifiable {
    case chats, knowledge, skills, connections, automations, stats, history

    var id: String { rawValue }

    var title: String {
        switch self {
        case .chats: String(localized: "Chats")
        case .knowledge: String(localized: "Dateien & Wissen")
        case .skills: String(localized: "Skills")
        case .connections: String(localized: "Verbindungen")
        case .automations: String(localized: "Automationen")
        case .stats: String(localized: "Statistik")
        case .history: String(localized: "Verlauf")
        }
    }

    var icon: String {
        switch self {
        case .chats: "bubble.left.and.text.bubble.right"
        case .knowledge: "folder"
        case .skills: "puzzlepiece.extension"
        case .connections: "point.3.connected.trianglepath.dotted"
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

            HStack(spacing: 8) {
                RailView(section: $section)

                if section == .chats {
                    AgentListView(selectedAgentID: $selectedAgentID)
                        .frame(width: listWidth)

                    if let agent = selectedAgent, agent.tiktokLead, agent.folder != nil {
                        // A TikTok project's lead: its setup steps first, then the project's home or the chat.
                        TikTokProjectPane(agent: agent)
                            .id(agent.id)
                    } else if let agent = selectedAgent {
                        ChatView(agent: agent)
                            .id(agent.id)
                    } else {
                        Color.clear.panel()
                    }
                } else if section == .knowledge {
                    KnowledgeView(selectedAgentID: $selectedAgentID)
                } else if section == .skills {
                    SkillsView()
                } else if section == .connections {
                    ConnectionsView()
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
            .padding(.vertical, 8)
            .padding(.trailing, 8)
            .animation(Theme.easeEnter, value: listWidth)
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
            // Servers agents already use show up under "Verbindungen".
            ConnectionLibrary.shared.adopt(agents.flatMap(\.connections))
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
        VStack(spacing: 4) {
            WindowControls()
                .padding(.top, 4)
                .padding(.bottom, 20)

            // Piko's white logo orb, the same as the app icon.
            OrbView.logo(size: 28)
                .padding(.bottom, 16)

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
        .padding(.vertical, 12)
        .frame(width: 64)
        .frame(maxHeight: .infinity)
    }

    private func railIcon(_ name: String, active: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return Image(systemName: name)
            .font(.system(size: 16, weight: .regular))
            .foregroundStyle(active ? Theme.text : Theme.muted)
            .frame(width: 40, height: 40)
            .background(shape.fill(active ? Theme.raised : .clear))
            .overlay(shape.strokeBorder(active ? Theme.hairline : .clear, lineWidth: 1))
            .contentShape(shape)
            .animation(Theme.ease, value: active)
    }
}
