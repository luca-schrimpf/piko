import AppKit
import SwiftUI

// Piko's mascot: an orb with a face. The type names still say "Ghost" because
// they are stored in agents (face) and used all over the app; the figure is the orb.
//
// Character design after the AI Orb Face from Smooth UI by Eduardo Calvo.
// Copyright (c) 2024 Eduardo Calvo. Licensed under MIT: https://github.com/educlopez/smoothui/blob/main/LICENSE
// The body is drawn by `pikoOrb` in Orb.metal.

enum GhostMood: String, CaseIterable, Codable {
    case idle, listening, thinking, writing, tool, happy, waiting, sleeping, error
}

/// Eye style for open eyes. Closed, happy and dizzy eyes look the same for every face.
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

    /// Multipliers on the resting capsule (width, height).
    fileprivate var base: (w: Double, h: Double) {
        switch self {
        case .classic: (1, 1)
        case .round: (1.45, 0.62)   // 16 × 16: a round eye
        case .dots: (0.85, 0.36)    // a small dot
        }
    }
}

/// No longer drawn: accessories don't sit well on the orb. Kept because agents store it.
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

/// The animated orb face, `size` points square.
/// Mood changes blend over ~0.3 s: the eyes morph into the new expression and the body eases into the new motion.
struct GhostView: View {
    var color: Color
    var mood: GhostMood = .idle
    var size: CGFloat = 40
    var animated: Bool = true
    /// Offsets the animation clock so orbs side by side don't blink in sync.
    var seed: Double = 0
    var face: GhostFace = .classic
    /// Logo style: a pale, almost white orb.
    var mono: Bool = false
    /// Follow the mouse pointer with the eyes. Only for single, large orbs.
    var gaze: Bool = false
    /// Live microphone level 0…1. While listening the body breathes with it.
    var amplitude: Double = 0

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale

    @State private var fromMood: GhostMood?
    @State private var changedAt = Date.distantPast
    @State private var brain = OrbBrain()
    /// Whether the window can be seen and Piko is the app in front (AppKit's own signals).
    /// Starts hidden: an orb that never lands in a window (e.g. an unused ViewThatFits candidate) never draws frames.
    @State private var stage = WindowStage(visible: false)

    /// Behind other windows a calm orb rests (no frames at all); one that is working keeps moving at a low rate.
    private var isAnimating: Bool {
        animated && !reduceMotion && stage.visible && (stage.appActive || isLively)
    }
    private var isLively: Bool {
        switch mood {
        case .listening, .thinking, .writing, .tool, .error: true
        case .idle, .happy, .waiting, .sleeping: false
        }
    }
    static let blendDuration = 0.3

    /// Sphere diameter as a share of `size`, so the orb sits in the space the ghost used to.
    static let sphere: CGFloat = 0.88

    /// Where `pikoOrb` comes from. The app uses its own bundle; tools/AppIcon-render.swift points it at a metallib.
    nonisolated(unsafe) static var shaders = ShaderLibrary.default

    var body: some View {
        // In front: 30 fps while working, 20 at rest (breathing and blinking don't need more; every frame
        // costs a pass over the whole window). Behind other apps only working orbs move, at 15 fps.
        let fps: Double = stage.appActive ? (isLively ? 30 : 20) : 15
        TimelineView(.animation(minimumInterval: 1.0 / fps, paused: !isAnimating)) { timeline in
            let now = timeline.date
            let t = isAnimating ? now.timeIntervalSinceReferenceDate + seed : seed
            let since = isAnimating ? now.timeIntervalSince(changedAt) : 99
            let raw = min(1, since / Self.blendDuration)
            let blend = raw * raw * (3 - 2 * raw) // smoothstep
            let pose = OrbPose.make(mood: mood, from: blend < 1 ? fromMood : nil, blend: blend, t: t, since: since,
                                    amplitude: amplitude, animated: isAnimating, seed: seed)
            let eyes = brain.gaze(target: gazeTarget(pose: pose, t: t), animated: isAnimating, now: t)
            let unit = size * Self.sphere / 96 // one unit of the 100-unit face box

            ZStack {
                orbBody(t: t, energy: pose.energy)
                    .saturation(pose.saturation)
                    .shadow(color: .black.opacity(0.28), radius: size * 0.08, y: size * 0.05)
                Canvas { context, canvasSize in
                    OrbFaceRenderer.draw(in: context, size: canvasSize, unit: unit, pose: pose, face: face,
                                         gaze: eyes, t: t)
                }
                .frame(width: size * 1.2, height: size * 1.2)
            }
            .frame(width: size, height: size)
            .scaleEffect(x: pose.sx, y: pose.sy)
            .rotationEffect(.degrees(pose.rot))
            .offset(x: pose.dx * unit, y: pose.dy * unit)
        }
        .frame(width: size, height: size)
        .background { if gaze { ScreenAnchor(brain: brain) } }
        .background { if animated { WindowVisibility(stage: $stage) } }
        .opacity(mood == .sleeping ? 0.65 : 1)
        .animation(.easeInOut(duration: 0.4), value: mood == .sleeping)
        .onChange(of: mood) { old, _ in
            fromMood = old
            changedAt = .now
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func orbBody(t: Double, energy: Double) -> some View {
        let box = size * Self.sphere / OrbPalette.radius
        let (body, edge) = brain.palette(for: color, mono: mono)
        let phase = (t / 7).truncatingRemainder(dividingBy: 1) * 2 * .pi
        // ~1.5 device pixels of feather, in the shader's uv units (1 = sphere radius).
        let feather = Float(1.5 / max(1, size * Self.sphere / 2 * displayScale))
        let shader = Self.shaders.pikoOrb(
            .float2(box, box), .float(phase),
            .float3(body.x, body.y, body.z), .float3(edge.x, edge.y, edge.z),
            .float(0.6 + energy * 0.36), .float(0.4 + energy * 0.32),
            .float(feather), .float(size >= 48 ? 0.6 : 0))
        return Rectangle()
            .fill(.white)
            .frame(width: box, height: box)
            .colorEffect(shader)
            .frame(width: size, height: size)
    }

    /// Where the eyes want to look, in face units (±5.5 is full deflection).
    private func gazeTarget(pose: OrbPose, t: Double) -> CGPoint {
        guard isAnimating else { return .zero }
        let range = OrbFaceRenderer.gazeRange
        switch mood {
        case .thinking:
            // Saccades: away and up, the way people search.
            let targets: [CGPoint] = [CGPoint(x: -1, y: -1), CGPoint(x: 1, y: -1), CGPoint(x: -0.6, y: -0.4), CGPoint(x: 0.8, y: -0.9)]
            let slot = Int(floor((t + seed) / 1.05))
            let p = targets[((slot % targets.count) + targets.count) % targets.count]
            return CGPoint(x: p.x * range, y: p.y * range)
        case .writing: return CGPoint(x: 1.5, y: 2)
        case .tool: return CGPoint(x: 2.5, y: 2.5)
        case .happy, .sleeping, .error: return .zero
        case .idle, .listening, .waiting:
            if gaze, let pointer = brain.pointerOffset() {
                let dist = hypot(pointer.x, pointer.y)
                let reach = Double(min(1, dist / 220)) * range
                let angle = Double(atan2(pointer.y, pointer.x))
                return CGPoint(x: cos(angle) * reach, y: sin(angle) * reach)
            }
            if mood == .listening { return CGPoint(x: 0, y: 1.5) }
            // Idle without a pointer: an occasional glance around.
            let slot = floor(t / 3.7)
            let h = OrbPose.hash(slot)
            if h < 0.55 { return .zero }
            return CGPoint(x: (OrbPose.hash(slot + 0.3) - 0.5) * 2 * range * 0.6,
                           y: (OrbPose.hash(slot + 0.7) - 0.6) * range * 0.6)
        }
    }
}

extension GhostView {
    /// Piko's pale logo orb (the mascot at the top of the rail).
    static func logo(size: CGFloat, animated: Bool = true) -> GhostView {
        GhostView(color: .white, mood: .idle, size: size, animated: animated, face: .classic, mono: true)
    }

    /// The orb of an agent, with its color and face.
    init(agent: Agent, mood: GhostMood, size: CGFloat, animated: Bool = true, gaze: Bool = false) {
        self.init(color: agent.color, mood: mood, size: size, animated: animated,
                  seed: agent.animationSeed, face: agent.face, gaze: gaze)
    }
}

// MARK: - Expression and motion

struct EyeShape {
    /// Multiplier on the resting height. `0` is a shut eye.
    var h: Double
    /// Multiplier on the resting width.
    var w: Double = 1
    /// Degrees. Positive tilts the inner corner down.
    var rot: Double = 0
    /// Vertical offset in face units. Negative sits the eye higher.
    var dy: Double = 0
    /// For shut eyes: 1 bends the line up into a happy arc, -1 down into a sleepy one.
    var arc: Double = 0

    func mixed(with o: EyeShape, _ k: Double) -> EyeShape {
        func l(_ a: Double, _ b: Double) -> Double { a + (b - a) * k }
        return EyeShape(h: l(h, o.h), w: l(w, o.w), rot: l(rot, o.rot), dy: l(dy, o.dy), arc: l(arc, o.arc))
    }
}

/// Everything the renderer needs for one frame.
struct OrbPose {
    var left = EyeShape(h: 1)
    var right = EyeShape(h: 1)
    /// 1 = spiral eyes (error), cross-fades with the normal eyes.
    var dizzy = 0.0
    /// Lid closure from blinking, 1 = open.
    var lid = 1.0
    var dx = 0.0, dy = 0.0, rot = 0.0, sx = 1.0, sy = 1.0
    var saturation = 1.0
    /// How much the interior stirs, 0…1.
    var energy = 0.0

    static func hash(_ x: Double) -> Double {
        let v = sin(x * 12.9898 + 78.233) * 43758.5453
        return v - floor(v)
    }

    private static func wave(_ t: Double, _ period: Double, _ phase: Double = 0) -> Double {
        0.5 - 0.5 * cos(2 * .pi * (t / period + phase))
    }

    /// Mirrored: the same tilt on both eyes, pointing at each other.
    private static func symmetric(_ h: Double, _ w: Double = 1, _ rot: Double = 0, _ dy: Double = 0, arc: Double = 0) -> (EyeShape, EyeShape) {
        (EyeShape(h: h, w: w, rot: rot, dy: dy, arc: arc), EyeShape(h: h, w: w, rot: -rot, dy: dy, arc: arc))
    }

    private static func expression(_ mood: GhostMood) -> (EyeShape, EyeShape) {
        switch mood {
        case .idle, .error: symmetric(1)                                       // neutral
        case .listening: symmetric(1.2, 1.05, 0, -1)                           // alert
        case .thinking: (EyeShape(h: 1), EyeShape(h: 0.45, w: 1.1, rot: -14))  // doubtful
        case .writing, .tool: symmetric(0.55, 1.05)                            // focused
        case .happy: symmetric(0.12, 1.25, 0, 2, arc: 1)                       // content: ^ ^
        case .waiting: symmetric(0.62, 0.72, 0, -3)                            // surprised
        case .sleeping: symmetric(0.1, 1.3, 0, 3, arc: -1)                     // shut, drowsy
        }
    }

    private static func saturation(_ mood: GhostMood) -> Double {
        switch mood {
        case .sleeping: 0.6
        case .error: 0.3
        default: 1
        }
    }

    /// Keyframes, eased per segment.
    private static func keyframes(_ f: Double, _ times: [Double], _ values: [Double]) -> Double {
        guard f > 0, f < 1 else { return values.last ?? 0 }
        for i in 1..<times.count where f <= times[i] {
            let k = (f - times[i - 1]) / (times[i] - times[i - 1])
            let e = k * k * (3 - 2 * k)
            return values[i - 1] + (values[i] - values[i - 1]) * e
        }
        return values.last ?? 0
    }

    private struct Motion {
        var dx = 0.0, dy = 0.0, rot = 0.0, sx = 1.0, sy = 1.0, energy = 0.0
        func mixed(with o: Motion, _ k: Double) -> Motion {
            func l(_ a: Double, _ b: Double) -> Double { a + (b - a) * k }
            return Motion(dx: l(dx, o.dx), dy: l(dy, o.dy), rot: l(rot, o.rot), sx: l(sx, o.sx), sy: l(sy, o.sy), energy: l(energy, o.energy))
        }
    }

    private static func motion(_ mood: GhostMood, t: Double, since: Double, amplitude: Double) -> Motion {
        var m = Motion()
        switch mood {
        case .idle:
            m.dy = -1.5 * wave(t, 3.2)
        case .listening:
            // Breathes with the voice; without a live level, a calm simulated breath.
            let level = amplitude > 0.01 ? min(1, amplitude) : 0.25 * wave(t, 2.4)
            m.sx = 1 + level * 0.07; m.sy = m.sx
            m.dy = -level * 2
            m.energy = level
        case .thinking:
            m.dy = -1.5 * wave(t, 3.2)
            m.rot = -2 * sin(2 * .pi * t / 3.2)
            m.energy = 0.6
        case .writing:
            m.dy = -1 * wave(t, 0.9)
            m.energy = 0.4
        case .tool:
            m.dy = -1 * wave(t, 1.1)
            m.rot = -3
            m.energy = 0.4
        case .happy:
            // A hop on arrival, then again every few seconds. The squash-and-stretch is the payload.
            let f = since.truncatingRemainder(dividingBy: 3) / 0.85
            let times = [0, 0.12, 0.4, 0.62, 0.82, 1.0]
            m.sx = keyframes(f, times, [1, 1.08, 0.94, 1.04, 0.99, 1])
            m.sy = keyframes(f, times, [1, 0.9, 1.08, 0.95, 1.02, 1])
            m.dy = keyframes(f, times, [0, 3, -9, 0, -3, 0])
        case .waiting:
            // Rocks side to side, asking for attention.
            m.dy = -2 * wave(t, 2.8)
            m.rot = 6 * sin(2 * .pi * t / 1.4)
        case .sleeping:
            let k = wave(t, 3.6)
            m.sy = 1 - 0.03 * k; m.sx = 1 + 0.03 * k; m.dy = k
        case .error:
            // One dizzy wobble; the spiral eyes stay.
            let f = since / 1.05
            let times = [0, 1.0 / 6, 2.0 / 6, 3.0 / 6, 4.0 / 6, 5.0 / 6, 1]
            m.rot = keyframes(f, times, [0, -11, 9, -7, 5, -3, 0])
            m.dx = keyframes(f, times, [0, -5, 4, -3, 2, -1, 0])
        }
        return m
    }

    /// Snap shut, ease back open; now and then a double blink.
    private static func lid(t: Double, seed: Double) -> Double {
        let slot = floor(t / 4.4)
        let start = slot * 4.4 + 0.4 + 3.4 * hash(slot + seed * 0.37)
        let double = hash(slot + 0.5) < 0.25
        func one(_ tau: Double) -> Double {
            if tau < 0 || tau > 0.23 { return 1 }
            if tau < 0.07 { let k = tau / 0.07; return 1 - 0.92 * k * k }
            let k = (tau - 0.07) / 0.16
            return 0.08 + 0.92 * (1 - (1 - k) * (1 - k) * (1 - k))
        }
        let tau = t - start
        return double ? min(one(tau), one(tau - 0.2)) : one(tau)
    }

    static func make(mood: GhostMood, from: GhostMood?, blend: Double, t: Double, since: Double,
                     amplitude: Double, animated: Bool, seed: Double) -> OrbPose {
        var pose = OrbPose()
        var (l, r) = expression(mood)
        var m = animated ? motion(mood, t: t, since: since, amplitude: amplitude) : Motion()
        var sat = saturation(mood)
        var dizzy = mood == .error ? 1.0 : 0
        if let from {
            let (fl, fr) = expression(from)
            l = fl.mixed(with: l, blend)
            r = fr.mixed(with: r, blend)
            if animated { m = motion(from, t: t, since: 99, amplitude: amplitude).mixed(with: m, blend) }
            sat = saturation(from) + (sat - saturation(from)) * blend
            dizzy = (from == .error ? 1 - blend : 0) + (mood == .error ? blend : 0)
        }
        pose.left = l; pose.right = r
        pose.dizzy = dizzy
        let eyesShut = mood == .sleeping || mood == .happy || mood == .error
        pose.lid = animated && !eyesShut ? lid(t: t, seed: seed) : 1
        pose.dx = m.dx; pose.dy = m.dy; pose.rot = m.rot; pose.sx = m.sx; pose.sy = m.sy
        pose.saturation = sat
        pose.energy = m.energy
        return pose
    }
}

// MARK: - Face

enum OrbFaceRenderer {
    static let gazeRange = 5.5
    private static let eyeOffset = 16.0
    private static let eyeY = 44.0
    private static let eyeWidth = 11.0
    private static let eyeHeight = 26.0
    private static let eyeRadius = 5.5

    /// A ~1.25-turn swirl; spun in place it reads as dizzy.
    private static let spiral: Path = {
        var p = Path()
        p.move(to: .zero)
        p.addCurve(to: CGPoint(x: 6, y: -0.6), control1: CGPoint(x: -0.6, y: -4), control2: CGPoint(x: 5, y: -5))
        p.addCurve(to: CGPoint(x: -4, y: 6), control1: CGPoint(x: 7, y: 4.5), control2: CGPoint(x: 1, y: 8))
        p.addCurve(to: CGPoint(x: -6, y: -6), control1: CGPoint(x: -9, y: 4.5), control2: CGPoint(x: -9.5, y: -2))
        return p
    }()

    /// Draws in a 100-unit face box centred in `size`, `unit` points per unit.
    static func draw(in context: GraphicsContext, size: CGSize, unit: CGFloat, pose: OrbPose, face: GhostFace,
                     gaze: CGPoint, t: Double) {
        var c = context
        c.translateBy(x: size.width / 2 - 50 * unit, y: size.height / 2 - 50 * unit)
        c.scaleBy(x: unit, y: unit)
        let ink = Color(hex: "#151516")

        if pose.dizzy < 0.99 {
            var eyes = c
            eyes.opacity = 1 - pose.dizzy
            for side in [-1.0, 1.0] {
                let shape = side < 0 ? pose.left : pose.right
                let closed = shape.h <= 0.2
                let base = face.base
                let w = eyeWidth * shape.w * (closed ? max(base.w, 1) : base.w)
                let h = max(0.5, eyeHeight * shape.h * (closed ? 1 : base.h) * pose.lid)
                let cx = 50 + side * eyeOffset + gaze.x
                let cy = eyeY + eyeHeight / 2 + shape.dy + gaze.y
                let rx = min(eyeRadius * shape.w * (closed ? 1 : base.w), h / 2)
                var e = eyes
                e.translateBy(x: cx, y: cy)
                e.rotate(by: .degrees(shape.rot))
                if closed && abs(shape.arc) > 0.05 {
                    // Shut eye as a curved stroke: up for content, down for asleep.
                    var line = Path()
                    line.move(to: CGPoint(x: -w / 2, y: 0))
                    line.addQuadCurve(to: CGPoint(x: w / 2, y: 0), control: CGPoint(x: 0, y: -shape.arc * w * 0.7))
                    e.stroke(line, with: .color(ink), style: StrokeStyle(lineWidth: 3.2, lineCap: .round))
                } else {
                    e.fill(Path(roundedRect: CGRect(x: -w / 2, y: -h / 2, width: w, height: h), cornerRadius: rx), with: .color(ink))
                }
            }
        }

        if pose.dizzy > 0.01 {
            var spin = c
            spin.opacity = pose.dizzy
            for side in [-1.0, 1.0] {
                var s = spin
                s.translateBy(x: 50 + side * eyeOffset, y: eyeY + eyeHeight / 2)
                s.rotate(by: .degrees(360 * side * (t / 2.4).truncatingRemainder(dividingBy: 1)))
                s.scaleBy(x: 1.5, y: 1.5)
                s.stroke(spiral, with: .color(ink), style: StrokeStyle(lineWidth: 3, lineCap: .round))
            }
        }
    }
}

// MARK: - Body palette

enum OrbPalette {
    /// Sphere radius as a share of the shader box; matches `RAD` in Orb.metal.
    static let radius: CGFloat = 0.86

    /// Agent colour → two OkLab stops: the colour itself and a pale edge of the same hue.
    /// A palette needs range: saturated against near-white is what makes the flow visible.
    static func stops(for color: Color, mono: Bool) -> (SIMD3<Float>, SIMD3<Float>) {
        if mono { return (SIMD3(0.8, 0, -0.005), SIMD3(0.99, 0, 0)) }
        var lab = oklab(color)
        let chroma = max(0.0001, hypot(lab.y, lab.z))
        let hue = SIMD2<Float>(lab.y, lab.z) / chroma
        // Pastel agent colours wash out against the pale edge and the rim light:
        // deepen and saturate the body stop, keeping its hue. Greys stay grey.
        if chroma > 0.03 {
            let c = max(chroma, 0.17)
            lab = SIMD3(min(lab.x, 0.7), hue.x * c, hue.y * c)
        }
        let edgeChroma = min(chroma, 0.02)
        let edge = SIMD3<Float>(0.97, hue.x * edgeChroma, hue.y * edgeChroma)
        return (lab, edge)
    }

    static func oklab(_ color: Color) -> SIMD3<Float> {
        let ns = NSColor(color).usingColorSpace(.sRGB) ?? .white
        func lin(_ u: CGFloat) -> Double {
            let u = Double(u)
            return u <= 0.04045 ? u / 12.92 : pow((u + 0.055) / 1.055, 2.4)
        }
        let r = lin(ns.redComponent), g = lin(ns.greenComponent), b = lin(ns.blueComponent)
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        return SIMD3(Float(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s),
                     Float(1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
                     Float(0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s))
    }
}

// MARK: - Per-view state that must not re-render the view

/// Smoothed gaze, the cached palette and where the view sits on screen.
/// Mutated while drawing a frame, so it is a plain class, never observed.
final class OrbBrain {
    private var gazePoint = CGPoint.zero
    private var lastT: Double?
    private var cachedColor: Color?
    private var cachedMono = false
    private var cachedStops: (SIMD3<Float>, SIMD3<Float>) = (.zero, .zero)
    weak var anchorView: NSView?

    func palette(for color: Color, mono: Bool) -> (SIMD3<Float>, SIMD3<Float>) {
        if cachedColor != color || cachedMono != mono {
            cachedStops = OrbPalette.stops(for: color, mono: mono)
            cachedColor = color
            cachedMono = mono
        }
        return cachedStops
    }

    /// Eases toward `target` like a damped spring (damping 26, stiffness 220 ≈ 12/s).
    func gaze(target: CGPoint, animated: Bool, now: Double) -> CGPoint {
        guard animated else { gazePoint = target; lastT = nil; return target }
        let dt = lastT.map { min(0.1, max(0, now - $0)) } ?? 0
        lastT = now
        let k = 1 - exp(-dt * 12)
        gazePoint.x += (target.x - gazePoint.x) * k
        gazePoint.y += (target.y - gazePoint.y) * k
        return gazePoint
    }

    /// Pointer position relative to the orb's centre, in points, y down. Nil when off-window.
    func pointerOffset() -> CGPoint? {
        guard let view = anchorView, let window = view.window, window.isVisible else { return nil }
        let frame = window.convertToScreen(view.convert(view.bounds, to: nil))
        let mouse = NSEvent.mouseLocation
        return CGPoint(x: mouse.x - frame.midX, y: frame.midY - mouse.y)
    }
}

/// An empty view that tells the brain where on screen the orb is.
private struct ScreenAnchor: NSViewRepresentable {
    let brain: OrbBrain
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        brain.anchorView = view
        return view
    }
    func updateNSView(_ view: NSView, context: Context) {
        brain.anchorView = view
    }
}

struct WindowStage: Equatable {
    var visible = true
    /// Piko is the app in front, or this window has the keyboard (the menu bar panel can without activating).
    var appActive = true
}

/// Reports whether the hosting window can be seen (occlusion: hidden, minimised, another Space, fully covered)
/// and whether Piko is the active app. SwiftUI keeps timelines running in hidden windows, and
/// `controlActiveState` doesn't reliably turn inactive, so the orb asks AppKit itself.
private struct WindowVisibility: NSViewRepresentable {
    @Binding var stage: WindowStage

    func makeNSView(context: Context) -> Probe {
        let probe = Probe()
        probe.onChange = { stage = $0 }
        return probe
    }
    func updateNSView(_ probe: Probe, context: Context) {
        probe.onChange = { stage = $0 }
    }

    final class Probe: NSView {
        var onChange: ((WindowStage) -> Void)?
        private var observers: [NSObjectProtocol] = []
        private var last: WindowStage?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            last = nil
            guard let window else { return }
            let center = NotificationCenter.default
            let names: [(Notification.Name, AnyObject?)] = [
                (NSWindow.didChangeOcclusionStateNotification, window),
                (NSApplication.didBecomeActiveNotification, NSApp),
                (NSApplication.didResignActiveNotification, NSApp),
                (NSWindow.didBecomeKeyNotification, window),
                (NSWindow.didResignKeyNotification, window),
            ]
            observers = names.map { name, object in
                center.addObserver(forName: name, object: object, queue: .main) { [weak self] _ in self?.report() }
            }
            report()
        }

        private func report() {
            guard let window else { return }
            let now = WindowStage(visible: window.occlusionState.contains(.visible), appActive: NSApp.isActive || window.isKeyWindow)
            guard now != last else { return }
            last = now
            DispatchQueue.main.async { [weak self] in self?.onChange?(now) }
        }

        deinit { observers.forEach(NotificationCenter.default.removeObserver) }
    }
}

// MARK: - Menu bar glyph

enum OrbGlyph {
    /// A template image for the menu bar: a disc with two eyes cut out. Busy eyes narrow.
    static func menuBar(busy: Bool) -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { rect in
            let disc = NSBezierPath(ovalIn: rect.insetBy(dx: 1.5, dy: 1.5))
            NSColor.black.setFill()
            disc.fill()
            NSGraphicsContext.current?.compositingOperation = .clear
            let h: CGFloat = busy ? 2.6 : 5.2
            for x in [5.9, 10.3] as [CGFloat] {
                let eye = NSRect(x: x, y: 8.6 - h / 2 + (busy ? 0.4 : 0), width: 1.9, height: h)
                NSBezierPath(roundedRect: eye, xRadius: 0.95, yRadius: 0.95).fill()
            }
            return true
        }
        image.isTemplate = true
        return image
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
            ForEach(GhostFace.allCases) { face in
                GhostView(color: Color(hex: Theme.agentPalette[2]), mood: .idle, size: 64, face: face)
            }
            GhostView.logo(size: 64)
            GhostView(color: Theme.accent, mood: .idle, size: 22)
        }
    }
    .padding(40)
    .background(Theme.background)
}

