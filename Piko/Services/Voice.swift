import AVFoundation
import Foundation
import Observation
import Speech

/// Audio thread → current recognition request (swapped after each pause).
private final class RequestFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?

    func set(_ request: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock(); defer { lock.unlock() }
        self.request = request
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.lock(); defer { lock.unlock() }
        request?.append(buffer)
    }

    func end() {
        lock.lock(); defer { lock.unlock() }
        request?.endAudio()
    }
}

/// Dictation into the composer: on-device speech recognition when the Mac supports it.
/// Keeps everything said so far, also across pauses (the recognizer starts over after a pause).
@MainActor
@Observable
final class Dictation {
    private(set) var isListening = false
    /// Microphone level 0…1 for the pulsing mic button.
    private(set) var level: Double = 0
    /// Recent levels, oldest first, for the voice waves.
    private(set) var levels: [Double] = Array(repeating: 0, count: Dictation.waveCount)
    var problem: String?
    /// Names the recognizer should prefer (Piko, the agents, the user's own words).
    var vocabulary: [String] = []
    static let waveCount = 56

    private let engine = AVAudioEngine()
    private let feed = RequestFeed()
    private var recognizer: SFSpeechRecognizer?
    private var task: SFSpeechRecognitionTask?
    private var silenceTimer: Timer?
    /// Text from earlier parts (before pauses) and the part being heard now.
    private var committed = ""
    private var current = ""
    private var update: ((String) -> Void)?
    private var done: (() -> Void)?
    private var generation = 0
    private var failures = 0

    private var transcript: String {
        [committed, current].filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Starts listening; `update` gets the full transcript so far, `done` fires when it stops.
    func start(update: @escaping (String) -> Void, done: @escaping () -> Void = {}) async {
        guard !isListening else { return }
        problem = nil
        guard await Self.authorize() else {
            problem = String(localized: "Piko darf das Mikrofon oder die Spracherkennung nicht nutzen. Erlaube es in Systemeinstellungen → Datenschutz & Sicherheit.")
            return
        }
        let locale = Locale(identifier: Bundle.main.preferredLocalizations.first == "en" ? "en-US" : "de-DE")
        guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else {
            problem = String(localized: "Spracherkennung ist gerade nicht verfügbar.")
            return
        }
        self.recognizer = recognizer
        self.update = update
        self.done = done
        committed = ""
        current = ""
        failures = 0
        levels = Array(repeating: 0, count: Self.waveCount)

        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.removeTap(onBus: 0)
        let feed = self.feed
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            feed.append(buffer)
            let level = Self.level(of: buffer)
            Task { @MainActor in self?.push(level) }
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            problem = String(localized: "Mikrofon konnte nicht starten: \(error.localizedDescription)")
            input.removeTap(onBus: 0)
            return
        }
        isListening = true
        startPart()
        armSilenceTimer()
    }

    func stop() {
        guard isListening else { return }
        generation += 1
        silenceTimer?.invalidate()
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        feed.end()
        feed.set(nil)
        task?.finish()
        task = nil
        isListening = false
        level = 0
        levels = Array(repeating: 0, count: Self.waveCount)
        let done = self.done
        self.done = nil
        self.update = nil
        done?()
    }

    private func push(_ level: Double) {
        guard isListening else { return }
        self.level = level
        levels.removeFirst()
        levels.append(level)
    }

    /// One recognition request; after a pause or its time limit Piko starts the next one.
    private func startPart() {
        guard let recognizer else { return }
        generation += 1
        let part = generation
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.contextualStrings = vocabulary
        // Stays on the Mac when the model is installed.
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        feed.set(request)
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.generation == part, self.isListening else { return }
                if let result {
                    let text = result.bestTranscription.formattedString
                    // The recognizer sometimes starts a new text after a pause: keep the old one.
                    if Self.startedOver(from: self.current, to: text) { self.commitCurrent() }
                    self.current = text
                    self.failures = 0
                    self.update?(self.transcript)
                    self.armSilenceTimer()
                    if result.isFinal {
                        self.commitCurrent()
                        self.nextPart()
                        return
                    }
                }
                if error != nil {
                    self.commitCurrent()
                    self.failures += 1
                    if self.failures > 3 {
                        self.stop()
                    } else {
                        self.nextPart()
                    }
                }
            }
        }
    }

    private func nextPart() {
        task?.cancel()
        feed.end()
        startPart()
    }

    private func commitCurrent() {
        let part = current.trimmingCharacters(in: .whitespaces)
        current = ""
        guard !part.isEmpty else { return }
        committed = committed.isEmpty ? part : committed + " " + part
    }

    /// A clearly shorter text that doesn't begin like the previous one = a fresh start.
    private static func startedOver(from previous: String, to next: String) -> Bool {
        let old = previous.lowercased(), new = next.lowercased()
        guard !old.isEmpty, !new.isEmpty, Double(new.count) < Double(old.count) * 0.7 else { return false }
        return !old.hasPrefix(String(new.prefix(6)))
    }

    /// Stops by itself after 12 s without new words.
    private func armSilenceTimer() {
        silenceTimer?.invalidate()
        silenceTimer = Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.stop() }
        }
    }

    private static func authorize() async -> Bool {
        let speech = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
        }
        guard speech else { return false }
        return await AVCaptureDevice.requestAccess(for: .audio)
    }

    nonisolated private static func level(of buffer: AVAudioPCMBuffer) -> Double {
        guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
        let rms = sqrt(sum / Float(buffer.frameLength))
        return Double(min(1, rms * 12))
    }
}

