import AVFoundation
import COnnxRuntime
import Foundation

// Pocket TTS (Kyutai, weights under CC BY 4.0) on ONNX Runtime, on the CPU. One language per bundle (the ONNX
// export by KevinAHM, code Apache 2.0). Voices are short reference recordings that the model imitates.
// Text → SentencePiece ids → text embeddings → a transformer that writes one 80 ms latent at a time (one flow
// step each) until it says the sentence is over → Mimi decoder → 24 kHz mono.

final class PocketTTS {
    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    /// The bundle's bundle.json, as far as Piko needs it.
    struct Bundle: Decodable {
        struct StateEntry: Decodable {
            let input_name: String
            let output_name: String
            let index: Int
            let dtype: String
            let fill: String
            let shape: [Int]
        }

        let sample_rate: Int
        let frame_rate: Double
        let latent_dim: Int
        let conditioning_dim: Int
        let max_token_per_chunk: Int?
        let insert_bos_before_voice: Bool?
        let bos_before_voice_file: String?
        let remove_semicolons: Bool?
        let pad_with_spaces_for_short_inputs: Bool?
        let tokenizer_file: String
        let flow_lm_state_manifest: [StateEntry]
        let mimi_state_manifest: [StateEntry]
    }

    /// The model after listening to a voice: its memory (the transformer's cache) at the end of the recording.
    final class VoiceState {
        fileprivate let tensors: [String: ORT.Tensor]
        fileprivate init(_ tensors: [String: ORT.Tensor]) { self.tensors = tensors }
    }

    let sampleRate: Int
    private let bundle: Bundle
    private let tokenizer: SentencePiece
    private let bos: [Float]?
    private let encoder: ORT.Session
    private let conditioner: ORT.Session
    private let main: ORT.Session
    private let flow: ORT.Session
    private let decoder: ORT.Session
    private let flowState: [Bundle.StateEntry]
    private let mimiState: [Bundle.StateEntry]

    /// Longest stretch of a voice recording the model listens to; the cache holds 1000 steps in all.
    private static let maxVoiceSeconds = 20.0

    init(folder: URL) throws {
        bundle = try JSONDecoder().decode(Bundle.self, from: Data(contentsOf: folder.appendingPathComponent("bundle.json")))
        sampleRate = bundle.sample_rate
        tokenizer = try SentencePiece(file: folder.appendingPathComponent(bundle.tokenizer_file))
        if bundle.insert_bos_before_voice == true, let file = bundle.bos_before_voice_file {
            bos = try NPY.floats(folder.appendingPathComponent(file))
        } else {
            bos = nil
        }
        let threads = min(ProcessInfo.processInfo.activeProcessorCount, 4)
        encoder = try ORT.Session(folder.appendingPathComponent("mimi_encoder.onnx"), threads: threads)
        conditioner = try ORT.Session(folder.appendingPathComponent("text_conditioner.onnx"), threads: threads)
        main = try ORT.Session(folder.appendingPathComponent("flow_lm_main_int8.onnx"), threads: threads)
        flow = try ORT.Session(folder.appendingPathComponent("flow_lm_flow_int8.onnx"), threads: threads)
        decoder = try ORT.Session(folder.appendingPathComponent("mimi_decoder_int8.onnx"), threads: threads)
        flowState = bundle.flow_lm_state_manifest.sorted { $0.index < $1.index }
        mimiState = bundle.mimi_state_manifest.sorted { $0.index < $1.index }
    }

    // MARK: Voice

    /// Listens to a reference recording (any format AVFoundation reads) and keeps what the model heard.
    func voice(from file: URL) throws -> VoiceState {
        let audio = try Self.load(file, sampleRate: sampleRate, maxSeconds: Self.maxVoiceSeconds)
        let latents = try encoder.run([("audio", ORT.Tensor.floats(audio, [1, 1, audio.count]))], outputs: ["latents"])[0]
        let shape = try latents.shape()
        let frames = shape.count >= 2 ? shape[shape.count - 2] : 0
        var embeddings = bos ?? []
        embeddings += try latents.floats()
        let length = frames + (bos == nil ? 0 : 1)
        let out = try runMain(sequence: ORT.Tensor.floats([], [1, 0, bundle.latent_dim]),
                              text: ORT.Tensor.floats(embeddings, [1, length, bundle.conditioning_dim]),
                              state: initial(flowState))
        return VoiceState(out.state)
    }

    // MARK: Speaking

    /// Speaks the text with a voice; `temperature` 0.7 is Kyutai's default, higher sounds livelier and less steady.
    func speak(_ text: String, voice: VoiceState, temperature: Float = 0.7, cancelled: () -> Bool = { false }) throws -> [Float] {
        var samples: [Float] = []
        for piece in pieces(of: text) {
            if cancelled() { throw CancellationError() }
            samples += try sentence(piece, voice: voice, temperature: temperature, cancelled: cancelled)
        }
        return samples
    }

    private func sentence(_ text: String, voice: VoiceState, temperature: Float, cancelled: () -> Bool) throws -> [Float] {
        let (prepared, wordsAfter) = prepare(text)
        let ids = tokenizer.encode(prepared)
        guard !ids.isEmpty else { return [] }
        let embeddings = try conditioner.run([("token_ids", ORT.Tensor.int64s(ids.map(Int64.init), [1, ids.count]))],
                                             outputs: ["embeddings"])[0]

        // The voice's memory is only read, never changed: each sentence starts from it.
        var state = try runMain(sequence: ORT.Tensor.floats([], [1, 0, bundle.latent_dim]), text: embeddings, state: voice.tensors).state

        let latentDim = bundle.latent_dim
        let noText = try ORT.Tensor.floats([], [1, 0, bundle.conditioning_dim])
        let s = try ORT.Tensor.floats([0], [1, 1]), t = try ORT.Tensor.floats([1], [1, 1])
        var current = [Float](repeating: .nan, count: latentDim)
        var latents: [Float] = []
        var frames = 0
        let limit = Int(((Double(ids.count) / 3 + 2) * bundle.frame_rate).rounded(.up))
        let framesAfterEnd = wordsAfter + 2
        var endStep: Int?
        let deviation = temperature > 0 ? Float(Double(temperature).squareRoot()) : 0

        for step in 0..<max(1, limit) {
            if cancelled() { throw CancellationError() }
            let out = try runMain(sequence: ORT.Tensor.floats(current, [1, 1, latentDim]), text: noText, state: state)
            state = out.state
            if endStep == nil, out.endLogit > -4 { endStep = step }
            if let endStep, step >= endStep + framesAfterEnd { break }

            var x = (0..<latentDim).map { _ in Self.gaussian() * deviation }
            let direction = try flow.run([("c", out.conditioning), ("s", s), ("t", t), ("x", ORT.Tensor.floats(x, [1, latentDim]))],
                                         outputs: ["flow_dir"])[0].floats()
            for i in 0..<min(latentDim, direction.count) { x[i] += direction[i] }
            latents += x
            frames += 1
            current = x
        }
        return try decode(latents, frames: frames, cancelled: cancelled)
    }

    private func decode(_ latents: [Float], frames: Int, cancelled: () -> Bool) throws -> [Float] {
        let latentDim = bundle.latent_dim
        let names = ["audio_frame"] + mimiState.map(\.output_name)
        var state = try initial(mimiState)
        var audio: [Float] = []
        var start = 0
        while start < frames {
            if cancelled() { throw CancellationError() }
            let count = min(12, frames - start)
            let chunk = Array(latents[(start * latentDim)..<((start + count) * latentDim)])
            var inputs: [(String, ORT.Tensor)] = [("latent", try ORT.Tensor.floats(chunk, [1, count, latentDim]))]
            inputs += mimiState.map { ($0.input_name, state[$0.input_name]!) }
            let out = try decoder.run(inputs, outputs: names)
            audio += try out[0].floats()
            for (entry, tensor) in zip(mimiState, out.dropFirst()) { state[entry.input_name] = tensor }
            start += count
        }
        return audio
    }

    private struct MainOutput {
        let conditioning: ORT.Tensor
        let endLogit: Float
        let state: [String: ORT.Tensor]
    }

    private func runMain(sequence: ORT.Tensor, text: ORT.Tensor, state: [String: ORT.Tensor]) throws -> MainOutput {
        var inputs: [(String, ORT.Tensor)] = [("sequence", sequence), ("text_embeddings", text)]
        inputs += flowState.map { ($0.input_name, state[$0.input_name]!) }
        let out = try main.run(inputs, outputs: ["conditioning", "eos_logit"] + flowState.map(\.output_name))
        var next = state
        for (entry, tensor) in zip(flowState, out.dropFirst(2)) { next[entry.input_name] = tensor }
        return MainOutput(conditioning: out[0], endLogit: try out[1].floats().first ?? -100, state: next)
    }

    private func initial(_ manifest: [Bundle.StateEntry]) throws -> [String: ORT.Tensor] {
        var state: [String: ORT.Tensor] = [:]
        for entry in manifest {
            let count = entry.shape.reduce(1, *)
            switch entry.dtype {
            case "int64":
                state[entry.input_name] = try .int64s([Int64](repeating: entry.fill == "ones" ? 1 : 0, count: count), entry.shape)
            case "bool":
                state[entry.input_name] = try .bools([Bool](repeating: entry.fill == "ones", count: count), entry.shape)
            default:
                let value: Float = entry.fill == "nan" ? .nan : entry.fill == "ones" ? 1 : 0
                state[entry.input_name] = try .floats([Float](repeating: value, count: count), entry.shape)
            }
        }
        return state
    }

    // MARK: Text

    /// Tidies a sentence the way Pocket TTS was trained: one line, capital first letter, ends in punctuation.
    /// Also returns how many frames to keep after the model says it's done (short phrases need a little more).
    private func prepare(_ text: String) -> (String, Int) {
        var text = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        if bundle.remove_semicolons == true { text = text.replacingOccurrences(of: ";", with: ",") }
        let words = text.split(separator: " ").count
        if let first = text.first, first.isLowercase { text = first.uppercased() + text.dropFirst() }
        if let last = text.last, last.isLetter || last.isNumber { text += "." }
        if bundle.pad_with_spaces_for_short_inputs == true, words < 5 { text = String(repeating: " ", count: 8) + text }
        return (text, words <= 4 ? 3 : 1)
    }

    /// Splits a text into pieces of at most ~50 tokens: whole sentences where they fit, otherwise at commas, then
    /// between words. Short sentences are joined so the voice keeps its flow.
    func pieces(of text: String) -> [String] {
        let limit = bundle.max_token_per_chunk ?? 50
        let clean = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return [] }
        func tokens(_ s: String) -> Int { tokenizer.encode(s).count }

        var parts: [String] = []
        clean.enumerateSubstrings(in: clean.startIndex..., options: .bySentences) { sentence, _, _, _ in
            guard let sentence = sentence?.trimmingCharacters(in: .whitespaces), !sentence.isEmpty else { return }
            guard tokens(sentence) > limit else {
                parts.append(sentence)
                return
            }
            // Too long: break after , ; : and, if a clause is still too long, between words.
            var clause = ""
            for character in sentence {
                clause.append(character)
                if ",;:".contains(character) {
                    parts += Self.byWords(clause, limit: limit, tokens: tokens)
                    clause = ""
                }
            }
            if !clause.trimmingCharacters(in: .whitespaces).isEmpty { parts += Self.byWords(clause, limit: limit, tokens: tokens) }
        }

        var pieces: [String] = []
        var current = ""
        for part in parts {
            let joined = current.isEmpty ? part : current + " " + part
            if !current.isEmpty, tokens(joined) > limit {
                pieces.append(current)
                current = part
            } else {
                current = joined
            }
        }
        if !current.isEmpty { pieces.append(current) }
        return pieces
    }

    private static func byWords(_ text: String, limit: Int, tokens: (String) -> Int) -> [String] {
        let text = text.trimmingCharacters(in: .whitespaces)
        guard tokens(text) > limit else { return text.isEmpty ? [] : [text] }
        var result: [String] = []
        var current = ""
        for word in text.split(separator: " ") {
            let joined = current.isEmpty ? String(word) : current + " " + word
            if !current.isEmpty, tokens(joined) > limit {
                result.append(current)
                current = String(word)
            } else {
                current = joined
            }
        }
        if !current.isEmpty { result.append(current) }
        return result
    }

    // MARK: Helpers

    /// Standard normal noise (Box–Muller).
    private static func gaussian() -> Float {
        let u1 = Float.random(in: Float.ulpOfOne..<1), u2 = Float.random(in: 0..<1)
        return (-2 * log(u1)).squareRoot() * cos(2 * .pi * u2)
    }

    /// Reads an audio file as mono floats at `sampleRate`, at most `maxSeconds` long.
    static func load(_ file: URL, sampleRate: Int, maxSeconds: Double) throws -> [Float] {
        let input = try AVAudioFile(forReading: file)
        guard let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(sampleRate), channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: input.processingFormat, to: target) else {
            throw Failure(message: String(localized: "Die Stimmaufnahme ließ sich nicht lesen."))
        }
        let maxInput = AVAudioFrameCount(min(Double(input.length), maxSeconds * input.processingFormat.sampleRate))
        guard maxInput > 0, let source = AVAudioPCMBuffer(pcmFormat: input.processingFormat, frameCapacity: maxInput) else {
            throw Failure(message: String(localized: "Die Stimmaufnahme ist leer."))
        }
        try input.read(into: source, frameCount: maxInput)
        let capacity = AVAudioFrameCount(Double(source.frameLength) * Double(sampleRate) / input.processingFormat.sampleRate) + 1024
        guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else {
            throw Failure(message: String(localized: "Die Stimmaufnahme ließ sich nicht lesen."))
        }
        var given = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            if given {
                status.pointee = .endOfStream
                return nil
            }
            given = true
            status.pointee = .haveData
            return source
        }
        if let error { throw error }
        guard let channel = output.floatChannelData?[0] else { return [] }
        return Array(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
    }
}

// MARK: - SentencePiece

/// A SentencePiece unigram tokenizer (the kind Pocket TTS uses): reads the .model file (a protobuf) and finds the
/// most likely split of a text into pieces, with UTF-8 bytes for characters it doesn't know.
struct SentencePiece {
    private var pieces: [String: (id: Int, score: Float)] = [:]
    private var bytes: [UInt8: Int] = [:]
    private var longest = 1
    private var lowest: Float = 0
    private var addDummyPrefix = true
    private var splitDigits = false

    init(file: URL) throws {
        let data = [UInt8](try Data(contentsOf: file))
        var id = 0
        var reader = Protobuf(data[...])
        while let field = try reader.next() {
            switch (field.number, field.bytes) {
            case (1, let message?):
                var piece = "", score: Float = 0, type: UInt64 = 1
                var inner = Protobuf(message)
                while let item = try inner.next() {
                    switch item.number {
                    case 1: piece = String(decoding: item.bytes ?? [], as: UTF8.self)
                    case 2: score = item.float ?? 0
                    case 3: type = item.varint ?? 1
                    default: break
                    }
                }
                if type == 1 {
                    pieces[piece] = (id, score)
                    longest = max(longest, piece.unicodeScalars.count)
                    lowest = min(lowest, score)
                } else if type == 6, piece.hasPrefix("<0x"), let byte = UInt8(piece.dropFirst(3).prefix(2), radix: 16) {
                    bytes[byte] = id
                }
                id += 1
            case (2, let message?):  // TrainerSpec
                var inner = Protobuf(message)
                while let item = try inner.next() {
                    if item.number == 25 { splitDigits = item.varint == 1 }
                }
            case (3, let message?):  // NormalizerSpec
                var inner = Protobuf(message)
                while let item = try inner.next() {
                    if item.number == 3 { addDummyPrefix = item.varint != 0 }
                }
            default:
                break
            }
        }
        guard !pieces.isEmpty else { throw PocketTTS.Failure(message: "tokenizer.model ist leer.") }
    }

    func encode(_ text: String) -> [Int] {
        let marked = (addDummyPrefix ? "▁" : "") + text.replacingOccurrences(of: " ", with: "▁")
        let scalars = Array(marked.unicodeScalars)
        let n = scalars.count
        guard n > 0 else { return [] }
        // best[j]: highest score for the first j characters, where the last piece starts and which id it is.
        var score = [Float](repeating: -.infinity, count: n + 1)
        var from = [Int](repeating: -1, count: n + 1)
        var piece = [Int?](repeating: nil, count: n + 1)
        score[0] = 0
        let unknownPenalty = lowest - 10
        for i in 0..<n where score[i] > -.infinity {
            var single = false
            var key = String.UnicodeScalarView()
            var hasDigit = false
            for j in (i + 1)...min(n, i + longest) {
                let scalar = scalars[j - 1]
                key.append(scalar)
                if ("0"..."9").contains(scalar) { hasDigit = true }
                if splitDigits, hasDigit, j - i > 1 { break }
                guard let entry = pieces[String(key)] else { continue }
                let total = score[i] + entry.score
                if total > score[j] {
                    score[j] = total
                    from[j] = i
                    piece[j] = entry.id
                }
                if j == i + 1 { single = true }
            }
            if !single, score[i] + unknownPenalty > score[i + 1] {
                score[i + 1] = score[i] + unknownPenalty
                from[i + 1] = i
                piece[i + 1] = nil
            }
        }
        var ids: [[Int]] = []
        var j = n
        while j > 0 {
            let i = from[j]
            guard i >= 0 else { return [] }
            if let id = piece[j] {
                ids.append([id])
            } else {
                ids.append(String(String.UnicodeScalarView(scalars[i..<j])).utf8.compactMap { bytes[$0] })
            }
            j = i
        }
        return ids.reversed().flatMap { $0 }
    }
}

/// Just enough protobuf to read a SentencePiece model.
private struct Protobuf {
    struct Field {
        let number: Int
        var varint: UInt64?
        var bytes: ArraySlice<UInt8>?
        var float: Float?
    }

    private var data: ArraySlice<UInt8>

    init(_ data: ArraySlice<UInt8>) { self.data = data }

    private mutating func readVarint() throws -> UInt64 {
        var result: UInt64 = 0, shift: UInt64 = 0
        while let byte = data.popFirst() {
            result |= UInt64(byte & 0x7F) << shift
            if byte < 0x80 { return result }
            shift += 7
            if shift > 63 { break }
        }
        throw PocketTTS.Failure(message: "tokenizer.model ist beschädigt.")
    }

    private mutating func take(_ count: Int) throws -> ArraySlice<UInt8> {
        guard count >= 0, data.count >= count else { throw PocketTTS.Failure(message: "tokenizer.model ist beschädigt.") }
        let slice = data.prefix(count)
        data = data.dropFirst(count)
        return slice
    }

    mutating func next() throws -> Field? {
        guard !data.isEmpty else { return nil }
        let key = try readVarint()
        var field = Field(number: Int(key >> 3))
        switch key & 7 {
        case 0: field.varint = try readVarint()
        case 1: _ = try take(8)
        case 2: field.bytes = try take(Int(try readVarint()))
        case 5:
            let raw = try take(4)
            let bits = raw.enumerated().reduce(UInt32(0)) { $0 | UInt32($1.element) << (8 * UInt32($1.offset)) }
            field.float = Float(bitPattern: bits)
        default: throw PocketTTS.Failure(message: "tokenizer.model ist beschädigt.")
        }
        return field
    }
}

/// Reads a little-endian float32 .npy file (numpy's format) as a flat array.
private enum NPY {
    static func floats(_ url: URL) throws -> [Float] {
        let data = [UInt8](try Data(contentsOf: url))
        guard data.count > 10, data[0] == 0x93, String(decoding: data[1...5], as: UTF8.self) == "NUMPY" else {
            throw PocketTTS.Failure(message: "\(url.lastPathComponent) ist keine .npy-Datei.")
        }
        let major = data[6]
        let headerLength = major == 1 ? Int(data[8]) | Int(data[9]) << 8
            : Int(data[8]) | Int(data[9]) << 8 | Int(data[10]) << 16 | Int(data[11]) << 24
        let start = (major == 1 ? 10 : 12) + headerLength
        let header = String(decoding: data[(major == 1 ? 10 : 12)..<min(start, data.count)], as: UTF8.self)
        guard header.contains("<f4"), !header.contains("'fortran_order': True"), start <= data.count else {
            throw PocketTTS.Failure(message: "\(url.lastPathComponent) hat ein unerwartetes Format.")
        }
        let count = (data.count - start) / 4
        return (0..<count).map { i in
            let o = start + 4 * i
            return Float(bitPattern: UInt32(data[o]) | UInt32(data[o + 1]) << 8 | UInt32(data[o + 2]) << 16 | UInt32(data[o + 3]) << 24)
        }
    }
}
