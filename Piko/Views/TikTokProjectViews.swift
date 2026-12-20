import AppKit
import SwiftData
import SwiftUI

// MARK: - New project

/// "Neues TikTok-Projekt": asks for the name, then creates the folder and its lead agent.
struct NewTikTokProjectSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    let onCreate: (Agent) -> Void

    @State private var name = ""
    @FocusState private var focused: Bool

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Neues TikTok-Projekt")
                    .font(.display(20, .medium))
                    .foregroundStyle(Theme.text)
                Text("Piko legt dafür einen eigenen Ordner an, mit „\(TikTokProjects.leadName)“ als Hauptagent, der sich um das Projekt kümmert.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("Projektname")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.muted)
                TextField("z. B. Fakten in 30 Sekunden", text: $name)
                    .textFieldStyle(.plain)
                    .font(.system(size: 15))
                    .focused($focused)
                    .onSubmit(create)
                    .padding(.horizontal, 12)
                    .frame(height: 40)
                    .raised(in: .rect(cornerRadius: Theme.radiusControl))
            }

            HStack {
                Spacer()
                Button("Abbrechen") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("Projekt anlegen", action: create)
                    .buttonStyle(.primary)
                    .keyboardShortcut(.defaultAction)
                    .disabled(trimmed.isEmpty)
            }
        }
        .padding(24)
        .frame(width: 440)
        .background(Theme.panel)
        .onAppear { focused = true }
    }

    private func create() {
        guard !trimmed.isEmpty else { return }
        let lead = TikTokProjects.shared.create(named: trimmed, in: context)
        onCreate(lead)
        dismiss()
    }
}

// MARK: - The right side for a lead

/// For a project's lead: the setup steps until they're done, then the project's home or the chat.
struct TikTokProjectPane: View {
    @Bindable var agent: Agent
    private var store: TikTokProjects { TikTokProjects.shared }

    var body: some View {
        if let folder = agent.folder {
            let project = store.project(for: folder)
            if !project.setupComplete || store.editing.contains(agent.id) {
                TikTokSetupView(agent: agent, folder: folder, initial: project)
            } else if store.mode(for: agent, project: project) == .home {
                if project.parts.isEmpty {
                    TikTokHomeView(agent: agent, folder: folder, project: project)
                } else if let part = shownPart(project) {
                    TikTokPartView(agent: agent, folder: folder, project: project, part: part)
                        .id(part.number)
                } else {
                    TikTokGalleryView(agent: agent, folder: folder, project: project)
                }
            } else {
                VStack(spacing: 8) {
                    TikTokProjectBar(agent: agent, project: project)
                    ChatView(agent: agent)
                }
            }
        } else {
            ChatView(agent: agent)
        }
    }

    /// The part the home shows, or nil for the grid: the one the user opened, else the one being made.
    private func shownPart(_ project: TikTokProject) -> TikTokProject.Part? {
        switch store.openedPart(for: agent) {
        case TikTokProjects.galleryPart: return nil
        case let number?: return project.parts.first { $0.number == number }
        case nil: return project.parts.last.flatMap { $0.stage == .done ? nil : $0 }
        }
    }
}

/// A slim strip above the lead's chat: what the project is set to, the way back to its home and the settings.
private struct TikTokProjectBar: View {
    let agent: Agent
    let project: TikTokProject
    private var store: TikTokProjects { TikTokProjects.shared }

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "play.rectangle")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
            Text(project.name)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    ProjectChip(text: "\(project.languageEntry.flag) \(project.languageEntry.language)")
                    ProjectChip(text: project.lengthText)
                    ProjectChip(text: project.styleText)
                }
                HStack(spacing: 6) {
                    ProjectChip(text: "\(project.languageEntry.flag) \(project.languageEntry.language)")
                    ProjectChip(text: project.lengthText)
                }
                EmptyView()
            }
            Spacer(minLength: 8)
            Button("Übersicht") { withAnimation(Theme.easeEnter) { store.openPart(nil, for: agent) } }
                .buttonStyle(.plain)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.secondary)
            Button {
                withAnimation(Theme.easeEnter) { store.openSettings(for: agent) }
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Projekt-Einstellungen")
        }
        .padding(.horizontal, 16)
        .frame(height: 44)
        .panel()
    }
}

struct ProjectChip: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 12))
            .foregroundStyle(Theme.secondary)
            .lineLimit(1)
            .padding(.horizontal, 8)
            .frame(height: 22)
            .background(Theme.raised, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

// MARK: - Home after the setup

/// After the setup: how the first part starts, Piko's idea or the user's own.
struct TikTokHomeView: View {
    @Bindable var agent: Agent
    let folder: AgentFolder
    let project: TikTokProject

    @State private var mode: TikTokProject.FirstPartMode = .piko
    @State private var idea = ""
    @State private var changing = false
    @FocusState private var ideaFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(AgentRuntime.self) private var runtime
    @Environment(\.modelContext) private var context
    private var store: TikTokProjects { TikTokProjects.shared }

    private var canStart: Bool { mode == .piko || !idea.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var pipeline: TikTokPipeline { TikTokPipeline.shared }
    @State private var chosen: Int?

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.hairline).frame(height: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    summary
                    if pipeline.isRunning(folder) {
                        thinking
                    } else if !project.beginnings.isEmpty && !changing {
                        beginningsChoice
                    } else if let first = project.firstPart, !changing {
                        saved(first)
                    } else {
                        firstPartChoice
                    }
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, 32)
                .padding(.vertical, 28)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.never)
        }
        .panel()
        .onAppear {
            if let first = project.firstPart {
                mode = first.mode
                idea = first.idea
            }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            OrbView(agent: agent, mood: .happy, size: 42, gaze: true)
                .frame(width: 48, height: 48)
            VStack(alignment: .leading, spacing: 4) {
                Text(project.name)
                    .font(.display(19, .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text("TikTok-Projekt · \(agent.name) ist bereit")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.ready)
            }
            Spacer(minLength: 8)
            Button("Einstellungen") { withAnimation(Theme.easeEnter) { store.openSettings(for: agent) } }
            Button("Zum Chat") { withAnimation(Theme.easeEnter) { store.show(.chat, for: agent) } }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Eingerichtet")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.muted)
            VStack(spacing: 0) {
                summaryRow("Thema", project.topic)
                summaryRow("Sprache", "\(project.languageEntry.flag) \(project.languageEntry.language) · \(project.languageEntry.country)")
                summaryRow("Stimme", project.voiceText)
                summaryRow("Skripte", project.scriptMode == .assistant ? String(localized: "Piko-Assistent") : String(localized: "Selbst geschrieben"))
                summaryRow("Stil", project.styleText)
                summaryRow("Format", project.format.label)
                summaryRow("Länge", project.lengthText)
                summaryRow("Story-KI", TikTokAI.storyText(project.storyModel))
                summaryRow("Video-Agent", TikTokAI.videoText(project.videoModel), last: true)
            }
            .card()
        }
    }

    private func summaryRow(_ label: LocalizedStringKey, _ value: String, last: Bool = false) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(label)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 80, alignment: .leading)
                Text(value.isEmpty ? "–" : value)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            if !last { Rectangle().fill(Theme.hairline).frame(height: 1).padding(.leading, 14) }
        }
    }

    private var firstPartChoice: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Ersten Part erstellen lassen")
                    .font(.display(22, .medium))
                    .foregroundStyle(Theme.text)
                Text("Wie soll dein erstes Video anfangen?")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
            }
            HStack(alignment: .top, spacing: 12) {
                ChoiceCard(icon: "sparkles", title: "Piko macht den Anfang",
                           detail: "\(agent.name) schlägt dir drei Anfänge zu deinem Thema vor – du wählst einen davon aus.",
                           selected: mode == .piko) { mode = .piko }
                ChoiceCard(icon: "pencil.line", title: "Ich gebe den Anfang vor",
                           detail: "Du beschreibst, was im ersten Video passieren soll.",
                           selected: mode == .own) {
                    mode = .own
                    ideaFocused = true
                }
            }
            if mode == .own {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Was soll im ersten Video passieren?")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    TextField("z. B. Ein Höhlenmensch entdeckt zum ersten Mal Feuer und verbrennt sich prompt die Finger.",
                              text: $idea, axis: .vertical)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .lineLimit(3...8)
                        .focused($ideaFocused)
                        .padding(12)
                        .raised(in: .rect(cornerRadius: 10))
                }
                .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 6)))
            }
            AntialgorithmToggle(on: Binding(get: { project.antialgorithm }, set: { on in
                var updated = project
                updated.antialgorithm = on
                store.save(updated, for: folder)
            }))
            HStack {
                if changing {
                    Button("Abbrechen") { changing = false }
                }
                Spacer()
                Button(mode == .piko ? "Drei Anfänge vorschlagen lassen" : "Ersten Part erstellen lassen", action: start)
                    .buttonStyle(.primary)
                    .disabled(!canStart)
            }
        }
        .animation(Theme.easeEnter, value: mode)
    }

    private func saved(_ first: TikTokProject.FirstPart) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Erster Part")
                .font(.display(22, .medium))
                .foregroundStyle(Theme.text)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(Theme.ready)
                    Text(first.mode == .piko ? "Piko macht den Anfang" : "Dein Anfang")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Spacer()
                    Button("Ändern") { changing = true }
                        .buttonStyle(.plain)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.secondary)
                }
                if first.mode == .own {
                    Text(first.idea)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let problem = pipeline.beginningsProblem[folder.id] {
                    Text(problem)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.waiting)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    Text("Ist im Projektordner gespeichert.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                    Spacer()
                    Button(first.mode == .piko ? "Drei Anfänge vorschlagen lassen" : "Ersten Part erstellen lassen") { launch(first) }
                        .buttonStyle(.primary)
                }
            }
            .padding(14)
            .card()
        }
    }

    private func start() {
        var updated = project
        updated.firstPart = .init(mode: mode, idea: mode == .own ? idea.trimmingCharacters(in: .whitespacesAndNewlines) : "",
                                  savedAt: .now)
        // Stay on the home to show what was saved; "Zum Chat" goes on from here.
        store.show(.home, for: agent)
        store.save(updated, for: folder)
        agent.systemPrompt = TikTokProjects.prompt(for: updated)
        changing = false
        if let first = updated.firstPart { launch(first) }
    }

    /// Own beginning: straight to the author. Piko's: three beginnings to choose from first.
    private func launch(_ first: TikTokProject.FirstPart) {
        withAnimation(Theme.easeEnter) {
            if first.mode == .own {
                pipeline.startFirstPart(idea: first.idea, lead: agent, folder: folder, runtime: runtime, context: context)
            } else {
                chosen = nil
                pipeline.suggestBeginnings(lead: agent, folder: folder, runtime: runtime, context: context)
            }
        }
    }

    // MARK: Three beginnings

    private var thinking: some View {
        VStack(spacing: 14) {
            ProgressView()
                .controlSize(.large)
            Text("\(agent.name) denkt sich drei Anfänge aus")
                .font(.display(20, .medium))
                .foregroundStyle(Theme.text)
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                Text(runtime.step.values.first ?? elapsed)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
            }
            Button("Abbrechen") { pipeline.cancel(folder) }
                .buttonStyle(.plain)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 40)
    }

    private var elapsed: String {
        guard let start = pipeline.startedAt[folder.id] else { return "" }
        let seconds = Int(Date.now.timeIntervalSince(start))
        return String(localized: "Läuft · \(seconds / 60):\(String(format: "%02d", seconds % 60))")
    }

    private var beginningsChoice: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Such dir einen Anfang aus")
                    .font(.display(22, .medium))
                    .foregroundStyle(Theme.text)
                Text("Drei Vorschläge von \(agent.name) für dein erstes Video.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
            }
            ForEach(Array(project.beginnings.enumerated()), id: \.offset) { index, beginning in
                let parts = beginning.components(separatedBy: " – ")
                ChoiceCard(icon: "\(index + 1).circle",
                           title: LocalizedStringKey(parts.count > 1 ? parts[0] : "Anfang \(index + 1)"),
                           detail: parts.count > 1 ? parts.dropFirst().joined(separator: " – ") : beginning,
                           selected: chosen == index) { chosen = index }
            }
            AntialgorithmToggle(on: Binding(get: { project.antialgorithm }, set: { on in
                var updated = project
                updated.antialgorithm = on
                store.save(updated, for: folder)
            }))
            HStack {
                Button("Neue Vorschläge") {
                    chosen = nil
                    pipeline.suggestBeginnings(lead: agent, folder: folder, runtime: runtime, context: context)
                }
                Button("Anderen Anfang wählen") { changing = true }
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.secondary)
                Spacer()
                Button("Mit diesem Anfang starten") {
                    guard let chosen, project.beginnings.indices.contains(chosen) else { return }
                    withAnimation(Theme.easeEnter) {
                        pipeline.startFirstPart(idea: project.beginnings[chosen], lead: agent, folder: folder,
                                                runtime: runtime, context: context)
                    }
                }
                .buttonStyle(.primary)
                .disabled(chosen == nil)
            }
        }
    }
}

// MARK: - Pieces

/// „Weg vom Durchschnitt“ before a part starts: the author uses the antialgorithm skill.
struct AntialgorithmToggle: View {
    @Binding var on: Bool

    var body: some View {
        Toggle(isOn: $on) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text("Weg vom Durchschnitt")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                    Link(destination: URL(string: TikTokPipeline.antialgorithmRepo)!) {
                        Text("antialgorithm")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.muted)
                    }
                }
                Text("Der Autor nennt sich zuerst die Idee, die fast jedes Video nehmen würde, und geht dann bewusst davon weg – für Hooks und Wendungen, die nicht austauschbar klingen.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .toggleStyle(.switch)
        .tint(Theme.accent)
        .padding(12)
        .card()
    }
}

/// A large selectable card with an icon, a title and a line of detail.
struct ChoiceCard: View {
    let icon: String
    let title: LocalizedStringKey
    let detail: String
    var badge: LocalizedStringKey?
    let selected: Bool
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Image(systemName: icon)
                        .font(.system(size: 17))
                        .foregroundStyle(selected ? Theme.accent : Theme.secondary)
                        .frame(width: 34, height: 34)
                        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    Spacer()
                    if let badge {
                        Text(badge)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Theme.ink)
                            .padding(.horizontal, 7)
                            .frame(height: 20)
                            .background(Theme.accent, in: Capsule())
                    }
                    SelectionDot(selected: selected)
                }
                Text(title)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .multilineTextAlignment(.leading)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(shape.fill(hovering && !selected ? Theme.raised : Theme.card))
            .overlay(shape.strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 1.5 : 1))
            .contentShape(shape)
        }
        .buttonStyle(PressableStyle())
        .onHover { hovering = $0 }
        .animation(Theme.ease, value: selected)
        .animation(Theme.ease, value: hovering)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A radio dot: an empty ring, or filled with the accent when chosen.
struct SelectionDot: View {
    let selected: Bool

    var body: some View {
        ZStack {
            Circle().strokeBorder(selected ? Theme.accent : Theme.muted.opacity(0.6), lineWidth: 1.5)
            if selected { Circle().fill(Theme.accent).padding(4) }
        }
        .frame(width: 16, height: 16)
    }
}

/// A GIF from disk, still on its first frame unless `playing`. Decoded once per file.
struct AnimatedGIF: NSViewRepresentable {
    let url: URL
    var playing: Bool

    private static var cache: [URL: NSImage] = [:]

    func makeNSView(context: Context) -> NSImageView {
        let view = NSImageView()
        view.imageScaling = .scaleProportionallyUpOrDown
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultLow, for: .vertical)
        view.image = Self.image(url)
        view.animates = playing
        return view
    }

    func updateNSView(_ view: NSImageView, context: Context) {
        if view.animates != playing {
            view.animates = playing
            // Back to the first frame when it stops, so the grid rests on a calm picture.
            if !playing { view.image = nil; view.image = Self.image(url) }
        }
    }

    private static func image(_ url: URL) -> NSImage? {
        if let cached = cache[url] { return cached }
        let image = NSImage(contentsOf: url)
        cache[url] = image
        return image
    }
}
