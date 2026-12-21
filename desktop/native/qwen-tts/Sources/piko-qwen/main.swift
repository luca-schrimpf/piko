import Foundation
import MLX
import MLXAudioCore
import MLXAudioTTS

// piko-qwen: runs Qwen3-TTS (Alibaba Qwen, Apache 2.0) for Piko's Electron app on an Apple-Silicon Mac, with the
// same mlx-audio-swift as QwenTTS.swift in the Swift app. Talks JSON lines: one request per line on stdin, one answer
// per line on stdout (logs go to stderr). One job at a time; loaded models stay loaded until "unload".
//
//   {"id":1,"op":"speak","model":"/…/qwen3-tts-design","text":"…","voice":"…","language":"german","seed":"42",
//    "out":"/…/x.f32","refAudio":"/…/probe.wav","refText":"…"}
//   → {"id":1,"ok":true,"rate":24000,"count":12345}   (mono float32 little-endian samples written to "out")
//   {"id":2,"op":"unload","model":"/…"} → {"id":2,"ok":true}
//   {"id":3,"op":"ping"} → {"id":3,"ok":true}

struct Request: Decodable {
    let id: Int
    let op: String
    let model: String?
    let text: String?
    let voice: String?
    let language: String?
    let seed: String?
    let out: String?
    let refAudio: String?
    let refText: String?
}

final class Output: @unchecked Sendable {
    private let lock = NSLock()
    func send(_ object: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
        lock.lock()
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data("\n".utf8))
        lock.unlock()
    }
}

actor Engine {
    private var models: [String: SpeechGenerationModel] = [:]
    // MLX caches conditioning by the audio array's identity. Keep it alive between scenes.
    private var referenceAudio: (model: String, path: String, samples: MLXArray)?

    func load(_ folder: String) async throws -> SpeechGenerationModel {
        if let loaded = models[folder] { return loaded }
        // A local folder with config.json loads without downloading anything.
        let loaded = try await TTS.loadModel(modelRepo: folder)
        models[folder] = loaded
        return loaded
    }

    func unload(_ folder: String) {
        if referenceAudio?.model == folder { referenceAudio = nil }
        models[folder] = nil
        Memory.clearCache()
    }

    func speak(_ r: Request) async throws -> (rate: Int, count: Int) {
        guard let folder = r.model, let text = r.text, let out = r.out else { throw Failure("model, text und out fehlen") }
        let engine = try await load(folder)
        var reference: MLXArray?
        if let path = r.refAudio, !path.isEmpty {
            if let cached = referenceAudio, cached.model == folder, cached.path == path {
                reference = cached.samples
            } else {
                let samples = try loadAudioArray(from: URL(fileURLWithPath: path), sampleRate: engine.sampleRate).1
                referenceAudio = (folder, path, samples)
                reference = samples
            }
        }
        if let seed = r.seed.flatMap(UInt64.init) { MLXRandom.seed(seed) }
        let audio = try await engine.generate(text: text, voice: r.voice, refAudio: reference,
                                              refText: reference == nil ? nil : r.refText,
                                              language: r.language ?? "auto",
                                              generationParameters: engine.defaultGenerationParameters)
        let samples = audio.asArray(Float.self)
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) }
        try data.write(to: URL(fileURLWithPath: out))
        return (engine.sampleRate, samples.count)
    }
}

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ text: String) { description = text }
}

let output = Output()
let engine = Engine()

Task {
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty else { continue }
        guard let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else {
            output.send(["id": -1, "ok": false, "error": "Anfrage nicht lesbar"])
            continue
        }
        do {
            switch request.op {
            case "speak":
                let (rate, count) = try await engine.speak(request)
                output.send(["id": request.id, "ok": true, "rate": rate, "count": count])
            case "unload":
                if let folder = request.model { await engine.unload(folder) }
                output.send(["id": request.id, "ok": true])
            case "ping":
                output.send(["id": request.id, "ok": true])
            default:
                output.send(["id": request.id, "ok": false, "error": "Unbekannt: \(request.op)"])
            }
        } catch {
            output.send(["id": request.id, "ok": false, "error": "\(error)"])
        }
    }
    exit(0)
}

RunLoop.main.run()
