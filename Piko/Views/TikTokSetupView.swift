import AppKit
import SwiftData
import SwiftUI
import UniformTypeIdentifiers

/// The setup of a TikTok project in seven steps, shown instead of the lead's chat until it's done. Opened again from
/// the project's settings it starts filled in, lets you jump to any step and saves only on "Sichern".
struct TikTokSetupView: View {
    @Bindable var agent: Agent
    let folder: AgentFolder

    @State private var draft: TikTokProject
    @State private var step: Int
    /// Moving forward or back, for the direction of the slide.
    @State private var forward = true
    /// Reference pictures taken out while editing; deleted on save (so "Abbrechen" keeps them).
    @State private var removedReferences: [String] = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private let editing: Bool
    private var store: TikTokProjects { TikTokProjects.shared }

    static let stepCount = 7
    /// The most reference pictures during the first setup; more can be added later.
    static let firstReferenceLimit = 3

    init(agent: Agent, folder: AgentFolder, initial: TikTokProject) {
        self.agent = agent
        self.folder = folder
        editing = initial.setupComplete
        var initial = initial
        // Projects set up before the AI step: start their settings with the recommendation.
        if initial.setupComplete {
            if initial.storyModel.isEmpty { initial.storyModel = TikTokAI.recommendedStory(for: initial).modelID }
            if TikTokAI.videoModel(initial.videoModel) == nil { initial.videoModel = TikTokAI.recommendedVideo(for: initial).modelID }
        }
        _draft = State(initialValue: initial)
        _step = State(initialValue: initial.setupComplete ? 0 : min(max(initial.setupStep, 0), Self.stepCount - 1))
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.hairline).frame(height: 1)
            ZStack {
                content
                    .id(step)
                    .transition(slide)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()
            Rectangle().fill(Theme.hairline).frame(height: 1)
            footer
        }
        .panel()
    }

    private var slide: AnyTransition {
        guard !reduceMotion else { return .opacity }
        return .asymmetric(insertion: .opacity.combined(with: .offset(x: forward ? 24 : -24)),
                           removal: .opacity.combined(with: .offset(x: forward ? -24 : 24)))
    }

    // MARK: Header and footer

    private var header: some View {
        HStack(spacing: 12) {
            OrbView(agent: agent, mood: .listening, size: 42, gaze: true)
                .frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 4) {
                Text(editing ? "Projekt-Einstellungen" : "„\(folder.name)“ einrichten")
                    .font(.display(19, .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text("Schritt \(step + 1) von \(Self.stepCount) · \(Self.stepTitle(step))")
                    .font(.figure(12))
                    .foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 16)
            stepBar
                .frame(maxWidth: 220)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    /// One segment per step; done and current ones can be clicked (all of them when editing).
    private var stepBar: some View {
        HStack(spacing: 4) {
            ForEach(0..<Self.stepCount, id: \.self) { index in
                let reachable = editing || index <= draft.setupStep || index < step
                Button {
                    go(to: index)
                } label: {
                    Capsule()
                        .fill(index == step ? Theme.accent : index < step || editing ? Theme.secondary.opacity(0.6) : Theme.raised)
                        .frame(height: 4)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!reachable || index == step)
                .help(Self.stepTitle(index))
                .accessibilityLabel("Schritt \(index + 1): \(Self.stepTitle(index))")
            }
        }
        .animation(Theme.ease, value: step)
    }

    private var footer: some View {
        HStack(spacing: 8) {
            if editing {
                Button("Abbrechen") {
                    withAnimation(Theme.easeEnter) { store.closeSettings(for: agent) }
                }
                .keyboardShortcut(.cancelAction)
            }
            Spacer()
            if let reason = blocker {
                Text(reason)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
            if step > 0 {
                Button("Zurück") { go(to: step - 1) }
            }
            if step < Self.stepCount - 1 {
                if editing {
                    // While editing "Sichern" is the primary action; "Weiter" only browses.
                    Button("Weiter") { go(to: step + 1) }
                        .disabled(blocker != nil)
                } else {
                    Button("Weiter") { go(to: step + 1) }
                        .buttonStyle(.primary)
                        .keyboardShortcut(.defaultAction)
                        .disabled(blocker != nil)
                }
            }
            if step == Self.stepCount - 1 || editing {
                Button(editing ? "Sichern" : "Fertig", action: finish)
                    .buttonStyle(.primary)
                    .keyboardShortcut(step == Self.stepCount - 1 || editing ? .defaultAction : nil)
                    .disabled(firstBlocked != nil)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    static func stepTitle(_ index: Int) -> String {
        switch index {
        case 0: String(localized: "Thema")
        case 1: String(localized: "Sprache")
        case 2: String(localized: "Stimme")
        case 3: String(localized: "Skripte")
        case 4: String(localized: "Video-Stil")
        case 5: String(localized: "Länge")
        default: String(localized: "KI-Modelle")
        }
    }

    // MARK: Validation and moving

    /// Why the current step can't go on yet.
    private var blocker: String? { reason(for: step) }

    private func reason(for index: Int) -> String? {
        switch index {
        case 0:
            return draft.topic.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? String(localized: "Beschreib kurz dein Thema") : nil
        case 2:
            return draft.voice.isEmpty ? String(localized: "Wähl ein Sprachmodell") : nil
        case 5:
            guard draft.lengthMode == .range, draft.lengthRange == VideoLength.customID else { return nil }
            if draft.lengthMinSeconds <= 0 { return String(localized: "Die Spanne braucht einen Anfang über 0") }
            return draft.lengthMaxSeconds <= draft.lengthMinSeconds ? String(localized: "„bis“ muss größer sein als „von“") : nil
        case 6:
            if ModelCatalog.model(for: draft.storyModel) == nil { return String(localized: "Wähl ein Modell für die Skripte") }
            return TikTokAI.videoModel(draft.videoModel) == nil ? String(localized: "Wähl ein Modell für die Videos") : nil
        case 4:
            switch draft.styleKind {
            case .preset: return draft.stylePreset.isEmpty ? String(localized: "Wähl einen Stil") : nil
            case .custom: return draft.referenceImages.isEmpty ? String(localized: "Mindestens ein Referenzbild") : nil
            }
        default:
            return nil
        }
    }

    /// The first step that still misses something (for "Fertig"/"Sichern").
    private var firstBlocked: Int? { (0..<Self.stepCount).first { reason(for: $0) != nil } }

    private func go(to index: Int) {
        guard index != step else { return }
        // Forward only past filled-in steps.
        if index > step, let blocked = (step..<index).first(where: { reason(for: $0) != nil }) {
            if blocked != step { withAnimation(Theme.easeEnter) { forward = true; step = blocked } }
            return
        }
        forward = index > step
        withAnimation(Theme.easeEnter) { step = index }
        if !editing {
            // Remember how far the setup got, so it opens there again.
            draft.setupStep = max(draft.setupStep, index)
            store.save(draft, for: folder)
        }
    }

    private func finish() {
        if let blocked = firstBlocked {
            go(to: blocked)
            return
        }
        for relative in removedReferences where !draft.referenceImages.contains(relative) {
            store.removeReference(relative, for: folder)
        }
        withAnimation(Theme.easeEnter) {
            store.complete(draft, folder: folder, lead: agent)
            store.closeSettings(for: agent)
        }
    }

    // MARK: Steps

    @ViewBuilder
    private var content: some View {
        switch step {
        case 4:
            VStack(alignment: .leading, spacing: 0) {
                StyleStep(draft: $draft, folder: folder, editing: editing, removed: $removedReferences)
            }
        default:
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    switch step {
                    case 0: TopicStep(topic: $draft.topic)
                    case 1: LanguageStep(language: $draft.language)
                    case 2: VoiceStep(voice: $draft.voice, language: draft.languageEntry)
                    case 3: ScriptStep(mode: $draft.scriptMode)
                    case 5: LengthStep(draft: $draft)
                    default: AIStep(draft: $draft)
                    }
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 32)
                .padding(.vertical, 28)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.never)
        }
    }
}

// MARK: - Step layout

/// The question of a step, its hint and the content below.
private struct StepFrame<Content: View>: View {
    let title: LocalizedStringKey
    var subtitle: LocalizedStringKey?
    var hint: LocalizedStringKey? = "Das kannst du später jederzeit in den Projekt-Einstellungen anpassen."
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 8) {
                Text(title)
                    .font(.display(24, .medium))
                    .foregroundStyle(Theme.text)
                    .fixedSize(horizontal: false, vertical: true)
                if let subtitle {
                    Text(subtitle)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let hint {
                    StepHint(text: hint)
                }
            }
            content
        }
    }
}

private struct StepHint: View {
    let text: LocalizedStringKey

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "info.circle")
                .font(.system(size: 12))
            Text(text)
                .font(.system(size: 12))
                .fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(Theme.muted)
    }
}

// MARK: 1 · Topic

private struct TopicStep: View {
    @Binding var topic: String
    @FocusState private var focused: Bool

    private static let suggestions = [
        "Wissen & Fakten", "Geschichte", "Storytime", "Comedy", "Mystery & Gruselgeschichten", "Motivation",
        "Tech & KI", "Gaming", "Finanzen", "Psychologie", "Natur & Tiere", "Essen & Kochen", "Fitness", "Reisen",
    ]

    var body: some View {
        StepFrame(title: "Worum geht es in deinem TikTok-Account?",
                  subtitle: "Grob reicht: ein Themengebiet oder ein paar Stichworte. Regie richtet Ideen und Skripte danach aus.") {
            VStack(alignment: .leading, spacing: 14) {
                TextField("z. B. Kuriose Fakten aus der Geschichte, locker erzählt", text: $topic, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 16))
                    .lineLimit(2...5)
                    .focused($focused)
                    .padding(14)
                    .raised(in: .rect(cornerRadius: 10))

                Text("Oder als Anfang:")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.muted)
                FlowLayout(spacing: 6) {
                    ForEach(Self.suggestions, id: \.self) { suggestion in
                        let on = topic.localizedCaseInsensitiveContains(suggestion)
                        Button {
                            add(suggestion)
                        } label: {
                            Text(suggestion)
                                .font(.system(size: 13))
                                .foregroundStyle(on ? Theme.text : Theme.secondary)
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(on ? Theme.raisedHover : Theme.card))
                                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressableStyle())
                    }
                }
            }
        }
        .onAppear { focused = true }
    }

    private func add(_ suggestion: String) {
        let current = topic.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !current.localizedCaseInsensitiveContains(suggestion) else { return }
        topic = current.isEmpty ? suggestion : current + ", " + suggestion
    }
}

// MARK: 2 · Language

private struct LanguageStep: View {
    @Binding var language: String
    @State private var open = false
    @State private var search = ""

    private var entry: TikTokLanguage { TikTokLanguage.find(language) }

    private var filtered: [TikTokLanguage] {
        let q = search.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return TikTokLanguage.all }
        return TikTokLanguage.all.filter {
            $0.country.localizedCaseInsensitiveContains(q) || $0.language.localizedCaseInsensitiveContains(q)
                || $0.id.localizedCaseInsensitiveContains(q)
        }
    }

    var body: some View {
        StepFrame(title: "In welcher Sprache sollen die Videos sein?",
                  subtitle: "Wähl das Land, für das du postest. Sprechertext, Untertitel und Stimme richten sich danach.") {
            Button {
                search = ""
                open = true
            } label: {
                HStack(spacing: 14) {
                    Text(entry.flag)
                        .font(.system(size: 30))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.country)
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(Theme.text)
                        Text(entry.language)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                }
                .padding(.horizontal, 16)
                .frame(height: 64)
                .frame(maxWidth: 460)
                .raised(in: .rect(cornerRadius: Theme.radiusCard))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel("Sprache: \(entry.language), \(entry.country)")
            .popover(isPresented: $open, arrowEdge: .bottom) { list }
        }
    }

    private var list: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                TextField("Land oder Sprache suchen", text: $search)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .onSubmit {
                        if let first = filtered.first { pick(first) }
                    }
            }
            .padding(.horizontal, 12)
            .frame(height: 40)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(filtered) { item in
                            Button {
                                pick(item)
                            } label: {
                                HStack(spacing: 12) {
                                    Text(item.flag).font(.system(size: 22))
                                    Text(item.country)
                                        .font(.system(size: 14))
                                        .foregroundStyle(Theme.text)
                                    Text(item.language)
                                        .font(.system(size: 13))
                                        .foregroundStyle(Theme.muted)
                                    Spacer()
                                    if item.id == language {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(Theme.accent)
                                    }
                                }
                                .padding(.horizontal, 10)
                                .frame(height: 38)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .fill(item.id == language ? Theme.raised : .clear))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .id(item.id)
                        }
                        if filtered.isEmpty {
                            Text("Nichts gefunden")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.muted)
                                .padding(.vertical, 20)
                        }
                    }
                    .padding(6)
                }
                .onAppear { proxy.scrollTo(language, anchor: .center) }
            }
        }
        .frame(width: 400, height: 420)
        // One step up from the panel behind it, so the list stands out.
        .background(Theme.card)
    }

    private func pick(_ item: TikTokLanguage) {
        language = item.id
        open = false
    }
}

// MARK: 3 · Voice model

private struct VoiceStep: View {
    @Binding var voice: String
    let language: TikTokLanguage
    private var library: LocalVoiceStore { LocalVoiceStore.shared }

    private var selectedModel: String { voice.split(separator: "/").first.map(String.init) ?? "" }

    /// Models that speak the language first, then the rest; otherwise the library's order.
    private var models: [LocalVoices.Model] {
        let speaks = LocalVoices.models.filter { $0.languages.contains(language.code) }
        return speaks + LocalVoices.models.filter { !$0.languages.contains(language.code) }
    }

    var body: some View {
        StepFrame(title: "Welches Sprachmodell soll sprechen?",
                  subtitle: "Piko spricht die Videos mit eigenen Stimmen ein. Ein Modell wird einmal geladen und läuft danach offline und gratis auf deinem Mac.",
                  hint: "Das Modell und die Stimme kannst du später jederzeit ändern.") {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(models) { model in
                    row(model)
                }
                if let problem = library.problem {
                    Text(problem)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.error)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .onAppear(perform: preselect)
    }

    private func row(_ model: LocalVoices.Model) -> some View {
        let selected = selectedModel == model.id
        let installed = library.installed.contains(model.id)
        let progress = library.progress(model)
        let speaks = model.languages.contains(language.code)
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                SelectionDot(selected: selected)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 8) {
                        Text(model.name)
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Theme.text)
                        Text(model.sizeText)
                            .font(.figure(11))
                            .foregroundStyle(Theme.muted)
                        if speaks {
                            Text("spricht \(language.language)")
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.ready)
                        } else {
                            Text("kein \(language.language)")
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    Text(model.blurb)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                if installed {
                    Label("Geladen", systemImage: "checkmark")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                } else if progress != nil {
                    Button("Abbrechen") { library.cancelDownload(model) }
                        .controlSize(.small)
                } else {
                    Button("Herunterladen") {
                        choose(model)
                        library.download(model)
                    }
                    .controlSize(.small)
                }
            }
            if let progress {
                HStack(spacing: 8) {
                    SetupProgressBar(fraction: progress)
                    Text("\(Int((progress * 100).rounded())) %")
                        .font(.figure(11))
                        .foregroundStyle(Theme.muted)
                        .frame(width: 36, alignment: .trailing)
                }
                .padding(.leading, 28)
            }
            if selected, installed {
                voicePicker(model)
                    .padding(.leading, 28)
            } else if selected, progress != nil {
                Text("Du kannst schon weitermachen, der Download läuft im Hintergrund.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .padding(.leading, 28)
            }
        }
        .padding(14)
        .background(shape.fill(Theme.card))
        .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
        .contentShape(shape)
        .onTapGesture { choose(model) }
        .animation(Theme.ease, value: selected)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func voicePicker(_ model: LocalVoices.Model) -> some View {
        let current = model.voices.first { $0.id == voice } ?? model.voices[0]
        return HStack(spacing: 10) {
            Text("Stimme")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
            Picker("Stimme", selection: $voice) {
                ForEach(model.voices) { item in
                    Text("\(item.name) · \(item.detail)").tag(item.id)
                }
            }
            .labelsHidden()
            .frame(maxWidth: 320)
            VoicePreviewButton(voice: current, language: model.language(language.code))
        }
    }

    private func choose(_ model: LocalVoices.Model) {
        guard selectedModel != model.id else { return }
        voice = model.voices.first?.id ?? ""
    }

    /// Nothing chosen yet: take a downloaded model that speaks the language.
    private func preselect() {
        guard voice.isEmpty,
              let model = models.first(where: { library.installed.contains($0.id) && $0.languages.contains(language.code) })
        else { return }
        voice = model.voices.first?.id ?? ""
    }
}

private struct SetupProgressBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.raised)
                Capsule().fill(Theme.accent).frame(width: max(4, geo.size.width * fraction))
            }
        }
        .frame(height: 4)
    }
}

// MARK: 4 · Scripts

private struct ScriptStep: View {
    @Binding var mode: TikTokProject.ScriptMode

    var body: some View {
        StepFrame(title: "Wer schreibt die Skripte?",
                  subtitle: "Hook, Ablauf und Sprechertext jedes Videos.") {
            HStack(alignment: .top, spacing: 12) {
                ChoiceCard(icon: "sparkles", title: "Piko-Assistent nutzen",
                           detail: String(localized: "Regie schreibt Hook, Skript und Sprechertext für jeden Part. Du gibst nur noch Feedback."),
                           badge: "Empfohlen", selected: mode == .assistant) { mode = .assistant }
                ChoiceCard(icon: "pencil.line", title: "Selbst schreiben",
                           detail: String(localized: "Du schreibst die Skripte, Regie setzt sie um und gibt dir auf Wunsch Tipps."),
                           selected: mode == .own) { mode = .own }
            }
        }
    }
}

// MARK: 5 · Style

private struct StyleStep: View {
    @Binding var draft: TikTokProject
    let folder: AgentFolder
    let editing: Bool
    @Binding var removed: [String]

    @State private var hovered: String?
    @State private var importing = false
    @State private var dropTargeted = false
    @State private var problem: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var store: TikTokProjects { TikTokProjects.shared }

    private var limit: Int { editing ? .max : TikTokSetupView.firstReferenceLimit }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 16) {
                StepFrame(title: "Welcher Stil passt zu deinen Videos?",
                          subtitle: nil) {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 12) {
                            Text("Format")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Theme.muted)
                                .frame(width: 44, alignment: .leading)
                            SegmentedPicker(selection: $draft.format, options: TikTokProject.Format.allCases.map { ($0, $0.label) })
                        }
                        HStack(spacing: 12) {
                            Text("Stil")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Theme.muted)
                                .frame(width: 44, alignment: .leading)
                            SegmentedPicker(selection: $draft.styleKind, options: [
                                (.preset, String(localized: "Stil auswählen")),
                                (.custom, String(localized: "Eigenen Stil hochladen")),
                            ])
                        }
                    }
                }
            }
            // Left-aligned with the preview grid below, which uses the full width.
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 32)
            .padding(.top, 28)

            if draft.styleKind == .preset {
                presets
            } else {
                ScrollView {
                    custom
                        .frame(maxWidth: 680, alignment: .leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 32)
                        .padding(.bottom, 28)
                }
                .scrollIndicators(.never)
            }
        }
        .animation(Theme.easeEnter, value: draft.styleKind)
        .fileImporter(isPresented: $importing, allowedContentTypes: [.image], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { add(urls) }
        }
    }

    // MARK: Presets

    private var presets: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                // The styles made in the chosen format come first.
                ForEach(draft.format == .portrait ? [.animation, .shorts, .stickman] : [VideoStyle.Source.stickman, .animation, .shorts], id: \.self) { source in
                    section(source)
                }
            }
            .padding(.horizontal, 32)
            .padding(.bottom, 28)
        }
        .scrollIndicators(.automatic)
    }

    private func section(_ source: VideoStyle.Source) -> some View {
        let styles = VideoStyle.all.filter { $0.source == source }
        let portrait = source != .stickman
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(source.title)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.text)
                if let url = URL(string: source.url) {
                    Link(destination: url) {
                        Text("Skill auf GitHub")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                    }
                }
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: portrait ? 120 : 210, maximum: portrait ? 170 : 300), spacing: 12, alignment: .top)],
                      alignment: .leading, spacing: 16) {
                ForEach(styles) { tile($0) }
            }
        }
    }

    private func tile(_ style: VideoStyle) -> some View {
        let selected = draft.styleKind == .preset && draft.stylePreset == style.id
        let playing = hovered == style.id || (selected && !reduceMotion)
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return Button {
            draft.stylePreset = style.id
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                ZStack(alignment: .topTrailing) {
                    Group {
                        if let url = style.previewURL {
                            AnimatedGIF(url: url, playing: playing)
                        } else {
                            Theme.raised
                        }
                    }
                    .aspectRatio(style.aspect, contentMode: .fit)
                    .frame(maxWidth: .infinity)
                    .background(Theme.raised)
                    .clipShape(shape)
                    .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 2 : 1))

                    if selected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Theme.ink)
                            .frame(width: 20, height: 20)
                            .background(Circle().fill(Theme.accent))
                            .padding(6)
                            .transition(.opacity)
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(style.name)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    Text(style.blurb)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .onHover { inside in
            if inside { hovered = style.id } else if hovered == style.id { hovered = nil }
        }
        .help("\(style.name) · \(style.source.title) \(style.skill)")
        .animation(Theme.ease, value: selected)
        .accessibilityLabel("\(style.name): \(style.blurb)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    // MARK: Own style

    private var custom: some View {
        VStack(alignment: .leading, spacing: 18) {
            StepHint(text: editing
                     ? "Weitere Referenzbilder kannst du hier jederzeit ergänzen."
                     : "Lade 1 bis 3 Referenzbilder hoch, die zeigen, wie deine Videos aussehen sollen. Weitere kannst du später ergänzen.")

            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Referenzbilder")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    Text(editing ? "\(draft.referenceImages.count)" : "\(draft.referenceImages.count) von \(TikTokSetupView.firstReferenceLimit)")
                        .font(.figure(12))
                        .foregroundStyle(Theme.muted)
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 140, maximum: 180), spacing: 12)], alignment: .leading, spacing: 12) {
                    ForEach(draft.referenceImages, id: \.self) { relative in
                        reference(relative)
                    }
                    if draft.referenceImages.count < limit {
                        addTile
                    }
                }
                if let problem {
                    Text(problem)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.error)
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("Name des Stils (optional)")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.muted)
                TextField("z. B. Kreide auf Tafel", text: $draft.customStyleName)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .padding(.horizontal, 12)
                    .frame(height: 36)
                    .raised(in: .rect(cornerRadius: Theme.radiusControl))
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("Was macht den Stil aus? (optional)")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.muted)
                TextField("Farben, Figuren, Schrift, Tempo …", text: $draft.customStyleNotes, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .lineLimit(2...5)
                    .padding(12)
                    .raised(in: .rect(cornerRadius: 10))
            }
        }
    }

    private func reference(_ relative: String) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return ZStack(alignment: .topTrailing) {
            Group {
                if let image = NSImage(contentsOf: store.url(of: relative, in: folder)) {
                    Image(nsImage: image).resizable().scaledToFill()
                } else {
                    Theme.raised
                }
            }
            .frame(height: 140)
            .frame(maxWidth: .infinity)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.hairline))

            Button {
                draft.referenceImages.removeAll { $0 == relative }
                removed.append(relative)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(Theme.text)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(Theme.background.opacity(0.8)))
            }
            .buttonStyle(.plain)
            .padding(6)
            .help("Entfernen")
        }
    }

    private var addTile: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return Button {
            importing = true
        } label: {
            VStack(spacing: 6) {
                Image(systemName: "photo.badge.plus")
                    .font(.system(size: 20))
                Text("Bild hinzufügen")
                    .font(.system(size: 12, weight: .medium))
                Text("oder hierher ziehen")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
            }
            .foregroundStyle(dropTargeted ? Theme.text : Theme.secondary)
            .frame(height: 140)
            .frame(maxWidth: .infinity)
            .background(shape.fill(dropTargeted ? Theme.raised : Theme.card))
            .overlay(shape.strokeBorder(dropTargeted ? Theme.text.opacity(0.4) : Theme.hairline,
                                        style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
            .contentShape(shape)
        }
        .buttonStyle(PressableStyle())
        .onDrop(of: [.fileURL], isTargeted: $dropTargeted) { providers in
            for provider in providers {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url else { return }
                    Task { @MainActor in add([url]) }
                }
            }
            return true
        }
    }

    private func add(_ urls: [URL]) {
        problem = nil
        for url in urls {
            guard draft.referenceImages.count < limit else {
                problem = String(localized: "Fürs Erste höchstens \(TikTokSetupView.firstReferenceLimit) Bilder – weitere kannst du später ergänzen.")
                break
            }
            guard UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true else {
                problem = String(localized: "\(url.lastPathComponent) ist kein Bild.")
                continue
            }
            do {
                draft.referenceImages.append(try store.addReference(url, for: folder))
            } catch {
                problem = String(localized: "\(url.lastPathComponent) ließ sich nicht kopieren: \(error.localizedDescription)")
            }
        }
    }
}

// MARK: 6 · Length

/// "Eigene Spanne": the user's own rough length, e.g. 1 to 2 minutes.
private struct CustomSpanCard: View {
    @Binding var draft: TikTokProject
    @State private var minutes = true

    private var selected: Bool { draft.lengthRange == VideoLength.customID }
    private var factor: Int { minutes ? 60 : 1 }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        VStack(alignment: .leading, spacing: 12) {
            Button {
                draft.lengthRange = VideoLength.customID
            } label: {
            HStack(alignment: .top, spacing: 10) {
                SelectionDot(selected: selected).padding(.top, 1)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Eigene Spanne")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Text(selected ? "Ungefähr \(draft.lengthText)" : "Deine eigene grobe Richtung, z. B. 1 bis 2 Minuten")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if selected {
                HStack(spacing: 10) {
                    Text("Von")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondary)
                    numberField(seconds: $draft.lengthMinSeconds)
                    Text("bis")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondary)
                    numberField(seconds: $draft.lengthMaxSeconds)
                    SegmentedPicker(selection: unit, options: [
                        (false, String(localized: "Sekunden")),
                        (true, String(localized: "Minuten")),
                    ])
                }
                .padding(.leading, 26)
                .transition(.opacity)
            }
        }
        .padding(14)
        .background(shape.fill(Theme.card))
        .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
        .animation(Theme.ease, value: selected)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .onAppear {
            minutes = draft.lengthMinSeconds % 60 == 0 && draft.lengthMaxSeconds % 60 == 0
        }
    }

    /// Switching the unit keeps the numbers the user typed and reads them in the new unit ("1 bis 2" stays).
    private var unit: Binding<Bool> {
        Binding {
            minutes
        } set: { newValue in
            guard newValue != minutes else { return }
            let lower = draft.lengthMinSeconds / factor, upper = draft.lengthMaxSeconds / factor
            minutes = newValue
            draft.lengthMinSeconds = max(1, lower) * factor
            draft.lengthMaxSeconds = max(1, upper) * factor
        }
    }

    private func numberField(seconds: Binding<Int>) -> some View {
        let value = Binding<Int> {
            seconds.wrappedValue / factor
        } set: {
            seconds.wrappedValue = max(0, $0) * factor
        }
        return TextField("", value: value, format: .number)
            .textFieldStyle(.plain)
            .font(.figure(15, .medium))
            .multilineTextAlignment(.center)
            .frame(width: 56, height: 30)
            .raised(in: .rect(cornerRadius: Theme.radiusControl))
    }
}

private struct LengthStep: View {
    @Binding var draft: TikTokProject

    var body: some View {
        StepFrame(title: "Wie lang sollen die Videos werden?",
                  subtitle: "Eine grobe Richtung oder genau auf die Sekunde.") {
            VStack(alignment: .leading, spacing: 18) {
                SegmentedPicker(selection: $draft.lengthMode, options: [
                    (.range, String(localized: "Grobe Richtung")),
                    (.exact, String(localized: "Genau")),
                ])
                if draft.lengthMode == .range {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                        ForEach(VideoLength.ranges) { range in
                            rangeCard(range)
                        }
                    }
                    CustomSpanCard(draft: $draft)
                } else {
                    exact
                }
            }
            .animation(Theme.easeEnter, value: draft.lengthMode)
        }
    }

    private func rangeCard(_ range: VideoLength) -> some View {
        let selected = draft.lengthRange == range.id
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        return Button {
            draft.lengthRange = range.id
        } label: {
            HStack(alignment: .top, spacing: 10) {
                SelectionDot(selected: selected).padding(.top, 1)
                VStack(alignment: .leading, spacing: 3) {
                    Text(range.label)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Text(range.detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(shape.fill(Theme.card))
            .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
            .contentShape(shape)
        }
        .buttonStyle(PressableStyle())
        .animation(Theme.ease, value: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var exact: some View {
        let seconds = Binding<Double>(get: { Double(draft.lengthSeconds) }, set: { draft.lengthSeconds = Int($0) })
        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 16) {
                stepButton("minus") { draft.lengthSeconds = max(5, draft.lengthSeconds - 5) }
                Text(VideoLength.format(seconds: draft.lengthSeconds))
                    .font(.figure(40, .medium))
                    .foregroundStyle(Theme.text)
                    .frame(minWidth: 150)
                    .contentTransition(.numericText())
                    .animation(Theme.ease, value: draft.lengthSeconds)
                stepButton("plus") { draft.lengthSeconds = min(600, draft.lengthSeconds + 5) }
            }
            Slider(value: seconds, in: 5...180, step: 5)
                .frame(maxWidth: 460)
                .tint(Theme.accent)
            Text("TikTok erlaubt bis zu 10 Minuten; mit + geht es über 3 Minuten hinaus.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
        }
        .padding(18)
        .card()
    }

    private func stepButton(_ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(width: 36, height: 36)
                .raised(in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(PressableStyle())
        .buttonRepeatBehavior(.enabled)
    }
}

// MARK: - Flow layout

/// Lays children out in rows, wrapping when a row is full (for the topic chips).
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0, maxX: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0; y += rowHeight + spacing; rowHeight = 0
            }
            x += size.width + spacing
            maxX = max(maxX, x - spacing)
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: maxX, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowHeight: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX; y += rowHeight + spacing; rowHeight = 0
            }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}

// MARK: 7 · AI models

/// Which AI writes the stories (Claude or OpenAI, then the model) and which coding agent builds the videos in code.
/// Each part opens with a recommendation for this project; the full lists come below it.
private struct AIStep: View {
    @Binding var draft: TikTokProject

    /// The company and the way to Claude whose models are listed (follows the chosen model).
    @State private var company: TikTokAI.Company = .claude
    @State private var access: TikTokAI.Access = .subscription
    @State private var videoAccess: TikTokAI.Access = .subscription
    /// Read when the step appears: whether the Codex CLI is installed and signed in.
    @State private var codexReady = TikTokAI.codexReady

    private var videoAgent: TikTokAI.VideoAgent { .of(draft.videoModel) }

    private var storyPick: TikTokAI.Recommendation { TikTokAI.recommendedStory(for: draft) }
    private var videoPick: TikTokAI.Recommendation { TikTokAI.recommendedVideo(for: draft) }

    var body: some View {
        StepFrame(title: "Welche KI übernimmt welche Arbeit?",
                  subtitle: "Piko schlägt vor, was zu deinem Projekt und zu deinen Zugängen passt. Regie und alle Helfer, die sie anlegt, starten mit diesen Modellen.") {
            VStack(alignment: .leading, spacing: 28) {
                story
                video
            }
        }
        .onAppear {
            if ModelCatalog.model(for: draft.storyModel) == nil { draft.storyModel = storyPick.modelID }
            if TikTokAI.videoModel(draft.videoModel) == nil { draft.videoModel = videoPick.modelID }
            follow(draft.storyModel)
            videoAccess = ModelCatalog.provider(for: draft.videoModel) == .anthropic ? .apiKey : .subscription
            codexReady = TikTokAI.codexReady
        }
    }

    private func makerText(_ modelID: String) -> String {
        switch ModelCatalog.provider(for: modelID) {
        case .openai: "OpenAI Codex"
        case .anthropic: "Claude Code · API-Schlüssel"
        case .claudeCode: "Claude Code"
        }
    }

    /// Claude Code or Codex: the recommended model when it fits, else the strongest everyday line of that agent.
    private func chooseVideoAgent(_ agent: TikTokAI.VideoAgent) {
        guard agent != videoAgent else { return }
        if TikTokAI.VideoAgent.of(videoPick.modelID) == agent {
            draft.videoModel = videoPick.modelID
            videoAccess = ModelCatalog.provider(for: videoPick.modelID) == .anthropic ? .apiKey : .subscription
            return
        }
        switch agent {
        case .codex:
            let models = TikTokAI.codexModels
            if let model = models.first(where: { $0.family == "Sol" }) ?? models.first { draft.videoModel = model.id }
        case .claudeCode:
            videoAccess = TikTokAI.subscriptionReady || !TikTokAI.hasKey(.anthropic) ? .subscription : .apiKey
            let models = TikTokAI.videoModels(access: videoAccess)
            if let model = models.first(where: { $0.family == "Opus" }) ?? models.first { draft.videoModel = model.id }
        }
    }

    private func follow(_ modelID: String) {
        company = .of(modelID)
        access = ModelCatalog.provider(for: modelID) == .anthropic ? .apiKey : .subscription
    }

    // MARK: Story and scripts

    private var story: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(icon: "text.quote", title: "Story & Skripte",
                         detail: "Ideen, Hooks, Skripte und Sprechertexte.")
            RecommendationCard(title: ModelCatalog.displayName(for: storyPick.modelID),
                               maker: TikTokAI.Company.of(storyPick.modelID).name,
                               reason: storyPick.reason,
                               chosen: draft.storyModel == storyPick.modelID) {
                ProviderLogo(provider: TikTokAI.Company.of(storyPick.modelID).provider, size: 20)
            } use: {
                draft.storyModel = storyPick.modelID
                follow(storyPick.modelID)
            }

            Text("Oder selbst wählen")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
                .padding(.top, 4)
            HStack(spacing: 10) {
                ForEach(TikTokAI.Company.allCases) { option in
                    CompanyCard(company: option, status: status(of: option), selected: company == option) {
                        choose(option)
                    }
                }
            }
            if company == .claude {
                HStack(spacing: 12) {
                    Text("Zugang")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    SegmentedPicker(selection: Binding(get: { access }, set: { switchAccess($0) }),
                                    options: TikTokAI.Access.allCases.map { ($0, $0.label) })
                }
            }
            VStack(spacing: 6) {
                ForEach(TikTokAI.storyModels(company, access: access)) { model in
                    ModelRow(selected: draft.storyModel == model.id,
                             recommended: model.id == storyPick.modelID,
                             title: model.name,
                             detail: model.blurb,
                             warning: TikTokAI.readiness(model.id)) {
                        Circle().fill(Color(hex: model.colorHex)).frame(width: 8, height: 8)
                    } action: {
                        draft.storyModel = model.id
                    }
                }
            }
        }
    }

    private func status(of company: TikTokAI.Company) -> String {
        switch company {
        case .claude:
            if TikTokAI.subscriptionReady { return String(localized: "Abo verbunden") }
            return TikTokAI.hasKey(.anthropic) ? String(localized: "API-Schlüssel hinterlegt") : String(localized: "Noch nicht verbunden")
        case .openai:
            return TikTokAI.hasKey(.openai) ? String(localized: "API-Schlüssel hinterlegt") : String(localized: "Kein API-Schlüssel")
        }
    }

    /// A company: its recommended model when that's one of its own, else its strongest everyday one.
    private func choose(_ option: TikTokAI.Company) {
        guard option != company else { return }
        company = option
        if TikTokAI.Company.of(storyPick.modelID) == option {
            draft.storyModel = storyPick.modelID
            follow(storyPick.modelID)
            return
        }
        if option == .claude {
            access = TikTokAI.subscriptionReady || !TikTokAI.hasKey(.anthropic) ? .subscription : .apiKey
        }
        let line = option == .claude ? (draft.scriptMode == .assistant ? "Opus" : "Sonnet") : (draft.scriptMode == .assistant ? "Sol" : "Terra")
        let models = TikTokAI.storyModels(option, access: access)
        if let model = models.first(where: { $0.family == line }) ?? models.first { draft.storyModel = model.id }
    }

    /// Same model line for the coding agent, the other way to pay for it.
    private func switchVideoAccess(_ new: TikTokAI.Access) {
        guard new != videoAccess else { return }
        videoAccess = new
        let family = TikTokAI.videoModel(draft.videoModel)?.family
        let models = TikTokAI.videoModels(access: new)
        if let model = models.first(where: { $0.family == family }) ?? models.first { draft.videoModel = model.id }
    }

    /// Same model line, the other way to Claude.
    private func switchAccess(_ new: TikTokAI.Access) {
        guard new != access else { return }
        access = new
        let family = ModelCatalog.model(for: draft.storyModel)?.family
        let models = TikTokAI.storyModels(.claude, access: new)
        if let model = models.first(where: { $0.family == family }) ?? models.first { draft.storyModel = model.id }
    }

    // MARK: Videos

    private var video: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(icon: "chevron.left.forwardslash.chevron.right", title: "Videogenerierung",
                         detail: "Ein Coding-Agent baut jedes Video als Animation im Code.")
            Text("Die Stile kommen aus Skill-Sammlungen für Claude Code: Der Agent schreibt die Animation mit dem Skill deines Stils und rendert sie im Format \(draft.format.rawValue) als MP4. Keine KI-Videogenerierung, keine Credits; bezahlt wird über dein Claude-Abo, deinen API-Schlüssel oder dein Codex-Konto.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            RecommendationCard(title: ModelCatalog.displayName(for: videoPick.modelID),
                               maker: makerText(videoPick.modelID),
                               reason: videoPick.reason,
                               chosen: draft.videoModel == videoPick.modelID) {
                ProviderLogo(provider: TikTokAI.VideoAgent.of(videoPick.modelID) == .codex ? .openai : .claudeCode, size: 20)
            } use: {
                draft.videoModel = videoPick.modelID
                videoAccess = ModelCatalog.provider(for: videoPick.modelID) == .anthropic ? .apiKey : .subscription
            }

            Text("Oder selbst wählen")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
                .padding(.top, 4)
            HStack(spacing: 10) {
                AgentCard(title: "Claude Code", provider: .claudeCode,
                          status: ClaudeCodeClient.isInstalled ? String(localized: "Auf diesem Mac installiert") : String(localized: "Nicht installiert"),
                          available: true, selected: videoAgent == .claudeCode) {
                    chooseVideoAgent(.claudeCode)
                }
                AgentCard(title: "OpenAI Codex", provider: .openai,
                          status: codexReady ? String(localized: "Verbunden") : String(localized: "Nicht verbunden – in den Einstellungen mit Codex verbinden"),
                          available: codexReady, selected: videoAgent == .codex) {
                    chooseVideoAgent(.codex)
                }
            }
            if videoAgent == .claudeCode {
                HStack(spacing: 12) {
                    Text("Zugang")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    SegmentedPicker(selection: Binding(get: { videoAccess }, set: { switchVideoAccess($0) }),
                                    options: TikTokAI.Access.allCases.map { ($0, $0.label) })
                }
            }
            VStack(spacing: 6) {
                ForEach(videoAgent == .codex ? TikTokAI.codexModels : TikTokAI.videoModels(access: videoAccess)) { model in
                    ModelRow(selected: draft.videoModel == model.id,
                             recommended: model.id == videoPick.modelID,
                             title: model.name,
                             detail: model.blurb,
                             warning: TikTokAI.videoReadiness(model.id)) {
                        Circle().fill(Color(hex: model.colorHex)).frame(width: 8, height: 8)
                    } action: {
                        draft.videoModel = model.id
                    }
                }
            }
            Text(videoAgent == .codex
                 ? "Der Agent arbeitet im Projektordner; Codex fragt einmal pro Auftrag, ob er dort Dateien ändern und Befehle ausführen darf."
                 : "Der Agent arbeitet im Projektordner; Befehle wie das Rendern gibst du frei.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
        }
    }
}

/// A coding agent to build the videos; greyed out until it is connected.
private struct AgentCard: View {
    let title: String
    let provider: Provider
    let status: String
    let available: Bool
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) { card }
            .buttonStyle(.plain)
            .disabled(!available)
    }

    private var card: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        return HStack(spacing: 12) {
            ProviderLogo(provider: provider, size: 22)
                .frame(width: 36, height: 36)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(status)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
            Spacer()
            if available { SelectionDot(selected: selected) }
        }
        .padding(12)
        .frame(maxWidth: .infinity)
        .background(shape.fill(Theme.card))
        .contentShape(shape)
        .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
        .opacity(available ? 1 : 0.5)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct SectionLabel: View {
    let icon: String
    let title: LocalizedStringKey
    let detail: LocalizedStringKey

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 13))
                .foregroundStyle(Theme.accent)
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text(detail)
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
        }
    }
}

/// The recommendation on top of a part: model, maker, why, and a button to take it.
private struct RecommendationCard<Logo: View>: View {
    let title: String
    let maker: String
    let reason: String
    let chosen: Bool
    @ViewBuilder let logo: Logo
    let use: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        HStack(alignment: .center, spacing: 14) {
            logo
                .foregroundStyle(Theme.text)
                .frame(width: 40, height: 40)
                .background(Theme.raised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text("Empfohlen")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.ink)
                        .padding(.horizontal, 7)
                        .frame(height: 20)
                        .background(Theme.accent, in: Capsule())
                    Text(title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.text)
                    Text(maker)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Text(reason)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if chosen {
                Label("Gewählt", systemImage: "checkmark")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.accent)
            } else {
                Button("Übernehmen", action: use)
                    .buttonStyle(.primary)
            }
        }
        .padding(14)
        .background(shape.fill(Theme.card))
        .overlay(shape.strokeBorder(chosen ? Theme.accent : Theme.hairline, lineWidth: chosen ? 1.5 : 1))
        .animation(Theme.ease, value: chosen)
    }
}

/// Claude or OpenAI, with its logo and whether it's set up.
private struct CompanyCard: View {
    let company: TikTokAI.Company
    let status: String
    let selected: Bool
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        Button(action: action) {
            HStack(spacing: 12) {
                ProviderLogo(provider: company.provider, size: 22)
                    .frame(width: 36, height: 36)
                    .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(company.name)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Text(status)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer()
                SelectionDot(selected: selected)
            }
            .padding(12)
            .frame(maxWidth: .infinity)
            .background(shape.fill(hovering && !selected ? Theme.raised : Theme.card))
            .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
            .contentShape(shape)
        }
        .buttonStyle(PressableStyle())
        .onHover { hovering = $0 }
        .animation(Theme.ease, value: selected)
        .accessibilityLabel("\(company.name), \(status)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// One model in a list: mark, name, short description, an optional hint and the selection dot.
private struct ModelRow<Mark: View>: View {
    let selected: Bool
    let recommended: Bool
    let title: String
    let detail: String
    var warning: String? = nil
    var trailing: String? = nil
    @ViewBuilder let mark: Mark
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button(action: action) {
            HStack(spacing: 12) {
                mark
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.text)
                        if recommended {
                            Text("Empfohlen")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(Theme.accent)
                                .padding(.horizontal, 6)
                                .frame(height: 17)
                                .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.6)))
                        }
                    }
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                    if let warning {
                        Label(warning, systemImage: "exclamationmark.triangle")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.waiting)
                    }
                }
                Spacer(minLength: 8)
                if let trailing {
                    Text(trailing)
                        .font(.figure(12))
                        .foregroundStyle(Theme.muted)
                }
                SelectionDot(selected: selected)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(selected ? Theme.raised : hovering ? Theme.raised.opacity(0.6) : Theme.card))
            .overlay(shape.strokeBorder(selected ? Theme.accent.opacity(0.8) : Theme.hairline))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .animation(Theme.ease, value: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
