import AppKit
import EventKit
import Foundation

/// "Persönlicher Assistent": reminders, calendar, opening things, Shortcuts and AppleScript on this Mac.
enum MacTools {
    static let specs: [ToolSpec] = [
        ToolSpec(name: "create_reminder",
                 description: "Legt eine Erinnerung in der Erinnerungen-App des Nutzers an. due ist Datum und Uhrzeit in Ortszeit als \"JJJJ-MM-TTTHH:MM\" (z. B. \"2026-12-14T19:00\"), nur ein Datum \"JJJJ-MM-TT\" oder \"\" ohne Termin. list ist der Name einer Liste oder \"\" für die Standardliste.",
                 properties: ["title": ["type": "string", "description": "Kurzer Titel"],
                              "due": ["type": "string", "description": "Fälligkeit in Ortszeit oder \"\""],
                              "notes": ["type": "string", "description": "Notiz oder \"\""],
                              "list": ["type": "string", "description": "Listenname oder \"\""]],
                 needsApproval: false),
        ToolSpec(name: "list_reminders",
                 description: "Listet offene Erinnerungen (mit id, Fälligkeit und Liste). list = Listenname oder \"\" für alle Listen.",
                 properties: ["list": ["type": "string", "description": "Listenname oder \"\""]],
                 needsApproval: false),
        ToolSpec(name: "complete_reminder",
                 description: "Hakt eine Erinnerung als erledigt ab. id stammt aus list_reminders.",
                 properties: ["id": ["type": "string", "description": "id der Erinnerung"]],
                 needsApproval: false),
        ToolSpec(name: "create_event",
                 description: "Legt einen Termin im Kalender des Nutzers an. start und end in Ortszeit als \"JJJJ-MM-TTTHH:MM\"; für ganztägige Termine nur \"JJJJ-MM-TT\". calendar = Kalendername oder \"\" für den Standardkalender.",
                 properties: ["title": ["type": "string", "description": "Titel"],
                              "start": ["type": "string", "description": "Beginn"],
                              "end": ["type": "string", "description": "Ende (oder \"\" = 1 Stunde)"],
                              "location": ["type": "string", "description": "Ort oder \"\""],
                              "notes": ["type": "string", "description": "Notiz oder \"\""],
                              "calendar": ["type": "string", "description": "Kalendername oder \"\""]],
                 needsApproval: false),
        ToolSpec(name: "list_events",
                 description: "Listet Kalendertermine zwischen from und to (Ortszeit, \"JJJJ-MM-TT\" oder \"JJJJ-MM-TTTHH:MM\").",
                 properties: ["from": ["type": "string", "description": "Anfang"],
                              "to": ["type": "string", "description": "Ende"]],
                 needsApproval: false),
        ToolSpec(name: "open",
                 description: "Öffnet auf dem Mac eine App (Name, z. B. \"Safari\"), eine Webadresse (https://…) oder eine Datei/einen Ordner (Pfad, ~ erlaubt).",
                 properties: ["target": ["type": "string", "description": "App-Name, URL oder Pfad"]],
                 needsApproval: false),
        ToolSpec(name: "fetch_page",
                 description: "Liest eine Webseite im Hintergrund (ohne den Browser des Nutzers) und gibt ihren Text zurück, höchstens 30.000 Zeichen. Gut, um Infos nachzuschlagen oder Suchergebnisse anzusehen, z. B. https://html.duckduckgo.com/html/?q=Suchbegriff",
                 properties: ["url": ["type": "string", "description": "Vollständige http(s)-Adresse"]],
                 needsApproval: false),
        ToolSpec(name: "list_shortcuts",
                 description: "Listet die Kurzbefehle (Shortcuts) des Nutzers.",
                 properties: [:],
                 needsApproval: false),
        ToolSpec(name: "run_shortcut",
                 description: "Führt einen Kurzbefehl des Nutzers aus, optional mit Text als Eingabe, und gibt seine Ausgabe zurück. Der Nutzer muss das meist erst erlauben.",
                 properties: ["name": ["type": "string", "description": "Exakter Name des Kurzbefehls"],
                              "input": ["type": "string", "description": "Text-Eingabe oder \"\""]],
                 needsApproval: true),
        ToolSpec(name: "run_applescript",
                 description: "Steuert den Mac mit AppleScript (z. B. Musik abspielen, Lautstärke, Fenster, Mails entwerfen, Apps bedienen). Gibt das Ergebnis zurück. Der Nutzer muss das meist erst erlauben; beschreibe in purpose kurz und verständlich, was das Skript tut.",
                 properties: ["script": ["type": "string", "description": "AppleScript-Quelltext"],
                              "purpose": ["type": "string", "description": "Was das Skript tut, in einem Satz für den Nutzer"]],
                 needsApproval: true),
    ]

    static func handles(_ name: String) -> Bool { specs.contains { $0.name == name } }
    static func spec(named name: String) -> ToolSpec? { specs.first { $0.name == name } }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        func s(_ key: String) -> String { args[key] as? String ?? "" }
        switch call.name {
        case "create_reminder": return ("checklist", String(localized: "Erinnerung: \(s("title"))"))
        case "list_reminders": return ("checklist", String(localized: "Schaut in die Erinnerungen"))
        case "complete_reminder": return ("checkmark.circle", String(localized: "Hakt eine Erinnerung ab"))
        case "create_event": return ("calendar.badge.plus", String(localized: "Termin: \(s("title"))"))
        case "list_events": return ("calendar", String(localized: "Schaut in den Kalender"))
        case "open": return ("arrow.up.forward.app", String(localized: "Öffnet \(s("target"))"))
        case "fetch_page": return ("globe", String(localized: "Liest \(URL(string: s("url"))?.host() ?? s("url"))"))
        case "list_shortcuts": return ("square.stack.3d.up", String(localized: "Schaut in die Kurzbefehle"))
        case "run_shortcut": return ("square.stack.3d.up", String(localized: "Kurzbefehl „\(s("name"))“"))
        case "run_applescript": return ("applescript", s("purpose").isEmpty ? String(localized: "Steuert den Mac") : s("purpose"))
        default: return ("wrench.and.screwdriver", call.name)
        }
    }

    /// Card text for tools that ask first.
    static func approval(for call: ToolCall, agentName: String) -> (title: String, detail: String, preview: String?) {
        let args = call.arguments ?? [:]
        switch call.name {
        case "run_shortcut":
            let input = args["input"] as? String ?? ""
            return (String(localized: "\(agentName) möchte einen Kurzbefehl ausführen"),
                    args["name"] as? String ?? "?", input.isEmpty ? nil : input)
        default:
            let script = args["script"] as? String ?? ""
            return (String(localized: "\(agentName) möchte deinen Mac steuern"),
                    args["purpose"] as? String ?? "AppleScript",
                    script.count > 900 ? String(script.prefix(900)) + " …" : script)
        }
    }

    // MARK: Running

    @MainActor
    static func run(_ call: ToolCall) async throws -> String {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        func s(_ key: String) -> String { (args[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

        switch call.name {
        case "create_reminder":
            let store = try await Self.store(for: .reminder)
            let reminder = EKReminder(eventStore: store)
            reminder.title = s("title").isEmpty ? String(localized: "Erinnerung") : s("title")
            if !s("notes").isEmpty { reminder.notes = s("notes") }
            reminder.calendar = try calendar(named: s("list"), for: .reminder, in: store)
            if !s("due").isEmpty {
                guard let due = parse(s("due")) else { throw ToolError(String(localized: "Unbekanntes Datumsformat: \(s("due"))")) }
                reminder.dueDateComponents = due.components
                if !due.dateOnly { reminder.addAlarm(EKAlarm(absoluteDate: due.date)) }
            }
            try store.save(reminder, commit: true)
            let when = s("due").isEmpty ? "" : " für \(describe(parse(s("due"))!))"
            return "Erinnerung „\(reminder.title ?? "")“\(when) in der Liste „\(reminder.calendar.title)“ angelegt (id \(reminder.calendarItemIdentifier))."

        case "list_reminders":
            let store = try await Self.store(for: .reminder)
            let lists = s("list").isEmpty ? nil : [try calendar(named: s("list"), for: .reminder, in: store)]
            let predicate = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: lists)
            let reminders: [EKReminder] = await withCheckedContinuation { continuation in
                store.fetchReminders(matching: predicate) { continuation.resume(returning: $0 ?? []) }
            }
            guard !reminders.isEmpty else { return "Keine offenen Erinnerungen." }
            return reminders.prefix(80).map { reminder in
                var line = "- \(reminder.title ?? "") [Liste: \(reminder.calendar.title)] (id \(reminder.calendarItemIdentifier))"
                if let due = reminder.dueDateComponents?.date ?? reminder.dueDateComponents.flatMap({ Calendar.current.date(from: $0) }) {
                    line += " – fällig \(due.formatted(date: .abbreviated, time: reminder.dueDateComponents?.hour == nil ? .omitted : .shortened))"
                }
                return line
            }.joined(separator: "\n")

        case "complete_reminder":
            let store = try await Self.store(for: .reminder)
            guard let reminder = store.calendarItem(withIdentifier: s("id")) as? EKReminder else {
                throw ToolError(String(localized: "Diese Erinnerung gibt es nicht (mehr)."))
            }
            reminder.isCompleted = true
            try store.save(reminder, commit: true)
            return "„\(reminder.title ?? "")“ ist abgehakt."

        case "create_event":
            let store = try await Self.store(for: .event)
            guard let start = parse(s("start")) else { throw ToolError(String(localized: "Unbekanntes Datumsformat: \(s("start"))")) }
            let event = EKEvent(eventStore: store)
            event.title = s("title").isEmpty ? String(localized: "Termin") : s("title")
            event.calendar = try calendar(named: s("calendar"), for: .event, in: store)
            event.isAllDay = start.dateOnly
            event.startDate = start.date
            if let end = parse(s("end")), end.date > start.date {
                event.endDate = end.date
            } else {
                event.endDate = start.dateOnly ? start.date : start.date.addingTimeInterval(3600)
            }
            if !s("location").isEmpty { event.location = s("location") }
            if !s("notes").isEmpty { event.notes = s("notes") }
            try store.save(event, span: .thisEvent, commit: true)
            return "Termin „\(event.title ?? "")“ am \(describe(start)) im Kalender „\(event.calendar.title)“ angelegt."

        case "list_events":
            let store = try await Self.store(for: .event)
            guard let from = parse(s("from")), let to = parse(s("to")) else {
                throw ToolError(String(localized: "Bitte from und to als Datum angeben."))
            }
            let end = to.dateOnly ? Calendar.current.date(byAdding: .day, value: 1, to: to.date)! : to.date
            let events = store.events(matching: store.predicateForEvents(withStart: from.date, end: end, calendars: nil))
                .sorted { $0.startDate < $1.startDate }
            guard !events.isEmpty else { return "Keine Termine in diesem Zeitraum." }
            return events.prefix(80).map { event in
                let time = event.isAllDay
                    ? event.startDate.formatted(date: .abbreviated, time: .omitted) + " (ganztägig)"
                    : event.startDate.formatted(date: .abbreviated, time: .shortened) + "–" + event.endDate.formatted(date: .omitted, time: .shortened)
                var line = "- \(time): \(event.title ?? "") [\(event.calendar.title)]"
                if let location = event.location, !location.isEmpty { line += " @ \(location)" }
                return line
            }.joined(separator: "\n")

        case "open":
            let target = s("target")
            if let url = URL(string: target), let scheme = url.scheme, !scheme.isEmpty, target.contains(":") {
                guard NSWorkspace.shared.open(url) else { throw ToolError(String(localized: "Konnte \(target) nicht öffnen.")) }
                return "\(target) ist geöffnet."
            }
            let path = (target as NSString).expandingTildeInPath
            if target.hasPrefix("/") || target.hasPrefix("~"), FileManager.default.fileExists(atPath: path) {
                NSWorkspace.shared.open(URL(fileURLWithPath: path))
                return "\(target) ist geöffnet."
            }
            let output = try await shell("/usr/bin/open", ["-a", target])
            if output.failed { throw ToolError(String(localized: "Keine App „\(target)“ gefunden.")) }
            return "\(target) ist geöffnet."

        case "fetch_page":
            guard let url = URL(string: s("url")), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = url.host()?.lowercased(), !Self.isLocal(host) else {
                throw ToolError(String(localized: "Bitte eine öffentliche http(s)-Adresse angeben."))
            }
            var request = URLRequest(url: url)
            request.timeoutInterval = 20
            request.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
                             forHTTPHeaderField: "User-Agent")
            request.setValue("de-DE,de;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")
            let (data, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200..<400).contains(status) else { throw ToolError(String(localized: "Die Seite antwortet mit Fehler \(status).")) }
            let html = String(decoding: data.prefix(3_000_000), as: UTF8.self)
            let text = Self.plainText(fromHTML: html)
            guard !text.isEmpty else { return "Die Seite hat keinen lesbaren Text (vielleicht braucht sie JavaScript). Öffne sie sonst mit open im Browser." }
            return "Text von \(url.absoluteString):\n\n\(text.prefix(30_000))"

        case "list_shortcuts":
            let output = try await shell("/usr/bin/shortcuts", ["list"])
            let names = output.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return names.isEmpty ? "Keine Kurzbefehle gefunden." : names

        case "run_shortcut":
            var arguments = ["run", s("name")]
            let temp = FileManager.default.temporaryDirectory.appendingPathComponent("piko-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: temp) }
            if !s("input").isEmpty {
                let input = temp.appendingPathComponent("input.txt")
                try s("input").write(to: input, atomically: true, encoding: .utf8)
                arguments += ["--input-path", input.path]
            }
            let outputFile = temp.appendingPathComponent("output")
            arguments += ["--output-path", outputFile.path]
            let output = try await shell("/usr/bin/shortcuts", arguments, timeout: 120)
            if output.failed {
                throw ToolError(String(localized: "Kurzbefehl ging nicht: \(output.text.prefix(400))"))
            }
            let result = (try? String(contentsOf: outputFile, encoding: .utf8)) ?? ""
            return result.isEmpty ? "Kurzbefehl „\(s("name"))“ ist gelaufen." : "Ausgabe:\n\(result.prefix(20_000))"

        case "run_applescript":
            let output = try await shell("/usr/bin/osascript", ["-e", s("script")], timeout: 90)
            if output.failed {
                var message = output.text.trimmingCharacters(in: .whitespacesAndNewlines)
                if message.contains("-1743") || message.contains("Not authorized") {
                    message += " – Piko darf diese App noch nicht steuern. Der Nutzer kann es in Systemeinstellungen → Datenschutz & Sicherheit → Automation erlauben."
                }
                throw ToolError("AppleScript-Fehler: \(message.prefix(800))")
            }
            let text = output.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? "Erledigt." : "Ergebnis: \(text.prefix(20_000))"

        default:
            throw ToolError("Unbekanntes Werkzeug \(call.name)")
        }
    }

    // MARK: Web

    private static func isLocal(_ host: String) -> Bool {
        host == "localhost" || host.hasSuffix(".local") || host.hasPrefix("127.") || host.hasPrefix("10.") ||
            host.hasPrefix("192.168.") || host.hasPrefix("169.254.") || host == "::1" || host == "[::1]" ||
            (host.hasPrefix("172.") && (16...31).contains(Int(host.split(separator: ".").dropFirst().first ?? "") ?? 0))
    }

    /// Rough HTML → text: drops scripts and styles, keeps line breaks at block ends, links as "Text (URL)".
    static func plainText(fromHTML html: String) -> String {
        var text = html
        func replace(_ pattern: String, with template: String) {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]) else { return }
            text = regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
        }
        replace("<(script|style|noscript|svg|head|select)[^>]*>.*?</\\1>", with: " ")
        replace("<!--.*?-->", with: " ")
        replace("<a\\s[^>]*href=\"(https?://[^\"]+)\"[^>]*>(.*?)</a>", with: "$2 ($1)")
        replace("<(br|/p|/div|/li|/h[1-6]|/tr|/section|/article)[^>]*>", with: "\n")
        replace("<[^>]+>", with: " ")
        let entities = ["&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'",
                        "&auml;": "ä", "&ouml;": "ö", "&uuml;": "ü", "&Auml;": "Ä", "&Ouml;": "Ö", "&Uuml;": "Ü", "&szlig;": "ß"]
        for (entity, value) in entities { text = text.replacingOccurrences(of: entity, with: value) }
        if let regex = try? NSRegularExpression(pattern: "&#(x?)([0-9a-fA-F]+);") {
            let ns = text as NSString
            var result = ""
            var last = 0
            for match in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
                result += ns.substring(with: NSRange(location: last, length: match.range.location - last))
                let hex = ns.substring(with: match.range(at: 1)) == "x"
                let number = UInt32(ns.substring(with: match.range(at: 2)), radix: hex ? 16 : 10)
                result += number.flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? ""
                last = match.range.location + match.range.length
            }
            result += ns.substring(from: last)
            text = result
        }
        return text.components(separatedBy: "\n")
            .map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    // MARK: Calendar & reminders

    @MainActor private static let eventStore = EKEventStore()

    @MainActor
    private static func store(for type: EKEntityType) async throws -> EKEventStore {
        let status = EKEventStore.authorizationStatus(for: type)
        if status == .fullAccess { return eventStore }
        let what = type == .reminder ? String(localized: "Erinnerungen") : String(localized: "Kalender")
        if status == .notDetermined {
            let granted = (try? await (type == .reminder ? eventStore.requestFullAccessToReminders() : eventStore.requestFullAccessToEvents())) ?? false
            if granted { return eventStore }
        }
        throw ToolError(String(localized: "Piko hat keinen Zugriff auf \(what). Der Nutzer kann ihn in Systemeinstellungen → Datenschutz & Sicherheit → \(what) erlauben."))
    }

    @MainActor
    private static func calendar(named name: String, for type: EKEntityType, in store: EKEventStore) throws -> EKCalendar {
        if !name.isEmpty {
            let calendars = store.calendars(for: type)
            if let match = calendars.first(where: { $0.title.localizedCaseInsensitiveCompare(name) == .orderedSame }) { return match }
            let names = calendars.map(\.title).joined(separator: ", ")
            throw ToolError(String(localized: "„\(name)“ gibt es nicht. Vorhanden: \(names)"))
        }
        let fallback = type == .reminder ? store.defaultCalendarForNewReminders() : store.defaultCalendarForNewEvents
        guard let calendar = fallback ?? store.calendars(for: type).first(where: \.allowsContentModifications) else {
            throw ToolError(String(localized: "Keine beschreibbare Liste gefunden."))
        }
        return calendar
    }

    // MARK: Dates

    struct When {
        let date: Date
        let dateOnly: Bool
        var components: DateComponents {
            Calendar.current.dateComponents(dateOnly ? [.year, .month, .day] : [.year, .month, .day, .hour, .minute], from: date)
        }
    }

    static func parse(_ text: String) -> When? {
        let value = text.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty else { return nil }
        let iso = ISO8601DateFormatter()
        for options: ISO8601DateFormatter.Options in [[.withInternetDateTime], [.withInternetDateTime, .withFractionalSeconds]] {
            iso.formatOptions = options
            if let date = iso.date(from: value) { return When(date: date, dateOnly: false) }
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        for format in ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm", "dd.MM.yyyy HH:mm"] {
            formatter.dateFormat = format
            if let date = formatter.date(from: value) { return When(date: date, dateOnly: false) }
        }
        for format in ["yyyy-MM-dd", "dd.MM.yyyy"] {
            formatter.dateFormat = format
            if let date = formatter.date(from: value) { return When(date: date, dateOnly: true) }
        }
        return nil
    }

    private static func describe(_ when: When) -> String {
        when.date.formatted(date: .complete, time: when.dateOnly ? .omitted : .shortened)
    }

    // MARK: Processes

    private struct Output { let text: String; let failed: Bool }

    private static func shell(_ path: String, _ arguments: [String], timeout: TimeInterval = 30) async throws -> Output {
        try await withCheckedThrowingContinuation { continuation in
            let process = Process()
            process.executableURL = URL(fileURLWithPath: path)
            process.arguments = arguments
            let pipe = Pipe()
            process.standardOutput = pipe
            process.standardError = pipe
            process.terminationHandler = { proc in
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                continuation.resume(returning: Output(text: String(data: data, encoding: .utf8) ?? "", failed: proc.terminationStatus != 0))
            }
            do {
                try process.run()
            } catch {
                continuation.resume(throwing: error)
                return
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) {
                if process.isRunning { process.terminate() }
            }
        }
    }
}
