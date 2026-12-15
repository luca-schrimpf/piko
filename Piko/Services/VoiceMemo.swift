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

    static let widgetSize = CGSize(width: 440, height: 130)
    static let capsuleWidth: CGFloat = 380
    static let flightDuration = 0.42

    init(container: ModelContainer) {
        self.container = container
        model.dictation = dictation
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
        guard let field = TextInserter.focusedTextElement() else {
            TextInserter.copy(text)
            show(notice: String(localized: "Kein Eingabefeld ausgewählt – der Text liegt in der Zwischenablage."), for: 4)
            return
        }
        let caret = TextInserter.caretRect(of: field)
        let start = ghostCenter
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
        let host = NSHostingView(rootView: content.preferredColorScheme(.dark))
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
    enum Phase: Equatable { case idle, listening, finishing, cleaning, notice(String) }
    var phase: Phase = .idle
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
            } else {
                capsule
            }
        }
        .frame(width: VoiceMemo.widgetSize.width, height: VoiceMemo.widgetSize.height)
    }

    private var capsule: some View {
        HStack(spacing: 12) {
            GhostView(color: model.color, mood: mood, size: 30, face: model.face)
                .frame(width: 34, height: 34)
            VStack(alignment: .leading, spacing: 3) {
                VoiceWaves(levels: model.dictation?.levels ?? [], color: model.color)
                    .frame(height: 18)
                Text(caption)
                    .font(.system(size: 12))
                    .foregroundStyle(model.phase == .cleaning ? model.color : model.transcript.isEmpty ? Theme.faint : Theme.secondary)
                    .lineLimit(1)
                    .truncationMode(.head)
            }
        }
        .padding(.leading, 14)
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
                            .padding(.vertical, 3)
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

/// Owns the global shortcuts: quick window and hold-to-talk. Settings call `applyShortcuts()` after a change.
@MainActor
final class QuickAccess {
    static private(set) var shared: QuickAccess?
    let quickWindow: QuickWindow
    let voiceMemo: VoiceMemo
    /// Shortcuts another app already owns (shown in Settings).
    private(set) var conflicts: Set<String> = []

    private enum ID: UInt32 { case quick = 1, dictation = 2 }

    static func start(container: ModelContainer, runtime: AgentRuntime) {
        guard shared == nil else { return }
        let access = QuickAccess(container: container, runtime: runtime)
        shared = access
        access.applyShortcuts()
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
    }
}
