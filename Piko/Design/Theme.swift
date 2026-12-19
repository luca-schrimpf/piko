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

/// Piko's palette. Direction (unslop pass, Dec 2026): calm, attentive, a little playful; a desk in the
/// evening. One graphite ramp for every surface, three text roles, one warm "lamp light" accent used
/// rarely. The agents' own colors live only in their ghosts.
enum Theme {
    // Graphite ramp, darkest to lightest.
    /// Window ground and the rail.
    static let background = Color(hex: "#0E0E0F")
    /// Panels (agent list, chat, content areas).
    static let panel = Color(hex: "#151516")
    /// Cards inside a panel.
    static let card = Color(hex: "#1B1B1D")
    /// Inputs, active rows, secondary buttons.
    static let raised = Color(hex: "#232325")
    /// Hover on a raised element.
    static let raisedHover = Color(hex: "#2A2A2D")
    /// Hairline: primary text at 8 %.
    static let hairline = Color(hex: "#EDEDED").opacity(0.08)

    // Three text roles.
    static let text = Color(hex: "#EDEDED")
    static let secondary = Color(hex: "#A1A1A6")
    static let muted = Color(hex: "#85858B")
    /// Kept as aliases so older call sites read the same role.
    static let textStrong = text
    static let faint = muted
    /// Dark text on light fills (off-white buttons, the accent).
    static let ink = Color(hex: "#151516")
    /// Off-white fill of primary buttons.
    static let primaryFill = Color(hex: "#EDEDED")

    /// Lamp light. Selection, the primary action, the one figure that matters. Text on it is `ink`.
    static let accent = Color(hex: "#E8A549")
    static let accentSoft = accent

    // Semantic colors, toned to sit inside the ramp.
    static let ready = Color(hex: "#4CC38A")
    /// An agent waits for the person.
    static let waiting = Color(hex: "#E0795B")
    /// Working, not finished. Neutral: the ghost's own animation says "thinking".
    static let thinking = Color(hex: "#A1A1A6")
    static let error = Color(hex: "#E5484D")
    static let claude = Color(hex: "#D97757")

    /// Colors offered for new agents. They only tint the agent's ghost.
    static let agentPalette = ["#5AA9FF", "#9B7BFF", "#FF6FB5", "#4FD1A5", "#FFB547", "#FF7A6B", "#7CE38B", "#B48CFF"]

    // Radii: controls 8–10, cards 12–16, panels 16.
    static let radiusControl: CGFloat = 8
    static let radiusCard: CGFloat = 12
    static let radiusPanel: CGFloat = 16

    /// One easing curve for everything.
    static let ease = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.18)
    static let easeEnter = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.36)
}

extension Font {
    /// Titles and agent names: SF Rounded, at most 600. Hierarchy comes from size and color, not weight.
    static func display(_ size: CGFloat, _ weight: Font.Weight = .medium) -> Font {
        let capped: Font.Weight = switch weight {
        case .black, .heavy, .bold: size >= 18 ? .medium : .semibold
        default: weight
        }
        return .system(size: size, weight: capped, design: .rounded)
    }

    /// Figures and meta: tabular digits, so columns of numbers line up.
    static func figure(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight).monospacedDigit()
    }
}

// MARK: - Surfaces

/// A panel (agent list, chat, content area): one solid step above the ground with a hairline.
/// Depth on dark comes from surface steps, not from shadows or glass.
struct Panel: ViewModifier {
    var radius: CGFloat = Theme.radiusPanel

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background(Theme.panel, in: shape)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// A raised control (search field, icon button, chip): the raised step with a hairline.
struct Raised<S: InsettableShape>: ViewModifier {
    let shape: S
    var fill: Color = Theme.raised

    func body(content: Content) -> some View {
        content
            .background(fill, in: shape)
            .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

extension View {
    func panel(radius: CGFloat = Theme.radiusPanel) -> some View {
        modifier(Panel(radius: radius))
    }

    func raised<S: InsettableShape>(in shape: S, fill: Color = Theme.raised) -> some View {
        modifier(Raised(shape: shape, fill: fill))
    }

    /// A card inside a panel.
    func card(radius: CGFloat = Theme.radiusCard) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background(Theme.card, in: shape)
            .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
    }
}

/// Press feedback on pointer-down: a tiny scale, one curve.
struct PressableStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(Theme.ease, value: configuration.isPressed)
    }
}

/// Plain graphite ground. No washes or orbs behind the content.
struct AmbientBackground: View {
    var body: some View {
        Theme.background
            .ignoresSafeArea()
            .allowsHitTesting(false)
    }
}

/// Quiet tag next to agent names.
struct RoleTag: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(Theme.muted)
            .lineLimit(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
    }
}

/// Primary action on dark: an off-white fill with dark text. Height 28–32, control radius.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 28)
            .background(
                RoundedRectangle(cornerRadius: Theme.radiusControl, style: .continuous)
                    .fill(Theme.primaryFill.opacity(configuration.isPressed ? 0.85 : 1))
            )
            .opacity(isEnabled ? 1 : 0.4)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(Theme.ease, value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var primary: PrimaryButtonStyle { PrimaryButtonStyle() }
}

/// Quiet segmented control: a card track, the selected segment one surface step up with primary text.
/// Sized by its labels, so long labels never spill out of their frame. Replaces `.pickerStyle(.segmented)`,
/// whose accent-filled selection is too loud for Piko.
struct SegmentedPicker<Value: Hashable>: View {
    @Binding var selection: Value
    let options: [(value: Value, label: String)]
    var icons: [Value: String] = [:]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                let on = option.value == selection
                Button {
                    selection = option.value
                } label: {
                    Group {
                        if let icon = icons[option.value] {
                            Image(systemName: icon).help(option.label)
                        } else {
                            Text(option.label).lineLimit(1).fixedSize()
                        }
                    }
                    .font(.system(size: 13, weight: on ? .medium : .regular))
                    .foregroundStyle(on ? Theme.text : Theme.secondary)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? Theme.raisedHover : .clear))
                    .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(option.label)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
        .fixedSize()
        .animation(Theme.ease, value: selection)
    }
}
