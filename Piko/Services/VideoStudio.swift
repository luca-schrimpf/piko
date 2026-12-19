import AVFoundation
import Foundation

/// The video studio above the chat of an agent connected to Higgsfield: pick a mode, drop a reference video and
/// people, choose a model, press "Generieren". Piko turns that into one message for the agent, which uploads,
/// generates, waits and shows the result; `VideoJob` follows its steps for the progress bar.
enum VideoStudio {
    enum Mode: String, CaseIterable, Identifiable {
        case create, reference, extend

        var id: String { rawValue }
        var label: String {
            switch self {
            case .create: String(localized: "Neues Video")
            case .reference: String(localized: "Mit Referenzvideo")
            case .extend: String(localized: "Verlängern")
            }
        }
        var icon: String {
            switch self {
            case .create: "wand.and.stars"
            case .reference: "film.stack"
            case .extend: "arrow.right.to.line"
            }
        }
    }

    /// One Higgsfield model in the picker. Prices as Higgsfield estimated them on 2026-12-17 (720p);
    /// the agent checks the real price before it generates.
    struct Model: Identifiable, Hashable {
        let id: String
        let name: String
        let icon: String
        let blurb: String
        /// Credits per second of video, nil when it depends on the material (the agent estimates it).
        let creditsPerSecond: Double?
        /// Higgsfield sometimes grants free runs for it.
        var freeRuns = false
        /// The pictures are people to put into the video (otherwise they are optional reference pictures).
        /// These models keep the reference video's length: a shorter length means Piko trims the video first.
        var usesPeople = false
        /// Lengths offered in the studio (for "Verlängern": seconds added).
        var durations: [Int] = [5, 10]
        /// Typical time Higgsfield needs, for the progress bar.
        var typicalSeconds: Double = 180
        var resolution = "720p"

        func credits(seconds: Double) -> Double? { creditsPerSecond.map { ($0 * seconds * 4).rounded(.up) / 4 } }
    }

    static let createModels: [Model] = [
        Model(id: "seedance_2_0_mini", name: "Seedance 2.0 Mini", icon: "hare", blurb: "Günstig und schnell",
              creditsPerSecond: 1, typicalSeconds: 100),
        Model(id: "muse_video_2_0", name: "Muse Video 2.0", icon: "music.note", blurb: "Mit Ton, Referenzbilder, bis 30 s",
              creditsPerSecond: 1, freeRuns: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 150),
        Model(id: "happy_wan", name: "Happy Wan", icon: "timer", blurb: "Lange Clips bis 45 s, mit Ton",
              creditsPerSecond: 2, durations: [5, 10, 15, 20, 25, 30, 45], typicalSeconds: 300),
        Model(id: "wan3_0", name: "Wan 3.0", icon: "wind", blurb: "Mit Ton, gutes Preis-Leistungs-Verhältnis",
              creditsPerSecond: 1.5, typicalSeconds: 180),
        Model(id: "kling4_0", name: "Kling 4.0", icon: "camera.aperture", blurb: "Stark bei Bewegung, bis 30 s",
              creditsPerSecond: 2.5, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 240),
        Model(id: "veo3_1", name: "Google Veo 3.1", icon: "sparkles", blurb: "Sehr realistisch",
              creditsPerSecond: 4, durations: [4, 6, 8], typicalSeconds: 200),
        Model(id: "seedance_2_5", name: "Seedance 2.5", icon: "star", blurb: "Beste Qualität, Standard bei Higgsfield",
              creditsPerSecond: 7, durations: [5, 10, 15], typicalSeconds: 420),
    ]

    static let referenceModels: [Model] = [
        Model(id: "cameo", name: "Higgsfield Isekai", icon: "person.2", blurb: "Personen im Video durch deine Fotos ersetzen",
              creditsPerSecond: nil, freeRuns: true, usesPeople: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 300),
        Model(id: "hf_mult_motion_control", name: "Genjutsu Motion Control", icon: "figure.walk.motion",
              blurb: "Bewegung aus dem Video auf deine Personen übertragen", creditsPerSecond: nil, usesPeople: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 300),
        Model(id: "hf_mult_replace_object", name: "Genjutsu Replace", icon: "arrow.triangle.swap",
              blurb: "Person oder Objekt im Video austauschen", creditsPerSecond: nil, usesPeople: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 300),
        Model(id: "muse_video_2_0", name: "Muse Video 2.0", icon: "music.note", blurb: "Video per Text umbauen",
              creditsPerSecond: 1, freeRuns: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 150),
        Model(id: "seedance_2_5", name: "Seedance 2.5", icon: "star", blurb: "Neues Video im Stil der Vorlage",
              creditsPerSecond: 7, durations: [5, 10, 15], typicalSeconds: 420),
    ]

    /// Models that continue a finished video at its end.
    static let extendModels: [Model] = [
        Model(id: "muse_video_2_0", name: "Muse Video 2.0", icon: "music.note", blurb: "Günstig verlängern, mit Ton",
              creditsPerSecond: 1, freeRuns: true, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 150),
        Model(id: "happy_wan", name: "Happy Wan", icon: "timer", blurb: "Verlängern, auch längere Stücke",
              creditsPerSecond: 2, durations: [5, 10, 15, 20, 25, 30], typicalSeconds: 300),
        Model(id: "seedance_2_5", name: "Seedance 2.5", icon: "star", blurb: "Beste Qualität",
              creditsPerSecond: 7, durations: [5, 10, 15], typicalSeconds: 420),
    ]

    static func models(for mode: Mode) -> [Model] {
        switch mode {
        case .create: createModels
        case .reference: referenceModels
        case .extend: extendModels
        }
    }

    static var allModels: [Model] { createModels + referenceModels + extendModels }

    static let formats = ["9:16", "16:9", "1:1"]

    /// What the user put together; becomes one chat message.
    struct Order: Codable {
        var mode: String
        var modelID: String
        var modelName: String
        var video: String?
        var people: [Person]
        var seconds: Int?
        var format: String?
        var credits: Double?
        var note: String

        struct Person: Codable {
            var path: String
            var label: String
        }
    }

    /// The message text for the agent: everything it needs to go ahead without asking again.
    static func prompt(for order: Order, model: Model) -> String {
        var lines = ["🎬 Video-Studio-Auftrag"]
        let mode = Mode(rawValue: order.mode) ?? .create
        switch mode {
        case .create: lines.append("Modus: Neues Video")
        case .reference: lines.append("Modus: " + (model.usesPeople ? "Personen im Referenzvideo ersetzen" : "Mit Referenzvideo"))
        case .extend: lines.append("Modus: Vorhandenes Video am Ende verlängern (Extend) – das Ergebnis soll das ganze, längere Video sein")
        }
        lines.append("Modell: \(model.name) (\(model.id))")
        // The names match the "@…" mentions the user can write in the wishes.
        if let video = order.video { lines.append("@Video (" + (mode == .extend ? "Video zum Verlängern" : "Referenzvideo") + "): 📎 \(video)") }
        for (index, person) in order.people.enumerated() {
            let title = model.usesPeople ? "@Person \(index + 1)"
                : mode == .extend ? "@Bild \(index + 1) (Referenzbild für die Fortsetzung)" : "@Bild \(index + 1) (Referenzbild)"
            lines.append("\(title): 📎 \(person.path)" + (person.label.isEmpty ? "" : " – \(person.label)"))
        }
        if order.note.contains("@"), order.video != nil || !order.people.isEmpty {
            lines.append("„@Video“, „@Person 1“, „@Bild 1“ usw. in den Wünschen meinen genau diese Dateien. Gib das so an das Modell weiter, wie es Referenzen benennt.")
        }
        if let seconds = order.seconds {
            switch mode {
            case .extend: lines.append("Um \(seconds) s verlängern")
            case .reference where model.usesPeople: lines.append("Länge: \(seconds) s (das Referenzvideo ist schon auf diese Länge gekürzt)")
            default: lines.append("Länge des Ergebnisses: \(seconds) s")
            }
        } else if mode == .reference {
            lines.append("Länge: wie das Referenzvideo")
        }
        if let format = order.format { lines.append("Format: \(format)") }
        if !order.note.isEmpty { lines.append("Wünsche: \(order.note)") }
        let price = order.credits.map { "etwa \($0.formatted()) Credits" } ?? "den Preis, den estimate_video_cost nennt"
        lines.append("""

        Der Nutzer hat Modell und Preis im Studio gewählt und auf „Generieren“ gedrückt – frag nicht noch einmal nach. \
        Lade die Dateien hoch, schätze kurz die Kosten und generiere. Halte nur an und frag, wenn es deutlich mehr kostet als \(price), \
        wenn die Credits nicht reichen oder das Modell die Dateien nicht annimmt. \
        Warte mit jobs_wait auf das Ergebnis, lade es mit download_file herunter und zeig es mit show_images. \
        Antworte danach kurz: was entstanden ist, was es gekostet hat (oder ob es ein Gratis-Lauf war).
        """)
        return lines.joined(separator: "\n")
    }

    /// Message `detail` of a studio order, for the card in the chat.
    static let detailPrefix = "videostudio:"

    static func detail(for order: Order) -> String {
        detailPrefix + ((try? JSONEncoder().encode(order)).map { String(decoding: $0, as: UTF8.self) } ?? "{}")
    }

    static func order(fromDetail detail: String) -> Order? {
        guard detail.hasPrefix(detailPrefix) else { return nil }
        return try? JSONDecoder().decode(Order.self, from: Data(detail.dropFirst(detailPrefix.count).utf8))
    }

    /// Copies a picked or dropped file into "Wissen/Video-Studio/" and returns it.
    static func store(_ url: URL, for agent: Agent) throws -> URL {
        let workspace = agent.workspace
        try workspace.prepare()
        let folder = workspace.knowledge.appendingPathComponent("Video-Studio", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let base = url.deletingPathExtension().lastPathComponent, ext = url.pathExtension
        var target = folder.appendingPathComponent(url.lastPathComponent)
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        try FileManager.default.copyItem(at: url, to: target)
        return target
    }

    /// The first `seconds` of a video as a new file next to it ("… (erste 10 s).mp4"), for models that keep the video's length.
    static func trim(_ url: URL, to seconds: Int) async throws -> URL {
        let asset = AVURLAsset(url: url)
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else {
            throw ToolError(String(localized: "Das Video lässt sich nicht kürzen."))
        }
        let base = url.deletingPathExtension().lastPathComponent
        var target = url.deletingLastPathComponent().appendingPathComponent("\(base) (erste \(seconds) s).mp4")
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = url.deletingLastPathComponent().appendingPathComponent("\(base) (erste \(seconds) s) \(n).mp4")
            n += 1
        }
        export.timeRange = CMTimeRange(start: .zero, duration: CMTime(seconds: Double(seconds), preferredTimescale: 600))
        try await export.export(to: target, as: .mp4)
        return target
    }

    /// Length of a video file in seconds (for the price of per-second models).
    static func duration(of url: URL) async -> Double? {
        guard let time = try? await AVURLAsset(url: url).load(.duration), time.isNumeric else { return nil }
        let seconds = time.seconds
        return seconds > 0 ? seconds : nil
    }
}

/// A studio generation in progress: which step the agent is at, driven by the tools it calls.
struct VideoJob: Equatable {
    enum Stage: Int, Comparable {
        case preparing, uploading, generating, downloading, done

        static func < (a: Stage, b: Stage) -> Bool { a.rawValue < b.rawValue }

        var label: String {
            switch self {
            case .preparing: String(localized: "Bereitet vor")
            case .uploading: String(localized: "Lädt deine Dateien hoch")
            case .generating: String(localized: "Higgsfield generiert")
            case .downloading: String(localized: "Lädt das Video herunter")
            case .done: String(localized: "Fertig")
            }
        }
    }

    let modelName: String
    let typicalSeconds: Double
    let started: Date
    var stage: Stage = .preparing
    /// When the generation was handed to Higgsfield.
    var generationStarted: Date?

    /// The stage a tool call means (Piko's own tools and mcp__<connection>__<tool>), nil when it says nothing.
    static func stage(forTool fullName: String) -> Stage? {
        let name = fullName.split(separator: "__").last.map(String.init) ?? fullName
        switch name {
        case MediaTools.uploadName, "media_upload", "media_confirm", "media_import_url": return .uploading
        case _ where name.hasPrefix("generate_"), "execute_preset", "jobs_wait", "job_display": return .generating
        case _ where name.hasPrefix("editing_room_"), "export_editing_room", "inspect_editing_room": return .generating
        case MediaTools.downloadName: return .downloading
        case GalleryTools.name: return .done
        default: return nil
        }
    }

    /// 0…1 for the bar. Steps set the floor; while Higgsfield works it creeps up with the time the model usually takes
    /// and never quite reaches the end on its own.
    func progress(at now: Date) -> Double {
        switch stage {
        case .preparing: return 0.04
        case .uploading: return 0.12
        case .generating:
            let elapsed = now.timeIntervalSince(generationStarted ?? now)
            return 0.2 + 0.7 * (1 - exp(-elapsed / max(30, typicalSeconds * 0.8)))
        case .downloading: return 0.94
        case .done: return 1
        }
    }
}
