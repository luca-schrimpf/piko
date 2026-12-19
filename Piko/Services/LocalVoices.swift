import AVFoundation
import CryptoKit
import Foundation
import NaturalLanguage
import Observation

/// Voice models Piko runs itself, on this Mac: downloaded once, then free and offline. For now Supertonic 3
/// (31 languages, 10 voices); the list is built so more models can join.
enum LocalVoices {
    struct File {
        let path: String
        let size: Int64
        /// SHA-256 of the big files (as Hugging Face lists them), checked after the download.
        var sha256: String?
    }

    struct Model: Identifiable {
        let id: String
        let name: String
        let blurb: String
        let license: String
        let repo: String
        let revision: String
        let files: [File]
        let voices: [Voice]

        var bytes: Int64 { files.reduce(0) { $0 + $1.size } }
        var sizeText: String { ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file) }
        var folder: URL { LocalVoices.base.appendingPathComponent(id, isDirectory: true) }

        func url(of file: File) -> URL {
            URL(string: "https://huggingface.co/\(repo)/resolve/\(revision)/\(file.path)")!
        }
    }

    struct Voice: Identifiable, Hashable {
        let model: String
        let voiceID: String
        let name: String
        let detail: String

        var id: String { model + "/" + voiceID }
    }

    static var base: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Piko/Stimmen", isDirectory: true)
    }

    static let supertonic: Model = {
        let styles = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"]
        let styleSizes: [Int64] = [292_046, 292_423, 290_794, 291_808, 291_479, 291_748, 292_055, 290_198, 291_522, 291_469]
        let voices = styles.map { style in
            let female = style.hasPrefix("F")
            return Voice(model: "supertonic3", voiceID: style,
                         name: (female ? String(localized: "Weiblich") : String(localized: "Männlich")) + " " + style.dropFirst(),
                         detail: female ? String(localized: "Frauenstimme") : String(localized: "Männerstimme"))
        }
        return Model(
            id: "supertonic3", name: "Supertonic-3",
            blurb: String(localized: "31 Sprachen mit Deutsch · 10 fertige Stimmen · sehr schnell"),
            license: String(localized: "Modell von Supertone, Lizenz OpenRAIL-M"),
            repo: "supertone-oss-archive/supertonic-3", revision: "aafc6e32416a594460b32413efc49d7fe4ce6d46",
            files: [
                File(path: "onnx/tts.json", size: 8_253),
                File(path: "onnx/unicode_indexer.json", size: 277_676),
                File(path: "onnx/duration_predictor.onnx", size: 3_700_147,
                     sha256: "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db"),
                File(path: "onnx/text_encoder.onnx", size: 36_416_150,
                     sha256: "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff"),
                File(path: "onnx/vector_estimator.onnx", size: 256_534_781,
                     sha256: "883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c"),
                File(path: "onnx/vocoder.onnx", size: 101_424_195,
                     sha256: "085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba"),
            ] + zip(styles, styleSizes).map { File(path: "voice_styles/\($0).json", size: $1) },
            voices: voices)
    }()

    static let models = [supertonic]

    static func model(_ id: String) -> Model? { models.first { $0.id == id } }

    static func voice(_ stored: String) -> Voice? {
        let (model, voice) = split(stored)
        return self.model(model)?.voices.first { $0.voiceID == voice }
    }

    /// "supertonic3/M1" → ("supertonic3", "M1"); anything else → the first model's default voice.
    static func split(_ stored: String) -> (model: String, voice: String) {
        let parts = stored.split(separator: "/", maxSplits: 1).map(String.init)
        if parts.count == 2, let model = model(parts[0]), model.voices.contains(where: { $0.voiceID == parts[1] }) {
            return (parts[0], parts[1])
        }
        return (supertonic.id, "M1")
    }

    static func isInstalled(_ model: Model) -> Bool {
        model.files.allSatisfy { file in
            let url = model.folder.appendingPathComponent(file.path)
            return ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? Int64) == file.size
        }
    }

    /// Languages in the studio's menu, German first.
    static var languages: [(code: String, name: String)] {
        let german = Locale(identifier: "de")
        return Supertonic.languages.map { ($0, german.localizedString(forLanguageCode: $0) ?? $0) }
    }

    /// The language of a text among the model's languages; German when unsure.
    static func language(of text: String) -> String {
        let recognizer = NLLanguageRecognizer()
        recognizer.languageConstraints = Supertonic.languages.map { NLLanguage($0) }
        recognizer.processString(String(text.prefix(600)))
        guard let (language, confidence) = recognizer.languageHypotheses(withMaximum: 1).first, confidence > 0.6 else { return "de" }
        return language.rawValue
    }
}

// MARK: - Speaking

/// Turns text into audio with a downloaded model, one job at a time off the main thread; keeps the model loaded.
final class LocalSpeech: @unchecked Sendable {
    static let shared = LocalSpeech()

    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private let queue = DispatchQueue(label: "app.piko.speech", qos: .userInitiated)
    private var engines: [String: Supertonic] = [:]
    private var styles: [String: Supertonic.Style] = [:]

    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        func set() { lock.withLock { value = true } }
        var isSet: Bool { lock.withLock { value } }
    }

    /// Samples (mono floats) and their sample rate. `speed` 1 = normal.
    func samples(_ text: String, voice stored: String, language: String, speed: Double = 1) async throws -> ([Float], Int) {
        let (modelID, voiceID) = LocalVoices.split(stored)
        guard let model = LocalVoices.model(modelID) else { throw Failure(message: "Unbekanntes Sprachmodell.") }
        guard LocalVoices.isInstalled(model) else {
            throw Failure(message: String(localized: "\(model.name) ist noch nicht geladen – im Voice-Studio oder in den Einstellungen herunterladen."))
        }
        let flag = Flag()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                queue.async {
                    do {
                        let engine = try self.engine(for: model)
                        let style = try self.style(model, voiceID)
                        let samples = try engine.speak(text, language: language, style: style, speed: Float(1.05 * speed),
                                                       cancelled: { flag.isSet })
                        continuation.resume(returning: (samples, engine.sampleRate))
                    } catch {
                        continuation.resume(throwing: error)
                    }
                }
            }
        } onCancel: {
            flag.set()
        }
    }

    /// WAV bytes, e.g. to play right away.
    func wav(_ text: String, voice: String, language: String, speed: Double = 1) async throws -> Data {
        let (samples, rate) = try await samples(text, voice: voice, language: language, speed: speed)
        return Self.wav(samples, sampleRate: rate)
    }

    /// Records into an AAC file (.m4a), small enough to keep and share.
    func record(_ text: String, voice: String, language: String, speed: Double = 1, to file: URL) async throws -> Double {
        let (samples, rate) = try await samples(text, voice: voice, language: language, speed: speed)
        try Self.writeM4A(samples, sampleRate: rate, to: file)
        return Double(samples.count) / Double(rate)
    }

    func unload(_ modelID: String) {
        queue.async {
            self.engines[modelID] = nil
            self.styles = self.styles.filter { !$0.key.hasPrefix(modelID + "/") }
        }
    }

    private func engine(for model: LocalVoices.Model) throws -> Supertonic {
        if let engine = engines[model.id] { return engine }
        let engine = try Supertonic(folder: model.folder)
        engines[model.id] = engine
        return engine
    }

    private func style(_ model: LocalVoices.Model, _ voice: String) throws -> Supertonic.Style {
        let key = model.id + "/" + voice
        if let style = styles[key] { return style }
        let style = try Supertonic.Style(file: model.folder.appendingPathComponent("voice_styles/\(voice).json"))
        styles[key] = style
        return style
    }

    static func wav(_ samples: [Float], sampleRate: Int) -> Data {
        var data = Data()
        func put<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        let bytes = UInt32(samples.count * 2)
        data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36) + bytes)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
        put(UInt32(sampleRate)); put(UInt32(sampleRate * 2)); put(UInt16(2)); put(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); put(bytes)
        data.reserveCapacity(data.count + samples.count * 2)
        for sample in samples { put(Int16(max(-1, min(1, sample)) * 32767)) }
        return data
    }

    static func writeM4A(_ samples: [Float], sampleRate: Int, to file: URL) throws {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: Double(sampleRate), channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(max(1, samples.count))) else {
            throw Failure(message: "Audio ließ sich nicht anlegen.")
        }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { source in
            if let base = source.baseAddress { buffer.floatChannelData![0].update(from: base, count: samples.count) }
        }
        try? FileManager.default.removeItem(at: file)
        let output = try AVAudioFile(forWriting: file, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 128_000,
        ])
        try output.write(from: buffer)
    }
}

// MARK: - Library

/// Which models are downloaded, downloads in progress, previews; shared by the studio, the voice picker and
/// `make_voiceover`.
@MainActor
@Observable
final class LocalVoiceStore {
    static let shared = LocalVoiceStore()

    private(set) var installed: Set<String> = []
    /// Model id → bytes received so far.
    private(set) var downloading: [String: Int64] = [:]
    private(set) var problem: String?
    private(set) var previewing: String?
    private(set) var previewLoading = false

    private var downloads: [String: Task<Void, Never>] = [:]
    private var player: AVAudioPlayer?
    private var previewTask: Task<Void, Never>?

    init() { refresh() }

    func refresh() {
        installed = Set(LocalVoices.models.filter(LocalVoices.isInstalled).map(\.id))
    }

    var installedModels: [LocalVoices.Model] { LocalVoices.models.filter { installed.contains($0.id) } }
    var hasVoices: Bool { !installed.isEmpty }

    func progress(_ model: LocalVoices.Model) -> Double? {
        downloading[model.id].map { Double($0) / Double(max(1, model.bytes)) }
    }

    func clearProblem() { problem = nil }

    // MARK: Download

    func download(_ model: LocalVoices.Model) {
        guard downloads[model.id] == nil, !installed.contains(model.id) else { return }
        problem = nil
        downloading[model.id] = 0
        downloads[model.id] = Task {
            defer {
                downloads[model.id] = nil
                downloading[model.id] = nil
            }
            let fm = FileManager.default
            let partial = LocalVoices.base.appendingPathComponent(model.id + ".partial", isDirectory: true)
            do {
                try fm.createDirectory(at: partial, withIntermediateDirectories: true)
                var done: Int64 = 0
                for file in model.files {
                    try Task.checkCancellation()
                    let target = partial.appendingPathComponent(file.path)
                    try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                    let size = (try? fm.attributesOfItem(atPath: target.path)[.size]) as? Int64
                    if size != file.size {
                        let before = done
                        try await FileDownload.fetch(model.url(of: file), to: target) { [weak self] bytes in
                            Task { @MainActor in self?.downloading[model.id] = before + bytes }
                        }
                        if let expected = file.sha256, try await Task.detached(operation: { try Self.sha256(of: target) }).value != expected {
                            try? fm.removeItem(at: target)
                            throw LocalSpeech.Failure(message: String(localized: "\(file.path) kam beschädigt an – bitte noch mal laden."))
                        }
                    }
                    done += file.size
                    downloading[model.id] = done
                }
                try? fm.removeItem(at: model.folder)
                try fm.moveItem(at: partial, to: model.folder)
                refresh()
            } catch is CancellationError {
            } catch let error as URLError where error.code == .cancelled {
            } catch {
                problem = String(localized: "Download von \(model.name) nicht geklappt: \(error.localizedDescription)")
            }
        }
    }

    func cancelDownload(_ model: LocalVoices.Model) {
        downloads[model.id]?.cancel()
    }

    func delete(_ model: LocalVoices.Model) {
        stopPreview()
        LocalSpeech.shared.unload(model.id)
        try? FileManager.default.removeItem(at: model.folder)
        try? FileManager.default.removeItem(at: LocalVoices.base.appendingPathComponent(model.id + ".partial"))
        try? FileManager.default.removeItem(at: Self.previewFolder)
        refresh()
    }

    private nonisolated static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 4 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Preview

    private static var previewFolder: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Piko/Stimmproben", isDirectory: true)
    }

    /// Plays a short sample of the voice: the start of `text` when there is one (so you hear it on your own words),
    /// otherwise a stock sentence in the language. Tapping the same voice again stops it.
    func togglePreview(_ voice: LocalVoices.Voice, language: String = "de", text: String? = nil) {
        if previewing == voice.id {
            stopPreview()
            return
        }
        stopPreview()
        previewing = voice.id
        previewLoading = true
        let excerpt = text.map(Self.excerpt).flatMap { $0.isEmpty ? nil : $0 }
        previewTask = Task {
            do {
                let player: AVAudioPlayer
                if let excerpt {
                    let key = "\(voice.id)|\(language)|\(excerpt)"
                    let data: Data
                    if let cached = excerptCache[key] {
                        data = cached
                    } else {
                        data = try await LocalSpeech.shared.wav(excerpt, voice: voice.id, language: language)
                        if excerptCache.count > 24 { excerptCache.removeAll() }
                        excerptCache[key] = data
                    }
                    player = try AVAudioPlayer(data: data)
                } else {
                    let folder = Self.previewFolder
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    let file = folder.appendingPathComponent("\(voice.model)_\(voice.voiceID)_\(language).wav")
                    if !FileManager.default.fileExists(atPath: file.path) {
                        let data = try await LocalSpeech.shared.wav(Self.sample(for: language), voice: voice.id, language: language)
                        try data.write(to: file, options: .atomic)
                    }
                    player = try AVAudioPlayer(contentsOf: file)
                }
                guard !Task.isCancelled, previewing == voice.id else { return }
                previewLoading = false
                self.player = player
                player.play()
                try? await Task.sleep(for: .seconds(player.duration + 0.2))
                if previewing == voice.id, self.player === player { stopPreview() }
            } catch is CancellationError {
            } catch {
                guard previewing == voice.id else { return }
                problem = error.localizedDescription
                stopPreview()
            }
        }
    }

    /// Samples of the user's own text, by voice, language and words, so ▶︎ again doesn't compute again.
    private var excerptCache: [String: Data] = [:]

    /// The start of a text, enough to judge a voice: whole sentences up to about 140 characters, or the first
    /// words of a long sentence (cut between words).
    nonisolated static func excerpt(_ text: String) -> String {
        let text = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let limit = 140
        guard text.count > limit else { return text }
        var result = ""
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { sentence, _, _, stop in
            guard let sentence = sentence?.trimmingCharacters(in: .whitespaces), !sentence.isEmpty else { return }
            if result.isEmpty || result.count + sentence.count + 1 <= limit {
                result += (result.isEmpty ? "" : " ") + sentence
            }
            if result.count >= 60 { stop = true }
        }
        guard result.count > limit + 40 else { return result }
        var words = ""
        for word in result.split(separator: " ") {
            if words.count + word.count + 1 > limit { break }
            words += (words.isEmpty ? "" : " ") + word
        }
        return words.trimmingCharacters(in: CharacterSet(charactersIn: ",;:–-")) + "."
    }

    func stopPreview() {
        previewTask?.cancel()
        previewTask = nil
        player?.stop()
        player = nil
        previewing = nil
        previewLoading = false
    }

    private static func sample(for language: String) -> String {
        switch language {
        case "de": "Hallo! So klinge ich, wenn ich deinen Text einspreche."
        case "fr": "Bonjour ! Voici comment je sonne quand je lis ton texte."
        case "es": "¡Hola! Así sueno cuando leo tu texto."
        case "it": "Ciao! Ecco come suono quando leggo il tuo testo."
        case "nl": "Hallo! Zo klink ik als ik je tekst voorlees."
        case "pt": "Olá! É assim que eu soo quando leio o teu texto."
        default: "Hi there! This is how I sound when I read your text."
        }
    }

    // MARK: Per agent

    /// The studio's voice for one agent ("supertonic3/M1"), also used when the agent records itself.
    static func choice(for agent: UUID) -> String? {
        UserDefaults.standard.string(forKey: "voiceStudioChoice." + agent.uuidString).flatMap { LocalVoices.voice($0)?.id }
    }

    static func setChoice(_ value: String, for agent: UUID) {
        UserDefaults.standard.set(value, forKey: "voiceStudioChoice." + agent.uuidString)
    }

    static func speed(for agent: UUID) -> Double {
        UserDefaults.standard.object(forKey: "voiceStudioSpeed." + agent.uuidString) as? Double ?? 1
    }

    static func setSpeed(_ value: Double, for agent: UUID) {
        UserDefaults.standard.set(value, forKey: "voiceStudioSpeed." + agent.uuidString)
    }

    static func language(for agent: UUID) -> String {
        UserDefaults.standard.string(forKey: "voiceStudioLanguage." + agent.uuidString) ?? "de"
    }

    static func setLanguage(_ value: String, for agent: UUID) {
        UserDefaults.standard.set(value, forKey: "voiceStudioLanguage." + agent.uuidString)
    }
}

/// One file download with progress; cancelling the task cancels it.
private final class FileDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let target: URL
    private let progress: @Sendable (Int64) -> Void
    private var continuation: CheckedContinuation<Void, Error>?
    private var moveError: Error?
    private var task: URLSessionDownloadTask?
    private let lock = NSLock()

    private init(target: URL, progress: @escaping @Sendable (Int64) -> Void) {
        self.target = target
        self.progress = progress
    }

    static func fetch(_ url: URL, to target: URL, progress: @escaping @Sendable (Int64) -> Void) async throws {
        let download = FileDownload(target: target, progress: progress)
        let session = URLSession(configuration: .default, delegate: download, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                download.lock.withLock {
                    download.continuation = continuation
                    download.task = session.downloadTask(with: url)
                }
                download.task?.resume()
            }
        } onCancel: {
            download.lock.withLock { download.task }?.cancel()
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        progress(totalBytesWritten)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        if let response = downloadTask.response as? HTTPURLResponse, !(200..<300).contains(response.statusCode) {
            moveError = LocalSpeech.Failure(message: String(localized: "Server antwortete mit \(response.statusCode)."))
            return
        }
        do {
            try? FileManager.default.removeItem(at: target)
            try FileManager.default.moveItem(at: location, to: target)
        } catch {
            moveError = error
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let continuation = lock.withLock { () -> CheckedContinuation<Void, Error>? in
            defer { self.continuation = nil }
            return self.continuation
        }
        if let error = error ?? moveError {
            continuation?.resume(throwing: error)
        } else {
            continuation?.resume()
        }
    }
}
