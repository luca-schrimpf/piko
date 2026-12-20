import Foundation
import Observation
import SwiftData

/// A TikTok project: a sidebar folder with a lead agent ("Regie") and its settings in the folder's shared space,
/// ~/Piko/Ordner (gemeinsam)/<Projekt>/TikTok-Projekt.json. Every agent in the folder reads them as
/// "gemeinsam/TikTok-Projekt.json"; a readable copy sits in "gemeinsam/Wissen/Projekt-Einstellungen.md".
struct TikTokProject: Codable, Equatable {
    enum ScriptMode: String, Codable { case assistant, own }
    enum StyleKind: String, Codable { case preset, custom }
    enum LengthMode: String, Codable { case exact, range }
    enum FirstPartMode: String, Codable { case piko, own }
    enum Format: String, Codable, CaseIterable {
        case portrait = "9:16", landscape = "16:9"

        var label: String {
            switch self {
            case .portrait: String(localized: "9:16 Hochformat")
            case .landscape: String(localized: "16:9 Querformat")
            }
        }
    }

    struct FirstPart: Codable, Equatable {
        var mode: FirstPartMode
        /// What should happen in the first video, when the user sets the start.
        var idea: String
        var savedAt: Date
    }

    var version = 1
    var name: String
    var createdAt = Date.now

    /// Rough subject of the account.
    var topic = ""
    /// `TikTokLanguage.id`, e.g. "de-DE".
    var language = "de-DE"
    /// Piko voice "<model>/<voice>" (see `LocalVoices`); empty = not chosen yet.
    var voice = ""
    var scriptMode: ScriptMode = .assistant
    var styleKind: StyleKind = .preset
    /// `VideoStyle.id` when `styleKind == .preset`.
    var stylePreset = ""
    /// Own style: a name and a few words on it (both optional) and the reference pictures, relative to the project folder.
    var customStyleName = ""
    var customStyleNotes = ""
    var referenceImages: [String] = []
    var lengthMode: LengthMode = .range
    var lengthSeconds = 30
    /// `VideoLength.id` when `lengthMode == .range`, or `VideoLength.customID` for the user's own span below.
    var lengthRange = "short"
    /// Own span ("1 bis 2 Minuten"), in seconds.
    var lengthMinSeconds = 60
    var lengthMaxSeconds = 120
    /// Picture format of the videos; a TikTok project starts upright.
    var format: Format = .portrait
    /// Text model for story ideas and scripts (`ModelCatalog` id, e.g. "abo:claude-opus-5-5"); empty = not chosen yet.
    /// Regie runs on it, and so does every helper it creates for ideas, research and scripts.
    var storyModel = ""
    /// Model of the coding agent that builds the videos in code with the style's skill (a Claude (Abo) id, e.g.
    /// "abo:claude-opus-5-5"); empty or an older Higgsfield id = not chosen yet.
    var videoModel = ""
    /// „Weg vom Durchschnitt“: the author uses the antialgorithm skill (names the obvious idea first, then leaves it
    /// for a reason from the project). Chosen before a part starts.
    var antialgorithm = true

    var setupComplete = false
    /// The step the setup was left on, so it opens there again.
    var setupStep = 0
    var firstPart: FirstPart?
    /// The parts made so far, the newest last (see `TikTokPipeline`).
    var parts: [Part] = []
    /// The project's helpers by role ("story", "voice", "video") → agent id; created on the first part, reused after.
    var helpers: [String: String] = [:]
    /// „Piko macht den Anfang“: the three beginnings the author suggested, until the user picks one.
    var beginnings: [String] = []

    /// One video of the series and how far it got: script → voice → video, with the user's OK after script and voice.
    struct Part: Codable, Equatable, Identifiable {
        enum Stage: String, Codable {
            /// The author writes the script.
            case writing
            /// The script waits for the user's OK.
            case script
            /// The speaker records it.
            case recording
            /// The recording waits for the user's OK.
            case voice
            /// The animator builds the video.
            case building
            case done
        }

        /// Where the part's idea comes from.
        enum Kind: String, Codable {
            /// The user describes what happens (`idea`).
            case own
            /// Piko continues the previous part.
            case sequel
            /// Piko thinks of a new, stand-alone part.
            case fresh
        }

        var number: Int
        /// What should happen, in the user's words (or the chosen beginning); empty when Piko thinks of it.
        var idea: String
        /// nil = `.own` (parts from before there was a choice).
        var kind: Kind?
        var stage: Stage = .writing
        /// What went wrong in the last step; it can be tried again.
        var problem: String?
        /// The user's change request for the step that is running again.
        var feedback: String?

        var id: Int { number }
        var folderName: String { String(format: "Part %02d", number) }
        /// Writing, recording or building.
        var isWork: Bool { stage == .writing || stage == .recording || stage == .building }
    }

    static let fileName = "TikTok-Projekt.json"
    static let summaryName = "Projekt-Einstellungen.md"
    static let referencesFolder = "Stil-Referenzen"

    var languageEntry: TikTokLanguage { TikTokLanguage.find(language) }
    var styleEntry: VideoStyle? { styleKind == .preset ? VideoStyle.find(stylePreset) : nil }

    var lengthText: String {
        switch lengthMode {
        case .exact: return VideoLength.format(seconds: lengthSeconds)
        case .range where lengthRange == VideoLength.customID:
            return "\(VideoLength.format(seconds: lengthMinSeconds)) – \(VideoLength.format(seconds: lengthMaxSeconds))"
        case .range: return VideoLength.find(lengthRange)?.label ?? lengthRange
        }
    }

    /// The longest a video may run: the exact length, or the top of the chosen span.
    var maxSeconds: Int {
        switch lengthMode {
        case .exact: return lengthSeconds
        case .range:
            switch lengthRange {
            case VideoLength.customID: return max(lengthMinSeconds, lengthMaxSeconds)
            case "veryShort": return 15
            case "short": return 30
            case "medium": return 60
            default: return 180
            }
        }
    }

    /// The shortest a video should run.
    var minSeconds: Int {
        switch lengthMode {
        case .exact: return lengthSeconds
        case .range:
            switch lengthRange {
            case VideoLength.customID: return min(lengthMinSeconds, lengthMaxSeconds)
            case "veryShort": return 7
            case "short": return 15
            case "medium": return 30
            default: return 60
            }
        }
    }

    /// About how long one video runs, for the model recommendation.
    var typicalSeconds: Int {
        switch lengthMode {
        case .exact: return lengthSeconds
        case .range:
            switch lengthRange {
            case VideoLength.customID: return (lengthMinSeconds + lengthMaxSeconds) / 2
            case "veryShort": return 11
            case "short": return 22
            case "medium": return 45
            default: return 120
            }
        }
    }

    var styleText: String {
        switch styleKind {
        case .preset: return styleEntry.map { "\($0.name) – \($0.blurb)" } ?? "–"
        case .custom:
            let name = customStyleName.trimmingCharacters(in: .whitespacesAndNewlines)
            return name.isEmpty ? String(localized: "Eigener Stil") : name
        }
    }

    var voiceText: String {
        guard let voice = LocalVoices.voice(self.voice), let model = LocalVoices.model(voice.model) else { return "–" }
        return "\(voice.name) (\(model.name))"
    }

    /// The settings as Markdown, for the agents and for the user's "Dateien & Wissen".
    var summary: String {
        var lines = [
            "# TikTok-Projekt „\(name)“",
            "",
            "- Themengebiet: \(topic.isEmpty ? "–" : topic)",
            "- Sprache: \(languageEntry.flag) \(languageEntry.language) (\(languageEntry.country))",
            "- Stimme: \(voiceText)",
            "- Skripte: \(scriptMode == .assistant ? "schreibt der Piko-Assistent" : "schreibt der Nutzer selbst")",
            "- Video-Stil: \(styleText)",
        ]
        if styleKind == .preset, let style = styleEntry {
            lines.append("  - Vorlage: \(style.source.title), Skill „\(style.skill)“ (\(style.source.url))")
        } else if styleKind == .custom {
            let notes = customStyleNotes.trimmingCharacters(in: .whitespacesAndNewlines)
            if !notes.isEmpty { lines.append("  - Beschreibung: \(notes)") }
            for image in referenceImages { lines.append("  - Referenzbild: gemeinsam/\(image)") }
        }
        lines.append("- Videolänge: \(lengthText)\(lengthMode == .exact ? " (genau)" : " (ungefähr)")")
        lines.append("- Format: \(format.label)")
        lines.append("- Weg vom Durchschnitt (antialgorithm): \(antialgorithm ? "an" : "aus")")
        lines.append("- KI für Story & Skripte: \(TikTokAI.storyText(storyModel))")
        lines.append("- Videos baut ein Coding-Agent: \(TikTokAI.videoText(videoModel))")
        if let first = firstPart {
            lines.append("")
            lines.append("## Erster Part")
            lines.append(first.mode == .piko ? "Piko denkt sich den Anfang aus." : "Vorgabe vom Nutzer: \(first.idea)")
        }
        return lines.joined(separator: "\n") + "\n"
    }
}

extension TikTokProject {
    /// Reads every field when present and keeps the default otherwise, so files from older versions still open.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(name: try c.decode(String.self, forKey: .name))
        func read<T: Decodable>(_ key: CodingKeys, _ value: inout T) {
            if let decoded = try? c.decodeIfPresent(T.self, forKey: key) { value = decoded }
        }
        read(.version, &version)
        read(.createdAt, &createdAt)
        read(.topic, &topic)
        read(.language, &language)
        read(.voice, &voice)
        read(.scriptMode, &scriptMode)
        read(.styleKind, &styleKind)
        read(.stylePreset, &stylePreset)
        read(.customStyleName, &customStyleName)
        read(.customStyleNotes, &customStyleNotes)
        read(.referenceImages, &referenceImages)
        read(.lengthMode, &lengthMode)
        read(.lengthSeconds, &lengthSeconds)
        read(.lengthRange, &lengthRange)
        read(.lengthMinSeconds, &lengthMinSeconds)
        read(.lengthMaxSeconds, &lengthMaxSeconds)
        read(.format, &format)
        read(.storyModel, &storyModel)
        read(.videoModel, &videoModel)
        read(.antialgorithm, &antialgorithm)
        read(.setupComplete, &setupComplete)
        read(.setupStep, &setupStep)
        firstPart = try? c.decodeIfPresent(FirstPart.self, forKey: .firstPart)
        read(.parts, &parts)
        read(.helpers, &helpers)
        read(.beginnings, &beginnings)
    }
}

// MARK: - Languages

/// A language for the videos, shown as the country with its flag.
struct TikTokLanguage: Identifiable, Hashable {
    /// BCP 47, e.g. "de-AT".
    let id: String
    let country: String
    let language: String

    /// The voice models' language code ("de").
    var code: String { String(id.prefix { $0 != "-" }) }
    var region: String { String(id.split(separator: "-").last ?? "") }

    /// The regional indicator pair for the country code.
    var flag: String {
        region.uppercased().unicodeScalars.compactMap { UnicodeScalar(127_397 + $0.value) }
            .map(String.init).joined()
    }

    static func find(_ id: String) -> TikTokLanguage { all.first { $0.id == id } ?? all[0] }

    static let all: [TikTokLanguage] = [
        .init(id: "de-DE", country: "Deutschland", language: "Deutsch"),
        .init(id: "de-AT", country: "Österreich", language: "Deutsch"),
        .init(id: "de-CH", country: "Schweiz", language: "Deutsch"),
        .init(id: "en-US", country: "USA", language: "Englisch"),
        .init(id: "en-GB", country: "Vereinigtes Königreich", language: "Englisch"),
        .init(id: "en-CA", country: "Kanada", language: "Englisch"),
        .init(id: "en-AU", country: "Australien", language: "Englisch"),
        .init(id: "en-IE", country: "Irland", language: "Englisch"),
        .init(id: "en-IN", country: "Indien", language: "Englisch"),
        .init(id: "fr-FR", country: "Frankreich", language: "Französisch"),
        .init(id: "fr-BE", country: "Belgien", language: "Französisch"),
        .init(id: "fr-CA", country: "Kanada", language: "Französisch"),
        .init(id: "es-ES", country: "Spanien", language: "Spanisch"),
        .init(id: "es-MX", country: "Mexiko", language: "Spanisch"),
        .init(id: "es-AR", country: "Argentinien", language: "Spanisch"),
        .init(id: "es-CO", country: "Kolumbien", language: "Spanisch"),
        .init(id: "it-IT", country: "Italien", language: "Italienisch"),
        .init(id: "pt-BR", country: "Brasilien", language: "Portugiesisch"),
        .init(id: "pt-PT", country: "Portugal", language: "Portugiesisch"),
        .init(id: "nl-NL", country: "Niederlande", language: "Niederländisch"),
        .init(id: "nl-BE", country: "Belgien", language: "Niederländisch"),
        .init(id: "pl-PL", country: "Polen", language: "Polnisch"),
        .init(id: "cs-CZ", country: "Tschechien", language: "Tschechisch"),
        .init(id: "sk-SK", country: "Slowakei", language: "Slowakisch"),
        .init(id: "hu-HU", country: "Ungarn", language: "Ungarisch"),
        .init(id: "ro-RO", country: "Rumänien", language: "Rumänisch"),
        .init(id: "bg-BG", country: "Bulgarien", language: "Bulgarisch"),
        .init(id: "hr-HR", country: "Kroatien", language: "Kroatisch"),
        .init(id: "sl-SI", country: "Slowenien", language: "Slowenisch"),
        .init(id: "el-GR", country: "Griechenland", language: "Griechisch"),
        .init(id: "tr-TR", country: "Türkei", language: "Türkisch"),
        .init(id: "ru-RU", country: "Russland", language: "Russisch"),
        .init(id: "uk-UA", country: "Ukraine", language: "Ukrainisch"),
        .init(id: "sv-SE", country: "Schweden", language: "Schwedisch"),
        .init(id: "da-DK", country: "Dänemark", language: "Dänisch"),
        .init(id: "nb-NO", country: "Norwegen", language: "Norwegisch"),
        .init(id: "fi-FI", country: "Finnland", language: "Finnisch"),
        .init(id: "et-EE", country: "Estland", language: "Estnisch"),
        .init(id: "lv-LV", country: "Lettland", language: "Lettisch"),
        .init(id: "lt-LT", country: "Litauen", language: "Litauisch"),
        .init(id: "ar-SA", country: "Saudi-Arabien", language: "Arabisch"),
        .init(id: "ar-EG", country: "Ägypten", language: "Arabisch"),
        .init(id: "ar-AE", country: "Vereinigte Arabische Emirate", language: "Arabisch"),
        .init(id: "he-IL", country: "Israel", language: "Hebräisch"),
        .init(id: "hi-IN", country: "Indien", language: "Hindi"),
        .init(id: "id-ID", country: "Indonesien", language: "Indonesisch"),
        .init(id: "vi-VN", country: "Vietnam", language: "Vietnamesisch"),
        .init(id: "th-TH", country: "Thailand", language: "Thai"),
        .init(id: "ja-JP", country: "Japan", language: "Japanisch"),
        .init(id: "ko-KR", country: "Südkorea", language: "Koreanisch"),
        .init(id: "zh-CN", country: "China", language: "Chinesisch"),
        .init(id: "zh-TW", country: "Taiwan", language: "Chinesisch"),
    ]
}

// MARK: - Video styles

/// A ready-made look from one of the two animation skill collections, with its preview from the collection's README.
struct VideoStyle: Identifiable, Hashable {
    enum Source: String, CaseIterable {
        // The portrait ones first: they look like TikTok already.
        case animation, shorts, stickman

        var title: String {
            switch self {
            case .stickman: "Stickman Video Director"
            case .animation: "Claude Animation Skills"
            case .shorts: "Claude Shorts Skills"
            }
        }

        var url: String {
            switch self {
            case .stickman: "https://github.com/doorlessai/stickman-video-director"
            case .animation: "https://github.com/artemnovitckii/claude-animation-skills"
            case .shorts: "https://github.com/fahniazz/claude-shorts-skills"
            }
        }
    }

    let id: String
    let source: Source
    /// The skill or style in the collection (e.g. "A6" or "/vox").
    let skill: String
    let name: String
    let blurb: String
    /// The preview GIF in the app bundle (Resources/VideoStyles).
    let preview: String
    /// Width : height of the preview; the stickman ones are landscape, the animation skills portrait.
    var aspect: CGFloat { source == .stickman ? 16 / 9 : 9 / 16 }

    var previewURL: URL? { Bundle.main.url(forResource: preview, withExtension: "gif") }

    static func find(_ id: String) -> VideoStyle? { all.first { $0.id == id } }

    private static func stick(_ code: String, _ name: String, _ blurb: String) -> VideoStyle {
        VideoStyle(id: "stickman-" + code.lowercased(), source: .stickman, skill: code, name: name, blurb: blurb,
                   preview: "stick-" + code.lowercased())
    }

    private static func shorts(_ id: String, skill: String, _ name: String, _ blurb: String) -> VideoStyle {
        VideoStyle(id: "shorts-" + id, source: .shorts, skill: skill, name: name, blurb: blurb, preview: "shorts-" + id)
    }

    private static func anim(_ skill: String, _ name: String, _ blurb: String) -> VideoStyle {
        VideoStyle(id: "animation-" + skill, source: .animation, skill: "/" + skill, name: name, blurb: blurb,
                   preview: "anim-" + skill)
    }

    static let all: [VideoStyle] = [
        anim("stick-figure", "Strichmännchen", "Erklärvideo mit Musik und Geräuschen"),
        anim("kurzgesagt", "Flat-Vektor", "Leuchtende Planeten, kleine Beschriftungen"),
        anim("vox", "Papier-Collage", "Erklärer mit Karte, roter Schnur, Textmarker"),
        anim("zach-3d-films", "3D-Cartoon", "„Was wäre wenn“, im Takt deiner Stimme"),
        anim("roblox", "Klötzchenwelt", "Spielwelt-Geschichte mit Ein-Wort-Untertiteln"),
        anim("sims", "Lebenssimulation", "Aufgeschnittenes Haus, Bedürfnis-Balken"),
        anim("ps2", "Konsolenspiel 2000er", "Spielszene mit Radar und Fahndungssternen"),
        anim("low-poly", "Low-Poly", "Frühe 3D-Grafik mit groben Pixeln"),
        anim("minecraft", "Voxel-Bau", "Baut sich Block für Block selbst auf"),
        anim("anthropic", "Ruhiger Film", "Ein fester Horizont, ganze Welten drumherum"),
        anim("dan-koe", "Linienkunst", "Schwarz-Weiß, ein Punkt wird zum Baum"),
        anim("map-route", "Kartenroute", "3D-Stadtkarte, die Route zeichnet sich"),
        anim("breakdown", "Explosionszeichnung", "Ein Gerät zerlegt, jedes Teil beschriftet"),
        anim("graph", "Kurve und Zahl", "Eine Linie und eine große Zahl, die hochzählt"),
        anim("minimalistic-graphics", "Minimal-Grafik", "Feine Linien und ein weißer Punkt"),
        shorts("painted", skill: "cartoon-3d-short (Look „painted“)", "Gemalter 3D-Cartoon",
               "Flache Figuren in gemalter 3D-Welt, Tusche-Linien"),
        shorts("bright", skill: "cartoon-3d-short (Look „PBR“)", "Leuchtender 3D-Cartoon",
               "Kräftige Farben, echtes Licht, Figuren als Karten"),
        shorts("inventor", skill: "cartoon-3d-short (Formel „how you invented X“)", "Erfinder-Story",
               "„Wie du X erfunden hast“, Stufe für Stufe"),
        shorts("minecraft", skill: "minecraft-story", "Klötzchen-Stadt",
               "„In dieser Stadt …“-Geschichten, braucht Minecraft Java"),
        stick("A1", "Klassisch Schwarz-Weiß", "Strichmännchen für dynamische Erklärer"),
        stick("A2", "Modern Pop", "Figur mit roter Mütze, Tech-Licht"),
        stick("A3", "Steinzeit-Höhle", "Kurze Höhlengeschichten mit Pointe"),
        stick("A4", "Gemütlich erzählt", "Bunte Alltagsszenen zum Wiedererkennen"),
        stick("A5", "Historischer Cartoon", "Geschichten aus vergangenen Zeiten"),
        stick("A6", "Amber Noir", "Warmes Stadtlicht, tiefe Schatten"),
        stick("A7", "Rubber Hose", "Gummiarme im Stil alter Zeichentrickfilme"),
        stick("A8", "Anime-Aquarell", "Weiche, gemalte Landschaften"),
        stick("A9", "Voxel-Sandbox", "Kleine Klötzchen-Welten"),
        stick("A10", "Papier-Stop-Motion", "Ausgeschnittene Papierfiguren"),
        stick("B1", "Minimale Strichzeichnung", "Ausdrucksstarke Figuren, wenig Text"),
        stick("B2", "Bunt handgezeichnet", "Ruhige, illustrierte Szenen"),
        stick("B3", "Retro-TV", "Rundliche weiße Figuren, alter Fernseher"),
        stick("B4", "Survival-Thriller", "Spannung, Horror-Einstieg"),
        stick("B5", "Avatar-Erklärer", "Eigene Moderator-Figur mit Strichmännchen"),
        stick("B6", "Meme-Story", "Schnelle Meme-Animation"),
        stick("B7", "Pixel-Theater", "Pixel-Bühne mit Figuren"),
        stick("B8", "Griechische Mythologie", "Sagen als Animation"),
        stick("B9", "Whiteboard", "Gezeichnet auf weißer Tafel"),
        stick("B10", "Alltagsmomente", "Warme Szenen aus dem Leben"),
    ]
}

// MARK: - Video length

struct VideoLength: Identifiable, Hashable {
    let id: String
    let label: String
    let detail: String

    static func find(_ id: String) -> VideoLength? { ranges.first { $0.id == id } }

    /// `lengthRange` for the user's own span.
    static let customID = "custom"

    static let ranges: [VideoLength] = [
        .init(id: "veryShort", label: String(localized: "Sehr kurz · 7–15 s"), detail: String(localized: "Ein Gedanke, eine Pointe")),
        .init(id: "short", label: String(localized: "Kurz · 15–30 s"), detail: String(localized: "Der TikTok-Klassiker")),
        .init(id: "medium", label: String(localized: "Mittel · 30–60 s"), detail: String(localized: "Platz für eine kleine Geschichte")),
        .init(id: "long", label: String(localized: "Lang · 1–3 Min"), detail: String(localized: "Erklärvideos und Storytime")),
    ]

    static func format(seconds: Int) -> String {
        seconds < 60 ? "\(seconds) s" : seconds % 60 == 0 ? "\(seconds / 60) Min" : "\(seconds / 60):\(String(format: "%02d", seconds % 60)) Min"
    }
}

// MARK: - Store

/// Reads and writes the projects' JSON files; the views watch it.
@MainActor
@Observable
final class TikTokProjects {
    static let shared = TikTokProjects()

    /// Folder id → project, as last read or saved. Filled while views draw, so it isn't observed itself;
    /// `revision` is, and changes on every save.
    @ObservationIgnored private var cache: [UUID: TikTokProject] = [:]
    private var revision = 0

    static let leadName = "Regie"

    /// What the right side shows for a lead: the project's home (the parts and videos) or the chat. Unset = home.
    enum PaneMode { case home, chat }
    private var modes: [UUID: PaneMode] = [:]
    /// The part a lead's home shows: a part number, or `galleryPart` for the grid of all videos. Unset = the part
    /// that is being made, else the grid.
    private var openParts: [UUID: Int] = [:]
    static let galleryPart = 0
    /// Leads whose settings are open again (the setup steps, filled in).
    private(set) var editing: Set<UUID> = []

    func mode(for lead: Agent, project: TikTokProject) -> PaneMode {
        modes[lead.id] ?? .home
    }

    func openedPart(for lead: Agent) -> Int? { openParts[lead.id] }
    /// Shows one part on the lead's home; `galleryPart` for the grid, nil for the default.
    func openPart(_ number: Int?, for lead: Agent) {
        modes[lead.id] = .home
        openParts[lead.id] = number
    }

    func show(_ mode: PaneMode, for lead: Agent) { modes[lead.id] = mode }
    func openSettings(for lead: Agent) { editing.insert(lead.id) }
    func closeSettings(for lead: Agent) { editing.remove(lead.id) }

    func project(for folder: AgentFolder) -> TikTokProject {
        _ = revision
        if let cached = cache[folder.id] { return cached }
        let url = folder.shared.root.appendingPathComponent(TikTokProject.fileName)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let project = (try? Data(contentsOf: url)).flatMap { try? decoder.decode(TikTokProject.self, from: $0) }
            ?? TikTokProject(name: folder.name)
        cache[folder.id] = project
        return project
    }

    /// Writes the JSON (and, once set up, the Markdown summary) into the project folder.
    func save(_ project: TikTokProject, for folder: AgentFolder) {
        cache[folder.id] = project
        revision += 1
        let space = folder.shared
        do {
            try space.prepare()
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            encoder.dateEncodingStrategy = .iso8601
            try encoder.encode(project).write(to: space.root.appendingPathComponent(TikTokProject.fileName), options: .atomic)
            if project.setupComplete {
                try project.summary.write(to: space.knowledge.appendingPathComponent(TikTokProject.summaryName),
                                          atomically: true, encoding: .utf8)
            }
        } catch {
            NSLog("TikTok-Projekt nicht gespeichert: \(error.localizedDescription)")
        }
    }

    /// Copies a reference picture into the project's "Stil-Referenzen" folder; returns its path relative to the project.
    func addReference(_ source: URL, for folder: AgentFolder) throws -> String {
        let space = folder.shared
        let dir = space.root.appendingPathComponent(TikTokProject.referencesFolder, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        let base = source.deletingPathExtension().lastPathComponent
        let ext = source.pathExtension.isEmpty ? "png" : source.pathExtension
        var target = dir.appendingPathComponent("\(base).\(ext)")
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = dir.appendingPathComponent("\(base) \(n).\(ext)"); n += 1
        }
        try FileManager.default.copyItem(at: source, to: target)
        return TikTokProject.referencesFolder + "/" + target.lastPathComponent
    }

    func removeReference(_ relative: String, for folder: AgentFolder) {
        try? FileManager.default.removeItem(at: folder.shared.root.appendingPathComponent(relative))
    }

    func url(of relative: String, in folder: AgentFolder) -> URL {
        folder.shared.root.appendingPathComponent(relative)
    }

    /// New project: a folder of kind "tiktok", the lead agent in it and the first JSON. Returns the agent.
    @discardableResult
    func create(named name: String, in context: ModelContext) -> Agent {
        let folders = (try? context.fetch(FetchDescriptor<AgentFolder>())) ?? []
        let agents = (try? context.fetch(FetchDescriptor<Agent>())) ?? []
        let folder = AgentFolder(name: name, sortIndex: (folders.map(\.sortIndex).max() ?? 0) + 1)
        folder.kindRaw = "tiktok"
        context.insert(folder)

        // Leading and writing is Opus' work; through the subscription when it's there.
        let preferred = ModelCatalog.subscriptionPrefix + "claude-opus-5-5"
        let modelID = ModelCatalog.model(for: preferred) != nil ? preferred : "claude-opus-5-5"
        let used = Set(agents.map(\.colorHex))
        let agent = Agent(
            name: Self.leadName,
            role: String(localized: "Leitet das TikTok-Projekt"),
            systemPrompt: Self.prompt(for: TikTokProject(name: name)),
            colorHex: Theme.agentPalette.first { !used.contains($0) } ?? Theme.agentPalette.randomElement()!,
            modelID: modelID,
            effort: .medium,
            sortIndex: (agents.map(\.sortIndex).max() ?? 0) + 1
        )
        context.insert(agent)
        agent.face = OrbFace.allCases.randomElement()!
        agent.tiktokLead = true
        agent.canCreateAgents = true
        agent.webSearch = ModelCatalog.provider(for: modelID) == .claudeCode
        agent.folder = folder
        try? context.save()
        save(TikTokProject(name: name), for: folder)
        return agent
    }

    /// Finishes (or re-saves) the setup: JSON, summary, the lead's briefing and its voice for the studio.
    func complete(_ project: TikTokProject, folder: AgentFolder, lead: Agent) {
        var project = project
        project.setupComplete = true
        project.name = folder.name
        save(project, for: folder)
        lead.systemPrompt = Self.prompt(for: project)
        // Regie itself writes the stories: it runs on the chosen text model.
        if ModelCatalog.model(for: project.storyModel) != nil, lead.modelID != project.storyModel {
            lead.modelID = project.storyModel
            lead.webSearch = ModelCatalog.provider(for: project.storyModel) == .claudeCode
        }
        if !project.voice.isEmpty {
            LocalVoiceStore.setChoice(project.voice, for: lead.id)
            LocalVoiceStore.setLanguage(project.languageEntry.code, for: lead.id)
        }
    }

    /// The lead's briefing, with the settings written in so it knows them without reading the file first.
    static func prompt(for project: TikTokProject) -> String {
        var text = """
        Du bist die Regie des TikTok-Projekts „\(project.name)“. Du planst mit dem Nutzer Serien aus kurzen Videos im Format \(project.format.label): \
        Ideen, Hooks für die ersten zwei Sekunden, Skripte und den Ablauf jedes Parts. Andere Agenten in diesem Ordner briefst du und \
        holst sie dazu, wenn es hilft. Die Einstellungen des Projekts liegen in gemeinsam/\(TikTokProject.fileName) und lesbar in \
        gemeinsam/Wissen/\(TikTokProject.summaryName); halte dich daran. Der Nutzer kann sie jederzeit ändern. \
        Jeden Part machen deine Helfer: Autor schreibt das Skript, Sprecher nimmt die Stimme auf, Animator baut das Video im Code. \
        Ihre Dateien liegen unter gemeinsam/Parts/Part 01/ usw. (Skript.md, Stimme/, Video/).
        """
        if project.setupComplete {
            text += "\n\n" + project.summary
            text += "\n" + TikTokAI.helperRules(for: project)
        }
        return text
    }
}

extension AgentFolder {
    var isTikTokProject: Bool { kindRaw == "tiktok" }
}
