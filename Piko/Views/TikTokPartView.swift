import AppKit
import AVKit
import SwiftData
import SwiftUI

/// Regie's screen while a part is made: a big ring while the helpers work, then the script to read, the recording to
/// hear and finally the video. After script and recording the user says „Passt so“ or what should change.
struct TikTokPartView: View {
    @Bindable var agent: Agent
    let folder: AgentFolder
    let project: TikTokProject
    let part: TikTokProject.Part

    @Environment(AgentRuntime.self) private var runtime
    @Environment(\.modelContext) private var context
    @State private var changing = false
    @State private var feedback = ""
    @FocusState private var feedbackFocused: Bool
    private var store: TikTokProjects { TikTokProjects.shared }
    private var pipeline: TikTokPipeline { TikTokPipeline.shared }
    private var running: Bool { pipeline.isRunning(folder) }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.hairline).frame(height: 1)
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .panel()
        .animation(Theme.easeEnter, value: part.stage)
        .animation(Theme.easeEnter, value: running)
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            OrbView(agent: agent, mood: running ? .thinking : .happy, size: 42, gaze: true)
                .frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 4) {
                Text("\(project.name) · Part \(part.number)")
                    .font(.display(19, .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text(statusLine)
                    .font(.system(size: 12))
                    .foregroundStyle(running ? Theme.accent : Theme.muted)
            }
            Spacer(minLength: 16)
            StageBar(stage: part.stage)
                .frame(maxWidth: 260)
            if showsAllVideos {
                Button("Alle Videos") { withAnimation(Theme.easeEnter) { store.openPart(TikTokProjects.galleryPart, for: agent) } }
            }
            Button("Einstellungen") { withAnimation(Theme.easeEnter) { store.openSettings(for: agent) } }
            Button("Zum Chat") { withAnimation(Theme.easeEnter) { store.show(.chat, for: agent) } }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    /// The way back to the grid: once this part is done or an earlier one is.
    private var showsAllVideos: Bool {
        part.stage == .done || project.parts.contains { $0.number != part.number && $0.stage == .done }
    }

    private var statusLine: String {
        if running { return String(localized: "\(agent.name) arbeitet") }
        switch part.stage {
        case .script: return String(localized: "Skript fertig – lies es dir durch")
        case .voice: return String(localized: "Aufnahme fertig – hör sie dir an")
        case .done: return String(localized: "Video fertig")
        default: return part.problem == nil ? String(localized: "Unterbrochen") : String(localized: "Hat nicht geklappt")
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if part.isWork {
            if running {
                WorkingView(agent: agent, folder: folder, project: project, part: part)
            } else {
                stopped
            }
        } else {
            switch part.stage {
            case .script: scriptReview
            case .voice: voiceReview
            default: finished
            }
        }
    }

    /// A step that failed or was interrupted (Piko quit while it ran).
    private var stopped: some View {
        VStack(spacing: 14) {
            Image(systemName: part.problem == nil ? "pause.circle" : "exclamationmark.triangle")
                .font(.system(size: 34))
                .foregroundStyle(part.problem == nil ? Theme.muted : Theme.waiting)
            Text(part.problem == nil ? "Dieser Schritt wurde unterbrochen" : "Das hat nicht geklappt")
                .font(.display(20, .medium))
                .foregroundStyle(Theme.text)
            if let problem = part.problem {
                Text(problem)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 460)
                    .textSelection(.enabled)
            }
            Button("Noch mal versuchen") {
                pipeline.retry(lead: agent, folder: folder, runtime: runtime, context: context)
            }
            .buttonStyle(.primary)
        }
        .padding(32)
    }

    // MARK: Script

    private var scriptReview: some View {
        let text = TikTokPipeline.script(of: part, in: folder)
        let script = TikTokPipeline.parse(text)
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(script.title.isEmpty ? "Part \(part.number)" : script.title)
                            .font(.display(24, .medium))
                            .foregroundStyle(Theme.text)
                        HStack(spacing: 6) {
                            ProjectChip(text: "\(script.scenes.count) Szenen")
                            if let seconds = Self.estimatedSeconds(script) { ProjectChip(text: "≈ \(VideoLength.format(seconds: seconds)) gesprochen") }
                            ProjectChip(text: project.format.label)
                        }
                        if !script.voiceStyle.isEmpty {
                            Label(script.voiceStyle, systemImage: "waveform")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.secondary)
                        }
                    }
                    ForEach(script.scenes) { scene in
                        SceneCard(scene: scene)
                    }
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 32)
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.never)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            decisionBar(okTitle: "Passt so – Stimme aufnehmen",
                        changePrompt: "Was soll am Skript anders werden?",
                        changePlaceholder: "z. B. Der Hook ist zu lang, und am Ende soll eine Frage an die Zuschauer stehen.",
                        changeTitle: "Überarbeiten lassen",
                        reveal: TikTokPipeline.scriptURL(of: part, in: folder))
        }
    }

    /// Spoken length from the characters (narration without stage directions).
    static func estimatedSeconds(_ script: TikTokPipeline.Script) -> Int? {
        let characters = script.scenes.map { TikTokPipeline.spoken($0.narration).count }.reduce(0, +)
        guard characters > 0 else { return nil }
        return Int((Double(characters) / VoiceoverTools.charactersPerMinute * 60).rounded())
    }

    // MARK: Voice

    private var voiceReview: some View {
        let files = TikTokPipeline.recordings(of: part, in: folder)
        let scenes = TikTokPipeline.parse(TikTokPipeline.script(of: part, in: folder)).scenes
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Hör rein")
                            .font(.display(24, .medium))
                            .foregroundStyle(Theme.text)
                        Text("Eine Aufnahme pro Szene mit \(project.voiceText). Danach baut der Animator das Video genau auf diese Längen.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    ForEach(Array(files.enumerated()), id: \.element) { index, url in
                        VStack(alignment: .leading, spacing: 8) {
                            VoiceNoteCard(url: url, title: index < scenes.count ? "Szene \(index + 1): \(scenes[index].title)" : url.deletingPathExtension().lastPathComponent)
                            if index < scenes.count {
                                NarrationText(text: scenes[index].narration)
                                    .font(.system(size: 12))
                            }
                        }
                        .padding(14)
                        .card()
                    }
                }
                .frame(maxWidth: 680, alignment: .leading)
                .padding(.horizontal, 32)
                .padding(.vertical, 24)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.never)
            Rectangle().fill(Theme.hairline).frame(height: 1)
            decisionBar(okTitle: "Passt so – Video bauen",
                        changePrompt: "Wie soll die Stimme anders klingen?",
                        changePlaceholder: "z. B. Etwas langsamer und ernster, weniger Begeisterung.",
                        changeTitle: "Neu aufnehmen",
                        reveal: TikTokPipeline.voiceDirectory(of: part, in: folder))
        }
    }

    // MARK: Done

    private var finished: some View {
        VStack(spacing: 16) {
            if let url = TikTokPipeline.video(of: part, in: folder) {
                VideoPlayer(player: AVPlayer(url: url))
                    .aspectRatio(project.format == .portrait ? 9 / 16 : 16 / 9, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous))
                    .frame(maxWidth: project.format == .portrait ? 360 : 720, maxHeight: 640)
                HStack(spacing: 8) {
                    Button("Im Finder zeigen") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                    Button("Alle Videos") { withAnimation(Theme.easeEnter) { store.openPart(TikTokProjects.galleryPart, for: agent) } }
                        .buttonStyle(.primary)
                }
            } else {
                Text("Das Video ist nicht mehr im Projektordner.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
            }
        }
        .padding(28)
    }

    // MARK: Decision

    /// „Passt so“ or a change request, at the bottom of script and recording.
    private func decisionBar(okTitle: LocalizedStringKey, changePrompt: LocalizedStringKey, changePlaceholder: LocalizedStringKey,
                             changeTitle: LocalizedStringKey, reveal: URL) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if changing {
                Text(changePrompt)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.muted)
                TextField(changePlaceholder, text: $feedback, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .lineLimit(2...5)
                    .focused($feedbackFocused)
                    .padding(12)
                    .raised(in: .rect(cornerRadius: 10))
            }
            HStack(spacing: 8) {
                Button("Im Finder zeigen") { NSWorkspace.shared.activateFileViewerSelecting([reveal]) }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Spacer()
                if changing {
                    Button("Abbrechen") { changing = false; feedback = "" }
                    Button(changeTitle) {
                        let wish = feedback.trimmingCharacters(in: .whitespacesAndNewlines)
                        changing = false
                        feedback = ""
                        pipeline.revise(wish, lead: agent, folder: folder, runtime: runtime, context: context)
                    }
                    .buttonStyle(.primary)
                    .disabled(feedback.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } else {
                    Button("Ändern …") {
                        changing = true
                        feedbackFocused = true
                    }
                    Button(okTitle) {
                        pipeline.approve(lead: agent, folder: folder, runtime: runtime, context: context)
                    }
                    .buttonStyle(.primary)
                    .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .animation(Theme.ease, value: changing)
    }
}

// MARK: - Working

/// The big ring while a helper works: how far the part is, who works on what right now, and the helper's
/// approval requests (commands of the animator, for example).
private struct WorkingView: View {
    let agent: Agent
    let folder: AgentFolder
    let project: TikTokProject
    let part: TikTokProject.Part

    @Environment(AgentRuntime.self) private var runtime
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Query private var agents: [Agent]
    @State private var spin = false
    private var pipeline: TikTokPipeline { TikTokPipeline.shared }

    private var role: TikTokPipeline.Role {
        switch part.stage {
        case .recording: .voice
        case .building: .video
        default: .story
        }
    }

    private var helper: Agent? {
        guard let raw = project.helpers[role.rawValue], let id = UUID(uuidString: raw) else { return nil }
        return agents.first { $0.id == id }
    }

    /// Done share of the whole part: a third per step, the running one half filled.
    private var progress: Double {
        switch part.stage {
        case .writing: 1.0 / 6
        case .recording: 3.0 / 6
        default: 5.0 / 6
        }
    }

    private var title: String {
        switch part.stage {
        case .writing: part.feedback == nil
            ? String(localized: "\(role.name) schreibt das Skript")
            : String(localized: "\(role.name) überarbeitet das Skript")
        case .recording: String(localized: "\(role.name) nimmt die Stimme auf")
        default: String(localized: "\(role.name) baut das Video")
        }
    }

    private var detail: String {
        switch part.stage {
        case .writing: String(localized: "Szenen, Bild und Sprechertext mit Regieanweisungen für die Stimme – passend zu \(project.topic).")
        case .recording: String(localized: "Eine Aufnahme pro Szene mit \(project.voiceText). Die Längen bestimmen später die Szenen.")
        default: String(localized: "Als Animation im Code mit dem Skill deines Stils, jede Szene genau so lang wie ihre Aufnahme.")
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                ring
                    .padding(.top, 36)
                VStack(spacing: 6) {
                    Text("\(agent.name) arbeitet")
                        .font(.display(24, .medium))
                        .foregroundStyle(Theme.text)
                    Text(title)
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.accent)
                    Text(detail)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 440)
                        .fixedSize(horizontal: false, vertical: true)
                }
                liveLine
                if let approval = runtime.approvals[agent.id] {
                    ApprovalCard(approval: approval, agent: approval.actor) { runtime.decide(agent.id, $0) }
                        .frame(maxWidth: 560)
                        .transition(.opacity.combined(with: .offset(y: 6)))
                }
                Button("Abbrechen") { pipeline.cancel(folder) }
                    .buttonStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 32)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        .animation(Theme.easeEnter, value: runtime.approvals[agent.id]?.id)
        .onAppear { spin = true }
    }

    private var ring: some View {
        ZStack {
            Circle()
                .stroke(Theme.raised, lineWidth: 10)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(Theme.accent, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(Theme.easeEnter, value: progress)
            // The moving arc says „still working“, also when nothing visible changes for minutes.
            Circle()
                .trim(from: 0, to: 0.08)
                .stroke(Theme.accent.opacity(0.45), style: StrokeStyle(lineWidth: 4, lineCap: .round))
                .padding(16)
                .rotationEffect(.degrees(spin && !reduceMotion ? 360 : 0))
                .animation(reduceMotion ? nil : .linear(duration: 1.6).repeatForever(autoreverses: false), value: spin)
            if let helper {
                OrbView(agent: helper, mood: runtime.activity[helper.id] ?? .thinking, size: 74, gaze: true)
                    .frame(width: 84, height: 84)
            } else {
                OrbView(agent: agent, mood: .thinking, size: 74, gaze: true)
                    .frame(width: 84, height: 84)
            }
        }
        .frame(width: 190, height: 190)
        .accessibilityElement()
        .accessibilityLabel(title)
        .accessibilityValue("\(Int(progress * 100)) %")
    }

    /// What the helper is doing right now and how long it has been at it.
    private var liveLine: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            HStack(spacing: 8) {
                if let helper, let step = runtime.step[helper.id], !step.isEmpty {
                    Text(step)
                        .lineLimit(1)
                        .truncationMode(.tail)
                } else if runtime.approvals[agent.id] != nil {
                    Text("Wartet auf deine Freigabe")
                } else {
                    Text("Läuft")
                }
                if let start = pipeline.startedAt[folder.id] {
                    Text("·")
                    Text(Duration.seconds(context.date.timeIntervalSince(start)).formatted(.time(pattern: .minuteSecond)))
                        .monospacedDigit()
                }
            }
            .font(.figure(12))
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: 480)
        }
    }
}

// MARK: - Pieces

/// Skript · Stimme · Video, the current one highlighted.
private struct StageBar: View {
    let stage: TikTokProject.Part.Stage

    private var index: Int {
        switch stage {
        case .writing, .script: 0
        case .recording, .voice: 1
        case .building: 2
        case .done: 3
        }
    }

    var body: some View {
        HStack(spacing: 6) {
            ForEach(Array(["Skript", "Stimme", "Video"].enumerated()), id: \.offset) { offset, label in
                VStack(spacing: 4) {
                    Capsule()
                        .fill(offset < index ? Theme.secondary.opacity(0.6) : offset == index ? Theme.accent : Theme.raised)
                        .frame(height: 4)
                    Text(LocalizedStringKey(label))
                        .font(.system(size: 10, weight: offset == index ? .semibold : .regular))
                        .foregroundStyle(offset == index ? Theme.text : Theme.muted)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// One scene of the script: name, what's on screen, the narration with its stage directions set off.
private struct SceneCard: View {
    let scene: TikTokPipeline.Scene

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("\(scene.number)")
                    .font(.figure(12, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(width: 22, height: 22)
                    .background(Theme.accent, in: Circle())
                Text(scene.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.text)
            }
            if !scene.picture.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "photo")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.muted)
                        .frame(width: 14)
                    Text(scene.picture)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "waveform")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 14)
                NarrationText(text: scene.narration)
                    .font(.system(size: 14))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
        .textSelection(.enabled)
    }
}

/// Narration with [stage directions] in the accent colour, so they read as directions, not words.
struct NarrationText: View {
    let text: String

    var body: some View {
        Text(attributed)
            .foregroundStyle(Theme.text)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var attributed: AttributedString {
        var result = AttributedString()
        var rest = Substring(text)
        while let open = rest.firstIndex(of: "["), let close = rest[open...].firstIndex(of: "]") {
            result += AttributedString(String(rest[..<open]))
            var direction = AttributedString(String(rest[open...close]))
            direction.foregroundColor = Theme.accent
            result += direction
            rest = rest[rest.index(after: close)...]
        }
        result += AttributedString(String(rest))
        return result
    }
}
