import Foundation
import MLX
import MLXAudioCore
import MLXAudioTTS

// Qwen3-TTS 1.7B (Alibaba Qwen, Apache 2.0) through mlx-audio-swift (MIT) on Apple's MLX, on the GPU. Two kinds:
// CustomVoice, preset speakers that act out an instruction ("Ryan, sehr fröhlich"), and VoiceDesign, which makes up
// a voice from a description ("Deutsche Muttersprachlerin, Mitte 20, …"), so German comes without an accent.

/// Runs Qwen3-TTS, one job at a time, and keeps the model loaded.
actor QwenSpeech {
    static let shared = QwenSpeech()

    private var models: [String: SpeechGenerationModel] = [:]

    /// The instruction used when emotion is asked for and nothing more specific was given.
    static let emotionalInstruction = "Sprich lebendig und mit echten, hörbaren Emotionen, passend zum Inhalt jedes Satzes."

    /// Stimmdesign's fixed voices: a description of the voice itself, always the same, and a seed so it sounds as
    /// alike as possible from one take to the next. "Stimme beschreiben" adds how the voice speaks.
    static let designVoices: [(id: String, name: String, female: Bool, detail: String, voice: String)] = [
        ("lena", "Lena", true, String(localized: "Frau, Mitte 20, hell und freundlich"),
         "Junge Frau, Mitte 20, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, helle, freundliche, offene Stimme."),
        ("sophie", "Sophie", true, String(localized: "Frau, Mitte 30, warm und klar"),
         "Frau, Mitte 30, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, warme, klare, angenehme Stimme."),
        ("clara", "Clara", true, String(localized: "Frau, Mitte 40, ruhig und seriös"),
         "Frau, Mitte 40, deutsche Muttersprachlerin, akzentfreies Hochdeutsch, ruhige, souveräne, leicht dunkle Stimme."),
        ("jonas", "Jonas", false, String(localized: "Mann, Mitte 20, locker und jung"),
         "Junger Mann, Mitte 20, deutscher Muttersprachler, akzentfreies Hochdeutsch, lockere, jugendliche, sympathische Stimme."),
        ("felix", "Felix", false, String(localized: "Mann, Mitte 30, angenehm und tief"),
         "Mann, Mitte 30, deutscher Muttersprachler, akzentfreies Hochdeutsch, angenehme, tiefe, klare Stimme."),
        ("thomas", "Thomas", false, String(localized: "Mann, Mitte 50, sonor, Erzähler"),
         "Mann, Mitte 50, deutscher Muttersprachler, akzentfreies Hochdeutsch, tiefe, sonore, vertrauenswürdige Erzählerstimme."),
    ]

    /// Stimmdesign's free voice: the description is the whole voice.
    static let ownVoiceID = "design"

    /// Starting points for "Stimme beschreiben": how a voice speaks, for typical video styles.
    static let templates: [(name: String, text: String)] = [
        (String(localized: "Natürlich"), "Natürlich und entspannt, ruhiges Tempo, wie im Gespräch."),
        (String(localized: "Energiegeladen"), "Sehr begeistert und schnell, lächelt hörbar, betont Zahlen stark."),
        (String(localized: "Storytime"),
         "Ruhig und vertraut, als würde man einer Freundin ein Geheimnis erzählen, mit kurzen Pausen für Spannung."),
        (String(localized: "Fakten und Wissen"), "Klar und selbstbewusst, mittleres Tempo, leicht erstaunt bei überraschenden Fakten."),
        (String(localized: "Comedy"), "Locker und ironisch, übertrieben dramatisch bei Pointen."),
        (String(localized: "Motivation"), "Kraftvoll, langsam und eindringlich, steigert sich zum Schluss."),
        (String(localized: "Nachrichten"), "Sachlich, deutlich und neutral wie ein Nachrichtensprecher, gleichmäßiges Tempo."),
        (String(localized: "ASMR / Chill"), "Leise, warm und fast flüsternd, sehr langsam und entspannt."),
    ]

    /// The voice for Stimmdesign's free voice when nothing was described.
    static var defaultDescription: String { designVoices[1].voice }

    /// Language names the model knows, by ISO code.
    private static let languageNames = ["de": "german", "en": "english", "fr": "french", "es": "spanish", "it": "italian",
                                        "pt": "portuguese", "ru": "russian", "ja": "japanese", "ko": "korean", "zh": "chinese"]

    /// Samples (mono floats) and their sample rate. `description`: how the speaker speaks (emotion, tempo, style); for
    /// Stimmdesign's free voice the voice itself; nil = none. `direction`: a stage direction from the text for just
    /// this part ("lacht", "flüstert").
    func samples(_ text: String, model: LocalVoices.Model, speaker: String, language: String,
                 description: String?, direction: String? = nil) async throws -> ([Float], Int) {
        let engine = try await load(model)
        let voice = Self.voice(model: model, speaker: speaker, language: language, description: description, direction: direction)
        let seed = Self.seed(model.kind == .qwenDesign && speaker == Self.ownVoiceID ? (description ?? "") : speaker)
        let pause = [Float](repeating: 0, count: engine.sampleRate / 4)
        var samples: [Float] = []
        for piece in Self.pieces(of: text) {
            try Task.checkCancellation()
            // The same seed for every piece keeps a designed voice from drifting between sentences.
            MLXRandom.seed(seed)
            let audio = try await engine.generate(text: piece, voice: voice, refAudio: nil, refText: nil,
                                                  language: Self.languageNames[language] ?? "auto",
                                                  generationParameters: engine.defaultGenerationParameters)
            if !samples.isEmpty { samples += pause }
            samples += audio.asArray(Float.self)
        }
        return (samples, engine.sampleRate)
    }

    /// What the model gets as `voice`: CustomVoice "Speaker, how", VoiceDesign the voice and how it speaks.
    static func voice(model: LocalVoices.Model, speaker: String, language: String, description: String?,
                      direction: String?) -> String {
        func clean(_ text: String?) -> String? {
            let text = text?.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces) ?? ""
            return text.isEmpty ? nil : text
        }
        let how = clean(description), now = clean(direction).map { "In diesem Satz: \($0)." }
        guard model.kind == .qwenDesign else {
            let directions = [how, now].compactMap { $0 }
            return directions.isEmpty ? speaker : speaker + ", " + directions.joined(separator: " ")
        }
        if let fixed = designVoices.first(where: { $0.id == speaker }) {
            return [fixed.voice, how.map { "Sprechweise: " + $0 }, now].compactMap { $0 }.joined(separator: " ")
        }
        var own = how ?? defaultDescription
        // A free description that says nothing about the accent: German speakers without one.
        if language == "de", !own.localizedCaseInsensitiveContains("akzent"), !own.localizedCaseInsensitiveContains("muttersprach") {
            own += " Deutsche Muttersprache, akzentfreies Hochdeutsch."
        }
        return [own, now].compactMap { $0 }.joined(separator: " ")
    }

    /// A stable seed from a name (djb2; `hashValue` changes on every launch).
    private static func seed(_ text: String) -> UInt64 {
        text.utf8.reduce(UInt64(5381)) { ($0 &* 33) &+ UInt64($1) }
    }

    func unload(_ modelID: String) {
        models[modelID] = nil
        Memory.clearCache()
    }

    private func load(_ model: LocalVoices.Model) async throws -> SpeechGenerationModel {
        if let loaded = models[model.id] { return loaded }
        // A local folder with config.json loads without downloading anything.
        let loaded = try await TTS.loadModel(modelRepo: model.folder.path)
        models[model.id] = loaded
        return loaded
    }

    /// Whole sentences, up to about 300 characters per call: long inputs make the model drift and slow down.
    static func pieces(of text: String, limit: Int = 300) -> [String] {
        let clean = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count > limit else { return clean.isEmpty ? [] : [clean] }
        var pieces: [String] = []
        var current = ""
        clean.enumerateSubstrings(in: clean.startIndex..., options: .bySentences) { sentence, _, _, _ in
            guard let sentence = sentence?.trimmingCharacters(in: .whitespaces), !sentence.isEmpty else { return }
            if !current.isEmpty, current.count + sentence.count + 1 > limit {
                pieces.append(current)
                current = ""
            }
            if sentence.count > limit {
                // One very long sentence: cut between words.
                for word in sentence.split(separator: " ") {
                    if current.count + word.count + 1 > limit, !current.isEmpty {
                        pieces.append(current)
                        current = ""
                    }
                    current += (current.isEmpty ? "" : " ") + word
                }
            } else {
                current += (current.isEmpty ? "" : " ") + sentence
            }
        }
        if !current.isEmpty { pieces.append(current) }
        return pieces
    }
}
