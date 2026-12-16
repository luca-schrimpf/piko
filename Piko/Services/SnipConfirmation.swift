import AppKit
import QuartzCore
import SwiftUI

/// "Got it" after a snip: the selected area lifts off (short flash, rounded corners, shadow), springs into a small card
/// at the bottom of the screen with a glass pill "In der Zwischenablage · Sichern", stays a moment and fades away.
/// While it stays you can click the card or "Sichern" to also save it as a PNG; hovering keeps it open.
/// Never takes focus, and outside the card your clicks go through.
@MainActor
final class SnipConfirmation {
    private var panel: NSPanel?
    private var root: SnipRootView?
    private var card: CALayer?
    private var pill: SnipPill?
    private var image: CGImage?
    private var savedURL: URL?
    private var hideWork: DispatchWorkItem?
    private var interactive = false

    private static let maxCard = CGSize(width: 260, height: 170)
    static let easeOut = CAMediaTimingFunction(controlPoints: 0.23, 1, 0.32, 1)
    /// How long the card stays after the animation, and after the mouse leaves it.
    private static let stay: TimeInterval = 2.5
    private static let stayAfterHover: TimeInterval = 1.2
    private static let stayAfterSave: TimeInterval = 2.5

    /// `rect` is the selection in the screen's own coordinates (origin bottom left of that screen, points).
    func show(_ image: NSImage, from rect: NSRect, on screen: NSScreen) {
        dismiss(animated: false)
        guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
        self.image = cgImage
        savedURL = nil
        interactive = false
        let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion

        // Full-screen and click-through while the card flies; shrinks to the card once it lands.
        let panel = NSPanel(contentRect: screen.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.setFrame(screen.frame, display: false)
        panel.level = .screenSaver
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false

        let root = SnipRootView(frame: NSRect(origin: .zero, size: screen.frame.size))
        root.wantsLayer = true
        panel.contentView = root

        // Target: a small card above the bottom edge (Dock-aware), centered.
        let fit = min(1, Self.maxCard.width / rect.width, Self.maxCard.height / rect.height)
        let cardSize = CGSize(width: max(rect.width * fit, 24), height: max(rect.height * fit, 24))
        let bottom = screen.visibleFrame.minY - screen.frame.minY + 36
        let pill = SnipPill()
        pill.onSave = { [weak self] in self?.save() }
        pill.onReveal = { [weak self] in self?.reveal() }
        let pillSize = pill.fittingSize
        pill.frame = NSRect(x: (root.bounds.width - pillSize.width) / 2, y: bottom,
                            width: pillSize.width, height: pillSize.height)
        let target = NSRect(x: (root.bounds.width - cardSize.width) / 2, y: pill.frame.maxY + 12,
                            width: cardSize.width, height: cardSize.height)

        // Card: shadow on the outer layer, rounded image inside, white flash on top.
        let card = CALayer()
        card.frame = target
        card.shadowColor = NSColor.black.cgColor
        card.shadowOpacity = 0.45
        card.shadowRadius = 18
        card.shadowOffset = CGSize(width: 0, height: -6)
        let imageLayer = CALayer()
        imageLayer.frame = card.bounds
        imageLayer.contents = cgImage
        imageLayer.contentsGravity = .resizeAspectFill
        imageLayer.contentsScale = screen.backingScaleFactor
        imageLayer.cornerRadius = 12
        imageLayer.cornerCurve = .continuous
        imageLayer.masksToBounds = true
        imageLayer.borderWidth = 1
        imageLayer.borderColor = NSColor.white.withAlphaComponent(0.18).cgColor
        let flash = CALayer()
        flash.frame = imageLayer.bounds
        flash.backgroundColor = NSColor.white.cgColor
        flash.opacity = 0
        imageLayer.addSublayer(flash)
        card.addSublayer(imageLayer)
        root.layer?.addSublayer(card)
        root.addSubview(pill)

        root.cardFrame = { [weak card] in card?.frame ?? .zero }
        root.onHover = { [weak self] inside in self?.hover(inside) }
        root.onPress = { [weak card] pressed in Self.press(card, pressed) }
        root.onCardClick = { [weak self] in self?.save() }

        self.panel = panel
        self.root = root
        self.card = card
        self.pill = pill
        panel.orderFrontRegardless()

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        var landing: CFTimeInterval = 0.2
        if reduceMotion {
            // Only a gentle fade, no movement.
            Self.fade(card, duration: 0.18)
            Self.fade(pill.layer, duration: 0.18)
        } else {
            // Start exactly over the selection, then spring into the card.
            let scale = rect.width / target.width
            let dx = rect.midX - target.midX, dy = rect.midY - target.midY
            let start = CATransform3DScale(CATransform3DMakeTranslation(dx, dy, 0), scale, scale, 1)
            let spring = CASpringAnimation(keyPath: "transform")
            spring.mass = 1
            spring.stiffness = 300
            spring.damping = 26
            spring.fromValue = start
            spring.toValue = CATransform3DIdentity
            spring.duration = spring.settlingDuration
            card.add(spring, forKey: "lift")
            landing = min(spring.settlingDuration, 0.6)

            let corners = CABasicAnimation(keyPath: "cornerRadius")
            corners.fromValue = 0
            corners.duration = 0.25
            corners.timingFunction = Self.easeOut
            imageLayer.add(corners, forKey: "corners")

            let shadow = CABasicAnimation(keyPath: "shadowOpacity")
            shadow.fromValue = 0
            shadow.duration = 0.3
            shadow.timingFunction = Self.easeOut
            card.add(shadow, forKey: "shadow")

            let blink = CABasicAnimation(keyPath: "opacity")
            blink.fromValue = 0.55
            blink.toValue = 0
            blink.duration = 0.28
            blink.timingFunction = Self.easeOut
            flash.add(blink, forKey: "flash")

            // Pill follows a beat later, rising a few points.
            if let layer = pill.layer {
                let rise = CABasicAnimation(keyPath: "transform")
                rise.fromValue = CATransform3DMakeTranslation(0, -8, 0)
                rise.toValue = CATransform3DIdentity
                let appear = CABasicAnimation(keyPath: "opacity")
                appear.fromValue = 0
                appear.toValue = 1
                let group = CAAnimationGroup()
                group.animations = [rise, appear]
                group.beginTime = CACurrentMediaTime() + 0.12
                group.duration = 0.24
                group.timingFunction = Self.easeOut
                group.fillMode = .backwards
                layer.add(group, forKey: "appear")
            }
        }
        CATransaction.commit()

        DispatchQueue.main.asyncAfter(deadline: .now() + landing) { [weak self, weak panel] in
            guard let self, let panel, panel === self.panel else { return }
            self.becomeInteractive()
        }
        scheduleHide(after: Self.stay)
    }

    // MARK: Interaction

    /// Once the card has landed: shrink the window to card + pill, so only that area takes clicks.
    private func becomeInteractive() {
        guard let panel, let root, let card, let pill else { return }
        interactive = true
        fitPanel(panel, root: root, card: card, pill: pill)
        panel.ignoresMouseEvents = false
        root.refreshHover()
    }

    /// Moves the window around card + pill without moving them on screen.
    private func fitPanel(_ panel: NSPanel, root: NSView, card: CALayer, pill: NSView) {
        let local = card.frame.union(pill.frame).insetBy(dx: -24, dy: -16)
        let old = panel.frame
        let shift = local.origin
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        panel.setFrame(NSRect(x: old.minX + shift.x, y: old.minY + shift.y, width: local.width, height: local.height), display: false)
        card.frame = card.frame.offsetBy(dx: -shift.x, dy: -shift.y)
        pill.frame = pill.frame.offsetBy(dx: -shift.x, dy: -shift.y)
        CATransaction.commit()
        panel.display()
    }

    private func hover(_ inside: Bool) {
        guard interactive else { return }
        if inside {
            hideWork?.cancel()
            hideWork = nil
        } else {
            scheduleHide(after: savedURL == nil ? Self.stayAfterHover : Self.stayAfterSave)
        }
    }

    private static func press(_ card: CALayer?, _ pressed: Bool) {
        guard let card else { return }
        let to = pressed ? CATransform3DMakeScale(0.97, 0.97, 1) : CATransform3DIdentity
        let anim = CABasicAnimation(keyPath: "transform")
        anim.fromValue = card.presentation()?.transform ?? card.transform
        anim.toValue = to
        anim.duration = pressed ? 0.1 : 0.16
        anim.timingFunction = easeOut
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        card.transform = to
        card.add(anim, forKey: "press")
        CATransaction.commit()
    }

    private func save() {
        if savedURL != nil { reveal(); return }
        guard let image, let url = Self.write(image) else {
            pill?.phase = .failed
            refit()
            NSSound.beep()
            return
        }
        savedURL = url
        pill?.phase = .saved
        refit()
        if root?.isHovering != true { scheduleHide(after: Self.stayAfterSave) }
    }

    private func reveal() {
        guard let savedURL else { return }
        NSWorkspace.shared.activateFileViewerSelecting([savedURL])
        dismiss(animated: true)
    }

    /// The pill changed width: keep it centered under the card and the window around both.
    private func refit() {
        guard let panel, let root, let card, let pill else { return }
        let size = pill.fittingSize
        pill.frame = NSRect(x: card.frame.midX - size.width / 2, y: pill.frame.minY, width: size.width, height: size.height)
        fitPanel(panel, root: root, card: card, pill: pill)
        root.refreshHover()
    }

    private func scheduleHide(after delay: TimeInterval) {
        hideWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.dismiss(animated: true) }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    func dismiss(animated: Bool) {
        hideWork?.cancel()
        hideWork = nil
        guard let panel else { return }
        self.panel = nil
        root = nil
        card = nil
        pill = nil
        interactive = false
        panel.ignoresMouseEvents = true
        guard animated else { panel.orderOut(nil); return }
        // Exit is faster than the entrance: a quick fade with a slight sink.
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            CATransaction.begin()
            for layer in panel.contentView?.layer?.sublayers ?? [] {
                let sink = CABasicAnimation(keyPath: "transform")
                sink.toValue = CATransform3DScale(CATransform3DMakeTranslation(0, -6, 0), 0.97, 0.97, 1)
                sink.duration = 0.2
                sink.timingFunction = Self.easeOut
                sink.fillMode = .forwards
                sink.isRemovedOnCompletion = false
                layer.add(sink, forKey: "sink")
            }
            CATransaction.commit()
        }
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = 0.2
            context.timingFunction = Self.easeOut
            panel.animator().alphaValue = 0
        }, completionHandler: {
            panel.orderOut(nil)
        })
    }

    private static func fade(_ layer: CALayer?, duration: CFTimeInterval) {
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0
        fade.duration = duration
        fade.timingFunction = easeOut
        layer?.add(fade, forKey: "fade")
    }

    // MARK: Saving

    /// Where macOS saves its own screenshots (Screenshot app → Options), else the Desktop.
    static var saveFolder: URL {
        if let path = UserDefaults(suiteName: "com.apple.screencapture")?.string(forKey: "location") {
            var isDir: ObjCBool = false
            let expanded = (path as NSString).expandingTildeInPath
            if FileManager.default.fileExists(atPath: expanded, isDirectory: &isDir), isDir.boolValue {
                return URL(fileURLWithPath: expanded, isDirectory: true)
            }
        }
        return FileManager.default.urls(for: .desktopDirectory, in: .userDomainMask)[0]
    }

    private static func write(_ image: CGImage) -> URL? {
        guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { return nil }
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd 'um' HH.mm.ss"
        let base = String(localized: "Ausschnitt") + " " + formatter.string(from: .now)
        let folder = saveFolder
        var url = folder.appendingPathComponent(base + ".png")
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = folder.appendingPathComponent("\(base) (\(n)).png")
            n += 1
        }
        do {
            try png.write(to: url, options: .atomic)
            return url
        } catch {
            return nil
        }
    }
}

// MARK: - Views

/// Root of the confirmation window: hover over card or pill keeps it open; a click on the card saves.
private final class SnipRootView: NSView {
    var cardFrame: () -> NSRect = { .zero }
    var onHover: (Bool) -> Void = { _ in }
    var onPress: (Bool) -> Void = { _ in }
    var onCardClick: () -> Void = {}
    private(set) var isHovering = false
    private var pressing = false

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited, .mouseMoved, .cursorUpdate],
                                       owner: self))
    }

    /// After the window moved under a resting mouse, enter/exit events don't come by themselves.
    func refreshHover() {
        guard let window else { return }
        let inside = bounds.contains(convert(window.mouseLocationOutsideOfEventStream, from: nil))
        setHover(inside)
    }

    private func setHover(_ inside: Bool) {
        guard inside != isHovering else { return }
        isHovering = inside
        onHover(inside)
    }

    override func mouseEntered(with event: NSEvent) { setHover(true) }
    override func mouseExited(with event: NSEvent) { setHover(false) }

    override func mouseMoved(with event: NSEvent) { updateCursor(event) }
    override func cursorUpdate(with event: NSEvent) { updateCursor(event) }

    private func updateCursor(_ event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        (cardFrame().contains(point) ? NSCursor.pointingHand : NSCursor.arrow).set()
    }

    override func mouseDown(with event: NSEvent) {
        guard cardFrame().contains(convert(event.locationInWindow, from: nil)) else { return }
        pressing = true
        onPress(true)
    }

    override func mouseUp(with event: NSEvent) {
        guard pressing else { return }
        pressing = false
        onPress(false)
        if cardFrame().contains(convert(event.locationInWindow, from: nil)) { onCardClick() }
    }
}

/// A button that works on the first click even though Piko is not the active app.
private final class FirstClickButton: NSButton {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .pointingHand) }
}

/// Dark glass pill: ✓ In der Zwischenablage | Sichern  →  ✓ Gespeichert | Im Finder zeigen
private final class SnipPill: NSVisualEffectView {
    enum Phase { case copied, saved, failed }

    var onSave: () -> Void = {}
    var onReveal: () -> Void = {}
    var phase: Phase = .copied { didSet { update() } }

    private let icon = NSImageView()
    private let label = NSTextField(labelWithString: "")
    private let divider = NSBox()
    private let button = FirstClickButton(title: "", target: nil, action: nil)

    init() {
        super.init(frame: .zero)
        material = .hudWindow
        blendingMode = .behindWindow
        appearance = NSAppearance(named: .darkAqua)
        wantsLayer = true
        layer?.cornerRadius = 17
        layer?.cornerCurve = .continuous
        layer?.masksToBounds = true
        layer?.borderWidth = 1
        layer?.borderColor = NSColor.white.withAlphaComponent(0.12).cgColor
        state = .active

        label.font = .systemFont(ofSize: 13, weight: .medium)
        label.textColor = .white
        divider.boxType = .custom
        divider.borderWidth = 0
        divider.fillColor = NSColor.white.withAlphaComponent(0.16)
        divider.translatesAutoresizingMaskIntoConstraints = false
        divider.widthAnchor.constraint(equalToConstant: 1).isActive = true
        divider.heightAnchor.constraint(equalToConstant: 16).isActive = true
        button.isBordered = false
        button.target = self
        button.action = #selector(tapped)
        button.imagePosition = .imageLeading
        button.imageHugsTitle = true

        let stack = NSStackView(views: [icon, label, divider, button])
        stack.spacing = 8
        stack.setCustomSpacing(10, after: label)
        stack.setCustomSpacing(10, after: divider)
        stack.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 8, right: 14)
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
        update()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func update() {
        let symbol: String, tint: NSColor, text: String, action: String, actionSymbol: String
        switch phase {
        case .copied:
            (symbol, tint, text) = ("checkmark.circle.fill", NSColor(Theme.ready), String(localized: "In der Zwischenablage"))
            (action, actionSymbol) = (String(localized: "Sichern"), "square.and.arrow.down")
        case .saved:
            (symbol, tint, text) = ("checkmark.circle.fill", NSColor(Theme.ready), String(localized: "Gespeichert"))
            (action, actionSymbol) = (String(localized: "Im Finder zeigen"), "folder")
        case .failed:
            (symbol, tint, text) = ("exclamationmark.triangle.fill", NSColor(Theme.waiting), String(localized: "Speichern ging nicht"))
            (action, actionSymbol) = (String(localized: "Nochmal"), "arrow.clockwise")
        }
        icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 14, weight: .semibold))
        icon.contentTintColor = tint
        label.stringValue = text
        let accent = NSColor(Theme.accentSoft)
        button.attributedTitle = NSAttributedString(string: action, attributes: [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: accent,
        ])
        button.image = NSImage(systemSymbolName: actionSymbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 12, weight: .semibold))
        button.contentTintColor = accent
        window?.invalidateCursorRects(for: button)
    }

    @objc private func tapped() {
        phase == .saved ? onReveal() : onSave()
    }
}
