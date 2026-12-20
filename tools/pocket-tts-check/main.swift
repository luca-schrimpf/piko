import Foundation

// Checks Piko's Pocket TTS port outside the app: tokenizer against SentencePiece's own ids, then speaks a German
// sentence with one voice and writes it to a WAV. Run tools/check-pocket-tts.sh.

/// 16-bit mono WAV, as in LocalSpeech.wav.
func wav(_ samples: [Float], sampleRate: Int) -> Data {
    var data = Data()
    func put<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
    let bytes = UInt32(samples.count * 2)
    data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36) + bytes)
    data.append(contentsOf: Array("WAVEfmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
    put(UInt32(sampleRate)); put(UInt32(sampleRate * 2)); put(UInt16(2)); put(UInt16(16))
    data.append(contentsOf: Array("data".utf8)); put(bytes)
    for sample in samples { put(Int16(max(-1, min(1, sample)) * 32767)) }
    return data
}

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let voice = URL(fileURLWithPath: CommandLine.arguments[2])
let output = URL(fileURLWithPath: CommandLine.arguments[3])

let expected: [(String, [Int])] = [
    ("Hallo zusammen! Heute zeige ich euch, wie man in 3 Minuten ein Video schneidet.",
     [3085, 281, 548, 37, 2285, 260, 1020, 589, 268, 539, 261, 308, 288, 277, 260, 511, 1122, 263, 272, 1506, 260, 269, 3406, 396, 262]),
    ("Größe, Übung, Straße – 1999 war's „toll“. 😀 Ça va?",
     [3561, 261, 260, 199, 160, 1828, 261, 260, 2818, 260, 230, 132, 151, 260, 368, 591, 591, 591, 315, 612, 269, 260, 230, 132, 162,
      276, 1194, 230, 132, 160, 262, 260, 244, 163, 156, 132, 260, 199, 139, 475, 260, 1637, 324]),
]
let tokenizer = try SentencePiece(file: folder.appendingPathComponent("tokenizer.model"))
var ok = true
for (text, ids) in expected {
    let mine = tokenizer.encode(text)
    print(mine == ids ? "Tokenizer OK" : "Tokenizer DIFF\n mine \(mine)\n want \(ids)", "–", text)
    ok = ok && mine == ids
}

var start = Date()
let tts = try PocketTTS(folder: folder)
print("Modelle geladen in", String(format: "%.2f s", Date().timeIntervalSince(start)))
start = Date()
let state = try tts.voice(from: voice)
print("Stimme gehört in", String(format: "%.2f s", Date().timeIntervalSince(start)))
for (label, temperature) in [("normal", Float(0.7)), ("emotion", Float(1.0))] {
    start = Date()
    let samples = try tts.speak("Hallo zusammen! Heute zeige ich euch, wie man in drei Minuten ein richtig gutes Video schneidet. Los geht's, und vergesst nicht zu abonnieren.",
                                voice: state, temperature: temperature)
    let seconds = Double(samples.count) / Double(tts.sampleRate)
    let rms = (samples.reduce(0) { $0 + Double($1 * $1) } / Double(max(1, samples.count))).squareRoot()
    print(label, String(format: "%.2f s Audio in %.2f s, RMS %.3f", seconds, Date().timeIntervalSince(start), rms))
    let file = output.deletingPathExtension().appendingPathExtension("\(label).wav")
    try wav(samples, sampleRate: tts.sampleRate).write(to: file)
    print("geschrieben:", file.path)
}
exit(ok ? 0 : 1)
