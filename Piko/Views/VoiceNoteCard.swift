import AVFoundation
import AppKit
import SwiftUI

// MARK: - Waveform

/// Loudness of an audio file in a few dozen bars (0…1), read once and kept in memory.
enum Waveform {
    static let audioExtensions: Set<String> = ["mp3", "m4a", "wav", "aac", "aif", "aiff", "caf"]

    static func isAudio(_ url: URL) -> Bool { audioExtensions.contains(url.pathExtension.lowercased()) }

    @MainActor private static var cache: [URL: [Float]] = [:]

    @MainActor
    static func bars(for url: URL, count: Int) async -> [Float] {
        if let cached = cache[url], cached.count == count { return cached }
        let bars = await Task.detached(priority: .utility) { read(url, count: count) }.value
        cache[url] = bars
        return bars
    }

    /// Decodes the file to 16-bit mono PCM and takes the RMS of each slice, scaled so the loudest bar is 1.
    nonisolated private static func read(_ url: URL, count: Int) -> [Float] {
        let asset = AVURLAsset(url: url)
        guard let track = asset.tracks(withMediaType: .audio).first,
              let reader = try? AVAssetReader(asset: asset) else { return [] }
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVNumberOfChannelsKey: 1,
            AVSampleRateKey: 8_000,
        ])
        reader.add(output)
        guard reader.startReading() else { return [] }
        var samples: [Int16] = []
        while let buffer = output.copyNextSampleBuffer(), let block = CMSampleBufferGetDataBuffer(buffer) {
            let length = CMBlockBufferGetDataLength(block)
            var chunk = [Int16](repeating: 0, count: length / 2)
            chunk.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: $0.baseAddress!) }
            samples += chunk
        }
        guard samples.count >= count else { return [] }
        let slice = samples.count / count
        var bars = (0..<count).map { index -> Float in
            var sum: Float = 0
            for sample in samples[(index * slice)..<((index + 1) * slice)] {
                let value = Float(sample) / Float(Int16.max)
                sum += value * value
            }
            return (sum / Float(slice)).squareRoot()
        }
        let loudest = bars.max() ?? 0
        guard loudest > 0 else { return bars }
        // A gentle curve lifts quiet speech so the shape reads like a voice, not a few spikes.
        bars = bars.map { pow($0 / loudest, 0.7) }
        return bars
    }
}

// MARK: - Player

/// One audio file plays at a time in the whole app: starting another stops the one before.
@MainActor
@Observable
final class VoiceNotePlayer: NSObject, AVAudioPlayerDelegate {
    static let shared = VoiceNotePlayer()
    static let rates: [Float] = [1, 1.5, 2]

    private(set) var current: URL?
    private(set) var isPlaying = false
    var rate: Float = 1
    private var player: AVAudioPlayer?
    /// Where each file was left, so a paused note resumes there.
    private var positions: [URL: TimeInterval] = [:]

    func duration(of url: URL) -> TimeInterval? { current == url ? player?.duration : nil }

    func position(of url: URL) -> TimeInterval {
        if current == url, let player { return player.currentTime }
        return positions[url] ?? 0
    }

    func toggle(_ url: URL) {
        if current == url, let player {
            if player.isPlaying { pause() } else { play() }
            return
        }
        stopCurrent()
        guard let next = try? AVAudioPlayer(contentsOf: url) else { NSSound.beep(); return }
        next.delegate = self
        next.enableRate = true
        next.rate = rate
        next.currentTime = positions[url] ?? 0
        player = next
        current = url
        play()
    }

    func seek(_ url: URL, to fraction: Double, duration: TimeInterval) {
        let time = max(0, min(1, fraction)) * duration
        if current == url, let player { player.currentTime = time } else { positions[url] = time }
    }

    func cycleRate() {
        let index = Self.rates.firstIndex(of: rate) ?? 0
        rate = Self.rates[(index + 1) % Self.rates.count]
        player?.rate = rate
    }

    private func play() {
        player?.play()
        isPlaying = true
    }

    private func pause() {
        player?.pause()
        isPlaying = false
    }

    private func stopCurrent() {
        if let current, let player { positions[current] = player.currentTime }
        player?.stop()
        player = nil
        current = nil
        isPlaying = false
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            if let current = self.current { self.positions[current] = 0 }
            self.player?.currentTime = 0
            self.isPlaying = false
        }
    }
}

// MARK: - Card

/// A voice message like in a messenger: round play button on the left, the voice's waveform on the right that
/// fills as it plays (click or drag to jump), name and time below.
struct VoiceNoteCard: View {
    let url: URL
    var title: String? = nil

    private static let barCount = 48
    private let player = VoiceNotePlayer.shared
    @State private var bars: [Float] = []
    @State private var duration: TimeInterval = 0
    @State private var scrubbing: Double?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isCurrent: Bool { player.current == url }
    private var playing: Bool { isCurrent && player.isPlaying }

    var body: some View {
        HStack(spacing: 12) {
            playButton
            VStack(alignment: .leading, spacing: 5) {
                TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !playing)) { _ in
                    waveform(progress: scrubbing ?? progress)
                }
                .frame(height: 30)
                HStack(spacing: 8) {
                    Text(title ?? Self.name(of: url))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 6)
                    TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                        Text(timeText)
                            .font(.figure(11.5))
                            .foregroundStyle(Theme.muted)
                            .contentTransition(.numericText())
                    }
                }
            }
            rateButton
        }
        .padding(.leading, 10)
        .padding(.trailing, 12)
        .padding(.vertical, 10)
        .frame(width: 360)
        .card()
        .contextMenu {
            Button("Im Finder zeigen") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
            Button("Mit anderer App öffnen") { NSWorkspace.shared.open(url) }
        }
        .task(id: url) {
            async let loaded = Waveform.bars(for: url, count: Self.barCount)
            if let seconds = try? await AVURLAsset(url: url).load(.duration).seconds, seconds.isFinite { duration = seconds }
            bars = await loaded
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Text("Sprachaufnahme \(title ?? Self.name(of: url)), \(Self.clock(duration))"))
        .accessibilityAction(named: playing ? Text("Pause") : Text("Abspielen")) { player.toggle(url) }
    }

    private var progress: Double {
        guard duration > 0 else { return 0 }
        return min(1, player.position(of: url) / duration)
    }

    private var timeText: String {
        // Like a messenger: the length while idle, the running time while playing or paused midway.
        let position = scrubbing.map { $0 * duration } ?? player.position(of: url)
        return (isCurrent || position > 0) ? Self.clock(position) : Self.clock(duration)
    }

    private var playButton: some View {
        Button {
            player.toggle(url)
        } label: {
            Image(systemName: playing ? "pause.fill" : "play.fill")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.ink)
                // The play triangle looks off-centre when centred by its box; nudge it to the optical centre.
                .offset(x: playing ? 0 : 1.5)
                .contentTransition(.symbolEffect(.replace, options: .speed(2)))
                .frame(width: 38, height: 38)
                .background(Circle().fill(Theme.primaryFill))
        }
        .buttonStyle(PressScale())
        .help(playing ? "Pause" : "Abspielen")
    }

    private var rateButton: some View {
        Button {
            player.cycleRate()
        } label: {
            Text(Self.rateText(player.rate))
                .font(.figure(11, .medium))
                .foregroundStyle(player.rate == 1 ? Theme.muted : Theme.text)
                .frame(width: 34, height: 22)
                .background(Capsule().fill(Theme.raised))
        }
        .buttonStyle(PressScale())
        .help("Abspieltempo")
    }

    private func waveform(progress: Double) -> some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let height = geometry.size.height
            Canvas { context, size in
                let count = Self.barCount
                let gap: CGFloat = 2
                let barWidth = max(1.5, (size.width - gap * CGFloat(count - 1)) / CGFloat(count))
                for index in 0..<count {
                    // While the shape loads (or for a silent file): a flat, quiet row of dots.
                    let level = index < bars.count ? CGFloat(bars[index]) : 0
                    let barHeight = max(3, level * size.height)
                    let x = CGFloat(index) * (barWidth + gap)
                    let rect = CGRect(x: x, y: (size.height - barHeight) / 2, width: barWidth, height: barHeight)
                    let played: Bool = (Double(index) + 0.5) / Double(count) <= progress
                    context.fill(Path(roundedRect: rect, cornerRadius: barWidth / 2),
                                 with: .color(played ? Theme.text : Theme.muted.opacity(0.45)))
                }
                // The playhead: a small dot that rides on the waveform once the note has started.
                if progress > 0 {
                    let x: CGFloat = min(size.width - 4, max(4, CGFloat(progress) * size.width))
                    context.fill(Path(ellipseIn: CGRect(x: x - 4, y: size.height / 2 - 4, width: 8, height: 8)),
                                 with: .color(Theme.text))
                }
            }
            .opacity(bars.isEmpty ? 0.5 : 1)
            .animation(reduceMotion ? nil : Theme.ease, value: bars.isEmpty)
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in scrubbing = max(0, min(1, value.location.x / max(1, width))) }
                    .onEnded { value in
                        let fraction = max(0, min(1, value.location.x / max(1, width)))
                        player.seek(url, to: fraction, duration: duration)
                        scrubbing = nil
                    }
            )
            .frame(width: width, height: height)
        }
        .help("Klicken oder ziehen zum Springen")
    }

    static func name(of url: URL) -> String {
        let base = url.deletingPathExtension().lastPathComponent
        // "01 Intro" → "Intro": the number is only there to keep files in order.
        if let space = base.firstIndex(of: " "), base[..<space].allSatisfy(\.isNumber) {
            return String(base[base.index(after: space)...])
        }
        return base
    }

    static func clock(_ seconds: TimeInterval) -> String {
        let total = Int(seconds.rounded(.down))
        return String(format: "%d:%02d", total / 60, total % 60)
    }

    static func rateText(_ rate: Float) -> String {
        rate == 1 ? "1×" : rate == 2 ? "2×" : "1,5×"
    }
}

/// Pressing shrinks a control a little so it feels heard; release springs back fast.
private struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .animation(Theme.ease, value: configuration.isPressed)
    }
}

/// Several recordings under one tool row: the first few as cards, the rest behind "show all".
struct VoiceNoteList: View {
    let urls: [URL]
    @State private var showAll = false
    private static let folded = 4

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(showAll ? urls : Array(urls.prefix(Self.folded)), id: \.self) { url in
                VoiceNoteCard(url: url)
            }
            if urls.count > Self.folded {
                Button(showAll ? "Weniger anzeigen" : "Alle \(urls.count) Aufnahmen anzeigen") {
                    withAnimation(Theme.ease) { showAll.toggle() }
                }
                .buttonStyle(.plain)
                .font(.system(size: 12))
                .foregroundStyle(Theme.secondary)
                .padding(.leading, 4)
                .padding(.top, 2)
            }
        }
    }
}
