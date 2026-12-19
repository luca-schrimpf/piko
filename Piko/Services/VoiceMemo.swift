import AppKit
import SwiftData
import SwiftUI

/// Hold the dictation shortcut anywhere on the Mac: a small voice-memo widget opens at the bottom of the screen;
/// let go, and Piko's ghost carries what you said into the text field you were in.
/// A short tap instead of holding keeps listening hands-free until the next tap.
@MainActor
final class VoiceMemo {
    private let container: ModelContainer
    private let dictation = Dictation()
    private let cleanup = DictationCleanup()
    /// The app the text goes into (the widget never takes focus), for the writing style.
    private var targetApp: String?
    /// ⇧ held when letting go: insert exactly what was heard.
    private var wantsRaw = false
    private let model = VoiceMemoModel()
    private var widget: NSPanel?
    private var flight: NSPanel?
    private var pressedAt = Date.distantPast
    private var session = 0
    private var delivered = false
    private var noticeTask: Task<Void, Never>?
    /// No text field found: the text waits for a choice (clipboard, or click a field).
    private var pendingText: String?
    private var choiceTask: Task<Void, Never>?
    private var pickPanel: NSPanel?
    private var pickMonitors: [Any] = []
    private var pickTimeout: DispatchWorkItem?
    static let pickSize = CGSize(width: 300, height: 64)

    static let widgetSize = CGSize(width: 440, height: 130)
    static let capsuleWidth: CGFloat = 380
    static let flightDuration = 0.42

    init(container: ModelContainer) {
        self.container = container
        model.dictation = dictation
        model.onClipboard = { [weak self] in self?.chooseClipboard() }
        model.onPick = { [weak self] in self?.startPicking() }
    }

    // MARK: Shortcut

    func pressed() {
        if dictation.isListening || model.phase == .finishing {
            // Second tap in hands-free mode ends it; key repeat while holding is ignored.
            if model.latched { finish() }
            return
        }
        pressedAt = .now
        start()
    }

    func released() {
        guard dictation.isListening || model.phase == .listening, !model.latched else { return }
        if Date.now.timeIntervalSince(pressedAt) < 0.3 {
            model.latched = true
        } else {
            finish()
        }
    }

    // MARK: Flow

    private func start() {
        session += 1
        let current = session
        delivered = false
        noticeTask?.cancel()
        choiceTask?.cancel()
        endPicking()
        pendingText = nil
        // Electron apps need a moment to build their accessibility tree: start it now, while you speak.
        TextInserter.enableAccessibility(for: NSWorkspace.shared.frontmostApplication)
        model.reset(shortcut: DictationShortcut.current.keys, piko: piko)
        showWidget()
        Speaker.shared.stop()
        targetApp = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        wantsRaw = false
        dictation.vocabulary = SmartDictation.vocabulary(in: container.mainContext)
        cleanup.prepare()
        Task {
            await dictation.start(update: { [weak self] text in self?.model.transcript = text },
                                  done: { [weak self] in self?.deliver(session: current) })
            if let problem = dictation.problem, session == current {
                show(notice: problem, for: 5)
            }
        }
    }

    private func finish() {
        guard model.phase == .listening else { return }
        model.phase = .finishing
        wantsRaw = NSEvent.modifierFlags.contains(.shift)
        let current = session
        // A moment for the last word to arrive before the microphone closes.
        Task {
            try? await Task.sleep(for: .milliseconds(300))
            guard session == current else { return }
            if dictation.isListening { dictation.stop() } else { deliver(session: current) }
        }
    }

    /// Called when dictation has stopped (let go, second tap, or 12 s of silence).
    private func deliver(session current: Int) {
        guard session == current, !delivered else { return }
        delivered = true
        // Silence stopped it while still "listening": ⇧ counts as of now.
        if model.phase == .listening { wantsRaw = NSEvent.modifierFlags.contains(.shift) }
        let heard = model.transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !heard.isEmpty else {
            model.phase = .idle
            hideWidget()
            return
        }
        let vocabulary = dictation.vocabulary
        guard !wantsRaw else {
            model.phase = .idle
            insert(heard)
            return
        }
        model.phase = cleanup.willClean(heard, appBundleID: targetApp) ? .cleaning : .idle
        Task {
            let text = await cleanup.clean(heard, appBundleID: targetApp, vocabulary: vocabulary)
            guard session == current else { return }
            model.phase = .idle
            insert(text)
        }
    }

    /// Puts the final text into the field the user was in, or on the clipboard when that isn't possible.
    private func insert(_ text: String) {
        guard TextInserter.isTrusted else {
            TextInserter.copy(text)
            TextInserter.requestTrust()
            show(notice: String(localized: "In der Zwischenablage – mit ⌘V einfügen. Zum direkten Einfügen erlaube Piko unter Bedienungshilfen."), for: 6)
            return
        }
        let current = session
        Task {
            let field = await TextInserter.focusedTextElement(waitingUpTo: 0.6)
            guard session == current else { return }
            if let field { put(text, into: field) } else { offerChoice(text) }
        }
    }

    /// Ghost flight from the widget (or the hovering chip) into the field, then paste.
    private func put(_ text: String, into field: AXUIElement, from origin: CGPoint? = nil) {
        let caret = TextInserter.caretRect(of: field)
        let start = origin ?? ghostCenter
        hideWidget()
        if let caret, let start, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            fly(text: text, from: start, to: CGPoint(x: caret.midX, y: caret.midY))
        } else {
            TextInserter.paste(text)
            if let caret { land(at: CGPoint(x: caret.midX, y: caret.midY)) }
        }
    }

    private func show(notice: String, for seconds: Double) {
        model.phase = .notice(notice)
        if widget?.isVisible != true { showWidget() }
        noticeTask?.cancel()
        noticeTask = Task {
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled, case .notice = model.phase else { return }
            hideWidget()
        }
    }

    // MARK: No text field

    /// Asks where the text should go; doing nothing for a while puts it on the clipboard, so nothing gets lost.
    private func offerChoice(_ text: String) {
        pendingText = text
        model.pending = text
        model.phase = .noField
        if widget?.isVisible != true { showWidget() }
        choiceTask?.cancel()
        choiceTask = Task {
            try? await Task.sleep(for: .seconds(10))
            guard !Task.isCancelled, model.phase == .noField else { return }
            chooseClipboard()
        }
    }

    private func chooseClipboard() {
        choiceTask?.cancel()
        endPicking()
        guard let text = pendingText else { return }
        pendingText = nil
        TextInserter.copy(text)
        show(notice: String(localized: "In der Zwischenablage – mit ⌘V einfügen."), for: 3)
    }

    /// The text hovers at the mouse pointer; the next click into a text field puts it there. esc: clipboard.
    private func startPicking() {
        guard pendingText != nil else { return }
        choiceTask?.cancel()
        model.phase = .idle
        hideWidget()
        model.pickHint = String(localized: "Klick in ein Eingabefeld · esc bricht ab")
        let panel = pickPanel ?? makePanel(size: Self.pickSize, interactive: false, content: AnyView(PickChip(model: model)))
        pickPanel = panel
        movePick(to: NSEvent.mouseLocation)
        panel.orderFrontRegardless()

        let follow = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged]) { _ in
            MainActor.assumeIsolated { self.movePick(to: NSEvent.mouseLocation) }
        }
        let click = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseUp]) { _ in
            MainActor.assumeIsolated { self.picked() }
        }
        let escape = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { event in
            guard event.keyCode == 53 else { return }
            MainActor.assumeIsolated { self.chooseClipboard() }
        }
        pickMonitors = [follow, click, escape].compactMap { $0 }
        let timeout = DispatchWorkItem { [weak self] in self?.chooseClipboard() }
        pickTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: timeout)
    }

    /// Chip sits just below-right of the pointer, like a label carried along.
    private func movePick(to mouse: CGPoint) {
        pickPanel?.setFrameOrigin(NSPoint(x: mouse.x + 14, y: mouse.y - Self.pickSize.height - 10))
    }

    private var pickGhostCenter: CGPoint? {
        guard let frame = pickPanel?.frame, pickPanel?.isVisible == true else { return nil }
        return CGPoint(x: frame.minX + PickChip.padding + 13, y: frame.maxY - PickChip.padding - 22)
    }

    private func picked() {
        guard let text = pendingText else { return }
        let current = session
        Task {
            // The click moves the focus (maybe into another app): give it a moment to arrive.
            try? await Task.sleep(for: .milliseconds(150))
            let field = await TextInserter.focusedTextElement(waitingUpTo: 0.6)
            guard session == current, pendingText == text else { return }
            guard let field else {
                model.pickHint = String(localized: "Kein Eingabefeld – klick direkt ins Textfeld")
                return
            }
            let origin = pickGhostCenter
            pendingText = nil
            endPicking()
            put(text, into: field, from: origin)
        }
    }

    private func endPicking() {
        pickMonitors.forEach(NSEvent.removeMonitor)
        pickMonitors = []
        pickTimeout?.cancel()
        pickTimeout = nil
        pickPanel?.orderOut(nil)
    }

    private var piko: (color: Color, face: GhostFace) {
        let main = try? container.mainContext.fetch(FetchDescriptor<Agent>(predicate: #Predicate { $0.isMain })).first
        return (main?.color ?? Theme.accent, main?.face ?? .classic)
    }

    // MARK: Widget (no open/close animation: it answers a key press)

    private func showWidget() {
        let panel = widget ?? makePanel(size: Self.widgetSize, interactive: true, content: AnyView(VoiceMemoWidget(model: model)))
        widget = panel
        let screen = Self.screen(containing: TextInserter.focusedTextElement().flatMap(TextInserter.caretRect(of:))?.origin ?? NSEvent.mouseLocation)
        let visible = screen.visibleFrame
        panel.setFrameOrigin(NSPoint(x: visible.midX - Self.widgetSize.width / 2, y: visible.minY + 14))
        panel.orderFrontRegardless()
    }

    private func hideWidget() {
        widget?.orderOut(nil)
        if case .notice = model.phase { model.phase = .idle }
    }

    /// Centre of the widget's ghost in screen coordinates (see `VoiceMemoWidget` layout).
    private var ghostCenter: CGPoint? {
        guard let frame = widget?.frame, widget?.isVisible == true else { return nil }
        let capsuleMinX = frame.minX + (frame.width - Self.capsuleWidth) / 2
        return CGPoint(x: capsuleMinX + 14 + 17, y: frame.minY + VoiceMemoWidget.bottomPadding + VoiceMemoWidget.height / 2)
    }

    // MARK: Flight

    private func fly(text: String, from start: CGPoint, to end: CGPoint) {
        let frame = Self.screen(containing: start).frame.union(Self.screen(containing: end).frame)
        let toView = { (p: CGPoint) in CGPoint(x: p.x - frame.minX, y: frame.maxY - p.y) }
        let piko = self.piko
        let view = GhostFlight(start: toView(start), end: toView(end), color: piko.color, face: piko.face,
                               words: text, began: .now, duration: Self.flightDuration)
        flight?.orderOut(nil)
        let panel = makePanel(size: frame.size, interactive: false, content: AnyView(view))
        panel.setFrame(frame, display: false)
        panel.orderFrontRegardless()
        flight = panel
        // The text lands as the ghost dives into the field.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.flightDuration * 0.85) { TextInserter.paste(text) }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.flightDuration + 0.5) { [weak self] in
            if self?.flight === panel {
                panel.orderOut(nil)
                self?.flight = nil
            }
        }
    }

    /// Reduce Motion: only a soft ring where the text went in.
    private func land(at point: CGPoint) {
        let frame = Self.screen(containing: point).frame
        let view = GhostFlight(start: nil, end: CGPoint(x: point.x - frame.minX, y: frame.maxY - point.y), color: piko.color,
                               face: piko.face, words: "", began: .now, duration: 0)
        let panel = makePanel(size: frame.size, interactive: false, content: AnyView(view))
        panel.setFrame(frame, display: false)
        panel.orderFrontRegardless()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { panel.orderOut(nil) }
    }

    // MARK: Panels

    private func makePanel(size: CGSize, interactive: Bool, content: AnyView) -> NSPanel {
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size),
                            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = interactive ? .floating : .screenSaver
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = !interactive
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.animationBehavior = .none
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        let host = FirstClickHostingView(rootView: AnyView(content.preferredColorScheme(.dark)))
        host.frame = NSRect(origin: .zero, size: size)
        panel.contentView = host
        return panel
    }

    private static func screen(containing point: CGPoint) -> NSScreen {
        NSScreen.screens.first { $0.frame.contains(point) } ?? NSScreen.main ?? NSScreen.screens[0]
    }
}

// MARK: - Model

@MainActor
@Observable
final class VoiceMemoModel {
    enum Phase: Equatable { case idle, listening, finishing, cleaning, notice(String), noField }
    var phase: Phase = .idle
    /// Text waiting for a place to go (no field found).
    var pending = ""
    var pickHint = ""
    @ObservationIgnored var onClipboard: () -> Void = {}
    @ObservationIgnored var onPick: () -> Void = {}
    var transcript = ""
    var latched = false
    var shortcut = ""
    var color = Theme.accent
    var face = GhostFace.classic
    @ObservationIgnored var dictation: Dictation?

    func reset(shortcut: String, piko: (color: Color, face: GhostFace)) {
        phase = .listening
        transcript = ""
        latched = false
        self.shortcut = shortcut
        color = piko.color
        face = piko.face
    }
}

// MARK: - Views

/// The small voice-memo capsule at the bottom of the screen.
private struct VoiceMemoWidget: View {
    let model: VoiceMemoModel
    static let height: CGFloat = 60
    static let bottomPadding: CGFloat = 12

    var body: some View {
        VStack(spacing: 8) {
            Spacer(minLength: 0)
            if case .notice(let text) = model.phase {
                notice(text)
            } else if model.phase == .noField {
                choice
            } else {
                capsule
            }
        }
        .frame(width: VoiceMemo.widgetSize.width, height: VoiceMemo.widgetSize.height)
    }

    private var capsule: some View {
        HStack(spacing: 12) {
            GhostView(color: model.color, mood: mood, size: 30, face: model.face,
                      amplitude: model.phase == .listening ? model.dictation?.level ?? 0 : 0)
                .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 4) {
                VoiceWaves(levels: model.dictation?.levels ?? [], color: model.color)
                    .frame(height: 18)
                Text(caption)
                    .font(.system(size: 12))
                    .foregroundStyle(model.phase == .cleaning ? model.color : model.transcript.isEmpty ? Theme.faint : Theme.secondary)
                    .lineLimit(1)
                    .truncationMode(.head)
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 20)
        .frame(width: VoiceMemo.capsuleWidth, height: Self.height, alignment: .leading)
        .background(Capsule().fill(Color.black.opacity(0.86)))
        .overlay(Capsule().strokeBorder(Color.white.opacity(0.14), lineWidth: 1))
        .shadow(color: .black.opacity(0.45), radius: 18, y: 8)
        .padding(.bottom, Self.bottomPadding)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(localized: "Piko hört zu"))
    }

    private var mood: GhostMood {
        switch model.phase {
        case .finishing: .writing
        case .cleaning: .thinking
        default: .listening
        }
    }

    private var caption: String {
        if model.phase == .cleaning { return String(localized: "Piko räumt auf …") }
        if !model.transcript.isEmpty { return model.transcript }
        return model.latched ? String(localized: "Freihändig – \(model.shortcut) drücken zum Einfügen")
            : String(localized: "Sprich … loslassen zum Einfügen")
    }

    /// No text field found: clipboard, or point at the field.
    private var choice: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                GhostView(color: model.color, mood: .thinking, size: 24, face: model.face)
                    .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Kein Eingabefeld gefunden")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Theme.text)
                    Text(model.pending)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }
            HStack(spacing: 8) {
                ChoiceButton(title: String(localized: "In die Zwischenablage"), symbol: "doc.on.clipboard", prominent: false,
                             color: model.color, action: model.onClipboard)
                ChoiceButton(title: String(localized: "Feld anklicken"), symbol: "cursorarrow.click", prominent: true,
                             color: model.color, action: model.onPick)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(width: VoiceMemo.capsuleWidth, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.black.opacity(0.86)))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.14), lineWidth: 1))
        .shadow(color: .black.opacity(0.45), radius: 18, y: 8)
        .padding(.bottom, Self.bottomPadding)
    }

    private func notice(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "doc.on.clipboard")
                .foregroundStyle(Theme.waiting)
            Text(text)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
            if !TextInserter.isTrusted {
                Button("Erlauben …") { TextInserter.openAccessibilitySettings() }
                    .buttonStyle(.plain)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(Theme.accentSoft)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(width: VoiceMemo.capsuleWidth)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.black.opacity(0.86)))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.14), lineWidth: 1))
        .padding(.bottom, Self.bottomPadding)
    }
}

/// Button in the "no text field" card; presses down a little (feedback that it heard the click).
private struct ChoiceButton: View {
    let title: String
    let symbol: String
    let prominent: Bool
    let color: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(prominent ? Color.black : Theme.text)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .background(Capsule().fill(prominent ? color : Color.white.opacity(0.1)))
                .contentShape(Capsule())
        }
        .buttonStyle(PressScale())
    }
}

private struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The text hovering at the mouse pointer while you pick a field.
private struct PickChip: View {
    let model: VoiceMemoModel
    static let padding: CGFloat = 6

    var body: some View {
        HStack(spacing: 8) {
            GhostView(color: model.color, mood: .writing, size: 22, face: model.face)
                .frame(width: 26, height: 26)
            VStack(alignment: .leading, spacing: 1) {
                Text(model.pending)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Text(model.pickHint)
                    .font(.system(size: 10.5))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, 12)
        .padding(.vertical, 6)
        .background(Capsule().fill(Color.black.opacity(0.86)))
        .overlay(Capsule().strokeBorder(model.color.opacity(0.55), lineWidth: 1))
        .shadow(color: .black.opacity(0.4), radius: 10, y: 4)
        .padding(Self.padding)
        .frame(width: VoiceMemo.pickSize.width, height: VoiceMemo.pickSize.height, alignment: .topLeading)
    }
}

/// Piko's ghost, pencil in hand, carries the dictated words in an arc from the widget into the text field
/// and dives in; a soft ring marks where the text landed. Without `start` only the ring plays (Reduce Motion).
private struct GhostFlight: View {
    let start: CGPoint?
    let end: CGPoint
    let color: Color
    let face: GhostFace
    let words: String
    let began: Date
    let duration: Double

    /// Strong ease-in-out for on-screen movement.
    private static let curve = UnitCurve.bezier(startControlPoint: UnitPoint(x: 0.77, y: 0), endControlPoint: UnitPoint(x: 0.175, y: 1))

    var body: some View {
        TimelineView(.animation) { timeline in
            let elapsed = timeline.date.timeIntervalSince(began)
            let t = duration > 0 ? min(1, max(0, elapsed / duration)) : 1
            ZStack {
                if let start, t < 1 {
                    let eased = Self.curve.value(at: t)
                    // Dives in over the last fifth: smaller and fading, never down to nothing.
                    let dive = max(0, (t - 0.8) / 0.2)
                    VStack(spacing: 2) {
                        GhostView(color: color, mood: .writing, size: 28, face: face)
                            .frame(width: 30, height: 30)
                        Text(snippet)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Capsule().fill(Color.black.opacity(0.8)))
                            .overlay(Capsule().strokeBorder(color.opacity(0.5), lineWidth: 1))
                            .opacity(min(1, t * 5))
                    }
                    .scaleEffect(1 - 0.45 * dive)
                    .opacity(1 - dive)
                    .position(point(from: start, at: eased))
                }
                let ringStart = duration * 0.85
                let ring = (elapsed - ringStart) / 0.4
                if ring > 0, ring < 1 {
                    let easedRing = 1 - pow(1 - ring, 3)
                    Capsule()
                        .strokeBorder(color.opacity(0.8 * (1 - ring)), lineWidth: 2)
                        .frame(width: 26, height: 26)
                        .scaleEffect(0.8 + 0.8 * easedRing)
                        .position(end)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .allowsHitTesting(false)
    }

    private var snippet: String {
        let flat = words.replacingOccurrences(of: "\n", with: " ")
        return flat.count > 28 ? String(flat.prefix(26)) + " …" : flat
    }

    /// Arc that rises above the straight line, so the ghost "hops" into the field (view coords, y down).
    private func point(from start: CGPoint, at t: Double) -> CGPoint {
        let distance = hypot(end.x - start.x, end.y - start.y)
        let control = CGPoint(x: (start.x + end.x) / 2, y: min(start.y, end.y) - 40 - distance * 0.12)
        let u = 1 - t
        return CGPoint(x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
                       y: u * u * start.y + 2 * u * t * control.y + t * t * end.y)
    }
}

// MARK: - Wiring

/// Owns the global shortcuts: quick window, hold-to-talk and the snipping tool. Settings call `applyShortcuts()` after a change.
@MainActor
final class QuickAccess {
    static private(set) var shared: QuickAccess?
    let quickWindow: QuickWindow
    let voiceMemo: VoiceMemo
    let snip = ScreenSnip()
    /// Shortcuts another app already owns (shown in Settings).
    private(set) var conflicts: Set<String> = []

    private enum ID: UInt32 { case quick = 1, dictation = 2, snip = 3 }

    static func start(container: ModelContainer, runtime: AgentRuntime) {
        guard shared == nil else { return }
        let access = QuickAccess(container: container, runtime: runtime)
        shared = access
        access.applyShortcuts()
        TextInserter.watchApps()
    }

    private init(container: ModelContainer, runtime: AgentRuntime) {
        quickWindow = QuickWindow(container: container, runtime: runtime)
        voiceMemo = VoiceMemo(container: container)
    }

    func applyShortcuts() {
        conflicts = []
        let quick = QuickShortcut.current
        if !GlobalHotKeys.shared.register(id: ID.quick.rawValue, combo: quick.combo, pressed: { [weak self] in self?.quickWindow.toggle() }) {
            conflicts.insert(quick.label)
        }
        let dictation = DictationShortcut.current
        if !GlobalHotKeys.shared.register(id: ID.dictation.rawValue, combo: dictation.combo,
                                          pressed: { [weak self] in self?.voiceMemo.pressed() },
                                          released: { [weak self] in self?.voiceMemo.released() }) {
            conflicts.insert(dictation.label)
        }
        let snipShortcut = SnipShortcut.current
        if !GlobalHotKeys.shared.register(id: ID.snip.rawValue, combo: snipShortcut.combo, pressed: { [weak self] in self?.snip.toggle() }) {
            conflicts.insert(snipShortcut.label)
        }
    }
}

/// Piko never becomes the active app here, so buttons must react to the very first click.
private final class FirstClickHostingView: NSHostingView<AnyView> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
