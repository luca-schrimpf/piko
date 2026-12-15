import AppKit
import Foundation
import Observation
import ServiceManagement
import SwiftData
import UserNotifications

/// Where the main window should jump to (set by notifications and the menu bar).
@MainActor
@Observable
final class AppRouter {
    static let shared = AppRouter()
    var openAgentID: UUID?
    var openSection: AppSection?
    var openChatID: UUID?
    /// SwiftUI's openWindow for the main window, for AppKit code (quick window) when it was closed.
    @ObservationIgnored var openMainWindow: (() -> Void)?
}

/// Runs due automations every 30 seconds while Piko is running (also with the window closed, from the menu bar).
@MainActor
@Observable
final class Scheduler {
    private let container: ModelContainer
    private let runtime: AgentRuntime
    private var timer: Timer?
    /// Schedules currently running.
    private(set) var running: Set<UUID> = []

    init(container: ModelContainer, runtime: AgentRuntime) {
        self.container = container
        self.runtime = runtime
    }

    func start() {
        guard timer == nil else { return }
        let context = container.mainContext
        // Fill in missing next-run dates; runs missed while Piko was closed happen once, right away.
        for schedule in (try? context.fetch(FetchDescriptor<Schedule>())) ?? [] where schedule.isEnabled && schedule.nextRunAt == nil {
            schedule.reschedule()
        }
        try? context.save()
        timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        timer?.tolerance = 5
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(3))
            tick()
        }
    }

    func tick() {
        let context = container.mainContext
        let now = Date.now
        let due = ((try? context.fetch(FetchDescriptor<Schedule>())) ?? []).filter {
            $0.isEnabled && ($0.nextRunAt ?? .distantFuture) <= now && !running.contains($0.id)
        }
        for schedule in due {
            guard let agent = schedule.agent else { continue }
            if agent.status == .paused {
                // Paused agents skip their turn instead of piling up runs.
                schedule.reschedule(from: now)
                continue
            }
            // Busy (e.g. you're chatting with it): try again at the next tick.
            guard !runtime.isBusy(agent.id) else { continue }
            run(schedule, context: context)
        }
        try? context.save()
    }

    /// Runs one automation now: prompt into its chat, wait for the answer, store the result, notify.
    func run(_ schedule: Schedule, context: ModelContext? = nil) {
        let context = context ?? container.mainContext
        guard let agent = schedule.agent, !running.contains(schedule.id) else { return }
        let chat = agent.chats.first { $0.title == schedule.chatTitle } ?? {
            let chat = Chat(title: schedule.chatTitle)
            context.insert(chat)
            chat.agent = agent
            return chat
        }()
        running.insert(schedule.id)
        Task { @MainActor in
            // An automation's chat grows with every run: condense it before it gets expensive.
            if AgentRuntime.needsSummary(chat, agent: agent), let summary = runtime.summarize(agent: agent, chat: chat, context: context) {
                await summary.value
            }
            let started = Date.now
            let message = Message(role: .user, text: "**Automation „\(schedule.title)“:** \(schedule.prompt)")
            context.insert(message)
            message.chat = chat
            chat.updatedAt = started
            schedule.lastRunAt = started
            schedule.reschedule(from: started)
            try? context.save()

            guard let task = runtime.respond(agent: agent, chat: chat, context: context) else {
                running.remove(schedule.id)
                finish(schedule, agent: agent, text: runtime.errors[agent.id]?.message ?? String(localized: "\(agent.name) ist gerade beschäftigt."), failed: true)
                return
            }
            await task.value
            running.remove(schedule.id)
            if let error = runtime.errors[agent.id] {
                finish(schedule, agent: agent, text: error.message, failed: true)
            } else {
                let answer = chat.sortedMessages
                    .filter { $0.role == .assistant && $0.createdAt >= started }
                    .map(\.text).joined(separator: "\n\n")
                finish(schedule, agent: agent, text: answer.isEmpty ? String(localized: "Keine Antwort.") : answer, failed: false)
            }
            try? context.save()
        }
    }

    private func finish(_ schedule: Schedule, agent: Agent, text: String, failed: Bool) {
        let plain = Notifier.plain(text)
        schedule.lastResult = String(plain.prefix(400))
        schedule.lastFailed = failed
        if schedule.notify || failed {
            Notifier.post(title: failed ? String(localized: "\(agent.name): „\(schedule.title)“ hat nicht geklappt") : "\(agent.name) · \(schedule.title)",
                          body: String(plain.prefix(220)), agentID: agent.id)
        }
    }
}

/// Local notifications; a click opens the agent's chat.
@MainActor
enum Notifier {
    private static let delegate = NotificationDelegate()

    static func setUp() {
        UNUserNotificationCenter.current().delegate = delegate
    }

    static func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    static func post(title: String, body: String, agentID: UUID?, onlyInBackground: Bool = false) {
        guard UserDefaults.standard.object(forKey: "notificationsEnabled") as? Bool ?? true else { return }
        if onlyInBackground, NSApp.isActive { return }
        Task {
            guard await requestPermission() else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            if let agentID { content.userInfo = ["agentID": agentID.uuidString] }
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }

    /// One readable line from Markdown.
    static func plain(_ text: String) -> String {
        let stripped = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            .map { String($0.characters) } ?? text
        return stripped.split(separator: "\n").map { $0.drop { $0 == "#" || $0 == " " } }.joined(separator: " ")
    }
}

final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let id = (response.notification.request.content.userInfo["agentID"] as? String).flatMap(UUID.init(uuidString:))
        await MainActor.run {
            AppRouter.shared.openSection = .chats
            AppRouter.shared.openAgentID = id
            NSApp.activate()
            for window in NSApp.windows where window.identifier?.rawValue.contains("main") == true {
                window.makeKeyAndOrderFront(nil)
            }
        }
    }
}

/// "Bei Anmeldung starten" via the system's login items.
enum LoginItem {
    static var isEnabled: Bool { SMAppService.mainApp.status == .enabled }

    static func set(_ on: Bool) throws {
        if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
    }
}
