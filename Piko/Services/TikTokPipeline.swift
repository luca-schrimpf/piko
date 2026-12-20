import AVFoundation
import Foundation
import Observation
import SwiftData

/// Makes one part of a TikTok project: Regie hands the work to three helpers in the project folder and stops for
/// the user's OK in between.
/// 1. „Autor“ (story model) writes the script: scenes with what's on screen and the narration, with stage directions
///    for Piko's voices that fit the topic.
/// 2. „Sprecher“ records the narration with the project's voice, one file per scene.
/// 3. „Animator“, a coding agent on the video model, builds the video in code with the style's skill, each scene as
///    long as its recording, subtitles word for word as spoken.
/// Everything lands in the project folder under Parts/Part NN/.
@MainActor
@Observable
final class TikTokPipeline {
    static let shared = TikTokPipeline()

    /// Running steps by folder id.
    private var tasks: [UUID: Task<Void, Never>] = [:]
    /// When the running step started, for the timer.
    private(set) var startedAt: [UUID: Date] = [:]

    func isRunning(_ folder: AgentFolder) -> Bool { tasks[folder.id] != nil }
    /// What went wrong while the author thought of beginnings.
    private(set) var beginningsProblem: [UUID: String] = [:]

    // MARK: Beginnings

    /// „Piko macht den Anfang“: the author suggests three beginnings for part 1; the user picks one.
    func suggestBeginnings(lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        guard tasks[folder.id] == nil else { return }
        beginningsProblem[folder.id] = nil
        startedAt[folder.id] = .now
        tasks[folder.id] = Task { [weak self] in
            guard let self else { return }
            defer {
                self.tasks[folder.id] = nil
                self.startedAt[folder.id] = nil
            }
            do {
                var project = self.store.project(for: folder)
                let author = self.helper(.story, project: &project, lead: lead, folder: folder, context: context)
                project.beginnings = []
                self.store.save(project, for: folder)
                var task = Self.beginningsTask(project: project)
                if project.antialgorithm {
                    runtime.step[author.id] = String(localized: "Lädt den Skill antialgorithm")
                    let skill = try await self.antialgorithm()
                    runtime.step[author.id] = nil
                    if !author.skillIDs.contains(skill.id) { author.skillIDs.append(skill.id) }
                    try? context.save()
                    task += """


                    Weg vom Durchschnitt: Lade zuerst mit use_skill den Skill „\(skill.id)“. Nenn dir die drei Anfänge, die fast \
                    jeder Account zu diesem Thema nehmen würde, und schlag andere vor – mit einem Grund aus diesem Projekt. \
                    Ungewöhnlich wird der Fakt oder der Winkel, der Wissenskern bleibt so dicht wie gefordert.
                    """
                }
                let answer = try await runtime.assign(task, to: author, from: lead, context: context)
                let found = Self.parseBeginnings(answer)
                guard !found.isEmpty else {
                    throw ToolError(String(localized: "Der Autor hat keine Anfänge geliefert. Versuch es noch einmal."))
                }
                var updated = self.store.project(for: folder)
                updated.beginnings = Array(found.prefix(3))
                self.store.save(updated, for: folder)
            } catch is CancellationError {
                self.beginningsProblem[folder.id] = String(localized: "Abgebrochen.")
            } catch {
                self.beginningsProblem[folder.id] = error.localizedDescription
            }
        }
    }

    static func beginningsTask(project: TikTokProject) -> String {
        """
        Schlag drei verschiedene Anfänge für Part 1 der Serie „\(project.name)“ vor.

        - Thema des Accounts: \(project.topic)
        - Sprache der Videos: \(project.languageEntry.language); deine Vorschläge schreibst du auf Deutsch.
        - Stil: \(project.styleText); Länge \(project.lengthText).
        - Jeder Anfang ist eine eigene Idee für das erste Video, mit einem Hook, bei dem niemand weiterwischt. \
        Die drei sollen sich deutlich unterscheiden.
        - Jede Idee hat einen Kern aus zwei bis drei konkreten Fakten oder Handlungsschritten (eine Zahl, eine Ursache, ein \
        Beispiel), die zusammen \(VideoLength.format(seconds: targetSeconds(project))) Sprechtext füllen – nicht bloß einen Bildgag \
        oder einen Mitmach-Trick. Nenn die Fakten in der Beschreibung.

        Antworte nur mit drei Zeilen in genau diesem Format, ohne Einleitung:
        1. <kurzer Titel> – <ein bis drei Sätze: Hook, die zwei bis drei Fakten, die Pointe>
        2. …
        3. …
        """
    }

    /// The numbered lines of the author's answer.
    static func parseBeginnings(_ answer: String) -> [String] {
        answer.split(separator: "\n").compactMap { line in
            let text = line.trimmingCharacters(in: .whitespaces)
            guard let range = text.range(of: #"^\*{0,2}\d+[.)]\*{0,2}\s+"#, options: .regularExpression) else { return nil }
            let rest = text[range.upperBound...].replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
            return rest.isEmpty ? nil : rest
        }
    }

    private var store: TikTokProjects { TikTokProjects.shared }

    // MARK: Helpers

    enum Role: String, CaseIterable {
        case story, voice, video

        var name: String {
            switch self {
            case .story: "Autor"
            case .voice: "Sprecher"
            case .video: "Animator"
            }
        }

        var roleText: String {
            switch self {
            case .story: String(localized: "Schreibt die Skripte des TikTok-Projekts")
            case .voice: String(localized: "Spricht die Skripte des TikTok-Projekts ein")
            case .video: String(localized: "Baut die Videos des TikTok-Projekts im Code")
            }
        }
    }

    /// The helper for a role: the one made before (brought up to date with the settings), else a new one.
    /// The user started the part, so no approval card (they chose that in the plan).
    private func helper(_ role: Role, project: inout TikTokProject, lead: Agent, folder: AgentFolder, context: ModelContext) -> Agent {
        let model: String = switch role {
        case .story, .voice: ModelCatalog.model(for: project.storyModel) != nil ? project.storyModel : TikTokAI.recommendedStory(for: project).modelID
        case .video: TikTokAI.videoModel(project.videoModel)?.id ?? TikTokAI.recommendedVideo(for: project).modelID
        }
        let agents = (try? context.fetch(FetchDescriptor<Agent>())) ?? []
        let agent: Agent
        if let raw = project.helpers[role.rawValue], let id = UUID(uuidString: raw), let found = agents.first(where: { $0.id == id }) {
            agent = found
        } else {
            let used = Set(agents.map(\.colorHex))
            agent = Agent(name: role.name, role: role.roleText, systemPrompt: "",
                          colorHex: Theme.agentPalette.first { !used.contains($0) } ?? Theme.agentPalette.randomElement()!,
                          modelID: model, sortIndex: (agents.map(\.sortIndex).max() ?? 0) + 1)
            agent.face = OrbFace.allCases.randomElement() ?? .classic
            context.insert(agent)
            agent.folder = folder
            project.helpers[role.rawValue] = agent.id.uuidString
        }
        agent.modelID = model
        agent.systemPrompt = Self.briefing(role, project: project, folder: folder)
        switch role {
        case .story:
            agent.webSearch = ModelCatalog.provider(for: model) == .claudeCode
        case .voice:
            if !project.voice.isEmpty {
                LocalVoiceStore.setChoice(project.voice, for: agent.id)
                LocalVoiceStore.setLanguage(project.languageEntry.code, for: agent.id)
            }
        case .video:
            try? folder.shared.prepare()
            agent.projectPath = folder.shared.root.path
            agent.browserTesting = false
        }
        try? context.save()
        return agent
    }

    static func briefing(_ role: Role, project: TikTokProject, folder: AgentFolder) -> String {
        switch role {
        case .story:
            return """
            Du bist der Autor des TikTok-Projekts „\(project.name)“. Du schreibst die Skripte der Serie: jedes Video als Szenen, \
            mit allem, was im Bild passiert, und dem Sprechertext für Pikos KI-Stimme. Regie gibt dir die Aufträge.

            \(project.summary)
            """
        case .voice:
            return """
            Du bist der Sprecher des TikTok-Projekts „\(project.name)“. Du nimmst die Sprechertexte der Skripte mit make_voiceover \
            und Pikos Stimme \(project.voiceText) auf, eine Datei pro Szene. Den Text übernimmst du Wort für Wort, mit den \
            Regieanweisungen in eckigen Klammern; du änderst nichts daran.
            """
        case .video:
            let note = TikTokAI.helper(for: project, folder: folder, purpose: "video").note
            return """
            Du bist der Animator des TikTok-Projekts „\(project.name)“. \(note)

            \(project.summary)
            """
        }
    }

    // MARK: antialgorithm

    static let antialgorithmRepo = "https://github.com/mankidev/antialgorithm"
    static let antialgorithmID = "antialgorithm"

    /// The skill from Piko's library, installed from GitHub the first time it's needed.
    private func antialgorithm() async throws -> Skill {
        let library = SkillLibrary.shared
        if let skill = library.skill(Self.antialgorithmID) ?? library.skills.first(where: { $0.name.lowercased() == Self.antialgorithmID }) {
            return skill
        }
        let folder = try await SkillLibrary.download(gitHub: Self.antialgorithmRepo)
        let found = SkillLibrary.candidates(in: folder, source: Self.antialgorithmRepo)
        guard let candidate = found.first(where: { $0.name.lowercased() == Self.antialgorithmID }) ?? found.first,
              let skill = try library.install([candidate]).first else {
            throw ToolError(String(localized: "Der Skill antialgorithm ließ sich nicht von GitHub laden."))
        }
        return skill
    }

    // MARK: Files

    static func directory(of part: TikTokProject.Part, in folder: AgentFolder) -> URL {
        folder.shared.root.appendingPathComponent("Parts", isDirectory: true).appendingPathComponent(part.folderName, isDirectory: true)
    }

    static func scriptURL(of part: TikTokProject.Part, in folder: AgentFolder) -> URL {
        directory(of: part, in: folder).appendingPathComponent("Skript.md")
    }

    static func voiceDirectory(of part: TikTokProject.Part, in folder: AgentFolder) -> URL {
        directory(of: part, in: folder).appendingPathComponent("Stimme", isDirectory: true)
    }

    static func videoDirectory(of part: TikTokProject.Part, in folder: AgentFolder) -> URL {
        directory(of: part, in: folder).appendingPathComponent("Video", isDirectory: true)
    }

    static func script(of part: TikTokProject.Part, in folder: AgentFolder) -> String {
        (try? String(contentsOf: scriptURL(of: part, in: folder), encoding: .utf8)) ?? ""
    }

    static func recordings(of part: TikTokProject.Part, in folder: AgentFolder) -> [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(at: voiceDirectory(of: part, in: folder), includingPropertiesForKeys: nil)) ?? []
        return files.filter { ["m4a", "mp3", "wav"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
    }

    static func video(of part: TikTokProject.Part, in folder: AgentFolder) -> URL? {
        let dir = videoDirectory(of: part, in: folder)
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        return files.filter { $0.pathExtension.lowercased() == "mp4" }
            .max { modified($0) < modified($1) }
    }

    private static func modified(_ url: URL) -> Date {
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }

    // MARK: Script

    struct Scene: Identifiable {
        let number: Int
        let title: String
        let picture: String
        let narration: String
        var id: Int { number }
    }

    struct Script {
        var title = ""
        var voiceStyle = ""
        var scenes: [Scene] = []
    }

    /// Reads the script format the author is asked for (see `storyTask`); tolerant of small deviations.
    static func parse(_ text: String) -> Script {
        var script = Script()
        var current: (title: String, picture: String, narration: String)?
        var field = ""
        func close() {
            guard let scene = current else { return }
            script.scenes.append(Scene(number: script.scenes.count + 1, title: scene.title,
                                       picture: scene.picture.trimmingCharacters(in: .whitespacesAndNewlines),
                                       narration: scene.narration.trimmingCharacters(in: .whitespacesAndNewlines)))
        }
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("## ") {
                close()
                var title = String(line.dropFirst(3))
                if let colon = title.firstIndex(of: ":") { title = String(title[title.index(after: colon)...]).trimmingCharacters(in: .whitespaces) }
                current = (title, "", "")
                field = ""
            } else if line.hasPrefix("# ") {
                var title = String(line.dropFirst(2))
                if let colon = title.firstIndex(of: ":") { title = String(title[title.index(after: colon)...]).trimmingCharacters(in: .whitespaces) }
                script.title = title
            } else if let value = value(of: line, key: "Sprechstil") {
                script.voiceStyle = value
            } else if let value = value(of: line, key: "Bild"), current != nil {
                current?.picture = value
                field = "picture"
            } else if let value = value(of: line, key: "Sprecher"), current != nil {
                current?.narration = value
                field = "narration"
            } else if !line.isEmpty, current != nil {
                // A field that goes on over several lines.
                if field == "picture" { current?.picture += " " + line }
                if field == "narration" { current?.narration += " " + line }
            }
        }
        close()
        return script
    }

    private static func value(of line: String, key: String) -> String? {
        let plain = line.replacingOccurrences(of: "**", with: "")
        guard plain.lowercased().hasPrefix(key.lowercased() + ":") else { return nil }
        return String(plain.dropFirst(key.count + 1)).trimmingCharacters(in: .whitespaces)
    }

    /// The narration as subtitles show it: without the stage directions.
    static func spoken(_ narration: String) -> String {
        narration.replacingOccurrences(of: #"\s*\[[^\]]*\]\s*"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }

    // MARK: Steps

    /// "Ich gebe den Anfang vor": part 1 from the user's idea, straight to the author.
    func startFirstPart(idea: String, lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        var project = store.project(for: folder)
        project.parts = [TikTokProject.Part(number: 1, idea: idea, kind: .own)]
        project.beginnings = []
        store.save(project, for: folder)
        run(lead: lead, folder: folder, runtime: runtime, context: context)
    }

    /// The next part: a sequel to the last one, a new one Piko thinks of, or the user's own idea. Returns its number.
    @discardableResult
    func startNextPart(kind: TikTokProject.Part.Kind, idea: String, lead: Agent, folder: AgentFolder,
                       runtime: AgentRuntime, context: ModelContext) -> Int? {
        guard !isRunning(folder) else { return nil }
        var project = store.project(for: folder)
        if let last = project.parts.last, last.stage != .done { return nil }
        let number = (project.parts.map(\.number).max() ?? 0) + 1
        project.parts.append(TikTokProject.Part(number: number, idea: kind == .own ? idea : "", kind: kind))
        store.save(project, for: folder)
        run(lead: lead, folder: folder, runtime: runtime, context: context)
        return number
    }

    /// What the author is to write about: the user's idea, or the earlier parts to continue or to differ from.
    static func brief(for part: TikTokProject.Part, project: TikTokProject, folder: AgentFolder) -> String {
        let earlier = project.parts.filter { $0.number < part.number && $0.stage == .done }
        switch part.kind ?? .own {
        case .own:
            return "Was passieren soll (Vorgabe des Nutzers): \(part.idea)"
        case .sequel:
            guard let previous = earlier.last else {
                return "Was passieren soll: Denk dir selbst einen starken Einstieg aus, der zum Thema passt."
            }
            return """
            Was passieren soll: eine Fortsetzung von Part \(previous.number). Knüpf an dessen Geschichte, Figuren und Welt an \
            und führ sie weiter – mit einer neuen Wendung, ohne Part \(previous.number) zu wiederholen. \
            Wer Part \(previous.number) nicht kennt, soll trotzdem mitkommen.

            Skript von Part \(previous.number):

            \(script(of: previous, in: folder).trimmingCharacters(in: .whitespacesAndNewlines))
            """
        case .fresh:
            let titles = earlier.map { "- Part \($0.number): \(parse(script(of: $0, in: folder)).title)" }
            return """
            Was passieren soll: Denk dir selbst einen neuen, eigenständigen Part aus, der zum Thema des Accounts passt \
            und für sich allein funktioniert – mit einem Kern aus zwei bis drei konkreten Fakten, nicht bloß einem Bildgag.\(titles.isEmpty ? "" : " Nimm ein anderes Thema als die bisherigen Parts:\n" + titles.joined(separator: "\n"))
            """
        }
    }

    /// OK for the script or the recording: on to the next step.
    func approve(lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        update(folder) { part in
            switch part.stage {
            case .script: part.stage = .recording
            case .voice: part.stage = .building
            default: break
            }
            part.feedback = nil
        }
        run(lead: lead, folder: folder, runtime: runtime, context: context)
    }

    /// The script or the recording again, with the user's change request.
    func revise(_ feedback: String, lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        update(folder) { part in
            switch part.stage {
            case .script: part.stage = .writing
            case .voice: part.stage = .recording
            default: break
            }
            part.feedback = feedback
        }
        run(lead: lead, folder: folder, runtime: runtime, context: context)
    }

    /// The step that failed or was interrupted, once more.
    func retry(lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        run(lead: lead, folder: folder, runtime: runtime, context: context)
    }

    func cancel(_ folder: AgentFolder) {
        tasks[folder.id]?.cancel()
    }

    private func update(_ folder: AgentFolder, _ change: (inout TikTokProject.Part) -> Void) {
        var project = store.project(for: folder)
        guard !project.parts.isEmpty else { return }
        change(&project.parts[project.parts.count - 1])
        store.save(project, for: folder)
    }

    private func run(lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) {
        guard tasks[folder.id] == nil else { return }
        update(folder) { $0.problem = nil }
        startedAt[folder.id] = .now
        tasks[folder.id] = Task { [weak self] in
            guard let self else { return }
            defer {
                self.tasks[folder.id] = nil
                self.startedAt[folder.id] = nil
            }
            do {
                try await self.step(lead: lead, folder: folder, runtime: runtime, context: context)
            } catch is CancellationError {
                self.update(folder) { $0.problem = String(localized: "Abgebrochen.") }
            } catch {
                self.update(folder) { $0.problem = error.localizedDescription }
            }
        }
    }

    private func step(lead: Agent, folder: AgentFolder, runtime: AgentRuntime, context: ModelContext) async throws {
        var project = store.project(for: folder)
        guard let part = project.parts.last, part.isWork else { return }
        let directory = Self.directory(of: part, in: folder)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        switch part.stage {
        case .writing:
            let author = helper(.story, project: &project, lead: lead, folder: folder, context: context)
            store.save(project, for: folder)
            // „Weg vom Durchschnitt“ on or off for this run.
            var antiSkill: Skill?
            if project.antialgorithm {
                runtime.step[author.id] = String(localized: "Lädt den Skill antialgorithm")
                antiSkill = try await antialgorithm()
                runtime.step[author.id] = nil
            }
            author.skillIDs.removeAll { $0 == Self.antialgorithmID || $0 == antiSkill?.id }
            if let antiSkill { author.skillIDs.append(antiSkill.id) }
            try? context.save()
            let previous = Self.script(of: part, in: folder)
            var task = part.feedback.map { Self.revisionTask(previous: previous, feedback: $0) }
                ?? Self.storyTask(part: part, project: project, brief: Self.brief(for: part, project: project, folder: folder))
            if let antiSkill {
                task += """


                Weg vom Durchschnitt: Lade zuerst mit use_skill den Skill „\(antiSkill.id)“ und arbeite danach. Nenn dir für Hook, \
                Wendung und Bilder jeweils die naheliegendste Idee, die fast jedes Video nehmen würde, und geh bewusst davon weg – \
                mit einem Grund aus diesem Projekt, nicht bloß um anders zu sein. Was passieren soll, bleibt der Kern. Ungewöhnlich \
                wird der Winkel oder der Fakt, nie auf Kosten von Wortzahl und Informationsgehalt. \
                Deine Überlegungen gehören nicht ins Skript.
                """
            }
            let answer = try await runtime.assign(task, to: author, from: lead, context: context)
            var script = Self.cleaned(answer)
            guard !Self.parse(script).scenes.isEmpty else {
                throw ToolError(String(localized: "Der Autor hat kein Skript mit Szenen geliefert. Versuch es noch einmal."))
            }
            // Too long for the chosen length: one round of shortening before the user sees it.
            let limit = Self.characterLimit(project)
            let characters = Self.spokenCharacters(Self.parse(script))
            if characters > limit {
                runtime.step[author.id] = String(localized: "Kürzt das Skript auf die gewählte Länge")
                let shorter = try await runtime.assign(Self.shortenTask(script: script, characters: characters, limit: limit, project: project),
                                                       to: author, from: lead, context: context)
                runtime.step[author.id] = nil
                let cleaned = Self.cleaned(shorter)
                if !Self.parse(cleaned).scenes.isEmpty { script = cleaned }
            } else if characters < Self.characterFloor(project) {
                // Too short to fill the length: one round of adding content.
                runtime.step[author.id] = String(localized: "Verlängert das Skript auf die gewählte Länge")
                let longer = try await runtime.assign(
                    Self.lengthenTask(script: script, have: "\(characters) Zeichen Sprechtext, nötig sind mindestens \(Self.characterFloor(project))", project: project),
                    to: author, from: lead, context: context)
                runtime.step[author.id] = nil
                let cleaned = Self.cleaned(longer)
                if !Self.parse(cleaned).scenes.isEmpty { script = cleaned }
            }
            try script.write(to: Self.scriptURL(of: part, in: folder), atomically: true, encoding: .utf8)
            update(folder) { $0.stage = .script; $0.feedback = nil }

        case .recording:
            let speaker = helper(.voice, project: &project, lead: lead, folder: folder, context: context)
            store.save(project, for: folder)
            let voiceDir = Self.voiceDirectory(of: part, in: folder)
            try? FileManager.default.removeItem(at: voiceDir)
            let task = Self.voiceTask(part: part, project: project, script: Self.parse(Self.script(of: part, in: folder)))
            let answer = try await runtime.assign(task, to: speaker, from: lead, context: context)
            guard !Self.recordings(of: part, in: folder).isEmpty else {
                throw ToolError(String(localized: "Es ist keine Aufnahme entstanden. Antwort des Sprechers: \(answer.prefix(300))"))
            }
            // The voice must fill the chosen length; clearly short → more content and one new take (a little over is fine).
            let target = Double(Self.targetSeconds(project))
            let recorded = await Self.recordedSeconds(of: part, in: folder)
            if part.feedback == nil, recorded > 0, recorded < target * 0.9 {
                let author = helper(.story, project: &project, lead: lead, folder: folder, context: context)
                store.save(project, for: folder)
                runtime.step[author.id] = String(localized: "Verlängert das Skript, die Stimme ist zu kurz")
                let current = Self.script(of: part, in: folder)
                let longer = try await runtime.assign(
                    Self.lengthenTask(script: current, have: String(format: "die Aufnahme dauert nur %.1f s", recorded), project: project),
                    to: author, from: lead, context: context)
                runtime.step[author.id] = nil
                let cleaned = Self.cleaned(longer)
                if !Self.parse(cleaned).scenes.isEmpty, Self.spokenCharacters(Self.parse(cleaned)) > Self.spokenCharacters(Self.parse(current)) {
                    try cleaned.write(to: Self.scriptURL(of: part, in: folder), atomically: true, encoding: .utf8)
                    try? FileManager.default.removeItem(at: voiceDir)
                    let again = Self.voiceTask(part: part, project: project, script: Self.parse(cleaned))
                    let retake = try await runtime.assign(again, to: speaker, from: lead, context: context)
                    guard !Self.recordings(of: part, in: folder).isEmpty else {
                        throw ToolError(String(localized: "Es ist keine Aufnahme entstanden. Antwort des Sprechers: \(retake.prefix(300))"))
                    }
                }
            }
            update(folder) { $0.stage = .voice; $0.feedback = nil }

        case .building:
            let animator = helper(.video, project: &project, lead: lead, folder: folder, context: context)
            store.save(project, for: folder)
            let before = Self.video(of: part, in: folder)
            let beforeDate = before.map(Self.modified) ?? .distantPast
            var recordings: [(name: String, seconds: Double)] = []
            for url in Self.recordings(of: part, in: folder) {
                let seconds = (try? await AVURLAsset(url: url).load(.duration).seconds) ?? 0
                recordings.append((url.lastPathComponent, seconds))
            }
            // The style's skill, fetched by Piko so the animator always builds with it.
            var skillFolder: String?
            if let style = project.styleEntry {
                runtime.step[animator.id] = String(localized: "Lädt den Stil-Skill von GitHub")
                skillFolder = try await Self.fetchStyleSkill(style, folder: folder)
                runtime.step[animator.id] = nil
            }
            let task = Self.videoTask(part: part, project: project, recordings: recordings, skillFolder: skillFolder)
            let answer = try await runtime.assign(task, to: animator, from: lead, context: context)
            Self.tidyVideoFolder(of: part, in: folder)
            guard let video = Self.video(of: part, in: folder), Self.modified(video) > beforeDate else {
                throw ToolError(String(localized: "Es liegt noch kein fertiges Video im Ordner. Antwort des Animators: \(answer.prefix(300))"))
            }
            update(folder) { $0.stage = .done }

        default:
            break
        }
    }

    /// The script from the answer: without a code fence or a sentence before the title.
    static func cleaned(_ answer: String) -> String {
        var text = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        text = text.replacingOccurrences(of: #"^```[a-z]*\n"#, with: "", options: .regularExpression)
        text = text.replacingOccurrences(of: #"\n```$"#, with: "", options: .regularExpression)
        if !text.hasPrefix("# "), let title = text.range(of: "\n# ") {
            text = String(text[text.index(after: title.lowerBound)...])
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines) + "\n"
    }

    // MARK: Tasks

    static func storyTask(part: TikTokProject.Part, project: TikTokProject, brief: String) -> String {
        let language = project.languageEntry
        let length = "mindestens \(VideoLength.format(seconds: Self.targetSeconds(project))) gesprochen, höchstens etwa " +
            "\(VideoLength.format(seconds: Self.ceilingSeconds(project))) (lieber etwas länger als zu kurz, aber höchstens ca. 30 % über der Zielzeit)"
        return """
        Schreib das komplette Skript für Part \(part.number) der Serie „\(project.name)“.

        \(brief)

        Rahmen:
        - Thema des Accounts: \(project.topic)
        - Sprache: \(language.language) (\(language.country)) – Sprechertext komplett in dieser Sprache.
        - Länge: \(length). Pikos Stimme spricht etwa \(Int(Self.charactersPerSecond)) Zeichen pro Sekunde, Pausen kommen dazu. \
        Der Sprechtext aller Szenen zusammen (ohne die eckigen Klammern) hat deshalb mindestens \(Self.characterFloor(project)) \
        und höchstens \(Self.characterLimit(project)) Zeichen. \
        \(Self.wordBudget(project)) Teil das in etwa eine Szene pro fünf bis sieben Sekunden.
        \(Self.knowledgeRules(project))
        - Stil: \(project.styleText); Format \(project.format.label).
        - Die ersten zwei Sekunden sind der Hook: ein Satz, bei dem niemand weiterwischt.

        Sprechertext für Pikos KI-Stimme:
        - So schreiben, wie es gesprochen wird: Zahlen und Abkürzungen ausgeschrieben, keine Markdown-Zeichen, keine Emojis.
        - Gefühle und Pausen als Regieanweisungen in eckigen Klammern direkt vor den Satz, für den sie gelten: [lacht], [kichert], \
        [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], [nachdenklich], [ernst], [staunend]; Pausen als [kurze Pause], \
        [Pause], [lange Pause] oder [Pause 2s]. Die Stimme spielt sie, liest sie aber nicht vor.
        - Ton und Anweisungen passen zum Thema und zum Stil: Bei Wissen und Fakten ruhig, klar und neugierig wie ein guter Lehrer, \
        kaum Lachen, Pausen vor überraschenden Fakten; bei Comedy oder Storytime lebendig, mit Lachen und Timing; bei Mystery \
        und Grusel leise, mit Flüstern und langen Pausen. Sparsam: etwa eine Anweisung alle zwei, drei Sätze, dort, wo sie wirkt.

        Bild: Beschreib knapp, was zu sehen ist – Figuren, Ort, Bewegung, Texteinblendungen –, so dass ein Animator es \
        ohne Rückfrage bauen kann; das Bild dient dem gesagten Fakt. Der Untertitel ist später genau der Sprechertext ohne die Klammern.

        Antworte nur mit dem Skript in genau diesem Format, ohne Einleitung und ohne Codeblock:

        # Part \(part.number): <Titel>

        Sprechstil: <ein Satz, wie die Stimme klingen soll, z. B. „ruhig und klar wie ein Lehrer, neugierig“>
        Gesamtlänge: ca. <Sekunden> s

        ## Szene 1: <kurzer Name> (ca. <Sekunden> s)
        Bild: <was im Bild passiert>
        Sprecher: <gesprochener Text mit Regieanweisungen>

        ## Szene 2: …
        """
    }

    /// How fast Piko's voices speak, measured on real recordings (stage directions and pauses make it slower
    /// than `VoiceoverTools.charactersPerMinute`).
    static let charactersPerSecond = 13.0

    /// Words per second Piko's voices really speak, by language (measured: English Ryan ~2.3 w/s with directions).
    static func wordsPerSecond(_ code: String) -> Double {
        switch code {
        case "en": 2.4
        case "de", "nl", "fi", "hu": 2.1
        case "es", "it", "pt", "fr": 2.6
        default: 2.2
        }
    }

    /// The chosen length is a floor: the exact length, or the top of the chosen span.
    static func targetSeconds(_ project: TikTokProject) -> Int { project.maxSeconds }
    /// A video may run up to about 30 % over its target, never much more.
    static func ceilingSeconds(_ project: TikTokProject) -> Int { Int((Double(targetSeconds(project)) * 1.3).rounded()) }

    /// The spoken word span as a hard target: fill the target length, overrun it by at most ~30 %.
    static func wordBudget(_ project: TikTokProject) -> String {
        let wps = wordsPerSecond(project.languageEntry.code)
        let low = Int((Double(targetSeconds(project)) * wps).rounded())
        let high = Int((Double(ceilingSeconds(project)) * wps).rounded())
        return "Ziel: \(low) bis \(high) gesprochene Wörter insgesamt (ohne Klammern) – weniger ist zu kurz, dann bleibt das Video stumm. Höchstens zwei Pausen-Anweisungen pro 30 Sekunden; füll die Zeit mit Inhalt, nicht mit Pausen."
    }

    /// For knowledge topics: density over picture gags.
    static func knowledgeRules(_ project: TikTokProject) -> String {
        """
        - Wissen zuerst: Der Sprechtext ist das Rückgrat. Hook mit einer konkreten, überraschenden Behauptung, dann zwei bis drei \
        aufeinander aufbauende Fakten (eine Zahl, das Warum oder Wie, ein Beispiel) und am Ende ein Twist oder Aha. Jeder Satz \
        bringt neue Information, keine Füll- oder Mitmach-Sätze. Prüf die Fakten (Websuche, wenn du sie hast) und schreib die \
        Quellen ganz unten als „Quellen:“-Zeile, sie wird nicht vorgelesen. Bei Comedy oder Storytime gilt das sinngemäß für die Handlung.
        - Bild: höchstens zwei, drei Sätze pro Szene; es zeigt, was gerade gesagt wird, Zahlen und Schlüsselwörter als Texteinblendung.
        """
    }

    /// Most spoken characters: the target plus ~30 %.
    static func characterLimit(_ project: TikTokProject) -> Int {
        Int(Double(ceilingSeconds(project)) * charactersPerSecond)
    }

    /// Fewest spoken characters, so the voice fills the target length.
    static func characterFloor(_ project: TikTokProject) -> Int {
        Int(Double(targetSeconds(project)) * charactersPerSecond * 0.95)
    }

    static func lengthenTask(script: String, have: String, project: TikTokProject) -> String {
        """
        Das Skript ist zu kurz: \(have). Das Video soll mindestens \(VideoLength.format(seconds: targetSeconds(project))) \
        dauern, darf bis etwa \(VideoLength.format(seconds: ceilingSeconds(project))) gehen. \(wordBudget(project)) \
        Verlängere mit echtem Inhalt – einem weiteren Fakt, einer Zahl, dem Warum oder einem Beispiel –, nicht mit Pausen, \
        Wiederholungen oder Füllsätzen. Hook und Pointe bleiben. Antworte wieder nur mit dem kompletten Skript im selben Format.

        \(script)
        """
    }

    static func spokenCharacters(_ script: Script) -> Int {
        script.scenes.map { spoken($0.narration).count }.reduce(0, +)
    }

    static func shortenTask(script: String, characters: Int, limit: Int, project: TikTokProject) -> String {
        """
        Das Skript ist zu lang: \(characters) Zeichen Sprechtext, erlaubt sind höchstens \(limit) \
        (das Video darf höchstens etwa \(VideoLength.format(seconds: ceilingSeconds(project))) dauern). Kürz den Sprechtext, \
        ohne Hook und Pointe zu verlieren; passe die Bilder und Szenenlängen an. Antworte wieder nur mit dem kompletten Skript im selben Format.

        \(script)
        """
    }

    static func revisionTask(previous: String, feedback: String) -> String {
        """
        Überarbeite das Skript nach diesem Wunsch des Nutzers: \(feedback)

        Halte dich an dieselben Regeln wie beim ersten Mal und antworte wieder nur mit dem kompletten Skript im selben Format.

        Bisheriges Skript:

        \(previous)
        """
    }

    static func voiceTask(part: TikTokProject.Part, project: TikTokProject, script: Script) -> String {
        let voice = LocalVoices.voice(project.voice)
        let folder = "\(SharedSpace.prefix)/Parts/\(part.folderName)/Stimme"
        var text = """
        Nimm den Sprechertext von Part \(part.number) auf. Ruf make_voiceover einmal auf, mit:
        - engine: local
        - voice: \(voice?.name ?? "")
        - language: \(project.languageEntry.code)
        - style: \(script.voiceStyle.isEmpty ? "passend zum Thema \(project.topic), natürlich erzählt" : script.voiceStyle)
        - emotional: true
        - folder: \(folder)
        - segments: genau diese Abschnitte, Text Wort für Wort samt Regieanweisungen:
        """
        for scene in script.scenes {
            text += "\n  • name „Szene \(scene.number)“: \(scene.narration)"
        }
        if let feedback = part.feedback {
            text += "\n\nDer Nutzer wünscht sich diesmal: \(feedback). Pass dafür style an; den Text änderst du nicht."
        }
        text += "\n\nAntworte danach kurz mit den Dateien und ihren Längen."
        return text
    }

    /// Downloads the style's repository into the project's Skills/ folder once; returns its path relative to the project.
    static func fetchStyleSkill(_ style: VideoStyle, folder: AgentFolder) async throws -> String {
        let name = URL(string: style.source.url)?.lastPathComponent ?? style.source.rawValue
        let relative = "Skills/\(name)"
        let target = folder.shared.root.appendingPathComponent(relative, isDirectory: true)
        let fm = FileManager.default
        if fm.fileExists(atPath: target.path) { return relative }
        let download = try await SkillLibrary.download(gitHub: style.source.url)
        try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.copyItem(at: download, to: target)
        return relative
    }

    static let workFolderName = "Arbeitsdateien"

    /// All recordings of a part together, in seconds.
    static func recordedSeconds(of part: TikTokProject.Part, in folder: AgentFolder) async -> Double {
        var total = 0.0
        for url in recordings(of: part, in: folder) {
            total += (try? await AVURLAsset(url: url).load(.duration).seconds) ?? 0
        }
        return total
    }

    /// Keeps only finished videos in Video/; everything else the animator left there moves to Arbeitsdateien/.
    static func tidyVideoFolder(of part: TikTokProject.Part, in folder: AgentFolder) {
        let fm = FileManager.default
        let videoDir = directory(of: part, in: folder).appendingPathComponent("Video", isDirectory: true)
        let workDir = videoDir.deletingLastPathComponent().appendingPathComponent(workFolderName, isDirectory: true)
        guard let items = try? fm.contentsOfDirectory(at: videoDir, includingPropertiesForKeys: nil) else { return }
        for item in items where item.pathExtension.lowercased() != "mp4" && item.lastPathComponent != ".DS_Store" {
            try? fm.createDirectory(at: workDir, withIntermediateDirectories: true)
            let destination = workDir.appendingPathComponent(item.lastPathComponent)
            try? fm.removeItem(at: destination)
            try? fm.moveItem(at: item, to: destination)
        }
    }

    static func videoTask(part: TikTokProject.Part, project: TikTokProject, recordings: [(name: String, seconds: Double)],
                          skillFolder: String? = nil) -> String {
        let size = project.format == .portrait ? "1080×1920" : "1920×1080"
        let dir = "Parts/\(part.folderName)"
        var text = """
        Bau Part \(part.number) als fertiges Video.

        - Skript: \(dir)/Skript.md – jede Szene mit Bild und Sprechertext. Setz das Bild genau so um, wie es dort steht.
        - Sprecheraufnahmen, eine pro Szene, in \(dir)/Stimme/:
        """
        for recording in recordings {
            text += "\n  • \(recording.name) – \(String(format: "%.2f", recording.seconds)) s"
        }
        text += """


        Stil:

        """
        if let style = project.styleEntry, let skillFolder {
            text += """
            - Pflicht: Der Skill für den Stil „\(style.name)“ liegt schon in \(skillFolder)/ (aus \(style.source.url)). \
            Such dort den passenden Skill (\(style.skill)), lies zuerst seine SKILL.md samt den Dateien, auf die sie verweist, \
            und bau das Video mit seinen Werkzeugen und Vorgaben. Nicht ohne den Skill bauen.
            - Wo der Skill etwas anderes sagt als die Regeln unten (Untertitel, Länge, Stimme, Format), gelten die Regeln unten.

            """
        } else if project.styleKind == .custom {
            text += """
            - Eigener Stil „\(project.customStyleName)“: \(project.customStyleNotes). \
            Die Referenzbilder liegen in \(TikTokProject.referencesFolder)/ – triff ihren Look so genau wie möglich.

            """
        }
        text += """
        Regeln:
        - Jede Szene dauert genau so lange wie ihre Aufnahme; die Aufnahmen hintereinander ergeben die Tonspur.
        - Wenn dein Stil Untertitel hat: genau der gesprochene Text ohne die Regieanweisungen in eckigen Klammern, Wort für Wort \
        im Takt der Aufnahme (Zeitpunkte aus der Aufnahme bestimmen, z. B. mit whisper; wenn das nicht geht, nach Silben verteilen).
        - Format \(project.format.label), \(size), 30 fps, H.264 mit AAC-Ton.
        - Fertige Datei: \(dir)/Video/\(part.folderName).mp4. In Video/ liegt nur dieses MP4; alle Arbeitsdateien \
        (Code, Zwischenbilder, Ton-Spuren, Python- oder Node-Umgebungen) gehören nach \(dir)/\(Self.workFolderName)/.
        - Arbeite selbstständig, bis das MP4 fertig ist. Fehlt ein Werkzeug (z. B. Node oder ffmpeg), sag kurz, was du installierst.

        Antworte am Ende kurz mit dem Pfad des Videos und was du gebaut hast.
        """
        return text
    }
}
