import COnnxRuntime
import Foundation

// Piko's own text to speech: Supertonic 3 (Supertone, open weights under OpenRAIL-M) on ONNX Runtime (Microsoft,
// MIT), on the CPU. Ported from the official Swift example (github.com/supertone-oss-archive/supertonic, MIT):
// text → unicode ids → duration → text embedding → a few denoising steps → vocoder → 44.1 kHz mono.

// MARK: - ONNX Runtime

/// A thin layer over ONNX Runtime's C API: sessions, tensors, run.
enum ORT {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static let api: OrtApi = {
        guard let base = OrtGetApiBase(), let get = base.pointee.GetApi, let api = get(UInt32(ORT_API_VERSION)) else {
            fatalError("ONNX Runtime passt nicht zu Piko (API \(ORT_API_VERSION)).")
        }
        return api.pointee
    }()

    static func check(_ status: OpaquePointer?) throws {
        guard let status else { return }
        let message = api.GetErrorMessage(status).map { String(cString: $0) } ?? "unbekannt"
        api.ReleaseStatus(status)
        throw Failure(message: "ONNX Runtime: " + message)
    }

    static let env: OpaquePointer = {
        var env: OpaquePointer?
        try! check(api.CreateEnv(ORT_LOGGING_LEVEL_WARNING, "piko", &env))
        return env!
    }()

    static let cpu: OpaquePointer = {
        var info: OpaquePointer?
        try! check(api.CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &info))
        return info!
    }()

    final class Session {
        let handle: OpaquePointer

        /// `threads`: CPU threads for one operator; `nil` lets ONNX Runtime decide. Small models that run step by
        /// step (Pocket TTS) are faster with a few threads than with all of them.
        init(_ url: URL, threads: Int? = nil) throws {
            var options: OpaquePointer?
            try check(api.CreateSessionOptions(&options))
            defer { api.ReleaseSessionOptions(options) }
            try check(api.SetSessionGraphOptimizationLevel(options, ORT_ENABLE_ALL))
            if let threads {
                try check(api.SetIntraOpNumThreads(options, Int32(threads)))
                try check(api.SetInterOpNumThreads(options, 1))
            }
            var session: OpaquePointer?
            try url.path.withCString { try check(api.CreateSession(env, $0, options, &session)) }
            guard let session else { throw Failure(message: "Modell \(url.lastPathComponent) ließ sich nicht laden.") }
            handle = session
        }

        deinit { api.ReleaseSession(handle) }

        /// Runs the model; outputs in the order asked for.
        func run(_ inputs: [(String, Tensor)], outputs names: [String]) throws -> [Tensor] {
            let inputNames = inputs.map { strdup($0.0) }
            let outputNames = names.map { strdup($0) }
            defer { (inputNames + outputNames).forEach { free($0) } }
            let inNames = inputNames.map { UnsafePointer($0) }
            let outNames = outputNames.map { UnsafePointer($0) }
            let values: [OpaquePointer?] = inputs.map { $0.1.value }
            var results = [OpaquePointer?](repeating: nil, count: names.count)
            try check(api.Run(handle, nil, inNames, values, inputs.count, outNames, names.count, &results))
            return try results.map { value in
                guard let value else { throw Failure(message: "Modell hat nichts geliefert.") }
                return Tensor(owned: value)
            }
        }
    }

    /// A tensor: either Piko's data (copied, freed with it) or a model's output.
    final class Tensor {
        let value: OpaquePointer
        private var buffer: UnsafeMutableRawPointer?

        init<T>(_ data: [T], shape: [Int], type: ONNXTensorElementDataType) throws {
            let bytes = max(1, data.count * MemoryLayout<T>.stride)
            let buffer = UnsafeMutableRawPointer.allocate(byteCount: bytes, alignment: 16)
            data.withUnsafeBytes { raw in
                if let base = raw.baseAddress, raw.count > 0 { buffer.copyMemory(from: base, byteCount: raw.count) }
            }
            var value: OpaquePointer?
            let dims = shape.map(Int64.init)
            do {
                try check(api.CreateTensorWithDataAsOrtValue(cpu, buffer, data.count * MemoryLayout<T>.stride, dims, dims.count, type, &value))
            } catch {
                buffer.deallocate()
                throw error
            }
            self.value = value!
            self.buffer = buffer
        }

        static func floats(_ data: [Float], _ shape: [Int]) throws -> Tensor {
            try Tensor(data, shape: shape, type: ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT)
        }

        static func int64s(_ data: [Int64], _ shape: [Int]) throws -> Tensor {
            try Tensor(data, shape: shape, type: ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64)
        }

        /// Booleans, one byte each as ONNX Runtime stores them.
        static func bools(_ data: [Bool], _ shape: [Int]) throws -> Tensor {
            try Tensor(data.map { UInt8($0 ? 1 : 0) }, shape: shape, type: ONNX_TENSOR_ELEMENT_DATA_TYPE_BOOL)
        }

        fileprivate init(owned value: OpaquePointer) {
            self.value = value
        }

        deinit {
            api.ReleaseValue(value)
            buffer?.deallocate()
        }

        /// The tensor's dimensions, e.g. [1, 125, 1024].
        func shape() throws -> [Int] {
            var info: OpaquePointer?
            try check(api.GetTensorTypeAndShape(value, &info))
            defer { api.ReleaseTensorTypeAndShapeInfo(info) }
            var count = 0
            try check(api.GetDimensionsCount(info, &count))
            var dims = [Int64](repeating: 0, count: count)
            try check(api.GetDimensions(info, &dims, count))
            return dims.map(Int.init)
        }

        func floats() throws -> [Float] {
            var info: OpaquePointer?
            try check(api.GetTensorTypeAndShape(value, &info))
            defer { api.ReleaseTensorTypeAndShapeInfo(info) }
            var count = 0
            try check(api.GetTensorShapeElementCount(info, &count))
            var raw: UnsafeMutableRawPointer?
            try check(api.GetTensorMutableData(value, &raw))
            guard let raw else { return [] }
            return Array(UnsafeBufferPointer(start: raw.assumingMemoryBound(to: Float.self), count: count))
        }
    }
}

// MARK: - Supertonic

final class Supertonic {
    static let languages = ["de", "en", "fr", "es", "it", "nl", "pl", "pt", "da", "sv", "fi", "cs", "sk", "sl", "hr", "hu",
                            "ro", "bg", "el", "et", "lt", "lv", "ru", "uk", "tr", "ar", "hi", "id", "vi", "ja", "ko"]

    private struct Config: Decodable {
        struct AE: Decodable { let sample_rate: Int; let base_chunk_size: Int }
        struct TTL: Decodable { let chunk_compress_factor: Int; let latent_dim: Int }
        let ae: AE
        let ttl: TTL
    }

    /// A voice: two style tensors from its JSON file.
    struct Style {
        fileprivate let ttl: ORT.Tensor
        fileprivate let dp: ORT.Tensor

        init(file: URL) throws {
            struct Component: Decodable { let data: [[[Float]]]; let dims: [Int] }
            struct Raw: Decodable { let style_ttl: Component; let style_dp: Component }
            let raw = try JSONDecoder().decode(Raw.self, from: Data(contentsOf: file))
            ttl = try .floats(raw.style_ttl.data.flatMap { $0.flatMap { $0 } }, raw.style_ttl.dims)
            dp = try .floats(raw.style_dp.data.flatMap { $0.flatMap { $0 } }, raw.style_dp.dims)
        }
    }

    let sampleRate: Int
    private let config: Config
    private let indexer: [Int64]
    private let durationPredictor: ORT.Session
    private let textEncoder: ORT.Session
    private let vectorEstimator: ORT.Session
    private let vocoder: ORT.Session

    /// `folder`: the model's folder with onnx/ (four models, tts.json, unicode_indexer.json).
    init(folder: URL) throws {
        let onnx = folder.appendingPathComponent("onnx")
        config = try JSONDecoder().decode(Config.self, from: Data(contentsOf: onnx.appendingPathComponent("tts.json")))
        sampleRate = config.ae.sample_rate
        indexer = try JSONDecoder().decode([Int64].self, from: Data(contentsOf: onnx.appendingPathComponent("unicode_indexer.json")))
        durationPredictor = try ORT.Session(onnx.appendingPathComponent("duration_predictor.onnx"))
        textEncoder = try ORT.Session(onnx.appendingPathComponent("text_encoder.onnx"))
        vectorEstimator = try ORT.Session(onnx.appendingPathComponent("vector_estimator.onnx"))
        vocoder = try ORT.Session(onnx.appendingPathComponent("vocoder.onnx"))
    }

    /// Speaks the text: pieces of up to 300 characters, joined with a short pause. `speed` > 1 is faster.
    /// `steps`: denoising steps (8 is the example's default, 10 a bit cleaner).
    func speak(_ text: String, language: String, style: Style, speed: Float = 1.05, steps: Int = 10,
               cancelled: () -> Bool = { false }) throws -> [Float] {
        let language = Self.languages.contains(language) ? language : "de"
        let pieces = Self.pieces(of: text, limit: language == "ja" || language == "ko" ? 120 : 300)
        var samples: [Float] = []
        let pause = [Float](repeating: 0, count: Int(0.3 * Float(sampleRate)))
        for (index, piece) in pieces.enumerated() {
            if cancelled() { throw CancellationError() }
            let part = try infer(piece, language: language, style: style, speed: speed, steps: steps, cancelled: cancelled)
            if index > 0 { samples += pause }
            samples += part
        }
        return samples
    }

    private func infer(_ text: String, language: String, style: Style, speed: Float, steps: Int,
                       cancelled: () -> Bool) throws -> [Float] {
        let prepared = Self.prepare(text, language: language)
        let ids = prepared.unicodeScalars.map { scalar -> Int64 in
            let value = Int(scalar.value)
            return value < indexer.count ? indexer[value] : -1
        }
        guard !ids.isEmpty else { return [] }
        let textIDs = try ORT.Tensor.int64s(ids, [1, ids.count])
        let textMask = try ORT.Tensor.floats([Float](repeating: 1, count: ids.count), [1, 1, ids.count])

        let durationOut = try durationPredictor.run([("text_ids", textIDs), ("style_dp", style.dp), ("text_mask", textMask)],
                                                    outputs: ["duration"])
        let duration = (try durationOut[0].floats().first ?? 0) / speed
        let embedding = try textEncoder.run([("text_ids", textIDs), ("style_ttl", style.ttl), ("text_mask", textMask)],
                                            outputs: ["text_emb"])[0]

        let wavLength = Int(duration * Float(sampleRate))
        let chunk = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
        let latentLength = max(1, (wavLength + chunk - 1) / chunk)
        let latentDim = config.ttl.latent_dim * config.ttl.chunk_compress_factor
        // Gaussian noise (Box–Muller) as the start; one sequence, so the mask is all ones.
        var latent = (0..<(latentDim * latentLength)).map { _ -> Float in
            let u1 = Float.random(in: 0.0001...1), u2 = Float.random(in: 0...1)
            return sqrt(-2 * log(u1)) * cos(2 * .pi * u2)
        }
        let latentMask = try ORT.Tensor.floats([Float](repeating: 1, count: latentLength), [1, 1, latentLength])
        let total = try ORT.Tensor.floats([Float(steps)], [1])
        for step in 0..<steps {
            if cancelled() { throw CancellationError() }
            let noisy = try ORT.Tensor.floats(latent, [1, latentDim, latentLength])
            let current = try ORT.Tensor.floats([Float(step)], [1])
            latent = try vectorEstimator.run([("noisy_latent", noisy), ("text_emb", embedding), ("style_ttl", style.ttl),
                                              ("latent_mask", latentMask), ("text_mask", textMask),
                                              ("current_step", current), ("total_step", total)],
                                             outputs: ["denoised_latent"])[0].floats()
        }
        let wav = try vocoder.run([("latent", try ORT.Tensor.floats(latent, [1, latentDim, latentLength]))], outputs: ["wav_tts"])[0].floats()
        return Array(wav.prefix(wavLength))
    }

    /// The example's cleanup: NFKD, no emoji, plain quotes and dashes, spacing, a final period, language tags.
    static func prepare(_ text: String, language: String) -> String {
        var text = text.decomposedStringWithCompatibilityMapping
        text = String(String.UnicodeScalarView(text.unicodeScalars.filter { scalar in
            let v = scalar.value
            return !((0x1F300...0x1FAFF).contains(v) || (0x2600...0x27BF).contains(v) || (0x1F1E6...0x1F1FF).contains(v))
        }))
        let replacements: [(String, String)] = [
            ("–", "-"), ("‑", "-"), ("—", "-"), ("_", " "), ("\u{201C}", "\""), ("\u{201D}", "\""), ("\u{201E}", "\""),
            ("\u{2018}", "'"), ("\u{2019}", "'"), ("\u{201A}", "'"), ("´", "'"), ("`", "'"), ("»", "\""), ("«", "\""),
            ("[", " "), ("]", " "), ("|", " "), ("/", " "), ("#", " "), ("→", " "), ("←", " "), ("*", ""),
            ("♥", ""), ("☆", ""), ("♡", ""), ("©", ""), ("\\", ""), ("@", " at "),
        ]
        for (old, new) in replacements { text = text.replacingOccurrences(of: old, with: new) }
        for mark in [",", ".", "!", "?", ";", ":", "'"] { text = text.replacingOccurrences(of: " " + mark, with: mark) }
        while text.contains("\"\"") { text = text.replacingOccurrences(of: "\"\"", with: "\"") }
        while text.contains("''") { text = text.replacingOccurrences(of: "''", with: "'") }
        text = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        if let last = text.unicodeScalars.last, !".!?;:,'\")]}…".unicodeScalars.contains(last) { text += "." }
        return "<\(language)>\(text)</\(language)>"
    }

    /// Paragraphs, then sentences, then commas or words, so no piece is longer than `limit`.
    static func pieces(of text: String, limit: Int) -> [String] {
        var pieces: [String] = []
        for paragraph in text.components(separatedBy: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) where !paragraph.isEmpty {
            var sentences: [String] = []
            paragraph.enumerateSubstrings(in: paragraph.startIndex..., options: .bySentences) { sentence, _, _, _ in
                if let sentence = sentence?.trimmingCharacters(in: .whitespaces), !sentence.isEmpty { sentences.append(sentence) }
            }
            var current = ""
            func flush() {
                if !current.isEmpty { pieces.append(current) }
                current = ""
            }
            for sentence in sentences {
                if sentence.count > limit {
                    flush()
                    for word in sentence.split(separator: " ") {
                        if current.count + word.count + 1 > limit { flush() }
                        current += (current.isEmpty ? "" : " ") + word
                    }
                    flush()
                } else {
                    if current.count + sentence.count + 1 > limit { flush() }
                    current += (current.isEmpty ? "" : " ") + sentence
                }
            }
            flush()
        }
        return pieces
    }
}
