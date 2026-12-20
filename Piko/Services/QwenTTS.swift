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

    /// Starting points for "Stimme beschreiben": voices with German as their mother tongue, for typical video styles.
    static let templates: [(name: String, text: String)] = [
        (String(localized: "Natürlich (Frau)"),
         "Deutsche Muttersprachlerin, Mitte 30, warme, klare Stimme, akzentfreies Hochdeutsch, natürliches, ruhiges Tempo."),
        (String(localized: "Natürlich (Mann)"),
         "Deutscher Muttersprachler, Mitte 30, angenehme, tiefe Stimme, akzentfreies Hochdeutsch, natürliches, ruhiges Tempo."),
        (String(localized: "Energiegeladen"),
         "Deutsche Muttersprachlerin, Mitte 20, akzentfreies Hochdeutsch, sehr begeistert und schnell, lächelt hörbar, betont Zahlen stark."),
        (String(localized: "Storytime"),
         "Deutsche Muttersprachlerin, akzentfreies Hochdeutsch, ruhige, vertraute Stimme, als würde sie einer Freundin ein Geheimnis erzählen, mit kurzen Pausen für Spannung."),
        (String(localized: "Fakten und Wissen"),
         "Deutscher Muttersprachler, akzentfreies Hochdeutsch, klare, selbstbewusste Stimme, mittleres Tempo, leicht erstaunt bei überraschenden Fakten."),
        (String(localized: "Comedy"),
         "Deutscher Muttersprachler, akzentfreies Hochdeutsch, locker und ironisch, übertrieben dramatisch bei Pointen, kurzes Lachen am Ende."),
        (String(localized: "Motivation"),
         "Deutscher Muttersprachler, akzentfreies Hochdeutsch, tiefe, kraftvolle Stimme, langsam und eindringlich, steigert sich zum Schluss."),
        (String(localized: "ASMR / Chill"),
         "Deutsche Muttersprachlerin, akzentfreies Hochdeutsch, leise, warm und fast flüsternd, sehr langsam und entspannt."),
    ]

    /// The description VoiceDesign uses when none was given.
    static var defaultDescription: String { templates[0].text }

    /// Language names the model knows, by ISO code.
    private static let languageNames = ["de": "german", "en": "english", "fr": "french", "es": "spanish", "it": "italian",
                                        "pt": "portuguese", "ru": "russian", "ja": "japanese", "ko": "korean", "zh": "chinese"]

    /// Samples (mono floats) and their sample rate. `description`: for VoiceDesign the voice itself, for CustomVoice
    /// how the speaker should speak (emotion, tempo, style); nil = none / the default voice.
    func samples(_ text: String, model: LocalVoices.Model, speaker: String, language: String,
                 description: String?) async throws -> ([Float], Int) {
        let engine = try await load(model)
        let described = description?.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
        let given = described.flatMap { $0.isEmpty ? nil : $0 }
        let voice = model.kind == .qwenDesign ? (given ?? Self.defaultDescription)
            : given.map { speaker + ", " + $0 } ?? speaker
        let pause = [Float](repeating: 0, count: engine.sampleRate / 4)
        var samples: [Float] = []
        for piece in Self.pieces(of: text) {
            try Task.checkCancellation()
            let audio = try await engine.generate(text: piece, voice: voice, refAudio: nil, refText: nil,
                                                  language: Self.languageNames[language] ?? "auto",
                                                  generationParameters: engine.defaultGenerationParameters)
            if !samples.isEmpty { samples += pause }
            samples += audio.asArray(Float.self)
        }
        return (samples, engine.sampleRate)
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
