import AVFoundation
import CryptoKit
import Foundation
import NaturalLanguage
import Observation

/// Voice models Piko runs itself, on this Mac: downloaded once, then free and offline. The library: Supertonic 3
/// (31 languages, 10 voices) and Pocket TTS by Kyutai (one model per language, 19 voices each).
enum LocalVoices {
    struct File {
        let path: String
        let size: Int64
        /// SHA-256 of the big files (as Hugging Face lists them), checked after the download.
        var sha256: String?
        /// Where the file comes from when it's not in the model's own repo (Pocket TTS's voice recordings).
        var source: URL?
    }

    /// Which engine runs a model.
    enum Kind { case supertonic, pocket, qwen, qwenDesign }

    struct Model: Identifiable {
        let id: String
        let name: String
        let blurb: String
        let license: String
        let kind: Kind
        /// Languages the model speaks; the studio's language menu only shows when there's a choice.
        let languages: [String]
        /// Whether the speed menu applies (Pocket TTS speaks at its own pace).
        var adjustableSpeed = true
        let repo: String
        let revision: String
        let files: [File]
        let voices: [Voice]

        var bytes: Int64 { files.reduce(0) { $0 + $1.size } }
        var sizeText: String { ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file) }
        var folder: URL { LocalVoices.base.appendingPathComponent(id, isDirectory: true) }

        func url(of file: File) -> URL {
            file.source ?? URL(string: "https://huggingface.co/\(repo)/resolve/\(revision)/\(file.path)")!
        }

        /// The language to speak in: the one asked for if the model has it, else the model's first.
        func language(_ wanted: String) -> String {
            languages.contains(wanted) ? wanted : languages[0]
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
            kind: .supertonic, languages: Supertonic.languages,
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

    // MARK: Pocket TTS

    /// Pocket TTS's voices: short recordings from Kyutai's voice collection (only those free for commercial use:
    /// CC0, or CC BY with credit to Kyutai), the same for every language.
    private static let pocketVoices: [(id: String, name: String, female: Bool, path: String, size: Int64, sha256: String, license: String)] = [
        ("alba", "Alba", true, "alba-mackenna/casual.wav", 958_542, "46264e83cb99115c3d210260e029117566d9c64f20266d10daa78107759ede3e", "CC BY"),
        ("anna", "Anna", true, "vctk/p228_023_enhanced.wav", 804_630, "0a6de25cf12bf1540beb85979f306a92be81fecc051c547c5395e7e5237a3856", "CC BY"),
        ("azelma", "Azelma", true, "vctk/p303_023_enhanced.wav", 823_852, "60e3d26cdf2efdec5df712152c839928f4d5522821e6554ae11fd96c57ab1026", "CC BY"),
        ("caro_davy", "Caro", true, "voice-zero/caro_davy.wav", 743_528, "40c692c005a0268a7a5b6ebae348077d3dca6a86eb6b12bd36e343bbcd71b5f6", "CC0"),
        ("eponine", "Eponine", true, "vctk/p262_023_enhanced.wav", 716_330, "a13c27fb47627b05223691a0ef2974358a18c886e6c2f9d2762ff1d02c20926b", "CC BY"),
        ("eve", "Eve", true, "vctk/p361_023_enhanced.wav", 671_872, "396e7cbd066b0f3fb6d67fa26e7904076958239d736d4390f15b5fe88feb14cd", "CC BY"),
        ("fantine", "Fantine", true, "vctk/p244_023_enhanced.wav", 674_852, "5f07d4e2a3f20a15572aae885156b43ef3fc12ef3812996fd135680d9956448b", "CC BY"),
        ("jane", "Jane", true, "vctk/p339_023_enhanced.wav", 759_340, "2f12e7f155eb3118f55425394f1b049e5b1b67bdc9b3932c8ba4521420aeb84a", "CC BY"),
        ("mary", "Mary", true, "vctk/p333_023_enhanced.wav", 639_084, "a35b0468382218e9f37a9a7494d1e4b74deaf18d7ced22265b4e325bb55c183f", "CC BY"),
        ("vera", "Vera", true, "vctk/p229_023_enhanced.wav", 691_416, "309cf91a895830f15842b398f69a4962cb1f7e0bfab10e25dd27838e826c204b", "CC BY"),
        ("marius", "Marius", false, "voice-donations/Selfie.wav", 480_044, "076968c3122520f3412eb7090e8c1c3f75fe57be1e24a2f96465583d84c71e16", "CC0"),
        ("javert", "Javert", false, "voice-donations/Butter.wav", 480_044, "b889e080eec3efa824bddaf875b4f531d75464f88128d08941ae648d9d3ade70", "CC0"),
        ("bill_boerst", "Bill", false, "voice-zero/bill_boerst.wav", 955_496, "be4815e4fb760ba1b78117545a260cce4a4c124c7657bc5c6127a0fef8ba661f", "CC0"),
        ("charles", "Charles", false, "vctk/p254_023_enhanced.wav", 639_272, "6b681a429198f16e378d53bccb08d06939da7b00144a7696111d4f8f76be7756", "CC BY"),
        ("george", "George", false, "vctk/p315_023_enhanced.wav", 642_692, "29a41f93bf5236e5b21501091d7774c255d5f3d4e62fa4f9fdf0a92a793c84ae", "CC BY"),
        ("michael", "Michael", false, "vctk/p360_023_enhanced.wav", 751_140, "b6743e9195e5e3fd34fe9d1633ae93f7ffab787b249e45f6467d7d6f7a6ee6ad", "CC BY"),
        ("paul", "Paul", false, "vctk/p259_023_enhanced.wav", 717_182, "7aba504fe0b3b16478b69eb27ce6007e3cb42b0c1915b5f1c6a6024ae37d679b", "CC BY"),
        ("peter_yearsley", "Peter", false, "voice-zero/peter_yearsley.wav", 524_448, "fbb3920fda7ae26a5a8b317ffcae1d55c0bd5d89d075205f5a52b1e924b83f51", "CC0"),
        ("stuart_bell", "Stuart", false, "voice-zero/stuart_bell.wav", 745_776, "00c7baeb2fb7a8c1c6198e045b5e853a7ccc04002a51a09b4be3dd7c96994f73", "CC0"),
    ]

    private static func pocket(_ language: String, bundle: String, name: String, blurb: String,
                               files: [(String, Int64, String?)]) -> Model {
        let id = "pocket-" + language
        let voicesRepo = "https://huggingface.co/kyutai/tts-voices/resolve/323332d33f997de8394f24a193e1a76df720e01a/"
        return Model(
            id: id, name: name, blurb: blurb,
            license: String(localized: "Modell und Stimmen von Kyutai, CC BY 4.0 / CC0 – frei auch für Videos, bitte „Kyutai“ nennen"),
            kind: .pocket, languages: [language], adjustableSpeed: false,
            repo: "KevinAHM/pocket-tts-onnx", revision: "58a6d00cf13d239b6748cb0769f35c580a8f606c",
            files: files.map { File(path: "onnx/\(bundle)/" + $0.0, size: $0.1, sha256: $0.2) }
                + pocketVoices.map { File(path: "voices/\($0.id).wav", size: $0.size, sha256: $0.sha256,
                                          source: URL(string: voicesRepo + $0.path)!) },
            voices: pocketVoices.map {
                Voice(model: id, voiceID: $0.id, name: $0.name,
                      detail: ($0.female ? String(localized: "Frauenstimme") : String(localized: "Männerstimme")) + " · " + $0.license)
            })
    }

    static let pocketGerman = pocket("de", bundle: "german", name: "Pocket TTS Deutsch",
                                  blurb: String(localized: "Sehr natürliches Deutsch · 19 Stimmen · ideal für Videos"), files: [
        ("bundle.json", 24_362, nil),
        ("tokenizer.model", 59_837, "389079b9c67cd17ff1c565d53bc695df390b4ca8abf2300947e659585edd9d2a"),
        ("bos_before_voice.npy", 4_224, "8c866aec4bcd5f0e6ca788f4b24eacba799b02262905e9f5d6f967409872f8df"),
        ("text_conditioner.onnx", 16_388_344, "a004c74047bc1c4208f6ca150c6337fb541ab03e154493f456d43baa0fd469f1"),
        ("flow_lm_main_int8.onnx", 76_341_079, "3d5e9cd303ecd26fc75b91e2766bce6de3d274d397d3ee9a392f6299366681ef"),
        ("flow_lm_flow_int8.onnx", 9_962_530, "2b0eb8381c49672ac1050c50221db02033b5dc6c346ab45c67bd05344257f06c"),
        ("mimi_decoder_int8.onnx", 22_684_077, "3fe868810d66fa0c26bb3ae0d5ee65cae83028c0fe83398bcf3d96478f68083b"),
        ("mimi_encoder.onnx", 39_768_446, "71a00b2c6270af5f99389609bcd3d4682bf692fccb8f0ff9b21c3d2e473a204b"),
    ])

    static let pocketEnglish = pocket("en", bundle: "english_2026-04", name: "Pocket TTS English",
                                  blurb: String(localized: "Natural English · 19 voices · great for videos"), files: [
        ("bundle.json", 24_381, nil),
        ("tokenizer.model", 59_339, "d461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6"),
        ("bos_before_voice.npy", 4_224, "f46edf4f7007b7ba4ea58831f49d003e59e167b4641c44bb3addfe9231a780b1"),
        ("text_conditioner.onnx", 16_388_344, "4ecee995fb69f85c7a7493d11f7b5ee15d9950facc7ab3f5c9c49ef1e03847bb"),
        ("flow_lm_main_int8.onnx", 76_341_079, "f9bd8106b79a0192c1c43399ab938fb24900a95c1c599870d75a884e99000116"),
        ("flow_lm_flow_int8.onnx", 9_962_530, "3dd781ee5abee9e195320bf0106bebd6372a852b3b36352524ee78b40554635d"),
        ("mimi_decoder_int8.onnx", 22_684_077, "3630450a3297a101792a6ac66619ebc70ab916b265e6220c2afaef8b1673f925"),
        ("mimi_encoder.onnx", 39_768_446, "853e2ca623b8782d94c3745ec6133bfdff7ce33d9b11128bd29ea03f28d76e3d"),
    ])

    // MARK: Qwen3-TTS

    static let qwen: Model = {
        let speakers: [(id: String, name: String, female: Bool, native: String)] = [
            ("ryan", "Ryan", false, String(localized: "Englisch")),
            ("aiden", "Aiden", false, String(localized: "Englisch")),
            ("serena", "Serena", true, String(localized: "Chinesisch")),
            ("vivian", "Vivian", true, String(localized: "Chinesisch")),
            ("uncle_fu", "Uncle Fu", false, String(localized: "Chinesisch")),
            ("ono_anna", "Ono Anna", true, String(localized: "Japanisch")),
            ("sohee", "Sohee", true, String(localized: "Koreanisch")),
        ]
        return Model(
            id: "qwen3-tts-1.7b", name: "Qwen3-TTS 1.7B",
            blurb: String(localized: "Höchste Qualität, spielt Emotionen nach Anweisung · 10 Sprachen · 7 Stimmen · braucht 16 GB Arbeitsspeicher"),
            license: String(localized: "Modell von Alibaba Qwen, Apache 2.0 – frei auch für Videos"),
            kind: .qwen, languages: ["de", "en", "fr", "es", "it", "pt", "ru", "ja", "ko", "zh"], adjustableSpeed: false,
            repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit", revision: "41d3337e8b7f2843a75841595fc14e4b9a7a4b96",
            files: [
                File(path: "config.json", size: 6_058),
                File(path: "generation_config.json", size: 245),
                File(path: "merges.txt", size: 1_671_839),
                File(path: "model.safetensors", size: 2_393_308_931,
                     sha256: "b696f4bf45f54497b6de758981e76f1410bd68af05a657477dee466b0202df1a"),
                File(path: "model.safetensors.index.json", size: 71_786),
                File(path: "preprocessor_config.json", size: 127),
                File(path: "tokenizer_config.json", size: 7_344),
                File(path: "vocab.json", size: 2_776_833),
                File(path: "speech_tokenizer/config.json", size: 2_336),
                File(path: "speech_tokenizer/configuration.json", size: 76),
                File(path: "speech_tokenizer/preprocessor_config.json", size: 234),
                File(path: "speech_tokenizer/model.safetensors", size: 682_293_092,
                     sha256: "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258"),
            ],
            voices: speakers.map {
                Voice(model: "qwen3-tts-1.7b", voiceID: $0.id, name: $0.name,
                      detail: ($0.female ? String(localized: "Frauenstimme") : String(localized: "Männerstimme"))
                        + " · " + String(localized: "Muttersprache \($0.native)"))
            })
    }()

    static let qwenDesign = Model(
        id: "qwen3-tts-design", name: "Qwen3-TTS Stimmdesign",
        blurb: String(localized: "Deutsch ohne Akzent · 6 feste Stimmen (3 Frauen, 3 Männer) oder eine eigene nach Beschreibung · braucht 16 GB Arbeitsspeicher"),
        license: String(localized: "Modell von Alibaba Qwen, Apache 2.0 – frei auch für Videos"),
        kind: .qwenDesign, languages: ["de", "en", "fr", "es", "it", "pt", "ru", "ja", "ko", "zh"], adjustableSpeed: false,
        repo: "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit", revision: "f90d617701d9f7f4ca499291e0b57f2b3c2fd2ee",
        files: [
            File(path: "config.json", size: 5_437),
            File(path: "generation_config.json", size: 245),
            File(path: "merges.txt", size: 1_671_839),
            File(path: "model.safetensors", size: 2_393_308_931,
                 sha256: "1a84179d87c972353ccdd9b48f3c4422509b3d1b11030d32358312fb0f3800d7"),
            File(path: "model.safetensors.index.json", size: 71_786),
            File(path: "preprocessor_config.json", size: 127),
            File(path: "tokenizer_config.json", size: 7_344),
            File(path: "vocab.json", size: 2_776_833),
            File(path: "speech_tokenizer/config.json", size: 2_336),
            File(path: "speech_tokenizer/configuration.json", size: 76),
            File(path: "speech_tokenizer/preprocessor_config.json", size: 234),
            File(path: "speech_tokenizer/model.safetensors", size: 682_293_092,
                 sha256: "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258"),
        ],
        voices: QwenSpeech.designVoices.map {
            Voice(model: "qwen3-tts-design", voiceID: $0.id, name: $0.name,
                  detail: ($0.female ? String(localized: "Frauenstimme") : String(localized: "Männerstimme")) + " · " + $0.detail)
        } + [Voice(model: "qwen3-tts-design", voiceID: QwenSpeech.ownVoiceID, name: String(localized: "Eigene Stimme"),
                   detail: String(localized: "klingt, wie du sie unter „Stimme beschreiben“ beschreibst"))])

    static let models = [pocketGerman, qwenDesign, qwen, pocketEnglish, supertonic]

    /// Whether a model takes a description ("Stimme beschreiben"): the voice itself or how it speaks.
    static func describesVoice(_ model: Model) -> Bool { model.kind == .qwen || model.kind == .qwenDesign }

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

    /// Languages in the studio's menu for a model, German first.
    static func languages(of model: Model) -> [(code: String, name: String)] {
        let german = Locale(identifier: "de")
        return model.languages.map { ($0, german.localizedString(forLanguageCode: $0) ?? $0) }
    }

    /// The language of a text among the models' languages; German when unsure.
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
    private var pockets: [String: PocketTTS] = [:]
    /// Pocket TTS's memory of a voice (about 50 MB each), the last few used.
    private var pocketVoices: [(key: String, state: PocketTTS.VoiceState)] = []

    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        func set() { lock.withLock { value = true } }
        var isSet: Bool { lock.withLock { value } }
    }

    /// Samples (mono floats) and their sample rate. `speed` 1 = normal (Supertonic only). `expressive`: livelier,
    /// more varied delivery where the model can do that (Pocket TTS).
    /// `instruction`: how to speak, for models that take directions (Qwen3-TTS); `expressive` without one uses a
    /// general "with emotion" direction.
    /// Stage directions in the text ([lacht], [Pause 2s], see `SpeechScript`) are acted by Qwen3-TTS and left out by
    /// the others; pauses become silence everywhere.
    func samples(_ text: String, voice stored: String, language: String, speed: Double = 1,
                 expressive: Bool = false, instruction: String? = nil) async throws -> ([Float], Int) {
        guard SpeechScript.hasDirections(text) else {
            return try await render(text, voice: stored, language: language, speed: speed, expressive: expressive,
                                    instruction: instruction, direction: nil)
        }
        var parts = SpeechScript.parts(text)
        let acts = LocalVoices.model(LocalVoices.split(stored).model).map(LocalVoices.describesVoice) ?? false
        if !acts {
            // Voices that can't act: one take per stretch between pauses, without the directions.
            var merged: [SpeechScript.Part] = []
            for part in parts {
                if let last = merged.last, part.pause == 0, !last.text.isEmpty {
                    merged[merged.count - 1].text += " " + part.text
                } else {
                    merged.append(SpeechScript.Part(pause: part.pause, text: part.text))
                }
            }
            parts = merged
        }
        var samples: [Float] = []
        var rate = 24_000
        var silence = 0.0
        for part in parts {
            silence += part.pause
            guard !part.text.isEmpty else { continue }
            let (audio, partRate) = try await render(part.text, voice: stored, language: language, speed: speed,
                                                     expressive: expressive, instruction: instruction,
                                                     direction: part.direction)
            rate = partRate
            if !samples.isEmpty || silence > 0 { samples += [Float](repeating: 0, count: Int(silence * Double(rate))) }
            samples += audio
            silence = 0
        }
        samples += [Float](repeating: 0, count: Int(silence * Double(rate)))
        return (samples, rate)
    }

    private func render(_ text: String, voice stored: String, language: String, speed: Double,
                        expressive: Bool, instruction: String?, direction: String?) async throws -> ([Float], Int) {
        let (modelID, voiceID) = LocalVoices.split(stored)
        guard let model = LocalVoices.model(modelID) else { throw Failure(message: "Unbekanntes Sprachmodell.") }
        guard LocalVoices.isInstalled(model) else {
            throw Failure(message: String(localized: "\(model.name) ist noch nicht geladen – im Voice-Studio oder in den Einstellungen herunterladen."))
        }
        if LocalVoices.describesVoice(model) {
            let given = instruction.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
            let how = given ?? (expressive && model.kind == .qwen ? QwenSpeech.emotionalInstruction : nil)
            return try await QwenSpeech.shared.samples(text, model: model, speaker: voiceID, language: model.language(language),
                                                       description: how, direction: direction)
        }
        let flag = Flag()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                queue.async {
                    do {
                        switch model.kind {
                        case .supertonic:
                            let engine = try self.engine(for: model)
                            let style = try self.style(model, voiceID)
                            let samples = try engine.speak(text, language: language, style: style, speed: Float(1.05 * speed),
                                                           cancelled: { flag.isSet })
                            continuation.resume(returning: (samples, engine.sampleRate))
                        case .qwen, .qwenDesign:
                            throw Failure(message: "Qwen3-TTS läuft nicht über diese Warteschlange.")
                        case .pocket:
                            let engine = try self.pocket(for: model)
                            let voice = try self.pocketVoice(model, voiceID, engine: engine)
                            let samples = try engine.speak(text, voice: voice, temperature: expressive ? 1.0 : 0.7,
                                                           cancelled: { flag.isSet })
                            continuation.resume(returning: (samples, engine.sampleRate))
                        }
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
    func wav(_ text: String, voice: String, language: String, speed: Double = 1, expressive: Bool = false,
             instruction: String? = nil) async throws -> Data {
        let (samples, rate) = try await samples(text, voice: voice, language: language, speed: speed, expressive: expressive,
                                                instruction: instruction)
        return Self.wav(samples, sampleRate: rate)
    }

    /// Records into an AAC file (.m4a), small enough to keep and share.
    func record(_ text: String, voice: String, language: String, speed: Double = 1, expressive: Bool = false,
                instruction: String? = nil, to file: URL) async throws -> Double {
        let (samples, rate) = try await samples(text, voice: voice, language: language, speed: speed, expressive: expressive,
                                                instruction: instruction)
        try Self.writeM4A(samples, sampleRate: rate, to: file)
        return Double(samples.count) / Double(rate)
    }

    func unload(_ modelID: String) {
        queue.async {
            self.engines[modelID] = nil
            self.styles = self.styles.filter { !$0.key.hasPrefix(modelID + "/") }
            self.pockets[modelID] = nil
            self.pocketVoices.removeAll { $0.key.hasPrefix(modelID + "/") }
        }
        Task { await QwenSpeech.shared.unload(modelID) }
    }

    private func pocket(for model: LocalVoices.Model) throws -> PocketTTS {
        if let engine = pockets[model.id] { return engine }
        guard let bundle = model.files.first(where: { $0.path.hasSuffix("/bundle.json") }) else {
            throw Failure(message: "\(model.name): bundle.json fehlt.")
        }
        let folder = model.folder.appendingPathComponent(bundle.path).deletingLastPathComponent()
        let engine = try PocketTTS(folder: folder)
        pockets[model.id] = engine
        return engine
    }

    private func pocketVoice(_ model: LocalVoices.Model, _ voice: String, engine: PocketTTS) throws -> PocketTTS.VoiceState {
        let key = model.id + "/" + voice
        if let index = pocketVoices.firstIndex(where: { $0.key == key }) {
            let entry = pocketVoices.remove(at: index)
            pocketVoices.append(entry)
            return entry.state
        }
        let state = try engine.voice(from: model.folder.appendingPathComponent("voices/\(voice).wav"))
        pocketVoices.append((key, state))
        if pocketVoices.count > 3 { pocketVoices.removeFirst() }
        return state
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
        guard !samples.isEmpty else { throw Failure(message: String(localized: "Das Sprachmodell hat keinen Ton erzeugt. Bitte noch einmal versuchen.")) }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: Double(sampleRate), channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)) else {
            throw Failure(message: "Audio ließ sich nicht anlegen.")
        }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        // The encoder fails on NaN or values far outside ±1.
        let channel = buffer.floatChannelData![0]
        for (index, sample) in samples.enumerated() { channel[index] = sample.isFinite ? max(-1, min(1, sample)) : 0 }
        // AAC's highest bitrate depends on the sample rate: 128 kbit/s is too much for 24 kHz (Qwen3-TTS, Pocket TTS),
        // where the encoder refuses with '!dat'. If a rate is still refused, the encoder picks its own.
        let bitrate = sampleRate >= 44_100 ? 128_000 : sampleRate >= 32_000 ? 96_000 : 64_000
        let base: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1]
        do {
            try? FileManager.default.removeItem(at: file)
            let output = try AVAudioFile(forWriting: file, settings: base.merging([AVEncoderBitRateKey: bitrate]) { $1 })
            try output.write(from: buffer)
        } catch {
            try? FileManager.default.removeItem(at: file)
            let output = try AVAudioFile(forWriting: file, settings: base.merging([AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue]) { $1 })
            try output.write(from: buffer)
        }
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
                    var size = (try? fm.attributesOfItem(atPath: target.path)[.size]) as? Int64
                    // The same file in another model's folder (both Qwen models share their audio decoder): copy it,
                    // which on APFS is a clone and takes no extra space.
                    if size != file.size, let twin = Self.twin(of: file, besides: model) {
                        try? fm.removeItem(at: target)
                        if (try? fm.copyItem(at: twin, to: target)) != nil {
                            size = (try? fm.attributesOfItem(atPath: target.path)[.size]) as? Int64
                        }
                    }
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

    /// A downloaded file elsewhere in the library with the same checksum and size.
    private static func twin(of file: LocalVoices.File, besides model: LocalVoices.Model) -> URL? {
        guard let sha = file.sha256 else { return nil }
        for other in LocalVoices.models where other.id != model.id {
            for candidate in other.files where candidate.sha256 == sha && candidate.size == file.size {
                let url = other.folder.appendingPathComponent(candidate.path)
                if ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? Int64) == file.size { return url }
            }
        }
        return nil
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
    /// `description`: "Stimme beschreiben" for Qwen voices, so the sample sounds like the recording will.
    func togglePreview(_ voice: LocalVoices.Voice, language: String = "de", text: String? = nil, description: String? = nil) {
        if previewing == voice.id {
            stopPreview()
            return
        }
        stopPreview()
        let language = LocalVoices.model(voice.model)?.language(language) ?? language
        previewing = voice.id
        previewLoading = true
        let excerpt = text.map(Self.excerpt).flatMap { $0.isEmpty ? nil : $0 }
        previewTask = Task {
            do {
                let player: AVAudioPlayer
                if let excerpt {
                    let key = "\(voice.id)|\(language)|\(description ?? "")|\(excerpt)"
                    let data: Data
                    if let cached = excerptCache[key] {
                        data = cached
                    } else {
                        data = try await LocalSpeech.shared.wav(excerpt, voice: voice.id, language: language, instruction: description)
                        if excerptCache.count > 24 { excerptCache.removeAll() }
                        excerptCache[key] = data
                    }
                    player = try AVAudioPlayer(data: data)
                } else {
                    let folder = Self.previewFolder
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    // A short, stable tag of the description, so each described voice keeps its own sample.
                    let variant = description.flatMap { text -> String? in
                        guard !text.isEmpty else { return nil }
                        let hash = text.utf8.reduce(UInt64(5381)) { ($0 &* 33) &+ UInt64($1) }
                        return "_" + String(hash & 0xFFFFFFFF, radix: 16)
                    } ?? ""
                    let file = folder.appendingPathComponent("\(voice.model)_\(voice.voiceID)_\(language)\(variant).wav")
                    if !FileManager.default.fileExists(atPath: file.path) {
                        let data = try await LocalSpeech.shared.wav(Self.sample(for: language), voice: voice.id, language: language,
                                                                    instruction: description)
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

    /// "Stimme beschreiben" in the studio, per agent; also used when the agent records itself with a Qwen voice.
    static func voiceDescription(for agent: UUID) -> String {
        UserDefaults.standard.string(forKey: "voiceStudioDescription." + agent.uuidString) ?? ""
    }

    static func setVoiceDescription(_ value: String, for agent: UUID) {
        UserDefaults.standard.set(value, forKey: "voiceStudioDescription." + agent.uuidString)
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
