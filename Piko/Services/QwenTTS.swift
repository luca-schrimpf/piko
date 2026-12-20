import Foundation
import MLX
import MLXAudioCore
import MLXAudioTTS

// Qwen3-TTS 1.7B CustomVoice (Alibaba Qwen, Apache 2.0) through mlx-audio-swift (MIT) on Apple's MLX, on the GPU.
// Nine preset speakers that speak ten languages; with an instruction ("sehr fröhlich und begeistert") they act it out.

/// Runs Qwen3-TTS, one job at a time, and keeps the model loaded.
actor QwenSpeech {
    static let shared = QwenSpeech()

    private var models: [String: SpeechGenerationModel] = [:]

    /// The instruction used when "Mit Emotionen sprechen" is on and nothing more specific was asked for.
    static let emotionalInstruction = "Sprich lebendig und mit echten, hörbaren Emotionen, passend zum Inhalt jedes Satzes."

    /// Language names the model knows, by ISO code.
    private static let languageNames = ["de": "german", "en": "english", "fr": "french", "es": "spanish", "it": "italian",
                                        "pt": "portuguese", "ru": "russian", "ja": "japanese", "ko": "korean", "zh": "chinese"]

    /// Samples (mono floats) and their sample rate. `instruction`: how to speak (emotion, tempo, style), or nil.
    func samples(_ text: String, model: LocalVoices.Model, speaker: String, language: String,
                 instruction: String?) async throws -> ([Float], Int) {
        let engine = try await load(model)
        let voice = instruction.map { speaker + ", " + $0.replacingOccurrences(of: "\n", with: " ") } ?? speaker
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
        MLX.GPU.clearCache()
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
