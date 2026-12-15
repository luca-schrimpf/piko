import AppKit
import SwiftUI

/// Close / minimize / full screen, drawn inside the rail like in the mockup.
/// The system's own title-bar buttons are hidden; these call the same window actions
/// and show the familiar glyphs on hover, grey when the window is in the background.
struct WindowControls: View {
    @State private var window: NSWindow?
    @State private var isKey = true
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 8) {
            light(color: Color(hex: "#FF5F57"), glyph: "xmark", label: String(localized: "Schließen")) { window?.performClose(nil) }
            light(color: Color(hex: "#FEBC2E"), glyph: "minus", label: String(localized: "Im Dock ablegen")) { window?.miniaturize(nil) }
            light(color: Color(hex: "#28C840"), glyph: "arrow.up.left.and.arrow.down.right", label: String(localized: "Vollbild")) { window?.toggleFullScreen(nil) }
        }
        .onHover { hovering = $0 }
        .background(WindowReader { found in
            window = found
            isKey = found.isKeyWindow
            Self.hideSystemButtons(of: found)
        })
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification)) { note in
            if note.object as? NSWindow === window { isKey = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { note in
            if note.object as? NSWindow === window { isKey = false }
        }
        // macOS brings the buttons back after full screen transitions and resizes, so hide them again.
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didExitFullScreenNotification)) { note in
            if let w = note.object as? NSWindow, w === window { Self.hideSystemButtons(of: w) }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResizeNotification)) { note in
            if let w = note.object as? NSWindow, w === window { Self.hideSystemButtons(of: w) }
        }
    }

    private func light(color: Color, glyph: String, label: String, action: @escaping () -> Void) -> some View {
        let active = isKey || hovering
        return Button(action: action) {
            Circle()
                .fill(active ? color : Color.white.opacity(0.16))
                .overlay(Circle().strokeBorder(Color.black.opacity(active ? 0.15 : 0), lineWidth: 0.5))
                .overlay {
                    Image(systemName: glyph)
                        .font(.system(size: 6.5, weight: .black))
                        .foregroundStyle(Color.black.opacity(0.6))
                        .opacity(hovering ? 1 : 0)
                }
                .frame(width: 12, height: 12)
                .contentShape(Circle().inset(by: -3))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .help(label)
    }

    static func hideSystemButtons(of window: NSWindow) {
        for type in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
            window.standardWindowButton(type)?.isHidden = true
        }
    }
}

/// Hands the hosting NSWindow to SwiftUI once the view is in a window.
private struct WindowReader: NSViewRepresentable {
    let onWindow: (NSWindow) -> Void

    func makeNSView(context: Context) -> NSView {
        let view = ReaderView()
        view.onWindow = onWindow
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {}

    private final class ReaderView: NSView {
        var onWindow: ((NSWindow) -> Void)?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window else { return }
            DispatchQueue.main.async { [weak self] in self?.onWindow?(window) }
        }
    }
}
