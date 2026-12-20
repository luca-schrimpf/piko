import Foundation

/// Stage directions inside narration, the way speaker scripts are written: „[lacht] Das war knapp. [Pause] Jetzt
/// aber [flüstert] ganz leise.“ A direction applies to the sentence that follows it; a pause ([Pause], [kurze Pause],
/// [lange Pause], [Pause 2s], [2 Sekunden]) becomes silence. Voices that can act a direction get it, the others leave
/// it out, so it's never read aloud.
enum SpeechScript {
    struct Part: Equatable {
        /// Silence before the text, in seconds.
        var pause: Double = 0
        var text: String
        /// How to speak this text, from the tag before it ("lacht", "flüstert"); nil = as usual.
        var direction: String?
    }

    private static let tag = try! NSRegularExpression(pattern: #"\[([^\[\]\n]{1,60})\]"#)

    /// Whether the text has any [ … ] directions.
    static func hasDirections(_ text: String) -> Bool {
        tag.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    /// The text in parts: a direction covers the sentence after it, pauses sit between parts. Text without
    /// directions comes back as one part.
    static func parts(_ text: String) -> [Part] {
        var parts: [Part] = []
        var pause = 0.0
        var direction: String?
        func add(_ span: Substring) {
            var rest = String(span)
            if let current = direction {
                // The direction takes the first sentence; the rest is spoken as usual.
                let (first, remainder) = firstSentence(of: rest)
                if !first.isEmpty {
                    parts.append(Part(pause: pause, text: first, direction: current))
                    pause = 0
                    direction = nil
                }
                rest = remainder
            }
            let plain = rest.trimmingCharacters(in: .whitespacesAndNewlines)
            if !plain.isEmpty {
                parts.append(Part(pause: pause, text: plain))
                pause = 0
            }
        }
        var cursor = text.startIndex
        for match in tag.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let whole = Range(match.range, in: text), let inner = Range(match.range(at: 1), in: text) else { continue }
            add(text[cursor..<whole.lowerBound])
            cursor = whole.upperBound
            let content = text[inner].trimmingCharacters(in: .whitespaces)
            if let seconds = pauseLength(content) {
                pause += seconds
            } else if !content.isEmpty {
                // Two directions in a row ("[leise] [traurig]") count together.
                direction = direction.map { $0 + ", " + content } ?? content
            }
        }
        add(text[cursor...])
        // A direction at the very end ("… überrascht. [lacht]") goes with the last sentence.
        if let direction, let last = parts.indices.last, !parts[last].text.isEmpty {
            let previous = parts[last].direction
            parts[last].direction = previous.map { $0 + ", danach " + direction } ?? "am Ende " + direction
        }
        if pause > 0 { parts.append(Part(pause: pause, text: "")) }
        return parts
    }

    /// The text without directions, for voices that can't act them; pauses become "…".
    static func plain(_ text: String) -> String {
        parts(text).map { ($0.pause > 0 && !$0.text.isEmpty ? "… " : "") + $0.text }
            .filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// For ElevenLabs (Eleven v4 acts audio tags in English): common German directions in English, pauses as
    /// tags too; anything else stays as written, v4 understands free-form tags.
    static func elevenLabs(_ text: String) -> String {
        let range = NSRange(text.startIndex..., in: text)
        var result = text
        for match in tag.matches(in: text, range: range).reversed() {
            guard let whole = Range(match.range, in: result), let inner = Range(match.range(at: 1), in: result) else { continue }
            let content = result[inner].trimmingCharacters(in: .whitespaces)
            let replacement: String
            if let seconds = pauseLength(content) {
                replacement = seconds >= 1.2 ? "[long pause]" : seconds <= 0.5 ? "[short pause]" : "[pause]"
            } else {
                replacement = "[" + english(content) + "]"
            }
            result.replaceSubrange(whole, with: replacement)
        }
        return result
    }

    /// Seconds of a pause tag, or nil when the tag is something else.
    static func pauseLength(_ tag: String) -> Double? {
        let lower = tag.lowercased()
        let number = lower.firstMatch(of: #/(\d+(?:[.,]\d+)?)/#).map { Double($0.1.replacingOccurrences(of: ",", with: ".")) ?? 0 }
        let isPause = lower.contains("pause") || lower.contains("stille") || lower == "…" || lower == "..."
        let isTime = lower.firstMatch(of: #/^\d+(?:[.,]\d+)?\s*(s|sek|sek\.|sekunden?|seconds?|sec)$/#) != nil
        guard isPause || isTime else { return nil }
        if let number, number > 0 {
            let milliseconds = lower.contains("ms") || lower.contains("millisek")
            return min(10, milliseconds ? number / 1000 : number)
        }
        if lower.contains("kurz") || lower.contains("short") { return 0.4 }
        if lower.contains("lang") || lower.contains("long") { return 1.5 }
        return 0.8
    }

    private static let englishTags: [(german: String, english: String)] = [
        ("lacht", "laughs"), ("lachen", "laughs"), ("lachend", "laughing"), ("kichert", "giggles"), ("grinst", "grinning"),
        ("flüstert", "whispers"), ("flüstern", "whispers"), ("leise", "quietly"), ("seufzt", "sighs"), ("seufzen", "sighs"),
        ("atmet tief ein", "inhales deeply"), ("atmet", "breathes"), ("räuspert sich", "clears throat"), ("hustet", "coughs"),
        ("schreit", "shouts"), ("ruft", "shouts"), ("aufgeregt", "excited"), ("begeistert", "excited"), ("fröhlich", "cheerful"),
        ("traurig", "sad"), ("wütend", "angry"), ("genervt", "annoyed"), ("ironisch", "sarcastic"), ("sarkastisch", "sarcastic"),
        ("überrascht", "surprised"), ("erstaunt", "amazed"), ("nachdenklich", "thoughtful"), ("ernst", "serious"),
        ("ängstlich", "nervous"), ("nervös", "nervous"), ("neugierig", "curious"), ("geheimnisvoll", "mysterious"),
        ("dramatisch", "dramatic"), ("ruhig", "calm"), ("sanft", "softly"), ("schnell", "fast"), ("langsam", "slowly"),
        ("lächelnd", "smiling"), ("weint", "crying"), ("schluchzt", "sobbing"),
    ]

    private static func english(_ tag: String) -> String {
        let lower = tag.lowercased()
        return englishTags.first { $0.german == lower }?.english ?? tag
    }

    private static func firstSentence(of text: String) -> (String, String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var first: Range<String.Index>?
        trimmed.enumerateSubstrings(in: trimmed.startIndex..., options: .bySentences) { _, range, _, stop in
            first = range
            stop = true
        }
        guard let first else { return ("", "") }
        return (trimmed[first].trimmingCharacters(in: .whitespacesAndNewlines),
                String(trimmed[first.upperBound...]))
    }
}
