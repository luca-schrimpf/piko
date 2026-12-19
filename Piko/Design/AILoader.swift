import SwiftUI

// Ported from the AI Loader in Smooth UI by Eduardo Calvo.
// Copyright (c) 2024 Eduardo Calvo. Licensed under MIT: https://github.com/educlopez/smoothui/blob/main/LICENSE

/// The waiting indicator family: dots, bar and grid.
///
/// All variants share one cycle length, so loaders on the same screen read as one
/// system working rather than unrelated things loading. None of them fake
/// determinate progress. They draw in the current foreground style.
struct AILoader: View {
    enum Variant { case dots, bar, grid }

    /// One cycle length for every variant.
    static let cycle: Double = 1.2

    var variant: Variant = .dots
    /// Optional text before the indicator, e.g. "denkt nach".
    var label: LocalizedStringKey?
    /// Appends a live elapsed counter. Long waits need a sign of progress.
    var showElapsed = false
    /// Dot / cell size; the bar scales with it.
    var size: CGFloat = 5

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date.now

    var body: some View {
        HStack(spacing: 8) {
            if let label { Text(label) }
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: reduceMotion)) { context in
                let t = reduceMotion ? 0 : context.date.timeIntervalSince(start)
                switch variant {
                case .dots: dots(t)
                case .bar: bar(t)
                case .grid: grid(t)
                }
            }
            if showElapsed {
                TimelineView(.periodic(from: .now, by: 0.1)) { context in
                    Text(String(format: "%.1fs", context.date.timeIntervalSince(start)))
                        .monospacedDigit()
                        .opacity(0.6)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label.map { Text($0) } ?? Text("Lädt"))
        .accessibilityAddTraits(.updatesFrequently)
    }

    // MARK: Variants

    private func dots(_ t: Double) -> some View {
        HStack(spacing: size * 0.7) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .frame(width: size, height: size)
                    .opacity(reduceMotion ? 0.5 : pulse(t, delay: Double(index) * Self.cycle / 6))
            }
        }
    }

    private func bar(_ t: Double) -> some View {
        let width = size * 16
        let duration = Self.cycle * 1.4
        // Sweep from -100 % to 200 % of the segment's own width, eased.
        let phase = Self.ease(t.truncatingRemainder(dividingBy: duration) / duration)
        let segment = width / 3
        let x = reduceMotion ? 0 : segment * (-1 + 3 * phase)
        return Capsule()
            .opacity(0.15)
            .frame(width: width, height: size * 0.7)
            .overlay(alignment: .leading) {
                Capsule().frame(width: segment).offset(x: x)
            }
            .clipShape(Capsule())
    }

    private static let gridDelays: [Double] = [0, 1, 2, 1, 2, 3, 2, 3, 4]

    private func grid(_ t: Double) -> some View {
        let gap = size * 0.35
        return VStack(spacing: gap) {
            ForEach(0..<3, id: \.self) { row in
                HStack(spacing: gap) {
                    ForEach(0..<3, id: \.self) { col in
                        RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
                            .frame(width: size, height: size)
                            .opacity(reduceMotion ? 0.45 : pulse(t, delay: Self.gridDelays[row * 3 + col] * Self.cycle / 8, low: 0.2))
                    }
                }
            }
        }
    }

    // MARK: Timing

    /// Opacity keyframes low → 1 → low over one cycle, eased like the original.
    private func pulse(_ t: Double, delay: Double, low: Double = 0.25) -> Double {
        let local = t - delay
        guard local >= 0 else { return low }
        let p = local.truncatingRemainder(dividingBy: Self.cycle) / Self.cycle
        let half = p < 0.5 ? p * 2 : (1 - p) * 2
        return low + (1 - low) * Self.ease(half)
    }

    /// cubic-bezier(0.645, 0.045, 0.355, 1), solved for x by Newton steps.
    private static func ease(_ x: Double) -> Double {
        let (x1, y1, x2, y2) = (0.645, 0.045, 0.355, 1.0)
        func bez(_ t: Double, _ a: Double, _ b: Double) -> Double {
            3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t
        }
        func dbez(_ t: Double, _ a: Double, _ b: Double) -> Double {
            3 * (1 - t) * (1 - t) * a + 6 * (1 - t) * t * (b - a) + 3 * t * t * (1 - b)
        }
        var t = x
        for _ in 0..<6 {
            let d = dbez(t, x1, x2)
            if abs(d) < 1e-6 { break }
            t -= (bez(t, x1, x2) - x) / d
            t = min(max(t, 0), 1)
        }
        return bez(t, y1, y2)
    }
}

#Preview {
    VStack(alignment: .leading, spacing: 20) {
        AILoader(variant: .dots, label: "denkt nach")
        AILoader(variant: .bar, showElapsed: true)
        AILoader(variant: .grid)
    }
    .font(.system(size: 13))
    .foregroundStyle(Theme.muted)
    .padding(30)
    .background(Theme.background)
}
