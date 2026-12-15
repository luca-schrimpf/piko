import SwiftUI

extension Color {
    init(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.hasPrefix("#") { s.removeFirst() }
        var value: UInt64 = 0
        Scanner(string: s).scanHexInt64(&value)
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255,
            opacity: 1
        )
    }
}

enum Theme {
    static let background = Color(hex: "#050505")
    static let textStrong = Color(hex: "#F5F5F5")
    static let text = Color(hex: "#EDEDED")
    static let secondary = Color(hex: "#B5B5B5")
    static let muted = Color(hex: "#9A9A9A")
    static let faint = Color(hex: "#8C8C8C")
    static let ink = Color(red: 0.09, green: 0.08, blue: 0.16)

    static let accent = Color(hex: "#5AA9FF")
    static let accentSoft = Color(hex: "#9CC8FF")
    static let ready = Color(hex: "#7CE38B")
    static let waiting = Color(hex: "#FFB547")
    static let thinking = Color(hex: "#6FB8FF")
    static let error = Color(hex: "#FF7A7A")
    static let claude = Color(hex: "#D97757")

    /// Colors offered for new agents.
    static let agentPalette = ["#5AA9FF", "#9B7BFF", "#FF6FB5", "#4FD1A5", "#FFB547", "#FF7A6B", "#7CE38B", "#B48CFF"]
}

extension Font {
    /// Rounded display face for names and headings (the native counterpart of the prototype's Nunito).
    static func display(_ size: CGFloat, _ weight: Font.Weight = .heavy) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }
}

// MARK: - Glass surfaces

/// Large glass panel (rail, agent list, chat), as in the mockup: barely-there white tint over the
/// black ground, so the blurred color orbs shine through; light rim on top and a depth shadow.
struct FrostedPanel: ViewModifier {
    var radius: CGFloat = 22
    /// White tint of the glass. Mockup: 0.035 for side panels, 0.025 for the chat.
    var tint: Double = 0.035
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background {
                if reduceTransparency {
                    shape.fill(Color(hex: "#141414"))
                } else {
                    shape.fill(Color.white.opacity(tint))
                }
            }
            .clipShape(shape)
            .overlay {
                shape.strokeBorder(
                    LinearGradient(colors: [.white.opacity(0.13), .white.opacity(0.06)], startPoint: .top, endPoint: .bottom),
                    lineWidth: 1
                )
            }
            .shadow(color: .black.opacity(0.45), radius: 24, y: 18)
    }
}

extension View {
    func frostedPanel(radius: CGFloat = 22, tint: Double = 0.035) -> some View {
        modifier(FrostedPanel(radius: radius, tint: tint))
    }
}

/// Press feedback on pointer-down, critically damped.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(duration: 0.2, bounce: 0), value: configuration.isPressed)
    }
}

/// Black ground with faint blurred color orbs, so the glass panels have something to refract.
struct AmbientBackground: View {
    var body: some View {
        GeometryReader { geo in
            ZStack {
                Theme.background
                orb("#5AA9FF", w: 560, h: 520, opacity: 0.13)
                    .position(x: 420, y: 100)
                orb("#9B7BFF", w: 600, h: 560, opacity: 0.11)
                    .position(x: geo.size.width - 180, y: 340)
                orb("#FF6FB5", w: 560, h: 440, opacity: 0.06)
                    .position(x: geo.size.width * 0.55, y: geo.size.height + 40)
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }

    private func orb(_ hex: String, w: CGFloat, h: CGFloat, opacity: Double) -> some View {
        Ellipse()
            .fill(Color(hex: hex))
            .frame(width: w, height: h)
            .blur(radius: 120)
            .opacity(opacity)
    }
}

/// Small grey tag next to agent names.
struct RoleTag: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 10.5, weight: .medium))
            .foregroundStyle(Theme.secondary)
            .lineLimit(1)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}
