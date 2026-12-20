import AVFoundation
import Foundation

/// `make_voiceover`: turns narration text into MP3 files with an OpenAI or ElevenLabs voice, one file per segment
/// (e.g. per scene), and reports each file's length so videos can be timed to the voice.
@MainActor
enum VoiceoverTools {
    static let name = "make_voiceover"
    static let maxSegments = 60
    static let maxCharacters = 60_000
    /// Rough price of gpt-4o-mini-tts per minute of speech (USD), for the approval card and the cost counter.
    nonisolated static let openAIPerMinute = 0.015
    /// Characters of German narration per minute, for estimates before anything is recorded.
    nonisolated static let charactersPerMinute = 900.0

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: """
                 Spricht Text als Sprecheraufnahme ein (MP3) – mit einer OpenAI-, ElevenLabs- oder Piko-Stimme (läuft auf dem Mac, gratis), z. B. für den Sprecher einer Doku, \
                 eines Erklärvideos oder Podcasts. Ein Abschnitt pro Szene ergibt je eine Datei; zurück kommen die Pfade und die Länge jeder Datei \
                 in Sekunden, damit du Szenen genau auf die Stimme schneiden kannst. Kostet Geld (OpenAI etwa 1–2 Cent pro Minute, \
                 ElevenLabs ein Credit pro Zeichen; Piko-Stimmen sind gratis); der Nutzer gibt es vorher frei. Schreib den Text so, wie er gesprochen werden soll \
                 (Zahlen und Abkürzungen ausgeschrieben, keine Markdown-Zeichen). Regieanweisungen gehören in eckige Klammern direkt in den Text \
                 und gelten für den folgenden Satz: [lacht], [kichert], [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], [nachdenklich] usw.; \
                 Pausen als [Pause], [kurze Pause], [lange Pause] oder [Pause 2s]. Piko liest sie nicht vor, sondern setzt sie um (Qwen3-TTS und \
                 ElevenLabs spielen sie, OpenAI nimmt sie als Anweisung, Pocket TTS und Supertonic machen nur die Pausen). Sparsam einsetzen, \
                 etwa eine Anweisung alle paar Sätze, an den Stellen, wo sie wirklich wirkt.
                 """,
                 properties: [
                    "segments": ["type": "array", "description": "Abschnitte in Reihenfolge, 1 bis \(maxSegments); jeder wird eine eigene Datei",
                                 "items": ["type": "object",
                                           "properties": [
                                            "name": ["type": "string", "description": "Kurzer Name, wird Teil des Dateinamens, z. B. „Intro“ oder „Szene 3“"],
                                            "text": ["type": "string", "description": "Der gesprochene Text dieses Abschnitts"],
                                           ],
                                           "required": ["name", "text"],
                                           "additionalProperties": false]],
                    "folder": ["type": "string", "description": "Zielordner, relativ zu deinem Ordner (bei Coding-Agenten zum Projekt), z. B. „Doku/Sprecher“"],
                    "engine": ["type": "string", "enum": ["", "openai", "elevenlabs", "local"],
                               "description": "Anbieter; leer = deine eingestellte Stimme, sonst OpenAI (günstig), sonst ElevenLabs; local = Piko-Stimmen auf dem Mac (gratis: Qwen3-TTS mit Emotionen nach Anweisung, Pocket TTS Deutsch/English mit 19 sehr natürlichen Stimmen, Supertonic-3 mit 31 Sprachen)"],
                    "voice": ["type": "string", "description": "OpenAI: Stimmenname (cedar, marin, onyx, ash, ballad …); ElevenLabs: Name oder ID einer Stimme aus dem Konto; Piko: Qwen3-TTS Stimmdesign (deutsch ohne Akzent) „Lena“, „Sophie“, „Clara“ (Frauen), „Jonas“, „Felix“, „Thomas“ (Männer) oder „Eigene Stimme“ (klingt wie style), Qwen3-TTS „Ryan“, „Aiden“ …, Pocket TTS „Alba“, „Anna“, „Marius“, „Javert“, „George“ …, Supertonic „Weiblich 1“ bis „Männlich 5“; leer = Standard"],
                    "language": ["type": "string", "description": "Nur Piko-Stimmen: Sprache als Code (de, en, fr …); leer = erkennt Piko am Text"],
                    "style": ["type": "string", "description": "OpenAI und Qwen3-TTS (Piko): wie gesprochen wird, auch Emotionen; bei „Eigene Stimme“ (Stimmdesign) die Stimme selbst, z. B. „Deutsche Muttersprachlerin, Mitte 20, akzentfreies Hochdeutsch, begeistert“; sonst z. B. „Ruhiger, tiefer Doku-Erzähler, langsam, mit Pausen an Spannungsstellen“; leer = natürlich erzählend"],
                    "emotional": ["type": "boolean", "description": "Mit Emotionen sprechen: OpenAI spielt die Gefühle des Textes, ElevenLabs nimmt Eleven v4 (Regieanweisungen in eckigen Klammern wirken dort besonders gut), Qwen3-TTS spielt die Gefühle (genauer über style), Pocket TTS spricht lebendiger; Supertonic kann das nicht. Weglassen = Einstellung des Nutzers"],
                 ],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let count = (call.arguments?["segments"] as? [Any])?.count ?? 0
        return ("waveform", count == 1 ? String(localized: "Nimmt den Sprecher auf") : String(localized: "Nimmt den Sprecher auf (\(count) Abschnitte)"))
    }

    static func promptHint(viaClaudeCode: Bool) -> String {
        let tool = viaClaudeCode ? "mcp__piko__" + name : name
        return """
        Sprecher: Mit \(tool) sprichst du Text mit einer echten KI-Stimme als MP3 ein (OpenAI günstig, ElevenLabs am natürlichsten, Piko-Stimmen gratis auf dem Mac). \
        Teil den Text nach Szenen in Abschnitte; die zurückgegebenen Längen nimmst du als Szenenlängen. \
        Nimm zuerst einen kurzen Abschnitt als Probe auf, wenn die Stimme noch nicht feststeht, und erst nach dem OK des Nutzers alles. \
        Sprecherskripte schreibst du mit Regieanweisungen in eckigen Klammern im Fließtext, z. B. „[aufgeregt] Das glaubt ihr nicht! \
        [Pause] [flüstert] Aber es stimmt.“ – auch wenn du ein Skript nur im Chat zeigst, damit der Nutzer es direkt einsprechen kann.
        """
    }

    // MARK: - Plan

    struct Segment {
        let name: String
        let text: String
    }

    struct Plan {
        let segments: [Segment]
        let folder: URL
        let voice: VoiceRef
        let voiceName: String
        let style: String?
        let characters: Int
        /// Piko voices: the language to speak and the speed.
        var language = "de"
        var speed = 1.0
        /// "Mit Emotionen sprechen".
        var expressive = false

        var estimatedMinutes: Double { Double(characters) / VoiceoverTools.charactersPerMinute }
        var priceText: String {
            switch voice.engine {
            case .elevenlabs: String(localized: "etwa \(characters) ElevenLabs-Credits")
            case .local: String(localized: "gratis (Piko-Stimme auf dem Mac)")
            default: String(localized: "etwa \(String(format: "%.2f", max(0.01, estimatedMinutes * VoiceoverTools.openAIPerMinute))) $ bei OpenAI")
            }
        }
    }

    /// Checks the call and picks the voice; nothing is recorded yet.
    static func plan(_ call: ToolCall, agent: Agent) async throws -> Plan {
        guard let args = call.arguments else { throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON.")) }
        let segments = (args["segments"] as? [[String: Any]] ?? []).compactMap { entry -> Segment? in
            let text = (entry["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return nil }
            let name = (entry["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return Segment(name: name.isEmpty ? "Teil" : name, text: text)
        }
        guard !segments.isEmpty else { throw ToolError("Gib mindestens einen Abschnitt mit Text an.") }
        guard segments.count <= maxSegments else { throw ToolError("Höchstens \(maxSegments) Abschnitte auf einmal.") }
        let characters = segments.reduce(0) { $0 + $1.text.count }
        guard characters <= maxCharacters else {
            throw ToolError("Höchstens \(maxCharacters) Zeichen auf einmal (etwa \(Int(Double(maxCharacters) / charactersPerMinute)) Minuten) – teil die Aufnahme auf mehrere Aufrufe auf.")
        }

        let folderText = (args["folder"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let folder = try target(folderText.isEmpty ? "Sprecher" : folderText, agent: agent)

        let catalog = VoiceCatalog.shared
        catalog.refreshKeys()
        let engineText = args["engine"] as? String ?? ""
        let wanted: VoiceEngine? = engineText == "voicestudio" ? .local : VoiceEngine(rawValue: engineText)
        // A voice agent records with what its studio has picked, unless told otherwise.
        let studioChoice = agent.voiceStudio ? LocalVoiceStore.choice(for: agent.id) : nil
        let own = studioChoice.map { VoiceRef(engine: .local, voice: $0) } ?? VoiceRef(agent.voiceID)
        let engine: VoiceEngine
        if let wanted, wanted != .system {
            engine = wanted
        } else if own.engine == .local || agent.voiceStudio {
            engine = .local
        } else if own.engine != .system, own.engine == .openai ? catalog.hasOpenAIKey : catalog.hasElevenKey {
            engine = own.engine
        } else if catalog.hasOpenAIKey {
            engine = .openai
        } else if catalog.hasElevenKey {
            engine = .elevenlabs
        } else if LocalVoiceStore.shared.hasVoices {
            engine = .local
        } else {
            throw ToolError("Für Sprecheraufnahmen braucht Piko einen OpenAI- oder ElevenLabs-Key (Einstellungen) oder eine geladene Piko-Stimme (Voice-Studio). Sag dem Nutzer, wo.")
        }
        if engine == .openai, !catalog.hasOpenAIKey { throw ToolError("Für OpenAI-Stimmen fehlt der OpenAI-Key (Einstellungen).") }
        if engine == .elevenlabs, !catalog.hasElevenKey { throw ToolError("Für ElevenLabs-Stimmen fehlt der ElevenLabs-Key (Einstellungen).") }

        let voiceText = (args["voice"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let voice: VoiceRef
        let voiceName: String
        switch engine {
        case .local:
            (voice, voiceName) = try localVoice(voiceText, own: own,
                                                language: LocalVoices.language(of: segments.map(\.text).joined(separator: " ")))
        case .elevenlabs:
            if catalog.elevenVoices.isEmpty { await catalog.loadElevenVoices() }
            let voices = catalog.elevenVoices
            let match = voiceText.isEmpty ? nil : voices.first { $0.id == voiceText }
                ?? voices.first { $0.name.localizedCaseInsensitiveCompare(voiceText) == .orderedSame }
                ?? voices.first { $0.name.localizedCaseInsensitiveContains(voiceText) }
            if let match {
                voice = VoiceRef(engine: .elevenlabs, voice: match.id)
                voiceName = match.name
            } else if !voiceText.isEmpty, voices.isEmpty {
                // The voice list didn't load: take the text as an ID and let ElevenLabs say whether it exists.
                voice = VoiceRef(engine: .elevenlabs, voice: voiceText)
                voiceName = voiceText
            } else if !voiceText.isEmpty {
                throw ToolError("Die ElevenLabs-Stimme „\(voiceText)“ gibt es im Konto nicht. Vorhanden: " + voices.prefix(25).map(\.name).joined(separator: "; "))
            } else if own.engine == .elevenlabs, !own.voice.isEmpty {
                voice = own
                voiceName = voices.first { $0.id == own.voice }?.name ?? own.voice
            } else if let first = voices.first {
                voice = VoiceRef(engine: .elevenlabs, voice: first.id)
                voiceName = first.name
            } else {
                throw ToolError(catalog.elevenProblem ?? "Im ElevenLabs-Konto ist keine Stimme zu finden.")
            }
        default:
            let ids = catalog.openAIVoices.map(\.id)
            let chosen = voiceText.lowercased()
            if !chosen.isEmpty, !ids.contains(chosen) {
                throw ToolError("Die OpenAI-Stimme „\(voiceText)“ gibt es nicht. Möglich: " + ids.joined(separator: ", "))
            }
            let id = !chosen.isEmpty ? chosen : (own.engine == .openai && !own.voice.isEmpty ? own.voice : "cedar")
            voice = VoiceRef(engine: .openai, voice: id)
            voiceName = id
        }
        var style = (args["style"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let languageText = (args["language"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let language = Supertonic.languages.contains(languageText) ? languageText
            : agent.voiceStudio ? LocalVoiceStore.language(for: agent.id)
            : LocalVoices.language(of: segments.map(\.text).joined(separator: " "))
        let expressive = args["emotional"] as? Bool ?? false
        // Qwen voices in the studio: the studio's "Stimme beschreiben" unless the call brings its own.
        let studioDescription = agent.voiceStudio ? LocalVoiceStore.voiceDescription(for: agent.id) : ""
        if style.isEmpty, engine == .local { style = studioDescription }
        let defaultStyleNow = expressive ? TTSClient.emotionalDirections : defaultStyle
        return Plan(segments: segments, folder: folder, voice: voice, voiceName: voiceName,
                    style: style.isEmpty ? (engine == .openai ? defaultStyleNow : nil) : style, characters: characters,
                    language: language, speed: agent.voiceStudio ? LocalVoiceStore.speed(for: agent.id) : 1,
                    expressive: expressive)
    }

    /// A Piko voice by name ("Alba", "Weiblich 3", "F3", "pocket-de/alba"), else the agent's own, else the first
    /// voice. Pocket TTS speaks one language per model, so a name is looked up in the model for the text's language first.
    private static func localVoice(_ text: String, own: VoiceRef, language: String) throws -> (VoiceRef, String) {
        let store = LocalVoiceStore.shared
        store.refresh()
        let all = store.installedModels
        let models = all.filter { $0.languages == [language] } + all.filter { $0.languages != [language] }
        guard let model = models.first(where: { $0.languages.contains(language) }) ?? models.first else {
            throw ToolError("Es ist noch keine Piko-Stimme geladen. Sag dem Nutzer, er soll im Voice-Studio unter Stimmen-Bibliothek eine herunterladen (z. B. Pocket TTS Deutsch).")
        }
        let wanted = text.split(separator: "/").last.map(String.init) ?? ""
        if wanted.isEmpty {
            if own.engine == .local, let voice = LocalVoices.voice(own.voice), store.installed.contains(voice.model) {
                return (VoiceRef(engine: .local, voice: voice.id), voice.name)
            }
            let first = model.voices[0]
            return (VoiceRef(engine: .local, voice: first.id), first.name)
        }
        if let full = LocalVoices.voice(text), text.contains("/"), store.installed.contains(full.model) {
            return (VoiceRef(engine: .local, voice: full.id), full.name)
        }
        let voices = ([model] + models.filter { $0.id != model.id }).flatMap(\.voices)
        guard let match = voices.first(where: { $0.voiceID.caseInsensitiveCompare(wanted) == .orderedSame
            || $0.name.localizedCaseInsensitiveCompare(wanted) == .orderedSame }) else {
            throw ToolError("Die Piko-Stimme „\(text)“ gibt es nicht. Vorhanden: " + Array(Set(voices.map(\.name))).sorted().joined(separator: ", "))
        }
        return (VoiceRef(engine: .local, voice: match.id), match.name)
    }

    static let defaultStyle = "Erzähle wie ein erfahrener Doku-Sprecher: ruhig, klar, warm und mit natürlichen Pausen. Nicht hektisch, nicht wie Werbung."

    /// The folder to record into: inside a coding agent's project, else inside the agent's own folder.
    private static func target(_ path: String, agent: Agent) throws -> URL {
        if let project = agent.projectURL {
            let url = (path.hasPrefix("/") ? URL(fileURLWithPath: path) : project.appendingPathComponent(path))
                .standardizedFileURL.resolvingSymlinksInPath()
            let root = project.standardizedFileURL.resolvingSymlinksInPath().path
            guard url.path == root || url.path.hasPrefix(root + "/") else {
                throw ToolError("Der Zielordner muss im Projekt liegen (\(agent.projectDisplayPath)).")
            }
            return url
        }
        return try agent.workspace.resolve(path)
    }

    static func approval(for plan: Plan, agentName: String) -> (title: String, detail: String, preview: String) {
        let engine = engineName(plan.voice.engine)
        let minutes = max(1, Int(plan.estimatedMinutes.rounded(.up)))
        let title = String(localized: "\(agentName) möchte eine Sprecheraufnahme machen")
        var detail = String(localized: "\(plan.segments.count) Abschnitt(e), \(plan.characters) Zeichen (ca. \(minutes) Min.) · \(engine), Stimme \(plan.voiceName) · \(plan.priceText)")
        if plan.expressive { detail += String(localized: " · mit Emotionen") }
        let preview = plan.segments.prefix(3).map { "\($0.name): \($0.text.prefix(220))" }.joined(separator: "\n\n")
        return (title, detail, preview)
    }

    // MARK: - Recording

    /// Records every segment and returns the report for the model plus what it cost (USD, OpenAI only).
    static func record(_ plan: Plan, agent: Agent, progress: (String) -> Void) async throws -> (report: String, cost: Double, files: [URL]) {
        try FileManager.default.createDirectory(at: plan.folder, withIntermediateDirectories: true)
        let limit = switch plan.voice.engine {
        case .elevenlabs: plan.expressive ? 2_500 : 4_500
        case .local: 100_000
        default: 3_500
        }
        var lines: [String] = []
        var total = 0.0
        var used = 0
        var files: [URL] = []
        for (index, segment) in plan.segments.enumerated() {
            try Task.checkCancellation()
            progress(String(localized: "Abschnitt \(index + 1) von \(plan.segments.count): \(segment.name)"))
            if plan.voice.engine == .local {
                // Piko's own voices: one AAC file per segment, straight from the samples.
                let file = plan.folder.appendingPathComponent(String(format: "%02d ", index + 1) + AgentRuntime.fileSafe(segment.name) + ".m4a")
                let seconds = try await LocalSpeech.shared.record(segment.text, voice: plan.voice.voice, language: plan.language,
                                                                  speed: plan.speed, expressive: plan.expressive,
                                                                  instruction: plan.style, to: file)
                files.append(file)
                used += segment.text.count
                total += seconds
                lines.append("- \(display(file, agent: agent)) – \(String(format: "%.1f", seconds)) s")
                continue
            }
            let pieces = chunks(segment.text, limit: limit)
            var audio = Data()
            for (number, piece) in pieces.enumerated() {
                try Task.checkCancellation()
                let data = try await TTSClient.audio(for: piece, voice: plan.voice, instructions: plan.style,
                                                     previous: number > 0 ? pieces[number - 1] : nil,
                                                     next: number + 1 < pieces.count ? pieces[number + 1] : nil,
                                                     expressive: plan.expressive, timeout: 240)
                // MP3 frames can simply follow each other; players and ffmpeg read the joined file as one.
                audio.append(data)
            }
            let file = plan.folder.appendingPathComponent(String(format: "%02d ", index + 1) + AgentRuntime.fileSafe(segment.name) + ".mp3")
            try audio.write(to: file, options: .atomic)
            files.append(file)
            used += segment.text.count
            let seconds = (try? await AVURLAsset(url: file).load(.duration).seconds).flatMap { $0.isFinite ? $0 : nil }
                ?? Double(segment.text.count) / charactersPerMinute * 60
            total += seconds
            lines.append("- \(display(file, agent: agent)) – \(String(format: "%.1f", seconds)) s")
        }
        let cost = plan.voice.engine == .openai ? total / 60 * openAIPerMinute : 0
        let engine = engineName(plan.voice.engine)
        var report = """
        Aufgenommen mit \(engine), Stimme \(plan.voiceName): \(plan.segments.count) Datei(en), zusammen \(String(format: "%.1f", total)) s.
        \(lines.joined(separator: "\n"))
        """
        if plan.voice.engine == .elevenlabs { report += "\nVerbraucht: etwa \(used) ElevenLabs-Credits." }
        report += "\nDer Nutzer sieht die Aufnahmen im Chat als Sprachnachrichten zum Abspielen."
        return (report, cost, files)
    }

    static func engineName(_ engine: VoiceEngine) -> String {
        switch engine {
        case .elevenlabs: "ElevenLabs"
        case .local: "Piko-Stimme"
        default: "OpenAI"
        }
    }

    /// The path as the agent knows it: relative to the project or to its own folder.
    private static func display(_ file: URL, agent: Agent) -> String {
        if let project = agent.projectURL {
            let root = project.standardizedFileURL.resolvingSymlinksInPath().path
            let path = file.standardizedFileURL.resolvingSymlinksInPath().path
            if path.hasPrefix(root + "/") { return String(path.dropFirst(root.count + 1)) }
            return path
        }
        return agent.workspace.relative(file)
    }

    /// Splits long text at sentence ends (else at spaces) into pieces no longer than `limit`.
    nonisolated static func chunks(_ text: String, limit: Int) -> [String] {
        guard text.count > limit else { return [text] }
        var sentences: [String] = []
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { sentence, _, _, _ in
            if let sentence { sentences.append(sentence) }
        }
        var pieces: [String] = []
        var current = ""
        func flush() {
            let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { pieces.append(trimmed) }
            current = ""
        }
        for sentence in sentences {
            if sentence.count > limit {
                flush()
                // One sentence longer than the limit: cut at spaces.
                var part = ""
                for word in sentence.split(separator: " ") {
                    if part.count + word.count + 1 > limit { pieces.append(part); part = "" }
                    part += (part.isEmpty ? "" : " ") + word
                }
                if !part.isEmpty { pieces.append(part) }
            } else {
                if current.count + sentence.count > limit { flush() }
                current += sentence
            }
        }
        flush()
        return pieces
    }
}
