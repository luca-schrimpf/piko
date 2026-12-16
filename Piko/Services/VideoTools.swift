import AppKit
import AVFoundation
import Foundation
import NaturalLanguage
import Speech
import Vision

/// "Video schauen": a link (TikTok, YouTube, Instagram …) or a video file → key frames, spoken text and on-screen text
/// → notes with timestamps from a separate, cheap model call. Only the notes go back into the chat, never the pictures.
/// Everything Piko downloads or extracts lives in a temporary folder that is deleted when the tool ends, also on errors.
enum VideoTools {
    /// The model that looks at the frames. Override with `defaults write <bundle id> videoAnalysisModelID <id>`.
    static var analysisModelID: String {
        let chosen = UserDefaults.standard.string(forKey: "videoAnalysisModelID") ?? ""
        return ModelCatalog.model(for: chosen)?.provider == .anthropic ? chosen : "claude-haiku-5-5"
    }

    /// Most frames sent per video; longer videos get fewer frames per minute.
    static let maxFrames = 40
    /// Longest side of a frame sent to the model (≈ 450 tokens for a 9:16 picture).
    static let frameSide: CGFloat = 768
    static let maxDuration: Double = 60 * 60

    static let specs: [ToolSpec] = [
        ToolSpec(name: "watch_video",
                 description: "Schaut ein Video an und notiert die wichtigen Punkte mit Zeitstempeln: was gezeigt wird, was gesagt wird und welcher Text im Bild steht. source ist ein Link (TikTok, YouTube, Instagram, X …) oder der Pfad einer Videodatei auf dem Mac (~ erlaubt). focus sagt, worauf besonders geachtet werden soll (z. B. \"Rezept und Mengen\", \"Produktnamen und Preise\"), oder \"\". language ist die gesprochene Sprache als \"de\", \"en\" usw. oder \"\", dann erkennt Piko sie selbst. Die Notizen werden unter Video-Notizen gespeichert (bist du in einem Ordner, im gemeinsamen Bereich für alle); ein heruntergeladenes Video wird danach wieder gelöscht.",
                 properties: ["source": ["type": "string", "description": "Link oder Dateipfad"],
                              "focus": ["type": "string", "description": "Worauf achten, oder \"\""],
                              "language": ["type": "string", "description": "Sprachcode wie \"de\" oder \"\""]],
                 needsApproval: false),
    ]

    static func handles(_ name: String) -> Bool { specs.contains { $0.name == name } }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let source = (call.arguments?["source"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let label = URL(string: source)?.host().map { $0.replacingOccurrences(of: "www.", with: "") }
            ?? (source as NSString).lastPathComponent
        return ("play.rectangle", String(localized: "Schaut Video: \(label)"))
    }

    struct Result {
        let text: String
        let costUSD: Double
        let modelID: String
        /// The notes file, if it could be written.
        var savedFile: URL? = nil
    }

    // MARK: Running

    /// `progress` shows the current step on the tool row ("lädt herunter", "schaut", …).
    /// Where the notes get written: per token through the API key, or through the Claude subscription (Claude Code).
    enum Backend {
        case api
        case subscription
    }

    /// `preferSubscription`: the agent runs on "Claude (Abo)", so the analysis goes there first.
    /// The other way is the fallback (e.g. API credit used up).
    @MainActor
    /// `notesFolder`: where the notes go instead of "Video-Notizen" (the iPhone inbox files them straight into a knowledge folder).
    static func run(_ call: ToolCall, workspace: Workspace, preferSubscription: Bool, notesFolder: URL? = nil,
                    progress: @escaping @MainActor (String) -> Void) async throws -> Result {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        func s(_ key: String) -> String { (args[key] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let source = s("source")
        guard !source.isEmpty else { throw ToolError(String(localized: "Bitte einen Link oder eine Videodatei angeben.")) }

        let available: [Backend] = (preferSubscription ? [.subscription, .api] : [.api, .subscription]).filter {
            $0 == .api ? KeychainStore.exists(account: Provider.anthropic.rawValue) : ClaudeCodeClient.isInstalled
        }
        guard !available.isEmpty else {
            throw ToolError(String(localized: "Zum Video-Schauen braucht Piko einen Anthropic-API-Key oder Claude Code mit Abo (Einstellungen)."))
        }

        removeLeftovers()
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent("piko-video-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
        // Video, audio and frames: gone when the tool ends, whatever happens.
        defer { try? FileManager.default.removeItem(at: temp) }

        let video: URL
        var title = ""
        var caption = ""
        if let url = URL(string: source), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme) {
            progress(String(localized: "Lädt das Video"))
            (video, title, caption) = try await download(url, into: temp)
        } else {
            let path = (source as NSString).expandingTildeInPath
            guard path.hasPrefix("/"), FileManager.default.fileExists(atPath: path) else {
                throw ToolError(String(localized: "Die Datei \(source) gibt es nicht."))
            }
            // The user's own file is only read, never moved or deleted.
            video = URL(fileURLWithPath: path)
            title = video.deletingPathExtension().lastPathComponent
        }

        progress(String(localized: "Schaut das Video"))
        let language = s("language")
        let material = try await Task.detached(priority: .userInitiated) { [title] in
            try await extract(from: video, into: temp, language: language, title: title)
        }.value
        try Task.checkCancellation()

        progress(String(localized: "Schreibt Notizen"))
        let request = notesRequest(material, title: title, caption: caption, source: source, focus: s("focus"))
        var analysis: (notes: String, cost: Double, modelID: String)?
        var lastError: Error?
        for backend in available {
            do {
                switch backend {
                case .api:
                    guard let key = KeychainStore.apiKey(for: .anthropic), !key.isEmpty else { continue }
                    analysis = try await analyzeWithAPI(material, request: request, modelID: analysisModelID, apiKey: key)
                case .subscription:
                    analysis = try await analyzeWithSubscription(material, request: request, modelID: analysisModelID, folder: temp)
                }
                break
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                lastError = error
            }
        }
        guard let analysis else {
            throw lastError ?? ToolError(String(localized: "Das Modell hat keine Notizen geliefert."))
        }

        let saved = try? save(notes: analysis.notes, title: title, source: source, to: workspace, folder: notesFolder)
        var text = analysis.notes
        if let saved { text += "\n\n(Gespeichert unter \(workspace.relative(saved)))" }
        text += "\n\n[Video \(format(material.duration)), \(material.frames.count) Bilder angesehen mit \(analysis.modelID); das Video ist wieder gelöscht.]"
        return Result(text: text, costUSD: analysis.cost, modelID: analysis.modelID, savedFile: saved)
    }

    // MARK: Download

    /// yt-dlp from Homebrew or pip; macOS apps don't get the shell's PATH.
    static var ytDlpPath: String? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp", "\(home)/.local/bin/yt-dlp"]
            .first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    /// The video, its title and its caption (TikTok/Instagram text under the video, YouTube description).
    private static func download(_ url: URL, into folder: URL) async throws -> (URL, String, String) {
        guard let ytDlp = ytDlpPath else {
            throw ToolError(String(localized: "Zum Laden von Videos aus dem Netz braucht Piko das Programm yt-dlp. Der Nutzer kann es im Terminal mit „brew install yt-dlp“ installieren. Eine Videodatei auf dem Mac geht auch ohne."))
        }
        let template = folder.appendingPathComponent("video.%(ext)s").path
        let output = try await Process.output(ytDlp, [
            "--no-playlist", "--no-progress", "--no-part", "--no-cache-dir", "--no-mtime",
            // MP4 (H.264/HEVC) so AVFoundation can read it; 720p is plenty for 768-pixel frames.
            "-f", "b[ext=mp4][height<=720]/bv*[ext=mp4][height<=720]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
            "--merge-output-format", "mp4",
            "--match-filter", "!is_live & duration < \(Int(maxDuration))",
            "--max-filesize", "800M",
            "--print", "after_move:title",
            // The caption often carries what the video only points to ("Regeln 6–15 in der Caption").
            "--write-description",
            "-o", template, url.absoluteString,
        ], timeout: 300)
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        guard let video = files.first(where: { $0.lastPathComponent.hasPrefix("video.") && $0.pathExtension != "description" }) else {
            let reason = output.text.split(separator: "\n").last(where: { $0.contains("ERROR") }).map(String.init) ?? String(output.text.suffix(400))
            if reason.contains("does not pass filter") {
                throw ToolError(String(localized: "Das Video ist länger als eine Stunde oder ein Livestream – das schaut Piko nicht an."))
            }
            throw ToolError(String(localized: "Das Video konnte nicht geladen werden (privat, gelöscht oder gesperrt?). \(reason)"))
        }
        let title = output.text.split(separator: "\n").last { !$0.hasPrefix("WARNING") && !$0.hasPrefix("ERROR") }.map(String.init) ?? ""
        let caption = files.first { $0.pathExtension == "description" }
            .flatMap { try? String(contentsOf: $0, encoding: .utf8) }?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return (video, title, caption)
    }

    /// Temp folders from a run that crashed or was killed.
    private static func removeLeftovers() {
        let temp = FileManager.default.temporaryDirectory
        let items = (try? FileManager.default.contentsOfDirectory(at: temp, includingPropertiesForKeys: [.creationDateKey])) ?? []
        for item in items where item.lastPathComponent.hasPrefix("piko-video-") {
            let created = (try? item.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            if created < Date.now.addingTimeInterval(-3600) { try? FileManager.default.removeItem(at: item) }
        }
    }

    // MARK: Looking and listening

    struct Frame {
        let time: Double
        let jpeg: Data
        let text: String
    }

    struct Material {
        let duration: Double
        let frames: [Frame]
        /// "[0:03] …" lines, or "" when nothing is spoken.
        let transcript: String
    }

    /// `language` "" = guess it from the title and the text in the picture (TikTok doesn't say), else German.
    private static func extract(from video: URL, into folder: URL, language: String, title: String) async throws -> Material {
        let asset = AVURLAsset(url: video)
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0 else { throw ToolError(String(localized: "Die Datei ist kein lesbares Video.")) }
        guard duration <= maxDuration else { throw ToolError(String(localized: "Das Video ist länger als eine Stunde – das schaut Piko nicht an.")) }
        let hasVideo = !(try await asset.loadTracks(withMediaType: .video)).isEmpty
        let hasAudio = !(try await asset.loadTracks(withMediaType: .audio)).isEmpty
        guard hasVideo else { throw ToolError(String(localized: "Die Datei hat keine Bildspur.")) }

        // Speech recognition can wait on a permission dialog nobody answers: after a while, go on without the words.
        let limit = 90 + duration / 2
        func listen(_ language: String) async -> String {
            guard hasAudio else { return "" }
            return await withTimeout(seconds: limit, fallback: "") { (try? await transcribe(asset, into: folder, language: language)) ?? "" }
        }
        if !language.isEmpty {
            async let transcript = listen(language)
            let frames = try await keyFrames(of: asset, duration: duration)
            return Material(duration: duration, frames: frames, transcript: await transcript)
        }
        // Frames first: their on-screen text tells the language for the speech recognition.
        let frames = try await keyFrames(of: asset, duration: duration)
        let guessed = guessLanguage(title + "\n" + frames.map(\.text).joined(separator: "\n"))
        return Material(duration: duration, frames: frames, transcript: await listen(guessed))
    }

    /// Language code of the written text, among the ones speech recognition handles well; German when unsure.
    static func guessLanguage(_ text: String) -> String {
        let recognizer = NLLanguageRecognizer()
        recognizer.languageConstraints = [.german, .english, .french, .spanish, .italian, .dutch, .portuguese, .turkish, .polish]
        recognizer.processString(text)
        guard let (language, confidence) = recognizer.languageHypotheses(withMaximum: 1).first, confidence > 0.6 else { return "de" }
        return language.rawValue
    }

    /// The operation's result, or `fallback` once `seconds` have passed (the operation is then cancelled).
    /// Unlike a task group this doesn't wait for an operation that ignores cancellation.
    private static func withTimeout<T>(seconds: Double, fallback: T, _ operation: @escaping @Sendable () async -> T) async -> T {
        let once = Once()
        return await withCheckedContinuation { continuation in
            let work = Task {
                let value = await operation()
                if once.claim() { continuation.resume(returning: value) }
            }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                guard once.claim() else { return }
                work.cancel()
                continuation.resume(returning: fallback)
            }
        }
    }

    /// Samples the video, keeps a frame when the picture changes (scene cut, new text) or after a while without change,
    /// then thins out evenly to `maxFrames`.
    private static func keyFrames(of asset: AVURLAsset, duration: Double) async throws -> [Frame] {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: frameSide, height: frameSide)
        let tolerance = CMTime(seconds: 0.2, preferredTimescale: 600)
        generator.requestedTimeToleranceBefore = tolerance
        generator.requestedTimeToleranceAfter = tolerance

        // About 240 looks per video: every 0.5 s for a TikTok, every 15 s for an hour.
        let step = max(0.5, duration / 240)
        let maxGap = max(4, duration / Double(maxFrames))
        var kept: [(time: Double, image: CGImage)] = []
        var lastPrint: [Float]?
        var lastKept = -Double.infinity
        var time = min(0.3, duration / 2)
        while time < duration {
            try Task.checkCancellation()
            if let image = try? await generator.image(at: CMTime(seconds: time, preferredTimescale: 600)).image {
                let print = fingerprint(image)
                let changed = lastPrint.map { difference($0, print) > 0.12 } ?? true
                if changed || time - lastKept >= maxGap {
                    kept.append((time, image))
                    lastKept = time
                }
                lastPrint = print
            }
            time += step
        }
        if kept.count > maxFrames {
            let stride = Double(kept.count) / Double(maxFrames)
            kept = (0..<maxFrames).map { kept[Int(Double($0) * stride)] }
        }
        return kept.compactMap { item in
            guard let jpeg = jpegData(item.image) else { return nil }
            return Frame(time: item.time, jpeg: jpeg, text: recognizeText(in: item.image))
        }
    }

    /// 16×16 grey thumbnail, enough to notice a cut or new text.
    private static func fingerprint(_ image: CGImage) -> [Float] {
        let side = 16
        var pixels = [UInt8](repeating: 0, count: side * side)
        guard let context = CGContext(data: &pixels, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return [] }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        return pixels.map { Float($0) / 255 }
    }

    private static func difference(_ a: [Float], _ b: [Float]) -> Float {
        guard a.count == b.count, !a.isEmpty else { return 1 }
        return zip(a, b).reduce(0) { $0 + abs($1.0 - $1.1) } / Float(a.count)
    }

    private static func jpegData(_ image: CGImage) -> Data? {
        let rep = NSBitmapImageRep(cgImage: image)
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.7])
    }

    /// On-screen text (captions, titles, prices) with Apple's text recognition, on the Mac.
    private static func recognizeText(in image: CGImage) -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["de-DE", "en-US"]
        request.usesLanguageCorrection = true
        try? VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? [])
            .filter { $0.confidence > 0.4 }
            .compactMap { $0.topCandidates(1).first?.string }
            .joined(separator: " ")
    }

    /// Spoken words with timestamps, recognized on the Mac (no upload of the audio).
    private static func transcribe(_ asset: AVURLAsset, into folder: URL, language: String) async throws -> String {
        guard await authorizeSpeech() else { return "" }
        let audio = folder.appendingPathComponent("audio.m4a")
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { return "" }
        try await export.export(to: audio, as: .m4a)

        let locale = Locale(identifier: language.contains("-") ? language : language == "en" ? "en-US" : "\(language)-\(language.uppercased())")
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(locale: Locale(identifier: "de-DE")),
              recognizer.isAvailable else { return "" }
        let request = SFSpeechURLRecognitionRequest(url: audio)
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        // On the Mac when possible: no length limit and nothing leaves the computer.
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }

        final class TaskBox: @unchecked Sendable { var task: SFSpeechRecognitionTask? }
        let box = TaskBox()
        let segments: [SFTranscriptionSegment] = try await withTaskCancellationHandler { try await withCheckedThrowingContinuation { continuation in
            var finished = false
            var collected: [SFTranscriptionSegment] = []
            box.task = recognizer.recognitionTask(with: request) { result, error in
                guard !finished else { return }
                if let result {
                    collected = result.bestTranscription.segments
                    if result.isFinal {
                        finished = true
                        continuation.resume(returning: collected)
                    }
                } else if let error {
                    finished = true
                    // "No speech detected" is an answer too.
                    collected.isEmpty ? continuation.resume(throwing: error) : continuation.resume(returning: collected)
                }
            }
        } } onCancel: {
            // Ends with an error callback, which resumes the continuation above.
            box.task?.cancel()
        }
        // Group the words into lines of about 5 seconds.
        var lines: [String] = []
        var start: Double?
        var words: [String] = []
        for segment in segments {
            if start == nil { start = segment.timestamp }
            words.append(segment.substring)
            if segment.timestamp + segment.duration - (start ?? 0) >= 5 {
                lines.append("[\(format(start ?? 0))] " + words.joined(separator: " "))
                start = nil
                words = []
            }
        }
        if !words.isEmpty { lines.append("[\(format(start ?? 0))] " + words.joined(separator: " ")) }
        return lines.joined(separator: "\n")
    }

    private static func authorizeSpeech() async -> Bool {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
            }
        default: return false
        }
    }

    // MARK: Notes

    static let notesSystem = "Du schaust dir Videos anhand von Standbildern mit Zeitstempeln und dem gesprochenen Text an und schreibst knappe, sachliche Notizen."

    /// Everything but the pictures: title, transcript and the task. Both ways use the same text.
    private static func notesRequest(_ material: Material, title: String, caption: String, source: String, focus: String) -> String {
        let transcript = material.transcript.isEmpty ? "(nichts Gesprochenes erkannt)" : String(material.transcript.prefix(60_000))
        return """
            Video: \(title.isEmpty ? source : title)
            Länge: \(format(material.duration))
            \(focus.isEmpty ? "" : "Besonders achten auf: \(focus)\n")
            \(caption.isEmpty || caption == title ? "" : "Caption bzw. Beschreibung unter dem Video (vom Ersteller; gehört zum Inhalt, oft mit Details, Listen oder Links, auf die das Video nur verweist):\n\(caption.prefix(8_000))\n")
            Gesprochener Text (automatisch erkannt, kann Fehler haben):
            \(transcript)

            Schreib Notizen zu diesem Video auf Deutsch:
            1. Ein bis zwei Sätze, worum es geht.
            2. Die wichtigen Punkte in zeitlicher Reihenfolge als Liste, jeder mit Zeitstempel [m:ss]: was passiert, was gezeigt oder gesagt wird, Zahlen, Namen, Produkte, Schritte.
            3. Falls passend: konkrete Infos zum Mitnehmen (Rezept, Anleitung, Links, Preise).
            Halte dich an das, was in den Bildern, im Bildtext, im Gesprochenen und in der Caption wirklich vorkommt; rate nichts dazu. \
            Verweist das Video auf die Caption, übernimm die Punkte daraus vollständig. Beschreibe Personen nur über das, was sie tun und sagen.
            Antworte nur mit den Notizen.
            """
    }

    /// "Bild bei 0:12 – Text im Bild: …" (the text only when it changed from the frame before).
    private static func labels(for frames: [Frame]) -> [String] {
        var lastText = ""
        return frames.map { frame in
            var label = "Bild bei \(format(frame.time))"
            if !frame.text.isEmpty, frame.text != lastText { label += " – Text im Bild: \(frame.text.prefix(400))" }
            lastText = frame.text
            return label
        }
    }

    /// API key: every frame as its own picture in one request, paid per token.
    private static func analyzeWithAPI(_ material: Material, request: String, modelID: String,
                                       apiKey: String) async throws -> (notes: String, cost: Double, modelID: String) {
        var content: [[String: Any]] = []
        for (frame, label) in zip(material.frames, labels(for: material.frames)) {
            content.append(["type": "text", "text": label])
            content.append(["type": "image", "source": ["type": "base64", "media_type": "image/jpeg", "data": frame.jpeg.base64EncodedString()]])
        }
        content.append(["type": "text", "text": request])

        let events = AnthropicClient.stream(apiKey: apiKey, model: modelID, system: notesSystem,
                                            messages: [["role": "user", "content": content]], effort: .low,
                                            tools: [], webSearch: false, container: nil)
        let reply = try await collect(events, modelID: modelID)
        let pricing = ModelCatalog.model(for: reply.servedBy) ?? ModelCatalog.model(for: modelID)
        let cost = pricing?.cost(inputTokens: reply.input, outputTokens: reply.output,
                                 cacheWriteTokens: reply.cacheWrite, cacheReadTokens: reply.cacheRead) ?? 0
        return (reply.notes, cost, reply.servedBy)
    }

    /// Claude (Abo): Claude Code can only look at pictures with Read, so the frames go onto a few contact sheets
    /// (six tiles each, timestamp in the corner) in the temp folder. Counts against the subscription, no per-token price.
    private static func analyzeWithSubscription(_ material: Material, request: String, modelID: String,
                                                folder: URL) async throws -> (notes: String, cost: Double, modelID: String) {
        let sheets = try contactSheets(material.frames, into: folder)
        let onScreen = labels(for: material.frames).filter { $0.contains("Text im Bild") }
        let prompt = """
            Die Standbilder des Videos liegen auf \(sheets.count) Bildtafeln; jede Kachel zeigt oben links ihren Zeitstempel. \
            Sieh dir zuerst alle Tafeln mit Read an.
            \(onScreen.isEmpty ? "" : "\nErkannter Text im Bild:\n" + onScreen.joined(separator: "\n") + "\n")
            \(request)
            """
        let events = ClaudeCodeClient.stream(model: ModelCatalog.subscriptionPrefix + modelID, system: notesSystem,
                                             turns: [ClaudeTurn(role: "user", text: prompt, images: sheets)],
                                             agentName: "Piko", effort: .low, workspace: folder, webSearch: false)
        let reply = try await collect(events, modelID: modelID)
        return (reply.notes, 0, reply.servedBy)
    }

    private struct Reply {
        var notes = ""
        var servedBy = ""
        var input = 0, output = 0, cacheWrite = 0, cacheRead = 0
    }

    private static func collect(_ events: AsyncThrowingStream<ClaudeStreamEvent, Error>, modelID: String) async throws -> Reply {
        var reply = Reply(servedBy: modelID)
        var text = ""
        var end: TurnEnd?
        for try await event in events {
            try Task.checkCancellation()
            switch event {
            case let .started(model, inTokens, writeTokens, readTokens):
                if let model { reply.servedBy = model }
                reply.input = inTokens; reply.cacheWrite = writeTokens; reply.cacheRead = readTokens
            case .text(let delta): text += delta
            case .finished(let result): end = result
            default: break
            }
        }
        reply.notes = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !reply.notes.isEmpty else {
            throw ToolError(end?.stopReason == "refusal"
                ? String(localized: "Das Modell wollte dieses Video nicht beschreiben.")
                : String(localized: "Das Modell hat keine Notizen geliefert."))
        }
        if let finalInput = end?.inputTokens { reply.input = finalInput }
        reply.output = end?.outputTokens ?? reply.notes.count / 4
        return reply
    }

    /// 3 × 2 tiles per sheet, each frame scaled into a 400-pixel-wide tile with its timestamp drawn top left.
    private static func contactSheets(_ frames: [Frame], into folder: URL) throws -> [URL] {
        let images = frames.compactMap { frame -> (Double, CGImage)? in
            guard let source = CGImageSourceCreateWithData(frame.jpeg as CFData, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return nil }
            return (frame.time, image)
        }
        guard let first = images.first?.1 else { throw ToolError(String(localized: "Aus dem Video kamen keine Bilder.")) }
        let columns = 3, rows = 2, gap = 6
        let tileWidth = 400
        let tileHeight = min(720, max(200, Int(Double(tileWidth) * Double(first.height) / Double(first.width))))
        let width = columns * tileWidth + (columns - 1) * gap
        var urls: [URL] = []
        for (sheetIndex, start) in stride(from: 0, to: images.count, by: columns * rows).enumerated() {
            let chunk = Array(images[start..<min(start + columns * rows, images.count)])
            let usedRows = (chunk.count + columns - 1) / columns
            let height = usedRows * tileHeight + (usedRows - 1) * gap
            guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { continue }
            context.setFillColor(CGColor(gray: 0, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            let previous = NSGraphicsContext.current
            NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
            for (i, (time, image)) in chunk.enumerated() {
                let column = i % columns, row = i / columns
                let x = column * (tileWidth + gap)
                let y = height - (row + 1) * tileHeight - row * gap
                let tile = CGRect(x: x, y: y, width: tileWidth, height: tileHeight)
                // Fit inside the tile, keeping the picture's shape.
                let scale = min(tile.width / CGFloat(image.width), tile.height / CGFloat(image.height))
                let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
                context.draw(image, in: CGRect(x: tile.midX - size.width / 2, y: tile.midY - size.height / 2,
                                               width: size.width, height: size.height))
                let label = NSAttributedString(string: " \(format(time)) ", attributes: [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 26, weight: .bold),
                    .foregroundColor: NSColor.white, .backgroundColor: NSColor.black.withAlphaComponent(0.75)])
                label.draw(at: CGPoint(x: tile.minX + 6, y: tile.maxY - label.size().height - 6))
            }
            NSGraphicsContext.current = previous
            guard let sheet = context.makeImage(),
                  let data = NSBitmapImageRep(cgImage: sheet).representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else { continue }
            let url = folder.appendingPathComponent("tafel-\(sheetIndex + 1).jpg")
            try data.write(to: url)
            urls.append(url)
        }
        return urls
    }

    /// Writes the notes to "Video-Notizen/<Titel>.md" in the agent's folder (or to `folder`); returns the file.
    private static func save(notes: String, title: String, source: String, to workspace: Workspace, folder: URL? = nil) throws -> URL {
        // In a sidebar folder the notes belong to everyone there.
        let folder = folder ?? (workspace.shared?.root ?? workspace.root).appendingPathComponent("Video-Notizen", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let date = Date.now.formatted(.iso8601.year().month().day())
        let cleaned = title.components(separatedBy: CharacterSet(charactersIn: "/\\:?*\"<>|\n")).joined(separator: " ")
            .trimmingCharacters(in: .whitespaces)
        let base = "\(date) \(cleaned.isEmpty ? "Video" : String(cleaned.prefix(60)))"
        var file = folder.appendingPathComponent(base + ".md")
        var n = 2
        while FileManager.default.fileExists(atPath: file.path) {
            file = folder.appendingPathComponent("\(base) \(n).md")
            n += 1
        }
        let header = "# \(title.isEmpty ? "Video" : title)\n\nQuelle: \(source)\n\n"
        try (header + notes + "\n").write(to: file, atomically: true, encoding: .utf8)
        return file
    }

    static func format(_ seconds: Double) -> String {
        let total = Int(seconds.rounded(.down))
        return total >= 3600 ? String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60)
            : String(format: "%d:%02d", total / 60, total % 60)
    }
}

/// Lets exactly one of several racing callers through.
private final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    func claim() -> Bool { lock.lock(); defer { lock.unlock() }; if done { return false }; done = true; return true }
}

private extension Process {
    struct Output { let text: String; let failed: Bool }

    /// Runs a program and returns its combined output; stops it on timeout or when the task is cancelled.
    static func output(_ path: String, _ arguments: [String], timeout: TimeInterval) async throws -> Output {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        var environment = ProcessInfo.processInfo.environment
        // So yt-dlp finds ffmpeg from Homebrew for merging.
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (environment["PATH"] ?? "")
        process.environment = environment
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                process.terminationHandler = { proc in
                    let data = pipe.fileHandleForReading.readDataToEndOfFile()
                    continuation.resume(returning: Output(text: String(decoding: data, as: UTF8.self), failed: proc.terminationStatus != 0))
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
        } onCancel: {
            if process.isRunning { process.terminate() }
        }
    }
}
