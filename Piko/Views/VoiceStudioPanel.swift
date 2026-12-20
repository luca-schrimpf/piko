import AppKit
import SwiftUI

// The voice agent's composer: the text field with a toolbar under it (mode, voice, preview, language, speed)
// and the one send button. In "Einsprechen" the button records the text with Piko's own voices (on this Mac,
// free) and puts the recording into the chat; in "Chat" it sends the text to the agent as usual.

/// The studio's state for one chat view: what's picked, whether it records, and what went wrong.
@MainActor
@Observable
final class VoiceStudioSession {
    enum Mode { case record, chat }

    var mode: Mode = .record
    private(set) var modelID = LocalVoices.models[0].id
    private var voiceIDs: [String: String] = [:]
    private(set) var language = "de"
    private(set) var speed = 1.0
    /// "Stimme beschreiben" (Qwen3-TTS): the voice itself for Stimmdesign, how the speaker speaks for the others.
    private(set) var voiceDescription = ""
    private(set) var startedAt: Date?
    private(set) var expected: Double = 5
    var problem: String?
    private var job: Task<Void, Never>?
    private var agentID: UUID?

    private var library: LocalVoiceStore { LocalVoiceStore.shared }

    var model: LocalVoices.Model { LocalVoices.model(modelID) ?? LocalVoices.models[0] }
    var voice: LocalVoices.Voice { model.voices.first { $0.voiceID == voiceIDs[model.id] } ?? model.voices[0] }
    var installed: Bool { library.installed.contains(model.id) }
    /// No voice model on this Mac yet: the composer first offers the library and waits for a download.
    var needsFirstModel: Bool { !library.hasVoices }
    var recording: Bool { job != nil }
    var records: Bool { mode == .record }

    func load(_ agent: Agent) {
        guard agentID != agent.id else { return }
        agentID = agent.id
        speed = LocalVoiceStore.speed(for: agent.id)
        language = LocalVoiceStore.language(for: agent.id)
        voiceDescription = LocalVoiceStore.voiceDescription(for: agent.id)
        library.refresh()
        if let stored = LocalVoiceStore.choice(for: agent.id) {
            let (model, voice) = LocalVoices.split(stored)
            modelID = model
            voiceIDs[model] = voice
        }
        // The saved model was removed but another one is here: use that instead of asking for a download.
        if !installed, let other = library.installedModels.first { modelID = other.id }
    }

    func pick(_ model: LocalVoices.Model) {
        modelID = model.id
        save()
    }

    func pick(_ voice: LocalVoices.Voice) {
        modelID = voice.model
        voiceIDs[voice.model] = voice.voiceID
        save()
    }

    func setLanguage(_ code: String) {
        language = code
        if let agentID { LocalVoiceStore.setLanguage(code, for: agentID) }
    }

    func setVoiceDescription(_ value: String) {
        voiceDescription = value
        if let agentID { LocalVoiceStore.setVoiceDescription(value, for: agentID) }
    }

    /// Whether the picked model takes a description.
    var describesVoice: Bool { LocalVoices.describesVoice(model) }

    /// The description to use for the picked model, or nil where it doesn't apply.
    var activeDescription: String? {
        guard describesVoice else { return nil }
        let text = voiceDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    func setSpeed(_ value: Double) {
        speed = value
        if let agentID { LocalVoiceStore.setSpeed(value, for: agentID) }
    }

    private func save() {
        if let agentID { LocalVoiceStore.setChoice(voice.id, for: agentID) }
    }

    /// Measured on an M-series MacBook Air: about a quarter of the audio's length, plus loading the model once.
    func estimate(for text: String) -> Double {
        switch model.kind {
        case .supertonic: 1 + Double(text.count) / 15 * 0.27 / speed
        // Pocket TTS writes about five times faster than it speaks, after listening to the voice once.
        case .pocket: 3 + Double(text.count) / 15 * 0.2
        // Qwen3-TTS on an M4: about as fast as it speaks, plus loading 3 GB.
        case .qwen, .qwenDesign: 5 + Double(text.count) / 15 * 1.0
        }
    }

    /// Picks a model from the first-start list and downloads it.
    func download(_ model: LocalVoices.Model) {
        pick(model)
        library.download(model)
    }

    func canRecord(_ text: String) -> Bool {
        installed && !recording && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Records the text into the workspace's "Sprecher" folder; `onDone` gets file, voice name, model name and text.
    func record(_ text: String, workspace: Workspace, onDone: @escaping (URL, String, String, String) -> Void) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canRecord(text) else { return }
        library.stopPreview()
        problem = nil
        let voice = voice, model = model, language = language, speed = speed, description = activeDescription
        expected = estimate(for: text)
        startedAt = .now
        job = Task {
            defer {
                job = nil
                startedAt = nil
            }
            do {
                let folder = try workspace.resolve("Sprecher")
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let stamp = Date.now.formatted(.verbatim("\(year: .defaultDigits)-\(month: .twoDigits)-\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)).\(minute: .twoDigits).\(second: .twoDigits)",
                                                         timeZone: .current, calendar: .current))
                let file = folder.appendingPathComponent("\(stamp) \(AgentRuntime.fileSafe(voice.name)).m4a")
                _ = try await LocalSpeech.shared.record(text, voice: voice.id, language: language, speed: speed,
                                                        instruction: description, to: file)
                guard !Task.isCancelled else {
                    try? FileManager.default.removeItem(at: file)
                    return
                }
                onDone(file, voice.name, model.name, text)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                problem = error.localizedDescription
            }
        }
    }

    func cancel() {
        job?.cancel()
        job = nil
        startedAt = nil
    }

    /// ▶︎: the voice on the start of the user's text, or a stock sentence while the field is empty.
    func preview(_ voice: LocalVoices.Voice? = nil, text: String) {
        library.togglePreview(voice ?? self.voice, language: language, text: text, description: activeDescription)
    }
}

// MARK: - Toolbar

/// The row under the text field: mode, voice, ▶︎, language, speed, then `trailing` (dictation and send).
struct VoiceStudioBar<Trailing: View>: View {
    @Bindable var session: VoiceStudioSession
    let text: String
    @ViewBuilder var trailing: Trailing

    @State private var choosingVoice = false
    @State private var describing = false
    private var library: LocalVoiceStore { LocalVoiceStore.shared }

    var body: some View {
        HStack(spacing: 8) {
            ModeSwitch(mode: $session.mode)
            if session.installed {
                voiceChip
                VoicePreviewButton(voice: session.voice, language: session.language, text: text, size: 28) {
                    session.preview(text: text)
                }
                .help(text.trimmingCharacters(in: .whitespaces).isEmpty
                      ? String(localized: "Hörprobe von \(session.voice.name)")
                      : String(localized: "Die ersten Worte deines Textes mit \(session.voice.name) anhören"))
                if session.model.languages.count > 1 { languageMenu }
                if session.model.adjustableSpeed { speedMenu }
                if session.describesVoice { descriptionChip }
            }
            Spacer(minLength: 8)
            trailing
        }
        .animation(Theme.easeEnter, value: session.installed)
    }

    private var voiceChip: some View {
        Button { choosingVoice = true } label: {
            HStack(spacing: 6) {
                Image(systemName: "person.wave.2")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Text(session.voice.name)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                    .lineLimit(1)
                Chevron()
            }
            .chip()
        }
        .buttonStyle(.plain)
        .help("Stimme und Sprachmodell wählen")
        .popover(isPresented: $choosingVoice, arrowEdge: .bottom) {
            VoiceList(session: session, text: text) { choosingVoice = false }
        }
    }

    private var languageMenu: some View {
        Menu {
            ForEach(LocalVoices.languages(of: session.model), id: \.code) { entry in
                Button(entry.name) { session.setLanguage(entry.code) }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "globe")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Text(Locale(identifier: "de").localizedString(forLanguageCode: session.language) ?? session.language)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                Chevron()
            }
            .chip()
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Sprache des Textes – jede Stimme spricht alle 31 Sprachen")
    }

    /// "Stimme beschreiben": opens a field with templates and room for your own words.
    private var descriptionChip: some View {
        let described = session.activeDescription != nil
        return Button { describing = true } label: {
            HStack(spacing: 6) {
                Image(systemName: "text.bubble")
                    .font(.system(size: 12))
                    .foregroundStyle(described ? Theme.accent : Theme.muted)
                Text("Stimme beschreiben")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                Chevron()
            }
            .chip()
        }
        .buttonStyle(.plain)
        .help(session.activeDescription ?? String(localized: "Beschreib, wie die Stimme klingen soll – mit Vorlagen"))
        .popover(isPresented: $describing, arrowEdge: .bottom) {
            VoiceDescriptionEditor(session: session)
        }
    }

    private var speedMenu: some View {
        Menu {
            ForEach([0.8, 0.9, 1.0, 1.1, 1.25, 1.5], id: \.self) { value in
                Button(Self.speedLabel(value)) { session.setSpeed(value) }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "gauge.with.dots.needle.50percent")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Text(Self.speedLabel(session.speed))
                    .font(.system(size: 13, weight: .medium).monospacedDigit())
                    .foregroundStyle(Theme.textStrong)
                Chevron()
            }
            .chip()
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Sprechtempo")
    }

    static func speedLabel(_ value: Double) -> String {
        value == 1 ? String(localized: "Normal") : value.formatted(.number.precision(.fractionLength(0...2))) + "×"
    }
}

/// The "Stimme beschreiben" popover: your own text, or a template to start from.
private struct VoiceDescriptionEditor: View {
    @Bindable var session: VoiceStudioSession
    @State private var text = ""

    var body: some View {
        let own = session.model.kind == .qwenDesign && session.voice.voiceID == QwenSpeech.ownVoiceID
        VStack(alignment: .leading, spacing: 10) {
            Text("Stimme beschreiben")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.textStrong)
            Text(own
                 ? "So soll deine eigene Stimme klingen: Frau oder Mann, Alter, Stimmung, Tempo und eine Besonderheit. Deutsch ohne Akzent ist automatisch dabei."
                 : session.model.kind == .qwenDesign
                 ? "Optional: So soll \(session.voice.name) sprechen, z. B. Stimmung, Tempo, Stil. Leer = natürlich."
                 : "Optional: So soll \(session.voice.name) sprechen, z. B. Stimmung und Tempo. Für Deutsch ohne Akzent nimm das Modell „Qwen3-TTS Stimmdesign“.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $text)
                .font(.system(size: 13))
                .scrollContentBackground(.hidden)
                .padding(6)
                .frame(height: 80)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
                .onChange(of: text) { _, new in session.setVoiceDescription(new) }
            Text("Vorlagen")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                ForEach(QwenSpeech.templates, id: \.name) { template in
                    Button { text = template.text } label: {
                        Text(template.name)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(text == template.text ? Theme.ink : Theme.textStrong)
                            .frame(maxWidth: .infinity)
                            .frame(height: 26)
                            .background(RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(text == template.text ? Theme.accent : Theme.card))
                            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Theme.hairline))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(template.text)
                }
            }
            Text("Tipp: Im Text selbst wirken Regieanweisungen in eckigen Klammern für den folgenden Satz, z. B. [lacht], [flüstert], [aufgeregt] oder [Pause 2s].")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Leeren") { text = "" }
                    .controlSize(.small)
                    .disabled(text.isEmpty)
                Spacer()
                VoicePreviewButton(voice: session.voice, language: session.language, size: 24) {
                    session.preview(text: "")
                }
                Text("Probe hören")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
        }
        .padding(12)
        .frame(width: 360)
        .background(Theme.panel)
        .onAppear { text = session.voiceDescription }
    }
}

/// "Einsprechen | Chat": what the send button does.
private struct ModeSwitch: View {
    @Binding var mode: VoiceStudioSession.Mode

    var body: some View {
        HStack(spacing: 2) {
            segment(.record, "Einsprechen", help: "↩ spricht den Text mit der gewählten Stimme ein")
            segment(.chat, "Chat", help: "↩ schickt den Text als Nachricht an den Agent, z. B. „Schreib mir ein Intro“")
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
    }

    private func segment(_ value: VoiceStudioSession.Mode, _ title: LocalizedStringKey, help: LocalizedStringKey) -> some View {
        let on = mode == value
        return Button { mode = value } label: {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(on ? Theme.textStrong : Theme.muted)
                .padding(.horizontal, 10)
                .frame(height: 24)
                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? Theme.raisedHover : .clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .animation(.easeOut(duration: 0.15), value: on)
        .help(help)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Status row

/// The top of the composer when there's something to say: the model still has to be downloaded, a recording is
/// running, or something went wrong. Nothing otherwise.
struct VoiceStudioStatus: View {
    @Bindable var session: VoiceStudioSession
    private var library: LocalVoiceStore { LocalVoiceStore.shared }

    static func isShown(_ session: VoiceStudioSession) -> Bool {
        !session.installed || session.recording || session.problem != nil || LocalVoiceStore.shared.problem != nil
    }

    var body: some View {
        Group {
            if session.needsFirstModel {
                firstModel
            } else if !session.installed {
                download
            } else if session.recording {
                progress
            } else if let problem = session.problem ?? library.problem {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.circle")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.error)
                    Text(problem)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 8)
                    Button {
                        session.problem = nil
                        library.clearProblem()
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Theme.muted)
                            .frame(width: 20, height: 20)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Hinweis schließen")
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    /// First start: every model of the library to choose from, so the user picks which one to download.
    private var firstModel: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Wähl zuerst ein Sprachmodell, dann spricht Piko selbst")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                Text("Einmal laden, danach läuft es offline und gratis auf deinem Mac. Weitere Modelle kannst du später über die Stimmenauswahl laden.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(LocalVoices.models) { model in
                firstModelRow(model)
            }
            if let problem = library.problem {
                Text(problem)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func firstModelRow(_ model: LocalVoices.Model) -> some View {
        let progress = library.progress(model)
        return HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(model.name)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.textStrong)
                    Text(model.sizeText)
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(Theme.muted)
                }
                Text(model.blurb)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(model.license)
                    .font(.system(size: 10))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                if let progress {
                    HStack(spacing: 8) {
                        ProgressBar(fraction: progress)
                        Text("\(Int((progress * 100).rounded())) %")
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(Theme.muted)
                            .frame(width: 32, alignment: .trailing)
                    }
                    .padding(.top, 2)
                }
            }
            Spacer(minLength: 8)
            if progress != nil {
                Button("Abbrechen") { library.cancelDownload(model) }
                    .controlSize(.small)
            } else {
                Button("Herunterladen") { session.download(model) }
                    .buttonStyle(.primary)
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.hairline))
    }

    private var download: some View {
        let model = session.model
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(model.name) einmal laden, dann spricht Piko selbst")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.textStrong)
                    Text("\(model.blurb) · \(model.sizeText), danach offline")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if library.progress(model) != nil {
                    Button("Abbrechen") { library.cancelDownload(model) }
                        .controlSize(.small)
                } else {
                    Button("Herunterladen") { library.download(model) }
                        .buttonStyle(.primary)
                }
            }
            if let fraction = library.progress(model) {
                HStack(spacing: 8) {
                    ProgressBar(fraction: fraction)
                    Text("\(Int((fraction * 100).rounded())) %")
                        .font(.system(size: 11).monospacedDigit())
                        .foregroundStyle(Theme.muted)
                        .frame(width: 32, alignment: .trailing)
                }
            }
            if let problem = library.problem {
                Text(problem)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var progress: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { timeline in
            let elapsed = session.startedAt.map { timeline.date.timeIntervalSince($0) } ?? 0
            HStack(spacing: 10) {
                AILoader(variant: .grid, size: 4)
                    .foregroundStyle(Theme.accent)
                    .frame(width: 16, height: 16)
                Text("Spricht ein mit \(session.voice.name)")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                Text("\(Int(elapsed)) s")
                    .font(.system(size: 12).monospacedDigit())
                    .foregroundStyle(Theme.muted)
                ProgressBar(fraction: min(0.95, elapsed / max(session.expected, 0.5)))
                    .animation(.linear(duration: 0.5), value: elapsed)
            }
        }
    }
}

private struct ProgressBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.card)
                Capsule().fill(Theme.accent).frame(width: max(4, geo.size.width * fraction))
            }
        }
        .frame(height: 4)
    }
}

// MARK: - Pieces

/// ▶︎ / ■ for a voice's sample; a spinner while it's being made.
struct VoicePreviewButton: View {
    let voice: LocalVoices.Voice
    var language = "de"
    var text = ""
    var size: CGFloat = 28
    var action: (() -> Void)?
    private var library: LocalVoiceStore { LocalVoiceStore.shared }

    var body: some View {
        let playing = library.previewing == voice.id
        Button {
            if let action { action() } else { library.togglePreview(voice, language: language, text: text) }
        } label: {
            Group {
                if playing, library.previewLoading {
                    ProgressView().controlSize(.mini)
                } else {
                    Image(systemName: playing ? "stop.fill" : "play.fill")
                        .font(.system(size: size * 0.36, weight: .semibold))
                        .foregroundStyle(playing ? Theme.ink : Theme.secondary)
                }
            }
            .frame(width: size, height: size)
            .background(Circle().fill(playing ? Theme.accent : Theme.card))
            .overlay(Circle().strokeBorder(playing ? .clear : Theme.hairline))
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!library.installed.contains(voice.model))
        .accessibilityLabel(playing ? "Vorschau stoppen" : "Vorschau von \(voice.name)")
    }
}

private struct Chevron: View {
    var body: some View {
        Image(systemName: "chevron.up.chevron.down")
            .font(.system(size: 9, weight: .semibold))
            .foregroundStyle(Theme.muted)
    }
}

private extension View {
    /// A toolbar control: 28 high, quiet surface with a hairline.
    func chip() -> some View {
        padding(.horizontal, 10)
            .frame(height: 28)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
            .contentShape(Rectangle())
    }
}

/// The voice popover: voices of the picked model, each with ▶︎ on the user's own words, and below it the voice
/// library: every model with what it can do, its size and licence, to download, pick or remove.
private struct VoiceList: View {
    @Bindable var session: VoiceStudioSession
    let text: String
    var onDone: () -> Void
    private var library: LocalVoiceStore { LocalVoiceStore.shared }
    @State private var deleting: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            label("Stimme · \(session.model.name)")
            if session.installed {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(session.model.voices) { voice in
                            voiceRow(voice)
                        }
                    }
                }
                .frame(height: min(CGFloat(session.model.voices.count) * 32, 260))
            } else {
                Text("Lade \(session.model.name) unten in der Bibliothek, dann erscheinen hier seine Stimmen.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 8)
            }
            Text(text.trimmingCharacters(in: .whitespaces).isEmpty
                 ? "▶︎ spielt einen Beispielsatz. Mit Text im Eingabefeld hörst du dessen Anfang."
                 : "▶︎ spielt den Anfang deines Textes, so kannst du die Stimmen vergleichen.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 8)
                .padding(.top, 8)
            Divider().overlay(Theme.hairline).padding(.vertical, 8)
            label("Stimmen-Bibliothek")
            ForEach(LocalVoices.models) { model in
                modelRow(model)
            }
            if let problem = library.problem {
                Text(problem)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 8)
                    .padding(.top, 4)
            }
        }
        .padding(8)
        .frame(width: 380)
        .background(Theme.panel)
    }

    private func label(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.muted)
            .padding(.horizontal, 8)
            .padding(.bottom, 4)
    }

    private func voiceRow(_ voice: LocalVoices.Voice) -> some View {
        let selected = voice.id == session.voice.id
        return HStack(spacing: 10) {
            VoicePreviewButton(voice: voice, language: session.language, text: text, size: 24) {
                session.preview(voice, text: text)
            }
            Button {
                session.pick(voice)
                onDone()
            } label: {
                HStack(spacing: 8) {
                    Text(voice.name)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.textStrong)
                    Text(voice.detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                    Spacer(minLength: 8)
                    Image(systemName: "checkmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .opacity(selected ? 1 : 0)
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 6)
        .frame(height: 32)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(selected ? Theme.raised : .clear))
    }

    private func modelRow(_ model: LocalVoices.Model) -> some View {
        let installed = library.installed.contains(model.id)
        let progress = library.progress(model)
        return HStack(alignment: .top, spacing: 8) {
            Button {
                session.pick(model)
            } label: {
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.name)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.textStrong)
                        Text(model.blurb)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                        Text(installed ? String(localized: "Auf deinem Mac · \(model.sizeText)") : model.sizeText)
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(Theme.muted)
                        Text(model.license)
                            .font(.system(size: 10))
                            .foregroundStyle(Theme.muted)
                            .fixedSize(horizontal: false, vertical: true)
                        if let progress {
                            HStack(spacing: 8) {
                                ProgressBar(fraction: progress)
                                Text("\(Int((progress * 100).rounded())) %")
                                    .font(.system(size: 11).monospacedDigit())
                                    .foregroundStyle(Theme.muted)
                                    .frame(width: 32, alignment: .trailing)
                            }
                            .padding(.top, 2)
                        }
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "checkmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.accent)
                        .opacity(model.id == session.model.id ? 1 : 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if progress != nil {
                Button("Abbrechen") { library.cancelDownload(model) }
                    .controlSize(.small)
            } else if !installed {
                Button {
                    session.pick(model)
                    library.download(model)
                } label: {
                    Image(systemName: "arrow.down.circle")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.accent)
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("\(model.name) herunterladen (\(model.sizeText))")
                .accessibilityLabel("\(model.name) herunterladen")
            }
            if installed {
                Button { deleting = model.id } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("\(model.name) vom Mac entfernen")
                .confirmationDialog("\(model.name) entfernen?", isPresented: Binding(
                    get: { deleting == model.id }, set: { if !$0 { deleting = nil } })) {
                    Button("Entfernen", role: .destructive) { library.delete(model) }
                } message: {
                    Text("Die Modelldateien (\(model.sizeText)) werden gelöscht. Deine Aufnahmen bleiben, laden kannst du es jederzeit wieder.")
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
    }
}
