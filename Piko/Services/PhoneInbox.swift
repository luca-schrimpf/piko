import AppKit
import Foundation
import SwiftData

/// "iPhone-Eingang": a Kurzbefehl in the iPhone's share sheet drops a small file into iCloud Drive/Piko/Eingang;
/// Piko on the Mac picks it up, watches the video and files the notes in the chosen folder's knowledge.
/// Orders from the phone can only watch videos and save notes, nothing else (no Mac control, no other tools).
/// Files that arrive while the Mac sleeps are handled when it wakes up.
@MainActor
final class PhoneInbox {
    static private(set) var shared: PhoneInbox?
    static let enabledKey = "phoneInboxEnabled"
    static let noFolder = "Ohne Ordner"

    static let iCloudDrive = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs", isDirectory: true)
    static var root: URL { iCloudDrive.appendingPathComponent("Piko", isDirectory: true) }
    static var inbox: URL { root.appendingPathComponent("Eingang", isDirectory: true) }
    static var failed: URL { inbox.appendingPathComponent("Fehlgeschlagen", isDirectory: true) }
    static var answers: URL { root.appendingPathComponent("Antworten", isDirectory: true) }
    /// One folder name per line, read by the Kurzbefehl for its "In welchen Ordner?" list.
    static var folderList: URL { root.appendingPathComponent("Ordner.txt") }

    static var isAvailable: Bool { FileManager.default.fileExists(atPath: iCloudDrive.path) }
    static var isEnabled: Bool { UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true }

    /// What the phone asked for.
    struct Job: Equatable {
        var source: String
        var folder: String
        var note: String
    }

    /// The file being worked on, for the settings ("Schaut gerade …").
    private(set) var current: String?
    private let container: ModelContainer
    private var timer: Timer?
    private var wakeObserver: NSObjectProtocol?

    private init(container: ModelContainer) {
        self.container = container
    }

    static func start(container: ModelContainer) {
        guard shared == nil else { return }
        let inbox = PhoneInbox(container: container)
        shared = inbox
        inbox.timer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in
            Task { @MainActor in PhoneInbox.shared?.tick() }
        }
        inbox.timer?.tolerance = 5
        inbox.wakeObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification, object: nil, queue: .main
        ) { _ in
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(10)) // iCloud needs a moment after waking
                PhoneInbox.shared?.tick()
            }
        }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(4))
            PhoneInbox.shared?.tick()
        }
    }

    // MARK: Watching

    func tick() {
        guard Self.isEnabled, Self.isAvailable, current == nil else { return }
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.inbox, withIntermediateDirectories: true)
        try? fm.createDirectory(at: Self.answers, withIntermediateDirectories: true)
        writeFolderList()

        let keys: [URLResourceKey] = [.isDirectoryKey, .contentModificationDateKey, .creationDateKey]
        let entries = (try? fm.contentsOfDirectory(at: Self.inbox, includingPropertiesForKeys: keys)) ?? []
        var ready: [(URL, Date)] = []
        for url in entries {
            let name = url.lastPathComponent
            // Not downloaded yet: ".Name.json.icloud" stands in for it.
            if name.hasPrefix("."), name.hasSuffix(".icloud") {
                let real = url.deletingLastPathComponent()
                    .appendingPathComponent(String(name.dropFirst().dropLast(".icloud".count)))
                Self.download(real)
                continue
            }
            guard !name.hasPrefix("."), let values = try? url.resourceValues(forKeys: Set(keys)), values.isDirectory != true else { continue }
            // Still being written by iCloud.
            if let modified = values.contentModificationDate, modified > .now.addingTimeInterval(-3) { continue }
            ready.append((url, values.creationDate ?? values.contentModificationDate ?? .distantPast))
        }
        guard let next = ready.min(by: { $0.1 < $1.1 })?.0 else {
            pruneAnswers()
            return
        }
        process(next)
    }

    private static func download(_ url: URL) {
        do {
            try FileManager.default.startDownloadingUbiquitousItem(at: url)
        } catch {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/brctl")
            process.arguments = ["download", url.path]
            try? process.run()
        }
    }

    /// Rewrites Ordner.txt only when the folders changed, so iCloud doesn't sync it every 15 seconds.
    private func writeFolderList() {
        let folders = (try? container.mainContext.fetch(FetchDescriptor<AgentFolder>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []
        let text = ([Self.noFolder] + folders.map(\.name)).joined(separator: "\n") + "\n"
        if (try? String(contentsOf: Self.folderList, encoding: .utf8)) != text {
            try? text.write(to: Self.folderList, atomically: true, encoding: .utf8)
        }
    }

    /// Answers older than 30 days go.
    private func pruneAnswers() {
        let fm = FileManager.default
        let limit = Date.now.addingTimeInterval(-30 * 86_400)
        for url in (try? fm.contentsOfDirectory(at: Self.answers, includingPropertiesForKeys: [.creationDateKey])) ?? [] {
            if let created = try? url.resourceValues(forKeys: [.creationDateKey]).creationDate, created < limit {
                try? fm.removeItem(at: url)
            }
        }
    }

    // MARK: Reading an order

    /// A JSON dictionary from the Kurzbefehl ({"link", "ordner", "notiz"}), or plain text with a link in it.
    static func parse(_ data: Data) -> Job? {
        var job = Job(source: "", folder: "", note: "")
        if let object = try? JSONSerialization.jsonObject(with: data), let dict = object as? [String: Any] {
            func value(_ names: [String]) -> String {
                for (key, raw) in dict where names.contains(key.lowercased()) {
                    if let string = raw as? String { return string }
                    if let list = raw as? [Any], let first = list.compactMap({ $0 as? String }).first { return first }
                }
                return ""
            }
            job.source = value(["link", "url", "source", "quelle", "video"])
            job.folder = value(["ordner", "folder"])
            job.note = value(["notiz", "note", "focus", "fokus", "hinweis"])
        } else {
            let text = String(decoding: data, as: UTF8.self)
            var rest: [String] = []
            for line in text.split(separator: "\n", omittingEmptySubsequences: true).map({ $0.trimmingCharacters(in: .whitespaces) }) {
                if line.lowercased().hasPrefix("ordner:") {
                    job.folder = String(line.dropFirst("ordner:".count))
                } else {
                    rest.append(line)
                }
            }
            let joined = rest.joined(separator: "\n")
            job.source = firstLink(in: joined) ?? ""
            job.note = job.source.isEmpty ? joined : joined.replacingOccurrences(of: job.source, with: "")
        }
        // Shared text often wraps the link ("Schau mal: https://vm.tiktok.com/…").
        let trimmed = job.source.trimmingCharacters(in: .whitespacesAndNewlines)
        job.source = trimmed.hasPrefix("http") && !trimmed.contains(" ") ? trimmed : (firstLink(in: trimmed) ?? "")
        job.folder = job.folder.trimmingCharacters(in: .whitespacesAndNewlines)
        job.note = job.note.trimmingCharacters(in: .whitespacesAndNewlines)
        return job.source.isEmpty ? nil : job
    }

    private static func firstLink(in text: String) -> String? {
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)
        let range = NSRange(text.startIndex..., in: text)
        return detector?.matches(in: text, range: range)
            .compactMap(\.url)
            .first { ["http", "https"].contains($0.scheme?.lowercased() ?? "") }?
            .absoluteString
    }

    // MARK: Working

    private func process(_ file: URL) {
        let context = container.mainContext
        guard let data = try? Data(contentsOf: file), let job = Self.parse(data) else {
            fail(file, reason: String(localized: "In der Datei war kein Link zu finden."), job: nil, agent: mainAgent(context))
            return
        }

        // Where it goes: the folder's shared knowledge, or the main agent's own.
        let folders = (try? context.fetch(FetchDescriptor<AgentFolder>())) ?? []
        let folder = job.folder.isEmpty || job.folder == Self.noFolder ? nil
            : folders.first { $0.name.localizedCaseInsensitiveCompare(job.folder) == .orderedSame }
        let main = mainAgent(context)
        let agent = folder?.agents.sorted { $0.sortIndex < $1.sortIndex }.first ?? main
        let workspace: Workspace
        let knowledge: URL
        let place: String
        if let folder {
            let space = folder.shared
            workspace = Workspace(root: space.root, shared: space, agentName: "iPhone")
            knowledge = space.knowledge
            place = String(localized: "Ordner „\(folder.name)“")
        } else if let main {
            workspace = main.workspace
            knowledge = workspace.knowledge
            place = main.name
        } else {
            fail(file, reason: String(localized: "Es gibt noch keinen Agenten, bei dem Piko das Wissen ablegen kann."), job: job, agent: nil)
            return
        }
        try? context.save() // a folder's shared directory name is fixed on first use
        let unknownFolder = folder == nil && !job.folder.isEmpty && job.folder != Self.noFolder

        let preferSubscription = main.map { ModelCatalog.provider(for: ModelCatalog.resolve($0.modelID)) == .claudeCode } ?? true
        let arguments: [String: String] = ["source": job.source, "focus": job.note, "language": ""]
        let json = (try? JSONSerialization.data(withJSONObject: arguments)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        let call = ToolCall(id: UUID().uuidString, name: VideoTools.specs[0].name, argumentsJSON: json)

        current = file.lastPathComponent
        Task { @MainActor in
            defer { current = nil }
            do {
                try workspace.prepare()
                try FileManager.default.createDirectory(at: knowledge, withIntermediateDirectories: true)
                let result = try await VideoTools.run(call, workspace: workspace, preferSubscription: preferSubscription,
                                                      notesFolder: knowledge) { _ in }
                try? FileManager.default.removeItem(at: file)
                let savedName = result.savedFile?.lastPathComponent ?? ""
                var headline = savedName.isEmpty
                    ? String(localized: "Notizen geschrieben (Speichern hat nicht geklappt).")
                    : String(localized: "Gespeichert in \(place) → Wissen/\(savedName)")
                if unknownFolder { headline += String(localized: " (Den Ordner „\(job.folder)“ gibt es nicht, darum bei \(place).)") }
                log(job: job, agent: agent, answer: "**\(headline)**\n\n\(result.text)", cost: result.costUSD, modelID: result.modelID)
                // The notes file starts with the date already; the answer's own stamp has it too.
                let noteName = result.savedFile?.deletingPathExtension().lastPathComponent ?? "Video"
                let title = noteName.replacingOccurrences(of: #"^\d{4}-\d{2}-\d{2} "#, with: "", options: .regularExpression)
                writeAnswer(title: title,
                            text: "✅ \(headline)\n\nQuelle: \(job.source)\n\n\(result.text)\n")
                Notifier.post(title: String(localized: "Vom iPhone: \(place)"),
                              body: String(Notifier.plain(result.text).prefix(200)), agentID: agent?.id)
            } catch {
                fail(file, reason: error.localizedDescription, job: job, agent: agent)
            }
            try? context.save()
            // More waiting? Don't wait for the next tick.
            tick()
        }
    }

    private func mainAgent(_ context: ModelContext) -> Agent? {
        let agents = (try? context.fetch(FetchDescriptor<Agent>(sortBy: [SortDescriptor(\.sortIndex)]))) ?? []
        return agents.first { $0.isMain } ?? agents.first
    }

    /// The order goes to "Fehlgeschlagen" (so it isn't tried again and again), the reason to "Antworten".
    private func fail(_ file: URL, reason: String, job: Job?, agent: Agent?) {
        let fm = FileManager.default
        try? fm.createDirectory(at: Self.failed, withIntermediateDirectories: true)
        var target = Self.failed.appendingPathComponent(file.lastPathComponent)
        if fm.fileExists(atPath: target.path) {
            target = Self.failed.appendingPathComponent("\(UUID().uuidString.prefix(6)) \(file.lastPathComponent)")
        }
        try? fm.moveItem(at: file, to: target)
        let source = job?.source ?? "–"
        writeAnswer(title: String(localized: "Fehler"), text: "❌ Hat nicht geklappt: \(reason)\n\nQuelle: \(source)\n")
        if let job { log(job: job, agent: agent, answer: String(localized: "Hat nicht geklappt: \(reason)"), cost: 0, modelID: nil) }
        Notifier.post(title: String(localized: "Vom iPhone: hat nicht geklappt"), body: String(reason.prefix(200)), agentID: agent?.id)
    }

    private func writeAnswer(title: String, text: String) {
        let stamp = Date.now.formatted(.verbatim("\(year: .defaultDigits)-\(month: .twoDigits)-\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased))-\(minute: .twoDigits)",
                                                 timeZone: .current, calendar: .current))
        let cleaned = title.components(separatedBy: CharacterSet(charactersIn: "/\\:?*\"<>|\n")).joined(separator: " ")
        let file = Self.answers.appendingPathComponent("\(stamp) \(cleaned.prefix(60)).md")
        try? FileManager.default.createDirectory(at: Self.answers, withIntermediateDirectories: true)
        try? text.write(to: file, atomically: true, encoding: .utf8)
    }

    /// Shows the order and its result in the agent's "📱 Vom iPhone" chat; the cost counts for stats and budget.
    private func log(job: Job, agent: Agent?, answer: String, cost: Double, modelID: String?) {
        guard let agent else { return }
        let context = container.mainContext
        let title = String(localized: "📱 Vom iPhone")
        let chat = agent.chats.first { $0.title == title } ?? {
            let chat = Chat(title: title)
            context.insert(chat)
            chat.agent = agent
            return chat
        }()
        var request = "**Vom iPhone:** \(job.source)"
        if !job.folder.isEmpty { request += "\nOrdner: \(job.folder)" }
        if !job.note.isEmpty { request += "\nNotiz: \(job.note)" }
        let question = Message(role: .user, text: request)
        context.insert(question)
        question.chat = chat
        let reply = Message(role: .assistant, text: answer, modelID: modelID)
        reply.costUSD = cost
        reply.createdAt = question.createdAt.addingTimeInterval(0.001)
        context.insert(reply)
        reply.chat = chat
        chat.updatedAt = .now
    }
}
