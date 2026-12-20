import Foundation
import SwiftData
import SwiftUI

// MARK: - Enums (stored as raw strings in SwiftData)

enum AgentStatus: String, CaseIterable, Codable {
    case ready, paused
}

enum Effort: String, CaseIterable, Identifiable, Codable {
    case standard, low, medium, high

    var id: String { rawValue }

    var label: String {
        switch self {
        case .standard: String(localized: "Standard")
        case .low: String(localized: "Niedrig")
        case .medium: String(localized: "Mittel")
        case .high: String(localized: "Hoch")
        }
    }

    /// Value for `output_config.effort` (Claude) / `reasoning.effort` (OpenAI). `nil` = model default.
    var apiValue: String? {
        switch self {
        case .standard: nil
        case .low: "low"
        case .medium: "medium"
        case .high: "high"
        }
    }
}

enum MessageRole: String, Codable {
    case user, assistant, tool, system
}

// MARK: - Models

@Model
final class AgentFolder {
    @Attribute(.unique) var id: UUID
    var name: String
    var sortIndex: Int
    @Relationship(deleteRule: .nullify, inverse: \Agent.folder) var agents: [Agent] = []
    /// Folder name under ~/Piko/Ordner (gemeinsam)/ for the shared knowledge (set on first use, see `AgentFolder.shared`).
    var workspaceFolder: String = ""
    /// What the folder is: "" = an ordinary folder, "tiktok" = a TikTok project (see `TikTokProject`).
    var kindRaw: String = ""

    init(name: String, sortIndex: Int) {
        self.id = UUID()
        self.name = name
        self.sortIndex = sortIndex
    }
}

@Model
final class Agent {
    @Attribute(.unique) var id: UUID
    var name: String
    var role: String
    var systemPrompt: String
    var colorHex: String
    var faceRaw: String = OrbFace.classic.rawValue
    /// Unused since the orb redesign (accessories are no longer drawn). Kept so existing stores open unchanged.
    var accessoryRaw: String = "none"
    /// Folder name under ~/Piko (set on first use, see `Agent.workspace`).
    var workspaceFolder: String = ""
    /// "Immer erlauben": write and delete files without asking.
    var allowWrites: Bool = false
    /// Web search via the provider's built-in search tool (billed per search).
    var webSearch: Bool = false
    /// Read finished answers aloud automatically.
    var speakReplies: Bool = false
    /// Personal assistant: reminders, calendar, opening apps, Shortcuts and AppleScript.
    var macAssistant: Bool = false
    /// "Immer erlauben" for Shortcuts and AppleScript.
    var allowMacControl: Bool = false
    /// "<engine>:<voice>" (see `VoiceRef`); empty = default voice from Settings.
    var voiceID: String = ""
    /// Reading speed for this agent; 0 = speed from Settings.
    var speechRate: Double = 0
    /// Character traits (`AgentTrait` raw values, comma-separated).
    var traitsRaw: String = ""
    /// Skills from Piko's library switched on for this agent (folder names, comma-separated; see `skillIDs`).
    var skillsRaw: String = ""
    /// Coding agent: absolute path of a code project it works in through Claude Code; empty = normal agent.
    var projectPath: String = ""
    /// Coding agent: "Immer erlauben" for terminal commands (Bash).
    var allowCommands: Bool = false
    /// Coding agent: may test in the user's Chrome (Claude in Chrome): open pages, click, read console and network.
    var browserTesting: Bool = true
    /// Coding agent: "Immer erlauben" for steering Chrome.
    var allowBrowser: Bool = false
    /// Outside MCP servers such as Higgsfield, one per line: "name https://…" or "name command line" for a local server (see `Agent.connections`). Only with "Claude (Abo)".
    var connectionsRaw: String = ""
    /// "Immer erlauben" for sending its files to a connection (`upload_file`).
    var allowUploads: Bool = false
    /// "Immer erlauben" for paid voiceovers (`make_voiceover`).
    var allowVoiceovers: Bool = false
    /// Voice agent: the voice studio (Piko's own voices) above the composer – pick model and voice, hear a preview, record.
    var voiceStudio: Bool = false
    /// Leads others like the main agent: may list, brief and create agents and give them skills (each new agent
    /// and each skill change still needs the user's yes). For a folder's conductor.
    var canCreateAgents: Bool = false
    /// Leads a TikTok project (its folder holds `TikTok-Projekt.json`): the first time it opens with the setup
    /// steps instead of the chat.
    var tiktokLead: Bool = false
    var modelID: String
    var effortRaw: String
    var statusRaw: String
    var isMain: Bool
    var sortIndex: Int
    var monthlyBudgetUSD: Double
    var createdAt: Date
    var folder: AgentFolder?
    @Relationship(deleteRule: .cascade, inverse: \Chat.agent) var chats: [Chat] = []
    @Relationship(deleteRule: .cascade, inverse: \Schedule.agent) var schedules: [Schedule] = []

    init(
        name: String,
        role: String,
        systemPrompt: String = "",
        colorHex: String,
        modelID: String,
        effort: Effort = .standard,
        isMain: Bool = false,
        sortIndex: Int = 0,
        monthlyBudgetUSD: Double = 5
    ) {
        self.id = UUID()
        self.name = name
        self.role = role
        self.systemPrompt = systemPrompt
        self.colorHex = colorHex
        self.modelID = modelID
        self.effortRaw = effort.rawValue
        self.statusRaw = AgentStatus.ready.rawValue
        self.isMain = isMain
        self.sortIndex = sortIndex
        self.monthlyBudgetUSD = monthlyBudgetUSD
        self.createdAt = .now
    }

    var color: Color { Color(hex: colorHex) }

    /// Works in a code project (see `projectPath`).
    var isCoder: Bool { !projectPath.isEmpty }
    var projectURL: URL? { isCoder ? URL(fileURLWithPath: projectPath, isDirectory: true) : nil }
    /// "~/Desktop/…" for display.
    var projectDisplayPath: String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return projectPath.hasPrefix(home) ? "~" + projectPath.dropFirst(home.count) : projectPath
    }

    var face: OrbFace {
        get { OrbFace(rawValue: faceRaw) ?? .classic }
        set { faceRaw = newValue.rawValue }
    }

    var effort: Effort {
        get { Effort(rawValue: effortRaw) ?? .standard }
        set { effortRaw = newValue.rawValue }
    }

    var status: AgentStatus {
        get { AgentStatus(rawValue: statusRaw) ?? .ready }
        set { statusRaw = newValue.rawValue }
    }

    var sortedChats: [Chat] { chats.sorted { $0.updatedAt > $1.updatedAt } }

    /// The newest chat and its newest message, found without sorting everything (the list asks on every redraw).
    var lastMessage: Message? {
        chats.max { $0.updatedAt < $1.updatedAt }?.messages
            .filter { $0.role != .system }
            .max { $0.createdAt < $1.createdAt }
    }

    /// Spend in the current calendar month, summed from stored message costs.
    var spentThisMonthUSD: Double {
        let start = Calendar.current.dateInterval(of: .month, for: .now)?.start ?? .distantPast
        return chats.flatMap(\.messages)
            .filter { $0.createdAt >= start }
            .reduce(0) { $0 + $1.costUSD }
    }
}

@Model
final class Chat {
    @Attribute(.unique) var id: UUID
    var title: String
    var createdAt: Date
    var updatedAt: Date
    var agent: Agent?
    /// Coding agents: the Claude Code session this chat continues (keeps files read, edits and command output).
    var claudeSessionID: String = ""
    @Relationship(deleteRule: .cascade, inverse: \Message.chat) var messages: [Message] = []

    init(title: String = "Neuer Chat") {
        self.id = UUID()
        self.title = title
        self.createdAt = .now
        self.updatedAt = .now
    }

    var sortedMessages: [Message] { messages.sorted { $0.createdAt < $1.createdAt } }

    /// Real usage from the latest answer, plus a rough estimate (≈ 4 characters per token) for anything newer.
    /// Counts from the latest summary on, since older messages are no longer sent.
    var estimatedTokens: Int {
        var sorted = sortedMessages
        if let summary = sorted.lastIndex(where: { $0.role == .system }) { sorted = Array(sorted[summary...]) }
        guard let lastIndex = sorted.lastIndex(where: { $0.contextTokens > 0 }) else {
            return sorted.reduce(0) { $0 + $1.text.count } / 4
        }
        let newer = sorted[(lastIndex + 1)...].reduce(0) { $0 + $1.text.count } / 4
        return sorted[lastIndex].contextTokens + newer
    }
}

@Model
final class Message {
    @Attribute(.unique) var id: UUID
    var roleRaw: String
    var text: String
    var createdAt: Date
    var modelID: String?
    var inputTokens: Int
    var outputTokens: Int
    var costUSD: Double
    /// Tokens the whole conversation used at this answer (prompt incl. cache + output) – drives the context bar.
    var contextTokens: Int = 0
    /// SF Symbol for tool rows.
    var icon: String = ""
    /// Tool rows: details to unfold (a diff, a command and its output).
    var detail: String = ""
    /// User messages: attached pictures (absolute paths, one per line).
    var imagesRaw: String = ""
    /// Chosen by ✨ Auto (shown in the meta line).
    var autoRouted: Bool = false
    var chat: Chat?

    init(role: MessageRole, text: String, modelID: String? = nil) {
        self.id = UUID()
        self.roleRaw = role.rawValue
        self.text = text
        self.createdAt = .now
        self.modelID = modelID
        self.inputTokens = 0
        self.outputTokens = 0
        self.costUSD = 0
    }

    var role: MessageRole { MessageRole(rawValue: roleRaw) ?? .assistant }

    var imageURLs: [URL] {
        get { imagesRaw.split(separator: "\n").map { URL(fileURLWithPath: String($0)) } }
        set { imagesRaw = newValue.map(\.path).joined(separator: "\n") }
    }
}

// MARK: - Automations

enum ScheduleKind: String, CaseIterable, Identifiable, Codable {
    case daily, weekly, interval

    var id: String { rawValue }

    var label: String {
        switch self {
        case .daily: String(localized: "Täglich")
        case .weekly: String(localized: "Wöchentlich")
        case .interval: String(localized: "Alle … Minuten")
        }
    }
}

/// A recurring task: at the given time the agent gets `prompt` in its own chat and Piko sends a notification.
@Model
final class Schedule {
    @Attribute(.unique) var id: UUID
    var title: String
    var prompt: String
    var kindRaw: String
    var hour: Int
    var minute: Int
    /// 1 = Sunday … 7 = Saturday (Calendar weekday).
    var weekday: Int
    var intervalMinutes: Int
    var isEnabled: Bool
    var notify: Bool = true
    var nextRunAt: Date?
    var lastRunAt: Date?
    var lastResult: String = ""
    var lastFailed: Bool = false
    var createdAt: Date
    var agent: Agent?

    init(title: String, prompt: String, kind: ScheduleKind = .daily, hour: Int = 8, minute: Int = 0,
         weekday: Int = 2, intervalMinutes: Int = 60) {
        self.id = UUID()
        self.title = title
        self.prompt = prompt
        self.kindRaw = kind.rawValue
        self.hour = hour
        self.minute = minute
        self.weekday = weekday
        self.intervalMinutes = intervalMinutes
        self.isEnabled = true
        self.createdAt = .now
    }

    var kind: ScheduleKind {
        get { ScheduleKind(rawValue: kindRaw) ?? .daily }
        set { kindRaw = newValue.rawValue }
    }

    var chatTitle: String { "⏱ \(title)" }

    /// The next run strictly after `date`.
    func nextRun(after date: Date) -> Date {
        let calendar = Calendar.current
        switch kind {
        case .daily:
            return calendar.nextDate(after: date, matching: DateComponents(hour: hour, minute: minute), matchingPolicy: .nextTime) ?? date.addingTimeInterval(86_400)
        case .weekly:
            return calendar.nextDate(after: date, matching: DateComponents(hour: hour, minute: minute, weekday: weekday), matchingPolicy: .nextTime) ?? date.addingTimeInterval(7 * 86_400)
        case .interval:
            return date.addingTimeInterval(TimeInterval(max(intervalMinutes, 5) * 60))
        }
    }

    /// Recomputes `nextRunAt` after an edit or a run.
    func reschedule(from date: Date = .now) {
        nextRunAt = isEnabled ? nextRun(after: date) : nil
    }

    var summary: String {
        let time = String(format: "%02d:%02d", hour, minute)
        switch kind {
        case .daily: return String(localized: "Täglich um \(time)")
        case .weekly:
            let names = Calendar.current.weekdaySymbols
            return "\(names[(weekday - 1) % 7]) um \(time)"
        case .interval:
            return intervalMinutes % 60 == 0 ? "Alle \(intervalMinutes / 60) Std." : "Alle \(intervalMinutes) Min."
        }
    }
}
