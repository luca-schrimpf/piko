import AppKit
import Carbon.HIToolbox
import ScreenCaptureKit

/// Snipping tool: press the shortcut, the screens freeze, drag a rectangle, and that area lands in the clipboard
/// as an image. esc or a plain click cancels. Needs the "Screen Recording" permission.
@MainActor
final class ScreenSnip {
    private var windows: [SnipWindow] = []
    private var starting = false
    private let confirmation = SnipConfirmation()

    var isActive: Bool { starting || !windows.isEmpty }

    func toggle() {
        isActive ? cancel() : start()
    }

    func start() {
        guard !isActive else { return }
        guard CGPreflightScreenCaptureAccess() else {
            // First time: macOS asks; later it only points to System Settings.
            if !CGRequestScreenCaptureAccess() { Self.openScreenRecordingSettings() }
            return
        }
        confirmation.dismiss(animated: false)
        starting = true
        Task {
            let shots = await Self.captureScreens()
            starting = false
            guard !shots.isEmpty else { NSSound.beep(); return }
            show(shots)
        }
    }

    private func show(_ shots: [(NSScreen, CGImage)]) {
        // No NSApp.activate: that would pull Piko's Space forward and throw you out of a full-screen app.
        // The panel is non-activating, so it still gets esc while the other app stays in front.
        windows = shots.map { screen, image in
            let window = SnipWindow(screen: screen, image: image)
            window.view.onFinish = { [weak self] cropped, rect in self?.finish(cropped, rect: rect, screen: screen) }
            window.orderFrontRegardless()
            return window
        }
        // Start on the screen with the mouse, so esc works right away.
        let mouse = NSEvent.mouseLocation
        (windows.first { $0.frame.contains(mouse) } ?? windows.first)?.makeKey()
    }

    private func finish(_ image: NSImage?, rect: NSRect, screen: NSScreen) {
        guard let image else { close(); return }
        Self.copy(image)
        confirmation.show(image, from: rect, on: screen)
        close(fade: true)
    }

    func cancel() { close() }

    private func close(fade: Bool = false) {
        let closing = windows
        windows = []
        if fade {
            // The dim lifts quickly while the card takes off.
            NSAnimationContext.runAnimationGroup({ context in
                context.duration = 0.15
                closing.forEach { $0.animator().alphaValue = 0 }
            }, completionHandler: {
                closing.forEach { $0.orderOut(nil) }
            })
        } else {
            closing.forEach { $0.orderOut(nil) }
        }
    }

    // MARK: Capture

    /// A frozen picture of every screen, taken before the overlay appears.
    private static func captureScreens() async -> [(NSScreen, CGImage)] {
        guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) else { return [] }
        var shots: [(NSScreen, CGImage)] = []
        for screen in NSScreen.screens {
            guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber,
                  let display = content.displays.first(where: { $0.displayID == number.uint32Value }) else { continue }
            let config = SCStreamConfiguration()
            config.width = Int(screen.frame.width * screen.backingScaleFactor)
            config.height = Int(screen.frame.height * screen.backingScaleFactor)
            config.showsCursor = false
            config.captureResolution = .best
            let filter = SCContentFilter(display: display, excludingWindows: [])
            if let image = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) {
                shots.append((screen, image))
            }
        }
        return shots
    }

    private static func copy(_ image: NSImage) {
        let item = NSPasteboardItem()
        if let tiff = image.tiffRepresentation {
            item.setData(tiff, forType: .tiff)
            if let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                item.setData(png, forType: .png)
            }
        }
        let board = NSPasteboard.general
        board.clearContents()
        board.writeObjects([item])
        NSSound(named: "Tink")?.play()
    }

    static func openScreenRecordingSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
            NSWorkspace.shared.open(url)
        }
    }
}

// MARK: - Overlay

private final class SnipWindow: NSPanel {
    let view: SnipView

    init(screen: NSScreen, image: CGImage) {
        view = SnipView(image: image)
        super.init(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        setFrame(screen.frame, display: false)
        level = .screenSaver
        isOpaque = true
        hasShadow = false
        backgroundColor = .black
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        isReleasedWhenClosed = false
        hidesOnDeactivate = false
        becomesKeyOnlyIfNeeded = false
        contentView = view
        acceptsMouseMovedEvents = true
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

private final class SnipView: NSView {
    private let image: CGImage
    private var start: NSPoint?
    private var current: NSPoint?
    var onFinish: ((NSImage?, NSRect) -> Void)?

    init(image: CGImage) {
        self.image = image
        super.init(frame: .zero)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        window?.makeFirstResponder(self)
    }

    // Cursor rects only work in the active app; Piko stays in the background, so set the crosshair by hand.
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseMoved, .mouseEnteredAndExited, .cursorUpdate],
                                       owner: self))
    }

    override func cursorUpdate(with event: NSEvent) { NSCursor.crosshair.set() }
    override func mouseEntered(with event: NSEvent) { NSCursor.crosshair.set() }
    override func mouseMoved(with event: NSEvent) { NSCursor.crosshair.set() }

    private var selection: NSRect? {
        guard let start, let current else { return nil }
        return NSRect(x: min(start.x, current.x), y: min(start.y, current.y),
                      width: abs(current.x - start.x), height: abs(current.y - start.y)).intersection(bounds)
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.draw(image, in: bounds)
        let shade = NSBezierPath(rect: bounds)
        if let selection, selection.width > 0, selection.height > 0 {
            shade.append(NSBezierPath(rect: selection).reversed)
        }
        NSColor.black.withAlphaComponent(0.4).setFill()
        shade.fill()

        guard let selection, selection.width > 0, selection.height > 0 else {
            hint("Bereich aufziehen · esc bricht ab", at: NSPoint(x: bounds.midX, y: bounds.maxY - 80), centered: true)
            return
        }
        let border = NSBezierPath(rect: selection.insetBy(dx: 0.5, dy: 0.5))
        border.lineWidth = 1
        NSColor.white.setStroke()
        border.stroke()
        let scale = CGFloat(image.width) / max(bounds.width, 1)
        let size = "\(Int((selection.width * scale).rounded())) × \(Int((selection.height * scale).rounded()))"
        let labelY = selection.minY - 26 >= 4 ? selection.minY - 26 : selection.minY + 6
        hint(size, at: NSPoint(x: selection.minX, y: labelY), centered: false)
    }

    private func hint(_ text: String, at point: NSPoint, centered: Bool) {
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium),
            .foregroundColor: NSColor.white,
        ]
        let string = NSAttributedString(string: text, attributes: attributes)
        let size = string.size()
        var box = NSRect(x: point.x, y: point.y, width: size.width + 16, height: size.height + 8)
        if centered { box.origin.x -= box.width / 2 }
        box.origin.x = min(max(box.minX, 4), bounds.maxX - box.width - 4)
        NSColor.black.withAlphaComponent(0.7).setFill()
        NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
        string.draw(at: NSPoint(x: box.minX + 8, y: box.minY + 4))
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        start = point
        current = point
        NSCursor.crosshair.set()
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        NSCursor.crosshair.set()
        current = convert(event.locationInWindow, from: nil)
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        current = convert(event.locationInWindow, from: nil)
        guard let selection, selection.width >= 4, selection.height >= 4 else {
            onFinish?(nil, .zero) // a plain click cancels
            return
        }
        onFinish?(crop(selection), selection)
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { onFinish?(nil, .zero) } else { super.keyDown(with: event) } // esc
    }

    override func cancelOperation(_ sender: Any?) { onFinish?(nil, .zero) }

    override func rightMouseDown(with event: NSEvent) { onFinish?(nil, .zero) }

    /// View coordinates (origin bottom left, points) → image pixels (origin top left).
    private func crop(_ rect: NSRect) -> NSImage? {
        let sx = CGFloat(image.width) / bounds.width
        let sy = CGFloat(image.height) / bounds.height
        let pixels = CGRect(x: rect.minX * sx, y: (bounds.height - rect.maxY) * sy,
                            width: rect.width * sx, height: rect.height * sy).integral
        guard let cropped = image.cropping(to: pixels) else { return nil }
        return NSImage(cgImage: cropped, size: rect.size)
    }
}

// MARK: - Choice in Settings

/// Shortcut for the snipping tool (press once).
enum SnipShortcut: String, CaseIterable, Identifiable {
    case shiftOptionS, optionS, controlOptionS, off

    static let storageKey = "snipShortcut"
    static let standard = SnipShortcut.shiftOptionS
    var id: String { rawValue }

    var label: String {
        switch self {
        case .shiftOptionS: "⇧⌥ S"
        case .optionS: "⌥ S"
        case .controlOptionS: "⌃⌥ S"
        case .off: String(localized: "Aus")
        }
    }

    var combo: GlobalHotKeys.Combo? {
        let s = UInt32(kVK_ANSI_S)
        switch self {
        case .shiftOptionS: return .init(keyCode: s, modifiers: UInt32(shiftKey | optionKey))
        case .optionS: return .init(keyCode: s, modifiers: UInt32(optionKey))
        case .controlOptionS: return .init(keyCode: s, modifiers: UInt32(controlKey | optionKey))
        case .off: return nil
        }
    }

    static var current: SnipShortcut {
        SnipShortcut(rawValue: UserDefaults.standard.string(forKey: storageKey) ?? "") ?? standard
    }
}
