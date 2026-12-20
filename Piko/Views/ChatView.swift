import SwiftData
import SwiftUI
import UniformTypeIdentifiers

struct ChatView: View {
    @Bindable var agent: Agent
    @Environment(\.modelContext) private var context
    @Environment(AgentRuntime.self) private var runtime
    @Query private var allAgents: [Agent]

    @State private var draft = ""
    /// Files attached to the next message, already copied into the agent's "Wissen" folder (relative paths).
    @State private var attachments: [String] = []
    /// Pictures for the next message, already saved in the agent's "Anhänge" folder.
    @State private var images: [URL] = []
    @State private var pasteMonitor: Any?
    @State private var importing = false
    @State private var dropTargeted = false
    @State private var chatID: UUID?
    @State private var editorTarget: AgentEditorTarget?
    @State private var pickerOpen = false
    @State private var chatToDelete: Chat?
    @FocusState private var composerFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dictation = Dictation()
    /// What was in the composer before dictation started; the transcript is appended to it.
    @State private var draftBeforeDictation = ""
    @State private var cleanup = DictationCleanup()
    /// Piko is tidying the dictated text.
    @State private var cleaningDictation = false
    /// The composer before and after tidying, so "Original" can bring the raw words back.
    @State private var tidiedDictation: (raw: String, cleaned: String)?
    /// Chat whose summary offer the user closed, and its size then (the offer comes back once it has grown by 50.000 tokens).
    @State private var summaryOfferDismissed: (chat: UUID, tokens: Int)?
    /// A video from the chat handed to the studio ("Als Referenz" / "Verlängern").
    @State private var studioVideo: StudioPrefill?
    /// The studio's files the text can mention ("@Video", "@Person 1"), the open "@…" and a suggestion picked by click.
    @State private var studioReferences: [StudioReference] = []
    @State private var mentionQuery: MentionQuery?
    @State private var mentionPick: StudioReference?
    /// Voice agents: the studio in the composer (voice, language, speed, and whether ↩ records or chats).
    @State private var voice = VoiceStudioSession()

    /// Entrance for cards and rows: fade + small rise; with Reduce Motion only the fade.
    private var slideIn: AnyTransition { reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 8)) }

    private var currentChat: Chat? {
        agent.chats.first { $0.id == chatID } ?? agent.chats.max { $0.updatedAt < $1.updatedAt }
    }

    private var messages: [Message] { currentChat?.sortedMessages ?? [] }
    private var activity: OrbMood? { runtime.activity[agent.id] }
    private var busy: Bool { runtime.isBusy(agent.id) }
    /// Videos the agent showed in this chat (still on disk), newest first, for the studio's "Aus diesem Chat".
    private var chatVideos: [URL] {
        var seen = Set<URL>()
        return messages.reversed().filter { $0.role == .tool }.flatMap(\.imageURLs)
            .filter { GalleryTools.isVideo($0) && FileManager.default.fileExists(atPath: $0.path) && seen.insert($0).inserted }
    }

    /// Agents connected to Higgsfield get the video studio above the composer.
    private var hasVideoStudio: Bool { agent.activeConnections.contains { $0.name == MCPConnection.higgsfield.name } }
    /// Voice agents get the voice studio (Piko's own voices) above the composer.
    private var hasVoiceStudio: Bool { agent.voiceStudio }
    /// ↩ records the text instead of sending it to the agent.
    private var recordsVoice: Bool { hasVoiceStudio && voice.records }

    /// With auto-read on, the answer isn't streamed: it appears later, in step with the voice.
    private var holdingBack: Bool { busy && agent.speakReplies }

    private var visibleMessages: [Message] {
        let all = messages
        guard holdingBack, let lastUser = all.lastIndex(where: { $0.role == .user }) else { return all }
        return all.enumerated().filter { index, message in
            index <= lastUser || message.role != .assistant
        }.map(\.element)
    }

    private var presence: Presence {
        if activity == nil, dictation.isListening || !draft.isEmpty, agent.status != .paused {
            return Presence.of(agent, activity: .listening)
        }
        return Presence.of(agent, activity: activity)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.hairline).frame(height: 1)
            messageList
            composer
        }
        .panel()
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { attach(urls) }
        }
        .onDrop(of: [.fileURL, .image], isTargeted: $dropTargeted) { providers in
            guard !busy else { return false }
            receiveDrop(providers)
            return true
        }
        .overlay {
            if dropTargeted {
                RoundedRectangle(cornerRadius: Theme.radiusPanel, style: .continuous)
                    .strokeBorder(Theme.text.opacity(0.4), style: StrokeStyle(lineWidth: 1.5, dash: [6, 6]))
                    .overlay(Text("Loslassen, um Dateien an \(agent.name) zu geben").font(.display(16, .medium)).foregroundStyle(Theme.text))
                    .background(RoundedRectangle(cornerRadius: Theme.radiusPanel, style: .continuous).fill(Theme.background.opacity(0.7)))
                    .allowsHitTesting(false)
            }
        }
        // Read the finished answer aloud if that's switched on for this agent.
        .onChange(of: busy) { _, isBusy in
            // The field was locked while working: put the cursor back.
            if !isBusy { DispatchQueue.main.async { composerFocused = true } }
        }
        .onChange(of: busy) { wasBusy, isBusy in
            guard agent.speakReplies, wasBusy, !isBusy, runtime.errors[agent.id] == nil,
                  let last = messages.last, last.role == .assistant else { return }
            Speaker.shared.speak(last.text, id: last.id, voice: VoiceCatalog.shared.resolve(agent.voiceID), reveal: true, rate: agent.speechRate)
        }
        .onDisappear {
            dictation.stop()
            removePasteMonitor()
        }
        .onAppear(perform: installPasteMonitor)
        .onChange(of: agent.id) {
            images = []
            removePasteMonitor()
            installPasteMonitor()
        }
        // "Verlauf" can ask for a specific chat of this agent.
        .onAppear(perform: takeRequestedChat)
        .onChange(of: AppRouter.shared.openChatID) { takeRequestedChat() }
        .confirmationDialog(
            "„\(chatToDelete?.title ?? "")“ löschen?",
            isPresented: Binding(get: { chatToDelete != nil }, set: { if !$0 { chatToDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button("Chat löschen", role: .destructive) {
                if let chat = chatToDelete { deleteChat(chat) }
                chatToDelete = nil
            }
        } message: {
            Text("Alle Nachrichten dieses Chats werden gelöscht. Das lässt sich nicht rückgängig machen.")
        }
        .sheet(item: $editorTarget) { target in
            AgentEditorView(target: target) { _ in }
        }
    }

    // MARK: Header

    /// The header folds in steps as the window gets narrower: role tag, then labels, then texts become icons.
    private var header: some View {
        // The orb sits outside ViewThatFits: every candidate row stays alive there, and five orbs drew at once.
        HStack(spacing: 12) {
            OrbView(agent: agent, mood: presence.mood, size: 42, gaze: true)
                .frame(width: 48, height: 48)
            ViewThatFits(in: .horizontal) {
                headerRow(level: 0)
                headerRow(level: 1)
                headerRow(level: 2)
                headerRow(level: 3)
                headerRow(level: 4)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    /// 0 = everything · 1 = no role, shorter model · 2 = compact pills · 3 = model as logo · 4 = only the essentials.
    private func headerRow(level: Int) -> some View {
        HStack(spacing: level >= 3 ? 8 : 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(agent.name)
                        .font(.display(level >= 3 ? 17 : 19, .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .fixedSize(horizontal: level < 4, vertical: false)
                    if level == 0 {
                        RoleTag(text: agent.role)
                    }
                }
                HStack(spacing: 6) {
                    Circle().fill(presence.color).frame(width: 6, height: 6)
                    Text(presence.label)
                        .lineLimit(1)
                }
                .font(.system(size: 12))
                .foregroundStyle(presence.color)
            }
            .layoutPriority(level >= 4 ? 0 : 1)

            Spacer(minLength: 8)

            chatMenu(compact: level >= 2)
            modelMenu(style: level == 0 ? .full : level <= 2 ? .short : .icon)
            if level < 4 {
                contextPill(compact: level >= 1)
            }
            if usesSubscription, hasVideoStudio {
                // Video agents: the Claude rings small, Higgsfield's credits beside them.
                LimitRings(compact: true)
                HiggsfieldPill(compact: level >= 2)
            } else if usesSubscription {
                LimitRings(compact: level >= 2)
            } else {
                budgetPill(compact: level >= 2)
            }

            Button {
                editorTarget = .edit(agent)
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 32, height: 32)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .raised(in: .circle)
            .help("Agent bearbeiten")
            .accessibilityLabel("Agent bearbeiten")
        }
    }

    private func chatMenu(compact: Bool) -> some View {
        Menu {
            Button("Neuer Chat", systemImage: "square.and.pencil") { _ = newChat() }
            if !agent.chats.isEmpty {
                Divider()
                ForEach(agent.sortedChats) { chat in
                    Button {
                        chatID = chat.id
                    } label: {
                        if chat.id == currentChat?.id {
                            Label(chat.title, systemImage: "checkmark")
                        } else {
                            Text(chat.title)
                        }
                    }
                }
                Divider()
                Button("Diesen Chat löschen …", systemImage: "trash", role: .destructive) {
                    chatToDelete = currentChat
                }
                .disabled(busy || currentChat == nil)
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "bubble.left.and.bubble.right")
                if !compact { Text("\(agent.chats.count)") }
            }
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.secondary)
            .padding(.horizontal, compact ? 10 : 12)
            .frame(height: 32)
            .contentShape(Capsule())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .raised(in: .rect(cornerRadius: 8))
        .help("Chats von \(agent.name)")
    }

    private func deleteChat(_ chat: Chat) {
        if chat.id == currentChat?.id { chatID = nil }
        context.delete(chat)
        try? context.save()
    }

    enum ModelLabelStyle { case full, short, icon }

    private func modelMenu(style: ModelLabelStyle) -> some View {
        Button {
            pickerOpen.toggle()
        } label: {
            HStack(spacing: 8) {
                ProviderLogo(provider: ModelCatalog.provider(for: agent.modelID), size: 15)
                if style != .icon {
                    Text(ModelCatalog.displayName(for: agent.modelID))
                        .foregroundStyle(Theme.text)
                }
                if style == .full {
                    Text("· \(agent.effort.label)")
                        .foregroundStyle(Theme.muted)
                        .fontWeight(.medium)
                }
                Image(systemName: "chevron.down")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .rotationEffect(.degrees(pickerOpen ? 180 : 0))
            }
            .lineLimit(1)
            .fixedSize()
            .font(.system(size: 14, weight: .medium))
            .padding(.horizontal, style == .icon ? 10 : 12)
            .frame(height: 32)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .raised(in: .rect(cornerRadius: 8))
        .animation(Theme.easeEnter, value: pickerOpen)
        .popover(isPresented: $pickerOpen, arrowEdge: .bottom) {
            ModelPickerView(agent: agent)
        }
        .help("Modell und Gründlichkeit: \(ModelCatalog.displayName(for: agent.modelID)) · \(agent.effort.label)")
        .accessibilityLabel("Modell wählen: \(ModelCatalog.displayName(for: agent.modelID)), \(agent.effort.label)")
    }

    private var contextFraction: Double {
        guard let chat = currentChat else { return 0 }
        return AgentRuntime.contextFraction(of: chat, agent: agent)
    }

    private var canSummarize: Bool {
        guard let chat = currentChat, !busy else { return false }
        return AgentRuntime.canSummarize(chat, agent: agent) && messages.last?.role != .system
    }

    /// From 80 % or 150.000 tokens on, until closed; closed, it returns after 50.000 more tokens.
    private var showSummaryOffer: Bool {
        guard canSummarize, let chat = currentChat, AgentRuntime.needsSummary(chat, agent: agent) else { return false }
        if let dismissed = summaryOfferDismissed, dismissed.chat == chat.id, chat.estimatedTokens < dismissed.tokens + 50_000 { return false }
        return runtime.errors[agent.id] == nil && runtime.approvals[agent.id] == nil && runtime.plans[agent.id] == nil
    }

    private func summarizeChat() {
        guard let chat = currentChat else { return }
        runtime.summarize(agent: agent, chat: chat, context: context)
    }

    private var contextPercent: Int { Int((contextFraction * 100).rounded()) }

    private var contextLabel: String {
        contextFraction > 0 && contextPercent < 1 ? "< 1 %" : "\(contextPercent) %"
    }

    private func contextPill(compact: Bool) -> some View {
        HStack(spacing: 8) {
            if !compact { Text("Kontext") }
            Capsule()
                .fill(Color.white.opacity(0.12))
                .frame(width: 38, height: 6)
                .overlay(alignment: .leading) {
                    Capsule().fill(currentChat.map { AgentRuntime.needsSummary($0, agent: agent) } == true ? Theme.waiting : Theme.thinking)
                        .frame(width: max(3, 38 * CGFloat(contextPercent) / 100), height: 6)
                }
            Text(contextLabel)
                .fontWeight(.medium)
                .foregroundStyle(Theme.text)
        }
        .font(.system(size: 13))
        .foregroundStyle(Theme.secondary)
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, 12)
        .frame(height: 32)
        .raised(in: .rect(cornerRadius: 8))
        .help("Kontext: wie voll das Gedächtnis dieses Chats ist (\(contextLabel)). Rechtsklick zum Zusammenfassen.")
        .contextMenu {
            Button("Chat jetzt zusammenfassen", systemImage: "text.append", action: summarizeChat)
                .disabled(!canSummarize)
        }
    }

    /// Claude (Abo) has no per-answer cost: the header shows the subscription limits instead of the budget.
    private var usesSubscription: Bool {
        ModelCatalog.provider(for: ModelCatalog.resolve(agent.modelID)) == .claudeCode
    }

    private func budgetPill(compact: Bool) -> some View {
        let spentUSD = agent.spentThisMonthUSD
        let spent = spentUSD.formatted(.number.precision(.fractionLength(2)))
        let limit = agent.monthlyBudgetUSD.formatted(.number.precision(.fractionLength(0...2)))
        let fraction = agent.monthlyBudgetUSD > 0 ? spentUSD / agent.monthlyBudgetUSD : 0
        return HStack(spacing: 6) {
            Image(systemName: fraction >= 1 ? "exclamationmark.octagon.fill" : (fraction >= Budget.warnAt ? "exclamationmark.triangle.fill" : "dollarsign.circle"))
                .foregroundStyle(Budget.color(for: fraction))
            Text("\(spent) $")
                .fontWeight(.medium)
                .foregroundStyle(Theme.text)
            if !compact { Text("/ \(limit) $") }
        }
        .font(.system(size: 13))
        .foregroundStyle(Theme.secondary)
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, 12)
        .frame(height: 32)
        .raised(in: .rect(cornerRadius: 8))
        .help(fraction >= 1 ? "Monatsbudget erreicht – neue Anfragen sind gestoppt" : "Verbrauch diesen Monat / Budget (\(Int(fraction * 100)) %)")
    }

    // MARK: Messages

    private var messageList: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    if messages.isEmpty {
                        emptyHint
                    }
                    ForEach(visibleMessages) { message in
                        MessageRow(message: message, agent: agent) {
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                            .environment(\.useVideoInStudio, hasVideoStudio && !busy ? { studioVideo = StudioPrefill(url: $0, mode: $1) } : nil)
                            .environment(\.useTextInVoiceStudio, hasVoiceStudio ? { draft = $0; voice.mode = .record } : nil)
                            .id(message.id)
                            .transition(slideIn)
                    }
                    if busy, let team = runtime.teams[agent.id], team.phase != .planning {
                        TeamProgressCard(team: team)
                            .transition(slideIn)
                    }
                    if busy {
                        workingIndicator
                            .transition(.opacity)
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                // Keyed on the count only, so streaming text growth isn't animated.
                .animation(Theme.easeEnter, value: messages.count)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 24)
                .padding(.top, 28)
                .padding(.bottom, 12)
            }
            .scrollIndicators(.never)
            // A different chat is a new list: no row transitions when switching.
            .id(currentChat?.id)
            .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: messages.count) {
                withAnimation(reduceMotion ? nil : Theme.easeEnter) { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: activity) {
                withAnimation(reduceMotion ? nil : Theme.easeEnter) { proxy.scrollTo("bottom", anchor: .bottom) }
            }
            .onChange(of: messages.last?.text.count) {
                // Follow the streaming answer without animating every delta.
                if busy { proxy.scrollTo("bottom", anchor: .bottom) }
            }
        }
    }

    /// While the agent (or a helper it handed the task to) works: who, what right now, and for how long.
    private var workingIndicator: some View {
        let helpers = runtime.helpers(of: agent.id).compactMap { id in allAgents.first { $0.id == id } }
        let helper = helpers.first
        let actor = helper ?? agent
        let mood = runtime.activity[actor.id] ?? .thinking
        let waitingForMe = runtime.approvals[agent.id] != nil || runtime.plans[agent.id] != nil
        let what: String = {
            if waitingForMe { return String(localized: "wartet auf deine Freigabe") }
            if helpers.count > 1 { return String(localized: "arbeiten gleichzeitig an ihren Aufträgen …") }
            if let step = runtime.step[actor.id], mood == .tool || helper != nil { return step }
            switch mood {
            case .writing: return holdingBack ? String(localized: "formuliert die Antwort …") : String(localized: "schreibt …")
            case .tool: return String(localized: "arbeitet …")
            default: return String(localized: "denkt nach …")
            }
        }()
        return HStack(spacing: 12) {
            HStack(spacing: -10) {
                ForEach(helpers.isEmpty ? [agent] : Array(helpers.prefix(3))) { member in
                    OrbView(agent: member, mood: runtime.activity[member.id] ?? .thinking, size: 30)
                        .frame(width: 30, height: 30)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                if helpers.count > 1 {
                    Text("\(ListFormatter.localizedString(byJoining: helpers.map(\.name))) arbeiten für \(agent.name)")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                } else if let helper {
                    Text("\(helper.name) arbeitet für \(agent.name)")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                }
                HStack(alignment: .center, spacing: 7) {
                    // The dots replace the trailing ellipsis; waiting for approval isn't loading.
                    Text(waitingForMe || !what.hasSuffix(" …") ? what : String(what.dropLast(2)))
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .contentTransition(.opacity)
                        .animation(.easeOut(duration: 0.2), value: what)
                    if !waitingForMe {
                        AILoader(variant: helpers.count > 1 ? .grid : .dots, size: helpers.count > 1 ? 3.5 : 4)
                    }
                }
                .font(.system(size: helper == nil ? 14 : 12.5))
                .foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 12)
            if let start = runtime.startedAt[agent.id] ?? runtime.startedAt[actor.id] {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(Self.elapsed(since: start, now: context.date))
                        .font(.figure(12))
                        .foregroundStyle(Theme.muted)
                }
                .help("Arbeitet seit \(start.formatted(date: .omitted, time: .shortened)) – ⌘. stoppt")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .card()
        .accessibilityElement(children: .combine)
    }

    /// "12 s", "3:05", "1:02:09".
    static func elapsed(since start: Date, now: Date) -> String {
        let seconds = max(0, Int(now.timeIntervalSince(start)))
        if seconds < 60 { return "\(seconds) s" }
        let h = seconds / 3600, m = (seconds % 3600) / 60, sec = seconds % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, sec) : String(format: "%d:%02d", m, sec)
    }

    private var emptyHint: some View {
        VStack(spacing: 12) {
            OrbView(agent: agent, mood: .idle, size: 72, gaze: true)
                .padding(.bottom, 6)
            Text("Neuer Chat mit \(agent.name)")
                .font(.display(18, .medium))
                .foregroundStyle(Theme.text)
            Text(agent.systemPrompt.isEmpty ? agent.role : agent.systemPrompt)
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .lineLimit(3)
                .frame(maxWidth: 420)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 80)
    }

    // MARK: Composer

    private var composer: some View {
        let canSend = recordsVoice ? voice.canRecord(draft)
            : !busy && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty || !images.isEmpty)
        return VStack(spacing: 8) {
            if let plan = runtime.plans[agent.id], let team = runtime.teams[agent.id] {
                PlanCard(plan: plan, team: team, hold: { runtime.holdPlan(agent.id, $0) }) { decision in
                    runtime.decidePlan(agent.id, decision)
                    if decision == .adjust { composerFocused = true }
                }
                .transition(slideIn)
            }
            if let approval = runtime.approvals[agent.id] {
                ApprovalCard(approval: approval, agent: approval.actor) { runtime.decide(agent.id, $0) }
                    .transition(slideIn)
            }
            if !images.isEmpty {
                imageChips
                    .transition(slideIn)
            }
            if !attachments.isEmpty {
                attachmentChips
            }
            if let error = runtime.errors[agent.id] {
                errorBanner(error)
                    .transition(slideIn)
            }
            if hasVideoStudio {
                if let job = runtime.videoJobs[agent.id] {
                    VideoProgressBar(job: job) { runtime.stop(agent.id) }
                        .transition(slideIn)
                } else {
                    VideoStudioPanel(agent: agent, note: draft, disabled: busy, prefill: $studioVideo, references: $studioReferences,
                                     chatVideos: chatVideos) { order, model in
                        sendStudio(order, model: model)
                    }
                    .id(agent.id)
                    .transition(slideIn)
                }
            }
            if showSummaryOffer {
                summaryOffer
                    .transition(slideIn)
            }
            if cleaningDictation || tidiedDictation?.cleaned == draft {
                dictationStatus
                    .transition(.opacity)
            }
            if dictation.isListening, !draft.isEmpty {
                // What was understood so far, while the waves replace the text field.
                Text(draft)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(2)
                    .truncationMode(.head)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .transition(.opacity)
            }
            if hasVideoStudio, let query = mentionQuery {
                let matching = studioReferences.filter { $0.matches(query.text) }
                if !matching.isEmpty {
                    MentionSuggestions(references: matching, selected: min(query.selected, matching.count - 1)) { mentionPick = $0 }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 4)
                        .transition(.opacity.combined(with: .offset(y: 6)))
                }
            }
            VStack(alignment: .leading, spacing: 0) {
            if hasVoiceStudio, VoiceStudioStatus.isShown(voice) {
                VoiceStudioStatus(session: voice)
                    .transition(.opacity)
            }
            HStack(alignment: .bottom, spacing: 6) {
                if dictation.isListening {
                    VoiceWaves(levels: dictation.levels, color: agent.color)
                        .frame(height: 32)
                        .padding(.leading, 12)
                        .contentShape(Rectangle())
                        .onTapGesture { dictation.stop() }
                        .help("Tippen, um das Diktat zu beenden")
                        .accessibilityLabel("Sprachwellen – Diktat läuft")
                        .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .leading)))
                } else if hasVideoStudio {
                    // "@Video", "@Person 1" … point at the studio's files; hovering one shows it.
                    MentionTextEditor(text: $draft,
                                      placeholder: busy ? "\(agent.name) arbeitet … ⌘. stoppt" : "Nachricht an \(agent.name) – @ für Referenzen, ⇧↩ für neue Zeile",
                                      references: studioReferences, disabled: busy,
                                      query: $mentionQuery, pick: $mentionPick, onSubmit: send)
                        .transition(.opacity)
                } else {
                    // Grows up to about ten lines, then scrolls (wheel, trackpad, scroll bar); typing keeps the end in view.
                    ScrollViewReader { composerScroll in
                    ScrollView(.vertical) {
                        TextField(placeholder, text: $draft, axis: .vertical)
                            .textFieldStyle(.plain)
                            .font(.system(size: 15))
                            .focused($composerFocused)
                            .onSubmit(send)
                            .disabled(composerLocked)
                            .opacity(composerLocked ? 0.45 : 1)
                            .padding(.leading, 12)
                            .padding(.trailing, 4)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Color.clear.frame(height: 0).id("composerEnd")
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .frame(maxHeight: 216)
                    .fixedSize(horizontal: false, vertical: true)
                    .onChange(of: draft) { old, new in
                        // Typing or pasting at the end keeps the end in view; edits further up leave the view alone.
                        guard new.count > old.count, new.hasPrefix(old) else { return }
                        DispatchQueue.main.async { composerScroll.scrollTo("composerEnd", anchor: .bottom) }
                    }
                    }
                    .transition(.opacity)
                }

                if !hasVoiceStudio {
                    composerButtons(canSend: canSend)
                }
            }
            if hasVoiceStudio {
                VoiceStudioBar(session: voice, text: draft) {
                    composerButtons(canSend: canSend)
                }
                .padding(.top, 4)
            }
            }
            .padding(6)
            .raised(in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(Color.black.opacity(busy ? 0.18 : 0)).allowsHitTesting(false))
            .animation(Theme.easeEnter, value: canSend)
            .animation(Theme.easeEnter, value: busy)
            .animation(Theme.easeEnter, value: dictation.isListening)
            .animation(.easeOut(duration: 0.2), value: cleaningDictation)

            if recordsVoice {
                Text(voiceFooter)
                    .font(.system(size: 12).monospacedDigit())
                    .foregroundStyle(Theme.muted)
            } else {
                HStack(spacing: 6) {
                    ProviderLogo(provider: ModelCatalog.provider(for: agent.modelID), size: 12)
                    Text("\(ModelCatalog.displayName(for: agent.modelID)) · \(agent.effort.label)")
                }
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
            }
        }
        .frame(maxWidth: 760)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.top, 12)
        .padding(.bottom, 16)
        .animation(Theme.easeEnter, value: runtime.errors[agent.id])
        .animation(Theme.easeEnter, value: showSummaryOffer)
        .animation(Theme.easeEnter, value: runtime.approvals[agent.id]?.id)
        .animation(Theme.easeEnter, value: runtime.plans[agent.id]?.id)
        .animation(Theme.easeEnter, value: attachments)
        .animation(Theme.easeEnter, value: images)
        .animation(Theme.easeEnter, value: runtime.videoJobs[agent.id] != nil)
        .animation(Theme.easeEnter, value: voice.recording)
        .animation(Theme.easeEnter, value: voice.mode)
        .task(id: agent.id) { if hasVoiceStudio { voice.load(agent) } }
    }

    /// Under a voice agent's composer: what ↩ will do.
    private var voiceFooter: String {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let local = String(localized: "\(voice.model.name) auf deinem Mac · gratis")
        guard !text.isEmpty else { return local }
        return String(localized: "\(text.count) Zeichen · etwa \(Int(voice.estimate(for: text).rounded(.up))) s · ") + local
    }

    /// Attach, dictate, send/stop. In a voice agent's "Einsprechen" mode, send records and stop cancels the recording.
    @ViewBuilder
    private func composerButtons(canSend: Bool) -> some View {
        if !recordsVoice {
            Button { importing = true } label: {
                Image(systemName: "paperclip")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Bilder oder Dateien anhängen – Bilder kannst du auch mit ⌘V einfügen")
            .disabled(busy)
            .opacity(busy ? 0.4 : 1)
            .accessibilityLabel("Dateien anhängen")
        }
        micButton

        if recordsVoice ? voice.recording : busy {
            Button {
                if recordsVoice { voice.cancel() } else { runtime.stop(agent.id) }
            } label: {
                Image(systemName: "stop.fill")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.ink)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.primaryFill))
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .keyboardShortcut(".", modifiers: .command)
            .help(recordsVoice ? "Aufnahme abbrechen (⌘.)" : "Antwort stoppen (⌘.)")
            .accessibilityLabel(recordsVoice ? "Aufnahme abbrechen" : "Antwort stoppen")
            .transition(.scale(scale: 0.9).combined(with: .opacity))
        } else {
            Button(action: send) {
                Image(systemName: recordsVoice ? "waveform" : "arrow.up")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(canSend ? Theme.ink : Theme.muted)
                    .contentTransition(.symbolEffect(.replace))
                    .frame(width: 32, height: 32)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(canSend ? Theme.accent : Theme.raisedHover)
                    )
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .disabled(!canSend)
            .keyboardShortcut(.return, modifiers: .command)
            .help(recordsVoice ? String(localized: "Mit \(voice.voice.name) einsprechen (↩)") : String(localized: "Senden (↩)"))
            .accessibilityLabel(recordsVoice ? "Einsprechen" : "Senden")
            .transition(.scale(scale: 0.9).combined(with: .opacity))
        }
    }

    private var placeholder: String {
        if recordsVoice {
            if voice.needsFirstModel { return String(localized: "Erst oben ein Sprachmodell laden, dann kannst du hier Text einsprechen") }
            return voice.installed ? String(localized: "Text zum Einsprechen, gern mit [lacht] oder [Pause] – ↩ spricht ein, ⇧↩ neue Zeile")
                : String(localized: "Text zum Einsprechen")
        }
        return busy ? String(localized: "\(agent.name) arbeitet … ⌘. stoppt") : String(localized: "Nachricht an \(agent.name) – ⇧↩ für neue Zeile")
    }

    /// The text field is locked while the agent works, except when it's text to record.
    /// Busy agent, or the voice studio has no model yet (it shows the model list first).
    private var composerLocked: Bool { recordsVoice ? voice.needsFirstModel : busy }

    private var imageChips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(images, id: \.self) { url in
                    ImageThumb(url: url, size: CGSize(width: 64, height: 64))
                        .overlay(alignment: .topTrailing) {
                            Button {
                                images.removeAll { $0 == url }
                                try? FileManager.default.removeItem(at: url)
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 8, weight: .semibold))
                                    .foregroundStyle(.white)
                                    .frame(width: 18, height: 18)
                                    .background(Circle().fill(Color.black.opacity(0.7)))
                                    .overlay(Circle().strokeBorder(Color.white.opacity(0.25)))
                            }
                            .buttonStyle(.plain)
                            .offset(x: 5, y: -5)
                            .accessibilityLabel("Bild entfernen")
                        }
                        .transition(.scale(scale: 0.85).combined(with: .opacity))
                }
            }
            .padding(.top, 6)
            .padding(.horizontal, 6)
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: Pasting pictures

    /// ⌘V with a picture on the clipboard attaches it; text still pastes into the field as usual.
    private func installPasteMonitor() {
        guard pasteMonitor == nil else { return }
        pasteMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            // ⇧↩ in the composer: new line instead of sending.
            if flags == .shift, event.keyCode == 36 || event.keyCode == 76, composerFocused,
               let editor = event.window?.firstResponder as? NSTextView, editor.isFieldEditor {
                editor.insertNewlineIgnoringFieldEditor(nil)
                return nil
            }
            guard !busy, flags == .command,
                  event.charactersIgnoringModifiers?.lowercased() == "v",
                  let window = event.window, window.sheetParent == nil, window.attachedSheet == nil,
                  !(window is NSPanel), agent.status != .paused,
                  let pasted = ImageAttachments.fromPasteboard() else { return event }
            addImages(pasted)
            return nil
        }
    }

    /// Files from Finder come as file URLs; pictures from a browser, Photos or a screenshot thumbnail as image data or a file promise.
    private func receiveDrop(_ providers: [NSItemProvider]) {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url, url.isFileURL else { return }
                    Task { @MainActor in attach([url]) }
                }
            } else if let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }) {
                provider.loadFileRepresentation(forTypeIdentifier: type) { file, _ in
                    // The file only lives until this returns: read it now.
                    guard let file, let data = try? Data(contentsOf: file), let image = NSImage(data: data) else { return }
                    Task { @MainActor in addImages([image]) }
                }
            }
        }
    }

    private func removePasteMonitor() {
        if let pasteMonitor { NSEvent.removeMonitor(pasteMonitor) }
        pasteMonitor = nil
    }

    private func addImages(_ pictures: [NSImage]) {
        do {
            for picture in pictures.prefix(10) {
                images.append(try ImageAttachments.save(picture, for: agent))
            }
            composerFocused = true
        } catch {
            runtime.errors[agent.id] = .init(message: error.localizedDescription)
        }
    }

    private var attachmentChips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                ForEach(attachments, id: \.self) { path in
                    HStack(spacing: 6) {
                        Image(systemName: "doc")
                        Text((path as NSString).lastPathComponent).lineLimit(1)
                        Button {
                            attachments.removeAll { $0 == path }
                        } label: {
                            Image(systemName: "xmark").font(.system(size: 9, weight: .semibold))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Anhang entfernen")
                    }
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.secondary)
                    .padding(.horizontal, 10)
                    .frame(height: 28)
                    .raised(in: .rect(cornerRadius: 8))
                }
            }
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Copies the files into the agent's "Wissen" folder and remembers them for the next message.
    private func attach(_ urls: [URL]) {
        let workspace = agent.workspace
        do {
            try workspace.prepare()
            for url in urls {
                if ImageAttachments.isImage(url) {
                    // Pictures go to the model as images, not into the knowledge folder.
                    images.append(try ImageAttachments.save(fileAt: url, for: agent))
                    continue
                }
                var target = workspace.knowledge.appendingPathComponent(url.lastPathComponent)
                var n = 2
                while FileManager.default.fileExists(atPath: target.path) {
                    let base = url.deletingPathExtension().lastPathComponent
                    target = workspace.knowledge.appendingPathComponent("\(base) \(n)").appendingPathExtension(url.pathExtension)
                    n += 1
                }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                try FileManager.default.copyItem(at: url, to: target)
                attachments.append(workspace.relative(target))
            }
        } catch {
            runtime.errors[agent.id] = .init(message: String(localized: "Datei konnte nicht übernommen werden: \(error.localizedDescription)"))
        }
    }

    private func errorBanner(_ error: AgentRuntime.RuntimeError) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(Theme.error)
            Text(error.message)
                .font(.system(size: 13))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
            Spacer(minLength: 8)
            if error.needsKey {
                SettingsLink { Text("Einstellungen") }
                    .buttonStyle(.plain)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.accentSoft)
            } else if currentChat?.sortedMessages.last?.role == .user {
                Button("Nochmal") { retry() }
                    .buttonStyle(.plain)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.accentSoft)
            }
            Button {
                runtime.clearError(agent.id)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Hinweis schließen")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .card()
    }

    private var summaryOfferText: String {
        let rest = String(localized: "Eine Zusammenfassung macht jede weitere Antwort günstiger – der Verlauf bleibt sichtbar.")
        if contextFraction >= AgentRuntime.summaryThreshold {
            return String(localized: "Dieser Chat ist zu \(contextPercent) % voll.") + " " + rest
        }
        let thousands = (currentChat?.estimatedTokens ?? 0) / 1_000
        return String(localized: "Dieser Chat ist schon rund \(thousands.formatted()).000 Tokens lang, und jede Antwort schickt ihn ganz mit.") + " " + rest
    }

    private var summaryOffer: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "text.append")
                .foregroundStyle(Theme.secondary)
            Text(summaryOfferText)
                .font(.system(size: 13))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Button("Zusammenfassen", action: summarizeChat)
                .buttonStyle(.plain)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.accentSoft)
            Button {
                if let chat = currentChat { summaryOfferDismissed = (chat.id, chat.estimatedTokens) }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Hinweis schließen")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .card()
    }

    /// Dictation: tap to talk, tap again (or pause 2.5 s) to stop. Pulses with the voice level.
    private var micButton: some View {
        let on = dictation.isListening
        return Button(action: toggleDictation) {
            ZStack {
                if on {
                    Circle()
                        .fill(agent.color.opacity(0.22))
                        .scaleEffect(reduceMotion ? 1 : 0.75 + dictation.level * 0.45)
                        .animation(.easeOut(duration: 0.12), value: dictation.level)
                }
                Image(systemName: on ? "mic.fill" : "mic")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(on ? agent.color : Theme.muted)
                    .contentTransition(.symbolEffect(.replace))
            }
            .frame(width: 32, height: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .keyboardShortcut("d", modifiers: [.command, .shift])
        .help(on ? "Diktat beenden" : "Diktieren (⇧⌘D)")
        .accessibilityLabel(on ? "Diktat beenden" : "Diktieren")
        .disabled(busy)
    }

    private func toggleDictation() {
        if dictation.isListening {
            dictation.stop()
            return
        }
        Speaker.shared.stop()
        let base = draft.trimmingCharacters(in: .whitespaces)
        draftBeforeDictation = base
        tidiedDictation = nil
        dictation.vocabulary = SmartDictation.vocabulary(in: context)
        cleanup.prepare()
        var heard = ""
        Task {
            await dictation.start(update: { transcript in
                heard = transcript
                draft = Self.joined(base, transcript)
            }, done: {
                tidyDictation(base: base, heard: heard)
            })
            if let problem = dictation.problem {
                runtime.errors[agent.id] = .init(message: problem)
            }
        }
    }

    private static func joined(_ base: String, _ text: String) -> String {
        base.isEmpty ? text : base + " " + text
    }

    /// After dictation: Piko turns what was heard into what was meant (Settings → Diktieren).
    /// Typing or sending in the meantime wins; the tidy text is then dropped.
    private func tidyDictation(base: String, heard: String) {
        let raw = heard.trimmingCharacters(in: .whitespacesAndNewlines)
        let before = Self.joined(base, raw)
        guard !raw.isEmpty, draft == before else { return }
        cleaningDictation = cleanup.willClean(raw, appBundleID: nil)
        Task {
            let cleaned = await cleanup.clean(raw, appBundleID: nil, vocabulary: dictation.vocabulary)
            cleaningDictation = false
            guard draft == before, cleaned != raw else { return }
            let after = Self.joined(base, cleaned)
            draft = after
            tidiedDictation = (before, after)
        }
    }

    /// "Piko räumt auf …" while tidying, then "Aufgeräumt · Original" until the text is edited.
    private var dictationStatus: some View {
        HStack(spacing: 6) {
            Image(systemName: "wand.and.sparkles")
                .symbolEffect(.pulse, isActive: cleaningDictation && !reduceMotion)
            if cleaningDictation {
                Text("Piko räumt dein Diktat auf …")
            } else {
                Text("Diktat aufgeräumt")
                Button("Original") {
                    if let raw = tidiedDictation?.raw { draft = raw }
                    tidiedDictation = nil
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.accentSoft)
                .help("Den Text so einsetzen, wie er erkannt wurde")
            }
        }
        .font(.system(size: 12))
        .foregroundStyle(Theme.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
    }

    // MARK: Actions

    private func newChat() -> Chat {
        let chat = Chat()
        context.insert(chat)
        chat.agent = agent
        chatID = chat.id
        return chat
    }

    private func send() {
        dictation.stop()
        if recordsVoice {
            voice.record(draft, workspace: agent.workspace) { file, name, model, text in
                addRecording(file, voice: name, engine: model, text: text)
            }
            return
        }
        var text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !attachments.isEmpty || !images.isEmpty, !busy else { return }
        if !attachments.isEmpty {
            let list = attachments.map { "📎 \($0)" }.joined(separator: "\n")
            text = text.isEmpty ? "Ich habe dir Dateien gegeben:\n\(list)" : "\(text)\n\n\(list)"
            attachments = []
        }
        let chat = currentChat ?? newChat()

        let message = Message(role: .user, text: text)
        message.imageURLs = images
        images = []
        context.insert(message)
        message.chat = chat
        chat.updatedAt = .now
        if chat.title == "Neuer Chat" { chat.title = text.isEmpty ? String(localized: "Bild") : String(text.prefix(40)) }
        draft = ""
        try? context.save()

        runtime.respond(agent: agent, chat: chat, context: context)
    }

    /// "Generieren" in the video studio: one message with everything the agent needs, then the progress bar takes over.
    private func sendStudio(_ order: VideoStudio.Order, model: VideoStudio.Model) {
        dictation.stop()
        guard !busy else { return }
        let chat = currentChat ?? newChat()
        let message = Message(role: .user, text: VideoStudio.prompt(for: order, model: model))
        message.detail = VideoStudio.detail(for: order)
        context.insert(message)
        message.chat = chat
        chat.updatedAt = .now
        if chat.title == "Neuer Chat" {
            chat.title = order.note.isEmpty ? String(localized: "Video mit \(model.name)") : String(order.note.prefix(40))
        }
        draft = ""
        try? context.save()
        runtime.beginVideoJob(agent.id, model: model)
        if runtime.respond(agent: agent, chat: chat, context: context) == nil { runtime.cancelVideoJob(agent.id) }
    }

    /// A recording from the voice studio: a voice note in the chat (the agent's history skips it).
    private func addRecording(_ file: URL, voice: String, engine: String, text: String) {
        let chat = currentChat ?? newChat()
        let row = Message(role: .tool, text: String(localized: "Eingesprochen mit \(voice) · \(engine)"))
        row.icon = "waveform"
        row.detail = text
        row.imageURLs = [file]
        context.insert(row)
        row.chat = chat
        chat.updatedAt = .now
        if chat.title == "Neuer Chat" { chat.title = String(text.prefix(40)) }
        if draft.trimmingCharacters(in: .whitespacesAndNewlines) == text { draft = "" }
        try? context.save()
    }

    private func takeRequestedChat() {
        guard let id = AppRouter.shared.openChatID, agent.chats.contains(where: { $0.id == id }) else { return }
        chatID = id
        AppRouter.shared.openChatID = nil
    }

    private func retry() {
        guard let chat = currentChat else { return }
        runtime.respond(agent: agent, chat: chat, context: context)
    }
}

struct MessageRow: View {
    let message: Message
    let agent: Agent
    /// Called while an auto-read answer grows, so the list can follow it.
    var onGrow: () -> Void = {}
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var fades = WordFades()
    @Environment(\.useTextInVoiceStudio) private var useTextInVoiceStudio
    /// Tool rows: diff or command output unfolded.
    @State private var showDetail = false

    /// Tool rows of a helper agent store its colour as "orb:#RRGGBB" ("ghost:" in rows saved before the orb redesign).
    static func orbColor(_ icon: String) -> String? {
        for prefix in ["orb:", "ghost:"] where icon.hasPrefix(prefix) {
            return String(icon.dropFirst(prefix.count))
        }
        return nil
    }

    private var meta: String? {
        guard let id = message.modelID else { return nil }
        var parts = [(message.autoRouted ? "Auto · " : "") + ModelCatalog.displayName(for: id)]
        if message.costUSD > 0 {
            let cost = message.costUSD < 0.001 ? "< 0,001" : message.costUSD.formatted(.number.precision(.significantDigits(1...2)))
            parts.append(cost + " $")
        }
        if message.outputTokens > 0 {
            parts.append("\(message.inputTokens.formatted()) → \(message.outputTokens.formatted()) Tokens")
        }
        return parts.joined(separator: " · ")
    }

    /// Inline Markdown (bold, italic, code, links); block structure stays as plain lines.
    private var markdown: AttributedString { MarkdownText.inline(message.text) }

    var body: some View {
        switch message.role {
        case .user:
            VStack(alignment: .trailing, spacing: 6) {
                if !message.imagesRaw.isEmpty {
                    HStack(spacing: 6) {
                        Spacer(minLength: 80)
                        ForEach(message.imageURLs, id: \.self) { url in
                            Button {
                                NSWorkspace.shared.open(url)
                            } label: {
                                ImageThumb(url: url, size: CGSize(width: message.imageURLs.count == 1 ? 260 : 130,
                                                                  height: message.imageURLs.count == 1 ? 200 : 110), fit: message.imageURLs.count == 1)
                            }
                            .buttonStyle(.plain)
                            .help("In Vorschau öffnen")
                        }
                    }
                }
                if let order = VideoStudio.order(fromDetail: message.detail) {
                    StudioOrderCard(order: order, workspace: agent.workspace)
                } else if !message.text.isEmpty {
                    userBubble
                }
            }
        case .tool:
            VStack(alignment: .leading, spacing: 6) {
                toolCapsule
                if !message.imagesRaw.isEmpty {
                    let urls = message.imageURLs
                    let audio = urls.filter(Waveform.isAudio)
                    if audio.count < urls.count {
                        // show_images: a gallery; `detail` holds the captions, one per line.
                        ImageGallery(urls: urls.filter { !Waveform.isAudio($0) }, captions: message.detail.components(separatedBy: "\n"))
                            .padding(.leading, 42)
                            .padding(.top, 16)
                            .padding(.bottom, 4)
                    }
                    if !audio.isEmpty {
                        // Voiceovers and other audio: messenger-style voice notes.
                        VoiceNoteList(urls: audio)
                            .padding(.leading, 42)
                            .padding(.top, 10)
                            .padding(.bottom, 4)
                    }
                } else if let cards = ResultCards.from(detail: message.detail) {
                    ResultCardGrid(cards: cards)
                        .padding(.leading, 42)
                        .padding(.top, 16)
                        .padding(.bottom, 4)
                } else if showDetail, !message.detail.isEmpty {
                    DiffText(text: message.detail, maxHeight: 280)
                        .padding(.leading, 42)
                        .padding(.top, 6)
                        .transition(.opacity)
                }
            }
        case .system:
            summaryRow
        default:
            assistantRow
        }
    }

    /// A summary: a divider line; older messages above it are no longer sent. Click to read it.
    private var summaryRow: some View {
        VStack(spacing: 10) {
            Button {
                withAnimation(Theme.easeEnter) { showDetail.toggle() }
            } label: {
                HStack(spacing: 10) {
                    Rectangle().fill(Theme.hairline).frame(height: 1)
                    HStack(spacing: 6) {
                        Image(systemName: "text.append")
                            .foregroundStyle(Theme.muted)
                        Text("Chat zusammengefasst")
                            .foregroundStyle(Theme.secondary)
                        if let meta {
                            Text("· " + meta)
                                .foregroundStyle(Theme.faint)
                        }
                        Image(systemName: "chevron.right")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(Theme.faint)
                            .rotationEffect(.degrees(showDetail ? 90 : 0))
                    }
                    .font(.system(size: 12))
                    .lineLimit(1)
                    .fixedSize()
                    Rectangle().fill(Theme.hairline).frame(height: 1)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(String(localized: "Ältere Nachrichten oben zählen nicht mehr zum Kontext. Klicken, um die Zusammenfassung zu lesen."))
            if showDetail {
                MarkdownText(text: message.text)
                    .padding(16)
                    .card()
                    .transition(.opacity)
            }
        }
        .padding(.vertical, 4)
    }

    private var userBubble: some View {
            HStack {
                Spacer(minLength: 80)
                Text(markdown)
                    .font(.system(size: 15))
                    .lineSpacing(2)
                    .foregroundStyle(Theme.text)
                    .textSelection(.enabled)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(Theme.raised)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(Theme.hairline, lineWidth: 1)
                    )
            }
    }

    private var toolCapsule: some View {
        let expandable = !message.detail.isEmpty && message.imagesRaw.isEmpty && !message.detail.hasPrefix(ResultCards.marker)
        return Button {
            guard expandable else { return }
            withAnimation(Theme.easeEnter) { showDetail.toggle() }
        } label: {
            HStack(spacing: 8) {
                if let hex = Self.orbColor(message.icon) {
                    // A helper agent at work: its orb in its colour.
                    OrbView(color: Color(hex: hex), mood: .idle, size: 18, animated: false)
                        .frame(width: 18, height: 18)
                } else {
                    Image(systemName: message.icon.isEmpty ? "wrench.and.screwdriver" : message.icon)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .frame(width: 18)
                }
                Text(message.text)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if expandable {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(Theme.faint)
                        .rotationEffect(.degrees(showDetail ? 90 : 0))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        .help(expandable ? String(localized: "Details zeigen") : "")
        .padding(.leading, 42)
        .padding(.vertical, -8)
    }

    @ViewBuilder private var assistantRow: some View {
            HStack(alignment: .top, spacing: 12) {
                OrbView(agent: agent, mood: .idle, size: 30, animated: false)
                    .frame(width: 30, height: 30)
                VStack(alignment: .leading, spacing: 6) {
                    if Speaker.shared.revealID == message.id {
                        revealingText
                    } else {
                        MarkdownText(text: message.text)
                    }
                    if let meta {
                        HStack(spacing: 8) {
                            Text(meta)
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.faint)
                            SpeakButton(message: message, voice: agent.voiceID, rate: agent.speechRate)
                            if let useTextInVoiceStudio {
                                Button {
                                    useTextInVoiceStudio(Notifier.plain(message.text))
                                } label: {
                                    Label("Ins Studio", systemImage: "waveform.badge.mic")
                                        .font(.system(size: 12))
                                        .foregroundStyle(Theme.secondary)
                                }
                                .buttonStyle(.plain)
                                .help("Text ins Eingabefeld übernehmen, um ihn im Voice-Studio einzusprechen")
                            }
                        }
                    }
                }
                Spacer(minLength: 40)
            }
    }
}

extension MessageRow {
    /// The answer as far as the voice has got, word by word.
    private var revealingText: some View {
        let full = markdown
        let total = full.characters.count
        // 30 fps is plenty for word fades and keeps long read-alouds cheap.
        return TimelineView(.animation(minimumInterval: 1.0 / 30)) { timeline in
            let shown = Self.wordEnd(in: full, near: Int(Speaker.shared.revealFraction(for: message.id) * Double(total)))
            Group {
                if shown == 0 {
                    Text("…").foregroundStyle(Theme.muted)
                } else {
                    Text(fades.text(full, shown: shown, now: timeline.date, animated: !reduceMotion))
                        .foregroundStyle(Theme.text)
                }
            }
            .font(.system(size: 15))
            .lineSpacing(3)
            .onChange(of: shown) { onGrow() }
        }
    }

    /// Fade-in for new words: each step of revealed text gets the moment it appeared.
    final class WordFades {
        /// Text up to here is fully visible.
        private var settled = 0
        /// Newer steps that are still fading in.
        private var steps: [(end: Int, at: Date)] = []
        static let duration = 0.45

        func text(_ full: AttributedString, shown: Int, now: Date, animated: Bool) -> AttributedString {
            if shown > (steps.last?.end ?? settled) { steps.append((shown, now)) }
            // Steps that have finished fading join the settled part.
            while let first = steps.first, now.timeIntervalSince(first.at) >= Self.duration {
                settled = first.end
                steps.removeFirst()
            }
            var result = AttributedString(full[full.startIndex..<full.index(full.startIndex, offsetByCharacters: shown)])
            guard animated else { return result }
            var start = min(settled, shown)
            for step in steps where step.end <= shown && step.end > start {
                let progress = min(1, now.timeIntervalSince(step.at) / Self.duration)
                let eased = 1 - (1 - progress) * (1 - progress)
                let from = result.index(result.startIndex, offsetByCharacters: start)
                let to = result.index(result.startIndex, offsetByCharacters: step.end)
                result[from..<to].foregroundColor = Theme.text.opacity(eased)
                start = step.end
            }
            return result
        }
    }

    /// Rounds up to the end of the current word, so words never appear half.
    fileprivate static func wordEnd(in text: AttributedString, near count: Int) -> Int {
        let characters = text.characters
        guard count > 0 else { return 0 }
        guard count < characters.count else { return characters.count }
        var index = characters.index(characters.startIndex, offsetBy: count)
        var end = count
        while index < characters.endIndex, !characters[index].isWhitespace {
            index = characters.index(after: index)
            end += 1
        }
        return end
    }
}

/// Live voice waves while dictating: the newest level on the right, older ones drift left.
struct VoiceWaves: View {
    let levels: [Double]
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Canvas { context, size in
            let count = levels.count
            let gap: CGFloat = 3
            let width = max(2, (size.width - gap * CGFloat(count - 1)) / CGFloat(count))
            let mid = size.height / 2
            for (index, raw) in levels.enumerated() {
                // Softer at the edges, full height in the middle-right where speech arrives.
                let position = Double(index) / Double(max(1, count - 1))
                let taper = 0.35 + 0.65 * sin(position * .pi * 0.92 + 0.12)
                let level = reduceMotion ? min(raw, 0.3) : raw
                let height = max(3, CGFloat(sqrt(level) * taper) * size.height * 0.95)
                let x = CGFloat(index) * (width + gap)
                let bar = CGRect(x: x, y: mid - height / 2, width: width, height: height)
                let fade = 0.25 + 0.75 * position
                context.fill(Path(roundedRect: bar, cornerRadius: width / 2), with: .color(color.opacity(fade)))
            }
        }
    }
}

/// Ask-before-acting card above the composer: what the agent wants to change, with a preview.
struct ApprovalCard: View {
    let approval: AgentRuntime.Approval
    let agent: Agent
    let decide: (AgentRuntime.Decision) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                OrbView(agent: agent, mood: .waiting, size: 34)
                    .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 2) {
                    Text(approval.title)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Text(approval.detail)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }
            }
            if let preview = approval.preview {
                DiffText(text: preview, maxHeight: 220)
            }
            HStack(spacing: 8) {
                Spacer()
                Button("Ablehnen") { decide(.deny) }
                    .keyboardShortcut(.escape, modifiers: [])
                if approval.canAlwaysAllow {
                    Button("Immer erlauben") { decide(.always) }
                        .help("\(agent.name) darf das ab jetzt ohne Nachfrage (im Agent-Editor umstellbar).")
                }
                Button("Erlauben") { decide(.allow) }
                    .buttonStyle(.primary)
                    .keyboardShortcut(.return, modifiers: [.command, .shift])
            }
            .controlSize(.regular)
        }
        .padding(16)
        .card(radius: 14)
        .accessibilityElement(children: .contain)
    }
}

/// Small "read aloud" toggle next to an answer's meta line.
private struct SpeakButton: View {
    let message: Message
    let voice: String
    let rate: Double
    private var speaker: Speaker { Speaker.shared }

    var body: some View {
        let on = speaker.speakingID == message.id
        Button {
            speaker.toggle(message.text, id: message.id, voice: VoiceCatalog.shared.resolve(voice), rate: rate)
        } label: {
            Group {
                if on, speaker.preparing {
                    AILoader(size: 3)
                        .foregroundStyle(Theme.accentSoft)
                } else {
                    Image(systemName: on ? "stop.circle.fill" : "speaker.wave.2")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(on ? Theme.accentSoft : Theme.faint)
                        .contentTransition(.symbolEffect(.replace))
                }
            }
            .frame(width: 18, height: 18)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(on ? "Vorlesen stoppen" : "Vorlesen")
        .accessibilityLabel(on ? "Vorlesen stoppen" : "Vorlesen")
    }
}

/// Monospaced block for diffs and commands: "+" lines green, "−" lines red, "$" commands highlighted.
struct DiffText: View {
    let text: String
    var maxHeight: CGFloat = 220

    private var styled: AttributedString {
        var result = AttributedString()
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        for (index, line) in lines.enumerated() {
            var part = AttributedString(String(line) + (index < lines.count - 1 ? "\n" : ""))
            if line.hasPrefix("+ ") {
                part.foregroundColor = Color(red: 0.45, green: 0.85, blue: 0.55)
                part.backgroundColor = Color.green.opacity(0.08)
            } else if line.hasPrefix("− ") {
                part.foregroundColor = Color(red: 1.0, green: 0.5, blue: 0.5)
                part.backgroundColor = Color.red.opacity(0.08)
            } else if line.hasPrefix("$ ") {
                part.foregroundColor = Theme.textStrong
            } else {
                part.foregroundColor = Theme.secondary
            }
            result += part
        }
        return result
    }

    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            Text(styled)
                .font(.system(size: 12, design: .monospaced))
                .lineSpacing(1.5)
                .fixedSize(horizontal: true, vertical: false)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
                .padding(10)
        }
        .frame(maxHeight: maxHeight)
        .fixedSize(horizontal: false, vertical: true)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.black.opacity(0.3)))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.hairline))
    }
}

/// A picture from disk, loaded off the main thread: square-cropped thumbnail, or fitted (`fit`) for a single big one.
struct ImageThumb: View {
    let url: URL
    let size: CGSize
    var fit = false
    @State private var image: NSImage?

    var body: some View {
        Group {
            if let image {
                if fit {
                    Image(nsImage: image)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: size.width, maxHeight: size.height)
                } else {
                    Image(nsImage: image)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: size.width, height: size.height)
                }
            } else {
                Rectangle().fill(Color.white.opacity(0.06))
                    .frame(width: fit ? size.width * 0.6 : size.width, height: fit ? size.height * 0.6 : size.height)
                    .overlay(Image(systemName: "photo").foregroundStyle(Theme.faint))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.hairline))
        .task(id: url) {
            let path = url.path
            let maxSide = max(size.width, size.height) * 2
            image = await Task.detached { () -> NSImage? in
                guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
                      let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                        kCGImageSourceCreateThumbnailFromImageAlways: true,
                        kCGImageSourceThumbnailMaxPixelSize: maxSide,
                        kCGImageSourceCreateThumbnailWithTransform: true,
                      ] as CFDictionary) else { return nil }
                return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
            }.value
        }
        .accessibilityLabel("Bild")
    }
}

/// An answer's text: inline Markdown as before, plus Markdown tables drawn as real tables.
struct MarkdownText: View {
    let text: String

    enum Block {
        case text(String)
        case table(header: [String], rows: [[String]], alignments: [HorizontalAlignment])
        case code(String, language: String)
    }

    var body: some View {
        let blocks = Self.blocks(text)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                switch block {
                case .text(let part):
                    Text(Self.inline(part))
                        .font(.system(size: 15))
                        .lineSpacing(3)
                        .foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                case let .table(header, rows, alignments):
                    MarkdownTable(header: header, rows: rows, alignments: alignments)
                case let .code(code, language):
                    CodeBlock(code: code, language: language)
                }
            }
        }
    }

    /// Inline Markdown (bold, italic, code, links) keeping line breaks; headings ("### Titel") become bold lines.
    static func inline(_ source: String) -> AttributedString {
        let text = source.split(separator: "\n", omittingEmptySubsequences: false).map { line -> String in
            let trimmed = line.drop { $0 == " " }
            guard trimmed.hasPrefix("#") else { return String(line) }
            let title = trimmed.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces)
            return title.isEmpty ? String(line) : "**\(title)**"
        }.joined(separator: "\n")
        return (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(source)
    }

    /// "| a | b |" → ["a", "b"]; "\\|" stays a literal bar.
    static func cells(_ line: String) -> [String] {
        var row = line.trimmingCharacters(in: .whitespaces)
        if row.hasPrefix("|") { row.removeFirst() }
        if row.hasSuffix("|") && !row.hasSuffix("\\|") { row.removeLast() }
        let placeholder = "\u{1F}"
        return row.replacingOccurrences(of: "\\|", with: placeholder)
            .split(separator: "|", omittingEmptySubsequences: false)
            .map { $0.replacingOccurrences(of: placeholder, with: "|").trimmingCharacters(in: .whitespaces) }
    }

    /// "|---|:---:|--:|" → alignments, or nil when the line isn't a table divider.
    static func divider(_ line: String) -> [HorizontalAlignment]? {
        let parts = cells(line)
        guard line.contains("-"), !parts.isEmpty else { return nil }
        var result: [HorizontalAlignment] = []
        for part in parts {
            let core = part.trimmingCharacters(in: CharacterSet(charactersIn: ":"))
            guard !core.isEmpty, core.allSatisfy({ $0 == "-" }) else { return nil }
            let left = part.hasPrefix(":"), right = part.hasSuffix(":")
            result.append(left && right ? .center : right ? .trailing : .leading)
        }
        return result
    }

    /// Splits the text into plain parts and tables (a header row, a divider row, then rows containing "|").
    static func blocks(_ text: String) -> [Block] {
        let lines = text.components(separatedBy: "\n")
        var blocks: [Block] = []
        var pending: [String] = []
        func flushText() {
            let part = pending.joined(separator: "\n").trimmingCharacters(in: .newlines)
            if !part.isEmpty { blocks.append(.text(part)) }
            pending = []
        }
        var i = 0
        while i < lines.count {
            let line = lines[i]
            // ``` fenced block (an unfinished one while streaming runs to the end).
            let fence = line.trimmingCharacters(in: .whitespaces)
            if fence.hasPrefix("```") {
                flushText()
                let language = String(fence.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var body: [String] = []
                var j = i + 1
                while j < lines.count, !lines[j].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                    body.append(lines[j])
                    j += 1
                }
                blocks.append(.code(body.joined(separator: "\n"), language: language))
                i = j + 1
                continue
            }
            if line.contains("|"), i + 1 < lines.count, let aligns = divider(lines[i + 1]) {
                let header = cells(line)
                if header.count == aligns.count || abs(header.count - aligns.count) <= 1 {
                    var rows: [[String]] = []
                    var j = i + 2
                    while j < lines.count, lines[j].contains("|"), !lines[j].trimmingCharacters(in: .whitespaces).isEmpty {
                        rows.append(cells(lines[j]))
                        j += 1
                    }
                    flushText()
                    let columns = max(header.count, rows.map(\.count).max() ?? 0)
                    func pad(_ row: [String]) -> [String] { row + Array(repeating: "", count: max(0, columns - row.count)) }
                    let alignments = (0..<columns).map { $0 < aligns.count ? aligns[$0] : .leading }
                    blocks.append(.table(header: pad(header), rows: rows.map { Array(pad($0).prefix(columns)) }, alignments: alignments))
                    i = j
                    continue
                }
            }
            pending.append(line)
            i += 1
        }
        flushText()
        return blocks
    }
}

/// A Markdown table: bold header, divider lines, zebra rows; scrolls sideways when it is wider than the chat.
struct MarkdownTable: View {
    let header: [String]
    let rows: [[String]]
    let alignments: [HorizontalAlignment]

    private func cell(_ text: String, bold: Bool, column: Int, shade: Double) -> some View {
        Text(MarkdownText.inline(text))
            .font(.system(size: 13, weight: bold ? .semibold : .regular))
            .foregroundStyle(bold ? Theme.textStrong : Theme.text)
            .multilineTextAlignment(alignments[column] == .trailing ? .trailing : alignments[column] == .center ? .center : .leading)
            // Short cells stay on one line; long ones wrap at a readable width.
            .fixedSize(horizontal: text.count <= 48, vertical: true)
            .frame(maxWidth: text.count <= 48 ? nil : 340, alignment: Alignment(horizontal: alignments[column], vertical: .center))
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    ForEach(header.indices, id: \.self) { column in
                        cell(header[column], bold: true, column: column, shade: 0)
                            .gridColumnAlignment(alignments[column])
                    }
                }
                Rectangle().fill(Color.white.opacity(0.18)).frame(height: 1)
                ForEach(rows.indices, id: \.self) { index in
                    if index > 0 { Rectangle().fill(Theme.hairline).frame(height: 1) }
                    GridRow {
                        ForEach(rows[index].indices, id: \.self) { column in
                            cell(rows[index][column], bold: false, column: column, shade: index % 2 == 1 ? 0.025 : 0)
                        }
                    }
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .background(Color.white.opacity(0.03))
            .clipShape(shape)
            .overlay(shape.strokeBorder(Color.white.opacity(0.1)))
            .padding(1)
        }
        .scrollIndicators(.automatic)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Tabelle mit \(rows.count) Zeilen")
    }
}

/// A fenced code block: monospaced, keeps its line breaks, scrolls sideways, with a copy button.
struct CodeBlock: View {
    let code: String
    let language: String
    @State private var copied = false

    private var isProse: Bool { ["", "text", "txt", "plain", "plaintext", "markdown", "md"].contains(language.lowercased()) }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? String(localized: "Text") : language)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Theme.faint)
                Spacer()
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(code, forType: .string)
                    copied = true
                    Task {
                        try? await Task.sleep(for: .seconds(1.5))
                        copied = false
                    }
                } label: {
                    Label(copied ? "Kopiert" : "Kopieren", systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(copied ? Theme.thinking : Theme.secondary)
                        .contentTransition(.symbolEffect(.replace))
                }
                .buttonStyle(.plain)
                .help("In die Zwischenablage kopieren")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Color.white.opacity(0.05))
            if isProse {
                // Plain text (e.g. a message to copy) wraps like normal text.
                Text(code)
                    .font(.system(size: 13))
                    .lineSpacing(3)
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                    .padding(12)
            } else {
                ScrollView(.horizontal) {
                    Text(code)
                        .font(.system(size: 13, design: .monospaced))
                        .lineSpacing(2)
                        .foregroundStyle(Theme.text)
                        .fixedSize(horizontal: true, vertical: true)
                        .textSelection(.enabled)
                        .padding(12)
                }
                .scrollIndicators(.automatic)
            }
        }
        .background(Color.black.opacity(0.3))
        .clipShape(shape)
        .overlay(shape.strokeBorder(Theme.hairline))
    }
}
