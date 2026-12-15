import SwiftUI

enum GhostMood: String, CaseIterable, Codable {
    case idle, listening, thinking, writing, tool, happy, waiting, sleeping, error
}

/// Eye style for open eyes. Closed, happy and startled eyes look the same for every face.
enum GhostFace: String, CaseIterable, Identifiable, Codable {
    case classic, round, dots

    var id: String { rawValue }
    var label: String {
        switch self {
        case .classic: String(localized: "Klassisch")
        case .round: String(localized: "Kulleraugen")
        case .dots: String(localized: "Pünktchen")
        }
    }
}

enum GhostAccessory: String, CaseIterable, Identifiable, Codable {
    case none, glasses, bow, crown, headphones

    var id: String { rawValue }
    var label: String {
        switch self {
        case .none: String(localized: "Ohne")
        case .glasses: String(localized: "Brille")
        case .bow: String(localized: "Schleife")
        case .crown: String(localized: "Krone")
        case .headphones: String(localized: "Kopfhörer")
        }
    }
}

/// The animated glass ghost. Drawn in a 64×72 unit space, scaled to `size` (height).
/// Mood changes blend over ~0.3 s: the body eases into the new motion while face and extras cross-fade.
struct GhostView: View {
    var color: Color
    var mood: GhostMood = .idle
    var size: CGFloat = 40
    var animated: Bool = true
    /// Offsets the animation clock so ghosts side by side don't blink in sync.
    var seed: Double = 0
    var face: GhostFace = .classic
    var accessory: GhostAccessory = .none
    /// Logo style: solid white body with just the eyes (no cheeks, mouth or accessory).
    var mono: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.controlActiveState) private var activeState

    @State private var fromMood: GhostMood?
    @State private var changedAt = Date.distantPast

    private var isAnimating: Bool { animated && !reduceMotion }
    static let blendDuration = 0.3

    var body: some View {
        // Full rate while the window is in front, a calmer 15 fps behind other windows.
        let fps: Double = activeState == .inactive ? 15 : 30
        TimelineView(.animation(minimumInterval: 1.0 / fps, paused: !isAnimating)) { timeline in
            let now = timeline.date
            let t = isAnimating ? now.timeIntervalSinceReferenceDate + seed : 0
            let raw = isAnimating ? min(1, now.timeIntervalSince(changedAt) / Self.blendDuration) : 1
            let blend = raw * raw * (3 - 2 * raw) // smoothstep
            Canvas { context, canvasSize in
                GhostRenderer.draw(in: context, canvasSize: canvasSize, ghostSize: size, color: color,
                                   mood: mood, from: blend < 1 ? fromMood : nil, blend: blend,
                                   face: face, accessory: accessory, mono: mono, t: t)
            }
            .frame(width: size * 1.6, height: size * 1.6)
        }
        .frame(width: size, height: size)
        .shadow(color: color.opacity(mood == .sleeping ? 0.2 : 0.45), radius: size * 0.16, y: size * 0.07)
        .opacity(mood == .sleeping ? 0.65 : 1)
        .animation(.easeInOut(duration: 0.4), value: mood == .sleeping)
        .onChange(of: mood) { old, _ in
            fromMood = old
            changedAt = .now
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension GhostView {
    /// Piko's white logo ghost (app icon and the mascot at the top of the rail).
    static func logo(size: CGFloat, animated: Bool = true) -> GhostView {
        GhostView(color: .white, mood: .idle, size: size, animated: animated, face: .classic, mono: true)
    }

    /// The ghost of an agent, with its color, face and accessory.
    init(agent: Agent, mood: GhostMood, size: CGFloat, animated: Bool = true) {
        self.init(color: agent.color, mood: mood, size: size, animated: animated,
                  seed: agent.animationSeed, face: agent.face, accessory: agent.accessory)
    }
}

enum GhostRenderer {
    static let body: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 32, y: 4))
        p.addCurve(to: CGPoint(x: 6, y: 30), control1: CGPoint(x: 17, y: 4), control2: CGPoint(x: 6, y: 15))
        p.addLine(to: CGPoint(x: 6, y: 58))
        p.addQuadCurve(to: CGPoint(x: 14.7, y: 58), control: CGPoint(x: 10.3, y: 66))
        p.addQuadCurve(to: CGPoint(x: 23.3, y: 58), control: CGPoint(x: 19.1, y: 50))
        p.addQuadCurve(to: CGPoint(x: 32, y: 58), control: CGPoint(x: 27.5, y: 66))
        p.addQuadCurve(to: CGPoint(x: 40.7, y: 58), control: CGPoint(x: 36.5, y: 50))
        p.addQuadCurve(to: CGPoint(x: 49.3, y: 58), control: CGPoint(x: 44.9, y: 66))
        p.addQuadCurve(to: CGPoint(x: 58, y: 58), control: CGPoint(x: 53.7, y: 50))
        p.addLine(to: CGPoint(x: 58, y: 30))
        p.addCurve(to: CGPoint(x: 32, y: 4), control1: CGPoint(x: 58, y: 15), control2: CGPoint(x: 47, y: 4))
        p.closeSubpath()
        return p
    }()

    private static let cheek = Color(hex: "#FF7BAC")
    private static let sparkle = Color(hex: "#FFE27A")
    private static let gold = Color(hex: "#FFD36B")

    /// 0…1…0 over `period` seconds.
    private static func wave(_ t: Double, _ period: Double, _ phase: Double = 0) -> Double {
        0.5 - 0.5 * cos(2 * .pi * (t / period + phase))
    }

    private static func fract(_ x: Double) -> Double { x - floor(x) }

    struct Motion {
        var dx = 0.0, dy = 0.0, rot = 0.0, sx = 1.0, sy = 1.0

        func mixed(with other: Motion, _ k: Double) -> Motion {
            func l(_ a: Double, _ b: Double) -> Double { a + (b - a) * k }
            return Motion(dx: l(dx, other.dx), dy: l(dy, other.dy), rot: l(rot, other.rot), sx: l(sx, other.sx), sy: l(sy, other.sy))
        }
    }

    static func motion(_ mood: GhostMood, _ t: Double) -> Motion {
        var m = Motion()
        switch mood {
        case .listening:
            // leans toward the composer, bobbing gently
            m.dy = -3 * wave(t, 2.4)
            m.rot = 5 + 3 * wave(t, 2.4)
        case .happy:
            let f = fract(t / 1.6)
            if f < 0.4 {
                let k = sin(.pi * f / 0.4)
                m.dy = -10 * k; m.sy = 1 + 0.05 * k; m.sx = 1 - 0.04 * k
            } else if f < 0.55 {
                let k = sin(.pi * (f - 0.4) / 0.15)
                m.sy = 1 - 0.06 * k; m.sx = 1 + 0.06 * k
            }
        case .sleeping:
            let k = wave(t, 3.6)
            m.sy = 1 - 0.03 * k; m.sx = 1 + 0.03 * k; m.dy = k
        case .error:
            m.dx = 3 * sin(2 * .pi * t / 0.3)
        case .waiting:
            // rocks side to side as if waving for attention
            m.dy = -3 * wave(t, 2.8)
            m.rot = 6 * sin(2 * .pi * t / 1.4)
        case .tool:
            m.dy = -2 * wave(t, 1.1)
            m.rot = -3
        case .thinking:
            m.dy = -4 * wave(t, 3.2)
            m.rot = -2 * sin(2 * .pi * t / 3.2)
        default:
            m.dy = -4 * wave(t, 3.2)
        }
        return m
    }

    static func draw(in context: GraphicsContext, canvasSize: CGSize, ghostSize: CGFloat, color: Color,
                     mood: GhostMood, from: GhostMood? = nil, blend: Double = 1,
                     face: GhostFace = .classic, accessory: GhostAccessory = .none, mono: Bool = false, t: Double) {
        let s = ghostSize / 72
        var c = context
        c.translateBy(x: (canvasSize.width - 64 * s) / 2, y: (canvasSize.height - 72 * s) / 2)
        c.scaleBy(x: s, y: s)

        // Layers that fade: the old mood (if any) at 1 - blend, the new one at blend.
        let layers: [(GhostMood, Double)] = from.map { [($0, 1 - blend), (mood, blend)] } ?? [(mood, 1)]

        // Thinking glow pulses behind the body
        for (m, w) in layers where m == .thinking {
            let k = wave(t, 1.6)
            c.fill(Path(ellipseIn: CGRect(x: -6, y: -2, width: 76, height: 72)),
                   with: .radialGradient(Gradient(colors: [color.opacity(0.35 * k * w), color.opacity(0)]),
                                         center: CGPoint(x: 32, y: 34), startRadius: 6, endRadius: 40))
        }

        // Body motion eases from the old mood's motion to the new one
        var motion = motion(mood, t)
        if let from { motion = Self.motion(from, t).mixed(with: motion, blend) }
        c.translateBy(x: 32 + motion.dx, y: 62 + motion.dy)
        c.rotate(by: .degrees(motion.rot))
        c.scaleBy(x: motion.sx, y: motion.sy)
        c.translateBy(x: -32, y: -62)

        if mono {
            // Logo: plain white ghost, only the eyes, with a soft shade at the bottom for depth.
            c.fill(body, with: .linearGradient(
                Gradient(colors: [.white, Color(white: 0.9)]),
                startPoint: CGPoint(x: 32, y: 4), endPoint: CGPoint(x: 32, y: 66)))
            for (m, w) in layers where w > 0.01 {
                var layer = c
                layer.opacity = w
                drawEyes(layer, mood: m, face: face, t: t)
            }
            return
        }

        // Glass body: tinted fill, top sheen, light rim, highlight
        c.fill(body, with: .color(color.opacity(0.85)))
        c.fill(body, with: .linearGradient(
            Gradient(stops: [
                .init(color: .white.opacity(0.55), location: 0),
                .init(color: .white.opacity(0.08), location: 0.5),
                .init(color: .white.opacity(0), location: 1),
            ]),
            startPoint: CGPoint(x: 32, y: 4), endPoint: CGPoint(x: 32, y: 66)))
        c.stroke(body, with: .color(.white.opacity(0.5)), lineWidth: 1.3)
        var h = c
        h.translateBy(x: 21, y: 18)
        h.rotate(by: .degrees(-28))
        h.fill(Path(ellipseIn: CGRect(x: -8, y: -5, width: 16, height: 10)), with: .color(.white.opacity(0.3)))

        // Cheeks
        c.fill(Path(ellipseIn: CGRect(x: 12.5, y: 39.6, width: 8, height: 4.8)), with: .color(cheek.opacity(0.45)))
        c.fill(Path(ellipseIn: CGRect(x: 43.5, y: 39.6, width: 8, height: 4.8)), with: .color(cheek.opacity(0.45)))

        for (m, w) in layers where w > 0.01 {
            var layer = c
            layer.opacity = w
            drawEyes(layer, mood: m, face: face, t: t)
            drawMouth(layer, mood: m, t: t)
        }

        drawAccessory(c, accessory, mood: mood)

        for (m, w) in layers where w > 0.01 {
            var layer = c
            layer.opacity = w
            drawExtras(layer, mood: m, t: t, color: color)
        }
    }

    private static func drawEyes(_ c: GraphicsContext, mood: GhostMood, face: GhostFace, t: Double) {
        let ink = Theme.ink
        let arc = StrokeStyle(lineWidth: 2.8, lineCap: .round)
        switch mood {
        case .happy:
            var p = Path()
            p.move(to: CGPoint(x: 20, y: 35)); p.addQuadCurve(to: CGPoint(x: 28, y: 35), control: CGPoint(x: 24, y: 29))
            p.move(to: CGPoint(x: 36, y: 35)); p.addQuadCurve(to: CGPoint(x: 44, y: 35), control: CGPoint(x: 40, y: 29))
            c.stroke(p, with: .color(ink), style: arc)
        case .sleeping:
            var p = Path()
            p.move(to: CGPoint(x: 20, y: 33)); p.addQuadCurve(to: CGPoint(x: 28, y: 33), control: CGPoint(x: 24, y: 37))
            p.move(to: CGPoint(x: 36, y: 33)); p.addQuadCurve(to: CGPoint(x: 44, y: 33), control: CGPoint(x: 40, y: 37))
            c.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2.6, lineCap: .round))
        case .error:
            for x in [24.0, 40.0] {
                c.fill(Path(ellipseIn: CGRect(x: x - 6, y: 26, width: 12, height: 12)), with: .color(.white))
                c.fill(Path(ellipseIn: CGRect(x: x - 2.6, y: 29.4, width: 5.2, height: 5.2)), with: .color(ink))
            }
        default:
            var ex = 0.0, ey = 0.0
            if mood == .listening { ex = 2; ey = 2 }    // looks down toward the composer
            if mood == .thinking { ex = 1; ey = -3 }    // looks up while thinking
            if mood == .tool { ex = 2; ey = 1.5 }       // eyes on the tool
            let bt = fract(t / 4.2) * 4.2
            let blink = bt > 4.03 ? max(0.1, abs(bt - 4.115) / 0.085) : 1
            for x in [24.0, 40.0] {
                let cx = x + ex, cy = 33 + ey
                switch face {
                case .classic:
                    c.fill(Path(ellipseIn: CGRect(x: cx - 4.2, y: cy - 5.6 * blink, width: 8.4, height: 11.2 * blink)), with: .color(ink))
                    if blink > 0.9 {
                        c.fill(Path(ellipseIn: CGRect(x: cx - 0.1, y: cy - 3.6, width: 3.2, height: 3.2)), with: .color(.white))
                    }
                case .round:
                    c.fill(Path(ellipseIn: CGRect(x: cx - 6, y: cy - 6 * blink, width: 12, height: 12 * blink)), with: .color(ink))
                    if blink > 0.9 {
                        c.fill(Path(ellipseIn: CGRect(x: cx + 0.2, y: cy - 4.4, width: 4.2, height: 4.2)), with: .color(.white))
                        c.fill(Path(ellipseIn: CGRect(x: cx - 3.6, y: cy + 1.4, width: 2, height: 2)), with: .color(.white.opacity(0.85)))
                    }
                case .dots:
                    c.fill(Path(ellipseIn: CGRect(x: cx - 2.8, y: cy - 2.8 * blink, width: 5.6, height: 5.6 * blink)), with: .color(ink))
                }
            }
        }
    }

    private static func drawMouth(_ c: GraphicsContext, mood: GhostMood, t: Double) {
        let ink = Theme.ink
        switch mood {
        case .thinking:
            var p = Path() // small sideways "hmm"
            p.move(to: CGPoint(x: 30, y: 43.5)); p.addLine(to: CGPoint(x: 35, y: 42.5))
            c.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2.2, lineCap: .round))
        case .writing:
            let k = 0.35 + 0.8 * wave(t, 0.32)
            c.fill(Path(ellipseIn: CGRect(x: 28.8, y: 43.5 - 2.8 * k, width: 6.4, height: 5.6 * k)), with: .color(ink))
        case .error:
            c.fill(Path(ellipseIn: CGRect(x: 29.4, y: 41.8, width: 5.2, height: 6.4)), with: .color(ink))
        case .happy:
            var p = Path() // open grin
            p.move(to: CGPoint(x: 27.5, y: 41.5)); p.addQuadCurve(to: CGPoint(x: 36.5, y: 41.5), control: CGPoint(x: 32, y: 49))
            p.closeSubpath()
            c.fill(p, with: .color(ink))
        default:
            var p = Path()
            p.move(to: CGPoint(x: 28.5, y: 42)); p.addQuadCurve(to: CGPoint(x: 35.5, y: 42), control: CGPoint(x: 32, y: 45.5))
            c.stroke(p, with: .color(ink), style: StrokeStyle(lineWidth: 2.4, lineCap: .round))
        }
    }

    private static func drawAccessory(_ c: GraphicsContext, _ accessory: GhostAccessory, mood: GhostMood) {
        let ink = Theme.ink
        switch accessory {
        case .none:
            break
        case .glasses:
            let frame = StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round)
            for x in [16.5, 33.5] {
                let lens = Path(roundedRect: CGRect(x: x, y: 26.5, width: 14, height: 12), cornerRadius: 4.5)
                c.fill(lens, with: .color(.white.opacity(0.14)))
                c.stroke(lens, with: .color(ink), style: frame)
            }
            var bridge = Path()
            bridge.move(to: CGPoint(x: 30.5, y: 31)); bridge.addQuadCurve(to: CGPoint(x: 33.5, y: 31), control: CGPoint(x: 32, y: 29.2))
            bridge.move(to: CGPoint(x: 16.5, y: 30)); bridge.addLine(to: CGPoint(x: 7, y: 28.5))
            bridge.move(to: CGPoint(x: 47.5, y: 30)); bridge.addLine(to: CGPoint(x: 57, y: 28.5))
            c.stroke(bridge, with: .color(ink), style: frame)
        case .bow:
            var b = c
            b.translateBy(x: 47, y: 10)
            b.rotate(by: .degrees(18))
            let pink = Color(hex: "#FF8FB1")
            var left = Path()
            left.move(to: .zero); left.addLine(to: CGPoint(x: -8, y: -5)); left.addLine(to: CGPoint(x: -8, y: 5)); left.closeSubpath()
            var right = Path()
            right.move(to: .zero); right.addLine(to: CGPoint(x: 8, y: -5)); right.addLine(to: CGPoint(x: 8, y: 5)); right.closeSubpath()
            for wing in [left, right] {
                b.fill(wing, with: .color(pink))
                b.stroke(wing, with: .color(.white.opacity(0.5)), style: StrokeStyle(lineWidth: 1, lineJoin: .round))
            }
            b.fill(Path(ellipseIn: CGRect(x: -2.6, y: -2.6, width: 5.2, height: 5.2)), with: .color(Color(hex: "#FF6F9C")))
        case .crown:
            var crown = Path()
            crown.move(to: CGPoint(x: 22, y: 8.5))
            crown.addLine(to: CGPoint(x: 21, y: -1.5))
            crown.addLine(to: CGPoint(x: 26.5, y: 3.5))
            crown.addLine(to: CGPoint(x: 32, y: -4))
            crown.addLine(to: CGPoint(x: 37.5, y: 3.5))
            crown.addLine(to: CGPoint(x: 43, y: -1.5))
            crown.addLine(to: CGPoint(x: 42, y: 8.5))
            crown.closeSubpath()
            c.fill(crown, with: .color(gold))
            c.stroke(crown, with: .color(.white.opacity(0.6)), style: StrokeStyle(lineWidth: 1, lineJoin: .round))
            c.fill(Path(ellipseIn: CGRect(x: 30.2, y: 3, width: 3.6, height: 3.6)), with: .color(Color(hex: "#FF7BAC")))
        case .headphones:
            var band = Path()
            band.move(to: CGPoint(x: 5, y: 30))
            band.addCurve(to: CGPoint(x: 59, y: 30), control1: CGPoint(x: 4, y: -3), control2: CGPoint(x: 60, y: -3))
            c.stroke(band, with: .color(Color(hex: "#2A2A2A")), style: StrokeStyle(lineWidth: 3.2, lineCap: .round))
            for x in [1.5, 55.5] {
                let cup = Path(roundedRect: CGRect(x: x, y: 24, width: 7, height: 14), cornerRadius: 3.5)
                c.fill(cup, with: .color(Color(hex: "#2A2A2A")))
                c.stroke(cup, with: .color(.white.opacity(0.35)), lineWidth: 1)
            }
            if mood == .writing || mood == .happy {
                // little music note while busy or happy
                let note = Text("♪").font(.system(size: 10, weight: .black)).foregroundColor(.white.opacity(0.85))
                c.draw(note, at: CGPoint(x: -4, y: 18))
            }
        }
    }

    private static func star(_ center: CGPoint, _ r: Double) -> Path {
        var p = Path()
        let q = r * 0.3
        p.move(to: CGPoint(x: center.x, y: center.y - r))
        p.addLine(to: CGPoint(x: center.x + q, y: center.y - q))
        p.addLine(to: CGPoint(x: center.x + r, y: center.y))
        p.addLine(to: CGPoint(x: center.x + q, y: center.y + q))
        p.addLine(to: CGPoint(x: center.x, y: center.y + r))
        p.addLine(to: CGPoint(x: center.x - q, y: center.y + q))
        p.addLine(to: CGPoint(x: center.x - r, y: center.y))
        p.addLine(to: CGPoint(x: center.x - q, y: center.y - q))
        p.closeSubpath()
        return p
    }

    private static func drawExtras(_ c: GraphicsContext, mood: GhostMood, t: Double, color: Color) {
        switch mood {
        case .thinking:
            let dots: [(Double, Double, Double)] = [(50, 4, 2.4), (56, -3, 3), (63, -11, 3.8)]
            for (i, d) in dots.enumerated() {
                let op = 0.2 + 0.8 * wave(t, 1.2, -Double(i) * 0.17)
                c.fill(Path(ellipseIn: CGRect(x: d.0 - d.2, y: d.1 - d.2, width: d.2 * 2, height: d.2 * 2)), with: .color(.white.opacity(op)))
            }
        case .sleeping:
            for (phase, fontSize) in [(0.0, 12.0), (0.5, 9.0)] {
                let f = fract(t / 2.4 + phase)
                let op = f < 0.4 ? f / 0.4 : 1 - (f - 0.4) / 0.6
                let text = Text("z").font(.system(size: fontSize, weight: .black, design: .rounded)).foregroundColor(.white.opacity(op))
                c.draw(text, at: CGPoint(x: 54 + 8 * f, y: 4 - 14 * f))
            }
        case .waiting:
            let bob = -2 * wave(t, 1.4)
            let text = Text("?").font(.system(size: 20, weight: .black, design: .rounded)).foregroundColor(Theme.waiting)
            c.draw(text, at: CGPoint(x: 57, y: -1 + bob))
            // waving hand on the left side
            var hand = c
            hand.translateBy(x: 4, y: 40)
            hand.rotate(by: .degrees(-30 + 28 * sin(2 * .pi * t / 0.7)))
            let arm = Path(roundedRect: CGRect(x: -3, y: -13, width: 6, height: 13), cornerRadius: 3)
            hand.fill(arm, with: .color(color.opacity(0.9)))
            hand.stroke(arm, with: .color(.white.opacity(0.5)), lineWidth: 1)
        case .happy:
            for (center, r, phase) in [(CGPoint(x: 55, y: 6), 5.5, 0.0), (CGPoint(x: 6, y: 10), 4.2, 0.43)] {
                let k = wave(t, 1.4, phase)
                c.fill(star(center, r * (0.4 + 0.6 * k)), with: .color(sparkle.opacity(k)))
            }
        case .tool:
            // the wrench badge floats and turns a little
            var badge = c
            badge.translateBy(x: 50, y: 56 - 2 * wave(t, 1.1, 0.25))
            badge.rotate(by: .degrees(-12 * sin(2 * .pi * t / 1.1)))
            let disc = Path(ellipseIn: CGRect(x: -9.5, y: -9.5, width: 19, height: 19))
            badge.fill(disc, with: .color(Color(hex: "#1C1C1C")))
            badge.stroke(disc, with: .color(color), lineWidth: 1.6)
            var wrench = Path()
            wrench.move(to: CGPoint(x: -3.5, y: 3.5)); wrench.addLine(to: CGPoint(x: 1.4, y: -1.4))
            wrench.addEllipse(in: CGRect(x: 1, y: -5.6, width: 5, height: 5))
            badge.stroke(wrench, with: .color(.white), style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
        case .writing:
            var line = Path()
            line.move(to: CGPoint(x: 46, y: 64))
            line.addQuadCurve(to: CGPoint(x: 51, y: 64), control: CGPoint(x: 48.5, y: 61))
            line.addQuadCurve(to: CGPoint(x: 56, y: 64), control: CGPoint(x: 53.5, y: 67))
            c.stroke(line.trimmedPath(from: 0, to: fract(t / 1.1)), with: .color(.white.opacity(0.8)),
                     style: StrokeStyle(lineWidth: 1.8, lineCap: .round))
            let k = sin(2 * .pi * t / 0.45)
            var pen = c
            pen.translateBy(x: 60 + 1.5 + 1.5 * k, y: 50 - k)
            pen.rotate(by: .degrees(30 + 3.5 * k))
            pen.fill(Path(roundedRect: CGRect(x: -2.8, y: -13, width: 5.6, height: 16), cornerRadius: 1.4), with: .color(gold))
            pen.fill(Path(roundedRect: CGRect(x: -2.8, y: -15.5, width: 5.6, height: 3.4), cornerRadius: 1.4), with: .color(Color(hex: "#FF8FB1")))
            var tip = Path()
            tip.move(to: CGPoint(x: -2.8, y: 3)); tip.addLine(to: CGPoint(x: 0, y: 9)); tip.addLine(to: CGPoint(x: 2.8, y: 3)); tip.closeSubpath()
            pen.fill(tip, with: .color(Color(hex: "#F6E7C8")))
            var lead = Path()
            lead.move(to: CGPoint(x: -1.1, y: 6.6)); lead.addLine(to: CGPoint(x: 0, y: 9)); lead.addLine(to: CGPoint(x: 1.1, y: 6.6)); lead.closeSubpath()
            pen.fill(lead, with: .color(Theme.ink))
        default:
            break
        }
    }
}

#Preview("Stimmungen") {
    VStack(spacing: 30) {
        HStack(spacing: 28) {
            ForEach(GhostMood.allCases, id: \.self) { mood in
                VStack(spacing: 10) {
                    GhostView(color: Theme.accent, mood: mood, size: 64)
                    Text(mood.rawValue).font(.caption).foregroundStyle(Theme.secondary)
                }
            }
        }
        HStack(spacing: 28) {
            ForEach(GhostAccessory.allCases) { accessory in
                GhostView(color: Theme.agentPalette[2].isEmpty ? Theme.accent : Color(hex: Theme.agentPalette[2]),
                          mood: .idle, size: 64, face: .round, accessory: accessory)
            }
        }
    }
    .padding(40)
    .background(Theme.background)
}
