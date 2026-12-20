import AVFoundation
import Foundation
import Observation

/// Where a voice comes from. Stored on agents as "<engine>:<voice>", e.g. "openai:marin".
enum VoiceEngine: String, CaseIterable {
    case system, openai, elevenlabs, local

    var label: String {
        switch self {
        case .system: String(localized: "Mac- und Siri-Stimmen (gratis, offline)")
        case .openai: String(localized: "OpenAI (≈ 1,5 ct pro Minute)")
        case .elevenlabs: String(localized: "ElevenLabs (Credits)")
        case .local: String(localized: "Piko-Stimmen (gratis, offline)")
        }
    }
}

struct VoiceRef: Hashable {
    let engine: VoiceEngine
    /// System voice identifier, OpenAI voice name, ElevenLabs voice id or a Piko voice "<model>/<voice>".
    /// ("voicestudio:…" from the time Piko used the VoiceStudio app reads as a Piko voice.)
    /// Empty system = best installed.
    let voice: String

    init(engine: VoiceEngine, voice: String) {
        self.engine = engine
        self.voice = voice
    }

    init(_ stored: String) {
        let parts = stored.split(separator: ":", maxSplits: 1).map(String.init)
        engine = parts.first == "voicestudio" ? .local : parts.first.flatMap(VoiceEngine.init(rawValue:)) ?? .system
        voice = parts.count > 1 ? parts[1] : ""
    }

    var stored: String { "\(engine.rawValue):\(voice)" }
}

struct VoiceOption: Identifiable, Hashable {
    let id: String
    let name: String
}

/// All voices Piko can offer, plus the default voice from Settings.
@MainActor
@Observable
final class VoiceCatalog {
    static let shared = VoiceCatalog()
    nonisolated static let elevenAccount = "elevenlabs"
    static let defaultKey = "defaultVoice"

    private(set) var hasOpenAIKey = false
    private(set) var hasElevenKey = false
    private(set) var elevenVoices: [VoiceOption] = []
    private(set) var elevenProblem: String?

    /// OpenAI's built-in voices; marin and cedar sound the most natural.
    let openAIVoices: [VoiceOption] = [
        .init(id: "marin", name: "Marin – warm, natürlich (empfohlen)"),
        .init(id: "cedar", name: "Cedar – ruhig, natürlich (empfohlen)"),
        .init(id: "coral", name: "Coral – freundlich"),
        .init(id: "sage", name: "Sage – sanft"),
        .init(id: "nova", name: "Nova – hell"),
        .init(id: "shimmer", name: "Shimmer – klar"),
        .init(id: "alloy", name: "Alloy – neutral"),
        .init(id: "ash", name: "Ash – tief"),
        .init(id: "ballad", name: "Ballad – erzählend"),
        .init(id: "echo", name: "Echo – sachlich"),
        .init(id: "fable", name: "Fable – lebhaft"),
        .init(id: "onyx", name: "Onyx – sehr tief"),
        .init(id: "verse", name: "Verse – ausdrucksstark"),
    ]

    init() {
        if let cached = UserDefaults.standard.array(forKey: "elevenVoices") as? [[String]] {
            elevenVoices = cached.compactMap { $0.count == 2 ? VoiceOption(id: $0[0], name: $0[1]) : nil }
        }
        refreshKeys()
    }

    var defaultVoice: String {
        get { UserDefaults.standard.string(forKey: Self.defaultKey) ?? "system:" }
        set { UserDefaults.standard.set(newValue, forKey: Self.defaultKey) }
    }

    /// The voice an agent actually uses (empty = default from Settings).
    func resolve(_ agentVoice: String) -> VoiceRef {
        VoiceRef(agentVoice.isEmpty ? defaultVoice : agentVoice)
    }

    func refreshKeys() {
        hasOpenAIKey = KeychainStore.exists(account: Provider.openai.rawValue)
        hasElevenKey = KeychainStore.exists(account: Self.elevenAccount)
    }

    /// German and English voices installed on this Mac, best quality first.
    var systemVoices: [VoiceOption] {
        let languages = ["de", "en"]
        return AVSpeechSynthesisVoice.speechVoices()
            .filter { voice in languages.contains { voice.language.hasPrefix($0) } }
            .filter { !$0.identifier.contains("eloquence") && !$0.identifier.contains("speech.synthesis.voice") }
            .sorted { a, b in
                if a.language.hasPrefix("de") != b.language.hasPrefix("de") { return a.language.hasPrefix("de") }
                if Self.isSiri(a) != Self.isSiri(b) { return Self.isSiri(a) }
                if a.quality != b.quality { return a.quality.rawValue > b.quality.rawValue }
                return a.name < b.name
            }
            .map { voice in
                let quality = switch voice.quality {
                case .premium: " · Premium"
                case .enhanced: " · Erweitert"
                default: ""
                }
                if Self.isSiri(voice) {
                    return VoiceOption(id: voice.identifier, name: "Siri – \(voice.name) (\(voice.language))")
                }
                return VoiceOption(id: voice.identifier, name: "\(voice.name) (\(voice.language))\(quality)")
            }
    }

    /// Siri voices (downloaded in System Settings) sound the most natural of the Mac voices.
    nonisolated static func isSiri(_ voice: AVSpeechSynthesisVoice) -> Bool {
        voice.identifier.hasPrefix("com.apple.siri")
    }

    var hasNiceSystemVoice: Bool {
        AVSpeechSynthesisVoice.speechVoices().contains { $0.language.hasPrefix("de") && $0.quality != .default }
    }

    func name(of ref: VoiceRef) -> String {
        switch ref.engine {
        case .system:
            if ref.voice.isEmpty { return String(localized: "Beste Mac-Stimme (Siri, falls geladen)") }
            guard let voice = AVSpeechSynthesisVoice(identifier: ref.voice) else { return ref.voice }
            return Self.isSiri(voice) ? "Siri – \(voice.name)" : voice.name
        case .openai:
            return "OpenAI " + (openAIVoices.first { $0.id == ref.voice }?.name.components(separatedBy: " – ").first ?? ref.voice)
        case .elevenlabs:
            return "ElevenLabs " + (elevenVoices.first { $0.id == ref.voice }?.name ?? "")
        case .local:
            return "Piko " + (LocalVoices.voice(ref.voice)?.name ?? ref.voice)
        }
    }

    /// Loads the voices of the user's ElevenLabs account.
    func loadElevenVoices() async {
        refreshKeys()
        guard let key = KeychainStore.read(account: Self.elevenAccount) else {
            elevenVoices = []
            return
        }
        do {
            elevenVoices = try await TTSClient.elevenVoices(key: key)
            elevenProblem = nil
            UserDefaults.standard.set(elevenVoices.map { [$0.id, $0.name] }, forKey: "elevenVoices")
        } catch {
            elevenProblem = error.localizedDescription
        }
    }
}

/// Fetches spoken audio (mp3) from OpenAI or ElevenLabs.
enum TTSClient {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// `instructions`: how OpenAI voices speak (nil = relaxed and conversational). `previous`/`next`: the text around a
    /// piece of a longer recording, so ElevenLabs keeps the flow across pieces. `timeout`: long pieces take a while.
    /// `expressive`: speak with emotion. OpenAI gets acting directions, ElevenLabs uses Eleven v4, which also
    /// performs audio tags in the text such as [excited], [whispers] or [laughs].
    static func audio(for text: String, voice: VoiceRef, instructions: String? = nil, previous: String? = nil, next: String? = nil,
                      expressive: Bool = false, timeout: TimeInterval = 60) async throws -> Data {
        // Stage directions in the text ([lacht], [Pause]): ElevenLabs acts them with Eleven v4, OpenAI gets them as
        // directions instead of reading them out.
        let directed = SpeechScript.hasDirections(text)
        switch voice.engine {
        case .openai:
            guard let key = KeychainStore.apiKey(for: .openai) else {
                throw Failure(message: String(localized: "Für OpenAI-Stimmen fehlt der OpenAI-Key."))
            }
            var request = URLRequest(url: URL(string: "https://api.openai.com/v1/audio/speech")!)
            request.httpMethod = "POST"
            request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: [
                "model": "gpt-4o-mini-tts",
                "voice": voice.voice.isEmpty ? "marin" : voice.voice,
                "input": directed ? SpeechScript.plain(text) : text,
                "instructions": (instructions ?? (expressive || directed ? emotionalDirections
                    : "Sprich natürlich, locker und freundlich, wie in einem echten Gespräch. Nicht vorlesen wie ein Nachrichtensprecher."))
                    + (directed ? " " + scriptDirections(text) : ""),
                "response_format": "mp3",
            ])
            request.timeoutInterval = timeout
            return try await send(request, service: "OpenAI")
        case .elevenlabs:
            guard let key = KeychainStore.read(account: VoiceCatalog.elevenAccount) else {
                throw Failure(message: String(localized: "Für ElevenLabs-Stimmen fehlt der ElevenLabs-Key."))
            }
            guard !voice.voice.isEmpty,
                  let url = URL(string: "https://api.elevenlabs.io/v1/text-to-speech/\(voice.voice)?output_format=mp3_44100_128") else {
                throw Failure(message: String(localized: "Keine ElevenLabs-Stimme gewählt."))
            }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.setValue(key, forHTTPHeaderField: "xi-api-key")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("audio/mpeg", forHTTPHeaderField: "Accept")
            let v4 = expressive || directed
            var body: [String: Any] = ["text": directed ? SpeechScript.elevenLabs(text) : text,
                                       "model_id": v4 ? "eleven_v4" : "eleven_multilingual_v2"]
            // Eleven v4 reads the emotion from the text and its tags; the neighbouring text is for v2 only.
            if !v4, let previous, !previous.isEmpty { body["previous_text"] = String(previous.suffix(1000)) }
            if !v4, let next, !next.isEmpty { body["next_text"] = String(next.prefix(1000)) }
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.timeoutInterval = timeout
            return try await send(request, service: "ElevenLabs")
        case .local:
            return try await LocalSpeech.shared.wav(text, voice: voice.voice, language: LocalVoices.language(of: text))
        case .system:
            throw Failure(message: "system")
        }
    }

    /// The text's stage directions as one instruction for OpenAI, which can't take them inline.
    static func scriptDirections(_ text: String) -> String {
        let directed = SpeechScript.parts(text).filter { $0.direction != nil }
        guard !directed.isEmpty else { return "Mach die Pausen, die im Text mit „…“ markiert sind." }
        let list = directed.prefix(12).map { "„\($0.text.prefix(60))“: \($0.direction!)" }.joined(separator: "; ")
        return "Regieanweisungen für einzelne Sätze, so umsetzen: \(list). Mach die Pausen, die mit „…“ markiert sind."
    }

    /// How OpenAI voices act when "Mit Emotionen sprechen" is on.
    static let emotionalDirections = """
    Sprich mit echten, hörbaren Emotionen, passend zum Inhalt jedes Satzes: Freude und Begeisterung, Spannung, \
    Überraschung, Nachdenklichkeit oder Ernst. Variiere Tempo, Lautstärke und Tonhöhe lebendig, mach Pausen an \
    spannenden Stellen und lächle hörbar bei schönen Momenten. Natürlich bleiben, nicht übertreiben.
    """

    static func elevenVoices(key: String) async throws -> [VoiceOption] {
        var request = URLRequest(url: URL(string: "https://api.elevenlabs.io/v1/voices")!)
        request.setValue(key, forHTTPHeaderField: "xi-api-key")
        let data = try await send(request, service: "ElevenLabs")
        struct Response: Decodable {
            struct Voice: Decodable {
                let voice_id: String
                let name: String
                let labels: [String: String]?
            }
            let voices: [Voice]
        }
        return try JSONDecoder().decode(Response.self, from: data).voices.map { voice in
            let traits = [voice.labels?["gender"], voice.labels?["accent"]].compactMap { $0 }.joined(separator: ", ")
            return VoiceOption(id: voice.voice_id, name: traits.isEmpty ? voice.name : "\(voice.name) – \(traits)")
        }
        .sorted { $0.name < $1.name }
    }

    private static func send(_ request: URLRequest, service: String) async throws -> Data {
        var request = request
        if request.timeoutInterval < 60 { request.timeoutInterval = 60 }
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let body = String(data: data, encoding: .utf8) ?? ""
            switch status {
            case 401, 403:
                throw Failure(message: String(localized: "\(service): Key ungültig oder ohne Berechtigung."))
            case 429:
                throw Failure(message: String(localized: "\(service): Gerade zu viele Anfragen oder Limit erreicht."))
            default:
                if body.contains("quota_exceeded") {
                    throw Failure(message: String(localized: "ElevenLabs: Keine Credits mehr für diesen Monat."))
                }
                if body.contains("insufficient_quota") {
                    throw Failure(message: String(localized: "OpenAI: Kein Guthaben mehr."))
                }
                throw Failure(message: String(localized: "\(service) antwortet mit Fehler \(status)."))
            }
        }
        return data
    }
}

/// Reads answers aloud – with a Mac voice, OpenAI or ElevenLabs (Settings: speed, default voice).
@MainActor
@Observable
final class Speaker: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
    static let shared = Speaker()
    /// The message being read right now.
    private(set) var speakingID: UUID?
    /// True while the first audio is still being fetched.
    private(set) var preparing = false
    /// Last problem with an online voice (Piko then falls back to the Mac voice).
    private(set) var problem: String?
    /// Auto-read answer whose text appears in step with the voice.
    private(set) var revealID: UUID?
    /// Characters of the spoken (plain) text already said – updated word by word for Mac voices.
    private(set) var spokenChars = 0

    private var totalChars = 1
    private var macText = ""
    private var macBase = 0
    private var chunkStart = 0
    private var chunkLength = 0
    private let engine = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private var macMarks: [(frame: Int, chars: Int)] = []
    private var macToken = 0
    private var macPlaying = false

    private let synthesizer = AVSpeechSynthesizer()
    private var player: AVAudioPlayer?
    private var finished: CheckedContinuation<Void, Never>?
    private var job: Task<Void, Never>?
    private var utterance: ObjectIdentifier?

    override init() {
        super.init()
        synthesizer.delegate = self
        engine.attach(node)
    }

    /// Speed of the current reading: the agent's own or the one from Settings.
    private var speed = 1.0
    static var defaultSpeed: Double { UserDefaults.standard.object(forKey: "speechRate") as? Double ?? 1.0 }

    func toggle(_ text: String, id: UUID, voice: VoiceRef, rate: Double = 0) {
        if speakingID == id {
            stop()
        } else {
            speak(text, id: id, voice: voice, rate: rate)
        }
    }

    /// `reveal`: the chat shows the answer bit by bit, in step with the voice.
    /// `rate` 0 = speed from Settings.
    func speak(_ text: String, id: UUID, voice: VoiceRef, reveal: Bool = false, rate: Double = 0) {
        stop()
        speed = rate > 0 ? rate : Self.defaultSpeed
        let plain = Notifier.plain(text)
        guard !plain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        speakingID = id
        revealID = reveal ? id : nil
        totalChars = max(1, plain.count)
        spokenChars = 0
        macBase = 0
        if voice.engine == .system {
            speakWithMac(plain, identifier: voice.voice)
        } else {
            preparing = true
            job = Task { await speakOnline(Self.chunks(of: plain), voice: voice, id: id) }
        }
    }

    func stop() {
        job?.cancel()
        job = nil
        utterance = nil
        macToken += 1
        macPlaying = false
        synthesizer.stopSpeaking(at: .immediate)
        node.stop()
        engine.stop()
        player?.stop()
        player = nil
        finished?.resume()
        finished = nil
        preparing = false
        speakingID = nil
        revealID = nil
    }

    /// How much of the answer has been said so far (0…1); 1 when it isn't being revealed.
    func revealFraction(for id: UUID) -> Double {
        guard revealID == id else { return 1 }
        var said = Double(macPlaying ? macSpokenChars : spokenChars)
        if let player, player.duration > 0 {
            said = Double(chunkStart) + min(1, player.currentTime / player.duration) * Double(chunkLength)
        }
        return min(1, said / Double(totalChars))
    }

    private func finish(_ id: UUID) {
        guard speakingID == id else { return }
        speakingID = nil
        revealID = nil
    }

    // MARK: Mac voices

    /// Renders the voice into audio and plays it ourselves: that way every voice (Siri too)
    /// tells us exactly when each word is said.
    private func speakWithMac(_ text: String, identifier: String) {
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = identifier.isEmpty
            ? Self.bestVoice(for: Bundle.main.preferredLocalizations.first == "en" ? "en-US" : "de-DE")
            : AVSpeechSynthesisVoice(identifier: identifier)
        utterance.rate = Float(Double(AVSpeechUtteranceDefaultSpeechRate) * speed)
        macText = text
        macMarks = []
        macToken += 1
        let token = macToken
        let id = speakingID
        var started = false
        synthesizer.write(utterance, toBufferCallback: { [weak self] buffer in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, self.macToken == token, let buffer = buffer as? AVAudioPCMBuffer else { return }
                    if buffer.frameLength == 0 {
                        // All audio is queued: finish once the last bit has been heard.
                        guard started else { if let id { self.finish(id) }; return }
                        self.node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in
                            DispatchQueue.main.async {
                                MainActor.assumeIsolated {
                                    guard self.macToken == token, let id else { return }
                                    self.macPlaying = false
                                    self.finish(id)
                                }
                            }
                        }
                        return
                    }
                    if !started {
                        started = true
                        self.engine.stop()
                        self.engine.connect(self.node, to: self.engine.mainMixerNode, format: buffer.format)
                        do { try self.engine.start() } catch {
                            self.problem = error.localizedDescription
                            if let id { self.finish(id) }
                            return
                        }
                        self.node.play()
                        self.macPlaying = true
                    }
                    self.node.scheduleBuffer(buffer)
                }
            }
        }, toMarkerCallback: { [weak self] markers in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, self.macToken == token else { return }
                    for marker in markers where marker.mark == .word {
                        let end = marker.textRange.location + marker.textRange.length
                        let chars = String(self.macText.utf16.prefix(end))?.count ?? 0
                        // Offsets are bytes of 32-bit mono samples.
                        self.macMarks.append((frame: Int(marker.byteSampleOffset) / 4, chars: chars))
                    }
                }
            }
        })
    }

    /// Characters said so far with a Mac voice, from the audio actually played.
    private var macSpokenChars: Int {
        guard macPlaying, let renderTime = node.lastRenderTime,
              let played = node.playerTime(forNodeTime: renderTime)?.sampleTime else { return macBase }
        let said = macMarks.last { $0.frame <= Int(played) }?.chars ?? 0
        return macBase + said
    }

    /// Premium or enhanced voice if installed, otherwise the default.
    private static func bestVoice(for language: String) -> AVSpeechSynthesisVoice? {
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == language }
        return voices.first(where: VoiceCatalog.isSiri) ?? voices.first { $0.quality == .premium } ?? voices.first { $0.quality == .enhanced } ?? AVSpeechSynthesisVoice(language: language)
    }

    // MARK: Online voices

    /// Fetches piece by piece; the next piece loads while the current one plays.
    private func speakOnline(_ chunks: [String], voice: VoiceRef, id: UUID) async {
        var next: Task<Data, Error>? = Task { try await TTSClient.audio(for: chunks[0], voice: voice) }
        var offsets: [Int] = []
        var sum = 0
        for chunk in chunks {
            offsets.append(sum)
            sum += chunk.count
        }
        totalChars = max(1, sum)
        for index in chunks.indices {
            guard let current = next else { break }
            let data: Data
            do {
                data = try await current.value
            } catch {
                guard !Task.isCancelled, speakingID == id else { return }
                // Fall back to the Mac voice for the rest, so the answer still gets read.
                problem = error.localizedDescription
                preparing = false
                macBase = offsets[index]
                spokenChars = macBase
                speakWithMac(chunks[index...].joined(), identifier: "")
                return
            }
            guard !Task.isCancelled, speakingID == id else { return }
            next = index + 1 < chunks.count ? Task { try await TTSClient.audio(for: chunks[index + 1], voice: voice) } : nil
            problem = nil
            preparing = false
            chunkStart = offsets[index]
            chunkLength = chunks[index].count
            spokenChars = chunkStart
            await play(data)
            spokenChars = chunkStart + chunkLength
            guard !Task.isCancelled, speakingID == id else {
                next?.cancel()
                return
            }
        }
        finish(id)
    }

    private func play(_ data: Data) async {
        guard let player = try? AVAudioPlayer(data: data) else { return }
        player.delegate = self
        player.enableRate = true
        player.rate = Float(speed)
        self.player = player
        await withCheckedContinuation { continuation in
            finished = continuation
            if !player.play() {
                finished = nil
                continuation.resume()
            }
        }
        if self.player === player { self.player = nil }
    }

    /// Splits at sentence ends into pieces of at most ~1200 characters (short first piece = quick start).
    static func chunks(of text: String) -> [String] {
        var pieces: [String] = []
        var current = ""
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { sentence, _, _, _ in
            guard let sentence else { return }
            let limit = pieces.isEmpty ? 300 : 1200
            if !current.isEmpty, current.count + sentence.count > limit {
                pieces.append(current)
                current = ""
            }
            current += sentence
        }
        if !current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { pieces.append(current) }
        // Very long sentences: hard split so no request gets too big.
        return pieces.flatMap { piece -> [String] in
            guard piece.count > 3000 else { return [piece] }
            return stride(from: 0, to: piece.count, by: 3000).map { start in
                let a = piece.index(piece.startIndex, offsetBy: start)
                let b = piece.index(a, offsetBy: min(3000, piece.count - start))
                return String(piece[a..<b])
            }
        }
    }

    // MARK: Delegates

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            self.finished?.resume()
            self.finished = nil
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor in
            self.finished?.resume()
            self.finished = nil
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let done = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard self.utterance == done, let id = self.speakingID else { return }
            self.utterance = nil
            self.finish(id)
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange, utterance: AVSpeechUtterance) {
        let current = ObjectIdentifier(utterance)
        let end = characterRange.location + characterRange.length
        Task { @MainActor in
            guard self.utterance == current else { return }
            let said = String(self.macText.utf16.prefix(end))?.count ?? 0
            self.spokenChars = self.macBase + said
        }
    }
}
