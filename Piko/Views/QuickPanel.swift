import AppKit
import SwiftData
import SwiftUI

/// A borderless panel that can take keyboard input without activating Piko (like Spotlight).
final class KeyPanel: NSPanel {
    /// esc: the text field passes `cancelOperation` up to the window.
    var onCancel: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) {
        if let onCancel { onCancel() } else { super.cancelOperation(sender) }
    }
}

/// The quick window: a shortcut from anywhere, ask Piko, read the answer, done.
/// Opens and closes without animation – it is used many times a day.
@MainActor
final class QuickWindow: NSObject, NSWindowDelegate {
    private let container: ModelContainer
    private let runtime: AgentRuntime
    private var panel: KeyPanel?
    private let model = QuickModel()
    static let chatTitle = "⚡ Schnellfenster"
    static let size = CGSize(width: 680, height: 540)

    init(container: ModelContainer, runtime: AgentRuntime) {
        self.container = container
        self.runtime = runtime
    }

    var isVisible: Bool { panel?.isVisible == true }

    func toggle() {
        isVisible ? hide() : show()
    }

    func show() {
        let panel = self.panel ?? makePanel()
        self.panel = panel
        // A new conversation round after a while away; a quick follow-up keeps the last answer visible.
        if Date.now.timeIntervalSince(model.lastUsed) > 5 * 60 { model.shownSince = .now }
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let visible = screen?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: visible.midX - Self.size.width / 2,
                                         y: visible.maxY - visible.height * 0.18 - Self.size.height))
        }
        panel.makeKeyAndOrderFront(nil)
        model.focusToken += 1
    }

    func hide() {
        model.lastUsed = .now
        panel?.orderOut(nil)
    }

    func windowDidResignKey(_ notification: Notification) {
        // Clicking elsewhere closes it; a running answer keeps going and stays in the chat.
        hide()
    }

    private func makePanel() -> KeyPanel {
        let panel = KeyPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                             styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView], backing: .buffered, defer: false)
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.animationBehavior = .none
        panel.delegate = self
        panel.onCancel = { [weak self] in self?.hide() }
        let root = QuickAskView(model: model, close: { [weak self] in self?.hide() }, openInWindow: { [weak self] chat in
            self?.hide()
            Self.openMain(agentID: chat.agent?.id, chatID: chat.id)
        })
        .environment(runtime)
        .modelContainer(container)
        .preferredColorScheme(.dark)
        let host = NSHostingView(rootView: root)
        host.frame = NSRect(origin: .zero, size: Self.size)
        panel.contentView = host
        return panel
    }

    /// Brings up the main window on an agent (and chat).
    static func openMain(agentID: UUID?, chatID: UUID? = nil) {
        AppRouter.shared.openSection = .chats
        AppRouter.shared.openAgentID = agentID
        AppRouter.shared.openChatID = chatID
        NSApp.activate()
        if let window = NSApp.windows.first(where: { $0.identifier?.rawValue.contains("main") == true }) {
            window.makeKeyAndOrderFront(nil)
        } else {
            AppRouter.shared.openMainWindow?()
        }
    }
}

@MainActor
@Observable
final class QuickModel {
    var shownSince = Date.distantPast
    var lastUsed = Date.distantPast
    /// Bumped on every show, so the text field takes the focus again.
    var focusToken = 0
}

private struct QuickAskView: View {
    let model: QuickModel
    let close: () -> Void
    let openInWindow: (Chat) -> Void
    @Environment(\.modelContext) private var context
    @Environment(AgentRuntime.self) private var runtime
    @Query(filter: #Predicate<Agent> { $0.isMain }) private var mains: [Agent]
    @State private var draft = ""
    @FocusState private var focused: Bool

    private var piko: Agent? { mains.first }
    private var chat: Chat? { piko?.chats.first { $0.title == QuickWindow.chatTitle } }
    private var busy: Bool { piko.map { runtime.isBusy($0.id) } ?? false }

    /// This round's messages: questions and answers since the window was opened.
    private var shown: [Message] {
        (chat?.sortedMessages ?? []).filter { $0.createdAt >= model.shownSince && ($0.role == .user || $0.role == .assistant) }
    }

    var body: some View {
        VStack(spacing: 0) {
            card
            Spacer(minLength: 0)
        }
        .frame(width: QuickWindow.size.width, height: QuickWindow.size.height, alignment: .top)
        .onChange(of: model.focusToken, initial: true) { focused = true }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 16) {
                if let piko {
                    GhostView(agent: piko, mood: runtime.activity[piko.id] ?? (draft.isEmpty ? .idle : .listening), size: 34, gaze: true)
                        .frame(width: 38, height: 38)
                }
                TextField("Frag Piko …", text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 20))
                    .foregroundStyle(Theme.textStrong)
                    .lineLimit(1...4)
                    .focused($focused)
                    .onSubmit(send)
                if busy, let piko {
                    Button { runtime.stop(piko.id) } label: {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Theme.text)
                            .frame(width: 30, height: 30)
                            .background(Circle().fill(Color.white.opacity(0.1)))
                    }
                    .buttonStyle(PressableStyle())
                    .help("Antwort stoppen")
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 16)

            if !shown.isEmpty || runtime.errors[piko?.id ?? UUID()] != nil {
                Rectangle().fill(Theme.hairline).frame(height: 1)
                answers
            }

            footer
        }
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Theme.panel))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.text.opacity(0.10), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .shadow(color: .black.opacity(0.4), radius: 24, y: 12)
        .padding(20)
    }

    private var answers: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(shown) { message in
                        if message.role == .user {
                            Text(message.text)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Theme.muted)
                                .lineLimit(3)
                        } else {
                            MarkdownText(text: message.text)
                                .textSelection(.enabled)
                        }
                    }
                    // Until the first words arrive, show that Piko is on it.
                    if busy, shown.last?.role != .assistant || shown.last?.text.isEmpty == true {
                        AILoader(label: "denkt nach", showElapsed: true, size: 4)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                            .transition(.opacity)
                    }
                    if let piko, let error = runtime.errors[piko.id] {
                        Label(error.message, systemImage: "exclamationmark.triangle.fill")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.error)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24)
                .padding(.vertical, 16)
            }
            .frame(maxHeight: 340)
            .fixedSize(horizontal: false, vertical: true)
            .scrollIndicators(.never)
            .onChange(of: shown.last?.text.count) { proxy.scrollTo("end", anchor: .bottom) }
        }
    }

    private var footer: some View {
        HStack(spacing: 16) {
            hint("↩", "Senden")
            hint("esc", "Schließen")
            Spacer()
            if let chat, !shown.isEmpty {
                Button { openInWindow(chat) } label: { hint("⌘↩", "Im Fenster öffnen") }
                    .buttonStyle(.plain)
                    .keyboardShortcut(.return, modifiers: .command)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
        .background(Color.white.opacity(0.03))
    }

    private func hint(_ keys: String, _ text: LocalizedStringKey) -> some View {
        HStack(spacing: 6) {
            Text(keys)
                .font(.system(size: 11, weight: .semibold, design: .rounded))
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(RoundedRectangle(cornerRadius: 5).fill(Color.white.opacity(0.08)))
            Text(text)
        }
        .font(.system(size: 12))
        .foregroundStyle(Theme.faint)
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let piko, !busy else { return }
        let chat = self.chat ?? {
            let chat = Chat(title: QuickWindow.chatTitle)
            context.insert(chat)
            chat.agent = piko
            return chat
        }()
        if Date.now.timeIntervalSince(model.lastUsed) > 5 * 60, shown.isEmpty { model.shownSince = .now }
        let message = Message(role: .user, text: text)
        context.insert(message)
        message.chat = chat
        chat.updatedAt = .now
        try? context.save()
        draft = ""
        model.lastUsed = .now
        runtime.respond(agent: piko, chat: chat, context: context)
    }
}
