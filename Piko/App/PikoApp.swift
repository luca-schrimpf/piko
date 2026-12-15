import SwiftData
import SwiftUI

@main
struct PikoApp: App {
    @State private var runtime: AgentRuntime
    @State private var scheduler: Scheduler
    @AppStorage("showMenuBar") private var showMenuBar = true
    private let container: ModelContainer

    init() {
        let container: ModelContainer
        do {
            container = try ModelContainer(for: Agent.self, AgentFolder.self, Chat.self, Message.self, Schedule.self)
        } catch {
            fatalError("Piko-Datenbank konnte nicht geöffnet werden: \(error)")
        }
        let runtime = AgentRuntime()
        self.container = container
        _runtime = State(initialValue: runtime)
        _scheduler = State(initialValue: Scheduler(container: container, runtime: runtime))
        Notifier.setUp()
        QuickAccess.start(container: container, runtime: runtime)
    }

    var body: some Scene {
        Window("Piko", id: "main") {
            RootView()
                .environment(runtime)
                .environment(scheduler)
                .preferredColorScheme(.dark)
                .frame(minWidth: 900, minHeight: 600)
                .task { scheduler.start() }
        }
        .modelContainer(container)
        .windowStyle(.hiddenTitleBar)
        .windowBackgroundDragBehavior(.enabled)
        .defaultSize(width: 1320, height: 860)

        // Keeps Piko (and its automations) running with the window closed.
        MenuBarExtra(isInserted: $showMenuBar) {
            MenuBarView()
                .environment(runtime)
                .environment(scheduler)
                .modelContainer(container)
                .task { scheduler.start() }
        } label: {
            Image(systemName: runtime.activity.values.contains(where: { $0 != .idle && $0 != .happy }) ? "sparkle" : "aqi.medium")
                .accessibilityLabel("Piko")
        }
        .menuBarExtraStyle(.window)

        Settings {
            SettingsView()
                .preferredColorScheme(.dark)
        }
    }
}
