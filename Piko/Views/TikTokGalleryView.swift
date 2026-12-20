import AVFoundation
import SwiftData
import SwiftUI

/// Regie's home once parts exist: every video made so far in a grid, and a last tile for the next part.
struct TikTokGalleryView: View {
    @Bindable var agent: Agent
    let folder: AgentFolder
    let project: TikTokProject

    @State private var choosing = false
    private var store: TikTokProjects { TikTokProjects.shared }
    private var pipeline: TikTokPipeline { TikTokPipeline.shared }

    private var portrait: Bool { project.format == .portrait }
    private var doneCount: Int { project.parts.filter { $0.stage == .done }.count }
    private var canStartNext: Bool { !pipeline.isRunning(folder) && (project.parts.last?.stage ?? .done) == .done }
    private var nextNumber: Int { (project.parts.map(\.number).max() ?? 0) + 1 }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(Theme.hairline).frame(height: 1)
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: portrait ? 150 : 250, maximum: portrait ? 200 : 340),
                                             spacing: 16, alignment: .top)],
                          alignment: .leading, spacing: 20) {
                    ForEach(project.parts) { part in
                        PartTile(part: part, folder: folder, portrait: portrait,
                                 running: pipeline.isRunning(folder) && part.number == project.parts.last?.number) {
                            withAnimation(Theme.easeEnter) { store.openPart(part.number, for: agent) }
                        }
                    }
                    NextPartTile(number: nextNumber, portrait: portrait, enabled: canStartNext) { choosing = true }
                }
                .padding(.horizontal, 28)
                .padding(.vertical, 24)
            }
            .scrollIndicators(.automatic)
        }
        .panel()
        .sheet(isPresented: $choosing) {
            NextPartSheet(agent: agent, folder: folder, project: project, number: nextNumber)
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
                Text(doneCount == 1 ? "1 Video · \(agent.name) ist bereit" : "\(doneCount) Videos · \(agent.name) ist bereit")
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
}

// MARK: - Tiles

/// One part: the video's first frame (or how far it got), its number and title.
private struct PartTile: View {
    let part: TikTokProject.Part
    let folder: AgentFolder
    let portrait: Bool
    let running: Bool
    let action: () -> Void

    @State private var thumbnail: CGImage?
    @State private var hovering = false

    private var title: String {
        let title = TikTokPipeline.parse(TikTokPipeline.script(of: part, in: folder)).title
        return title.isEmpty ? (part.idea.isEmpty ? String(localized: "Noch ohne Titel") : part.idea) : title
    }

    private var status: String? {
        if running { return String(localized: "Wird gerade gemacht") }
        switch part.stage {
        case .done: return nil
        case .script: return String(localized: "Skript wartet auf dich")
        case .voice: return String(localized: "Aufnahme wartet auf dich")
        default: return part.problem == nil ? String(localized: "Unterbrochen") : String(localized: "Hat nicht geklappt")
        }
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                ZStack {
                    shape.fill(Theme.raised)
                    if let thumbnail {
                        Image(decorative: thumbnail, scale: 1)
                            .resizable()
                            .scaledToFill()
                    } else {
                        Image(systemName: running ? "hourglass" : part.stage == .done ? "film" : "doc.text")
                            .font(.system(size: 22))
                            .foregroundStyle(Theme.muted)
                    }
                    if part.stage == .done && hovering {
                        Image(systemName: "play.fill")
                            .font(.system(size: 18))
                            .foregroundStyle(.white)
                            .frame(width: 44, height: 44)
                            .background(.black.opacity(0.45), in: Circle())
                            .transition(.opacity)
                    }
                }
                .aspectRatio(portrait ? 9 / 16 : 16 / 9, contentMode: .fit)
                .clipShape(shape)
                .overlay(shape.strokeBorder(hovering ? Theme.accent.opacity(0.7) : Theme.hairline, lineWidth: 1))

                VStack(alignment: .leading, spacing: 2) {
                    Text("Part \(part.number)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    Text(title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    if let status {
                        Text(status)
                            .font(.system(size: 11))
                            .foregroundStyle(running ? Theme.accent : Theme.waiting)
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .onHover { hovering = $0 }
        .animation(Theme.ease, value: hovering)
        .task(id: part.stage) { await loadThumbnail() }
    }

    private func loadThumbnail() async {
        guard part.stage == .done, let url = TikTokPipeline.video(of: part, in: folder) else { return }
        let generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 480, height: 480)
        // A moment in, past a black first frame.
        thumbnail = try? await generator.image(at: CMTime(seconds: 1, preferredTimescale: 600)).image
    }
}

/// The last tile: the next part.
private struct NextPartTile: View {
    let number: Int
    let portrait: Bool
    let enabled: Bool
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                VStack(spacing: 10) {
                    Image(systemName: "plus")
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(enabled && hovering ? Theme.accent : Theme.secondary)
                        .frame(width: 44, height: 44)
                        .background(Theme.raised, in: Circle())
                    Text("Nächster Part")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .aspectRatio(portrait ? 9 / 16 : 16 / 9, contentMode: .fit)
                .background(shape.fill(hovering && enabled ? Theme.raised.opacity(0.5) : .clear))
                .overlay(shape.strokeBorder(hovering && enabled ? Theme.accent.opacity(0.7) : Theme.hairline,
                                            style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])))

                VStack(alignment: .leading, spacing: 2) {
                    Text("Part \(number)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.muted)
                    Text(enabled ? "Neues Video erstellen" : "Erst den laufenden Part fertig machen")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(2)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.55)
        .onHover { hovering = $0 }
        .animation(Theme.ease, value: hovering)
    }
}

// MARK: - Next part

/// How the next part starts: Piko continues the last one, Piko thinks of a new one, or the user says what happens.
private struct NextPartSheet: View {
    @Bindable var agent: Agent
    let folder: AgentFolder
    let project: TikTokProject
    let number: Int

    @State private var kind: TikTokProject.Part.Kind = .sequel
    @State private var idea = ""
    @FocusState private var ideaFocused: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(AgentRuntime.self) private var runtime
    @Environment(\.modelContext) private var context
    private var store: TikTokProjects { TikTokProjects.shared }

    private var trimmed: String { idea.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canStart: Bool { kind != .own || !trimmed.isEmpty }
    private var previous: TikTokProject.Part? { project.parts.last { $0.stage == .done } }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Part \(number) erstellen")
                    .font(.display(20, .medium))
                    .foregroundStyle(Theme.text)
                Text("Danach läuft alles wie beim ersten Part: Skript lesen, Stimme anhören, Video.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
            }

            VStack(spacing: 10) {
                ChoiceCard(icon: "arrow.turn.down.right", title: "Passende Fortsetzung",
                           detail: previous.map { String(localized: "\(agent.name) erzählt Part \($0.number) weiter – gleiche Welt, neue Wendung.") }
                               ?? String(localized: "\(agent.name) erzählt den letzten Part weiter."),
                           selected: kind == .sequel) { kind = .sequel }
                ChoiceCard(icon: "sparkles", title: "Neuer Part von Piko",
                           detail: String(localized: "\(agent.name) denkt sich ein neues Video zu deinem Thema aus, das für sich allein steht."),
                           selected: kind == .fresh) { kind = .fresh }
                ChoiceCard(icon: "pencil.line", title: "Ich gebe den Inhalt vor",
                           detail: String(localized: "Du beschreibst, was im Video passieren soll."),
                           selected: kind == .own) {
                    kind = .own
                    ideaFocused = true
                }
            }

            if kind == .own {
                TextField("Was soll in Part \(number) passieren?", text: $idea, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .lineLimit(3...6)
                    .focused($ideaFocused)
                    .padding(12)
                    .raised(in: .rect(cornerRadius: 10))
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .offset(y: 6)))
            }

            AntialgorithmToggle(on: Binding(get: { project.antialgorithm }, set: { on in
                var updated = project
                updated.antialgorithm = on
                store.save(updated, for: folder)
            }))

            HStack {
                Spacer()
                Button("Abbrechen") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("Part \(number) erstellen lassen", action: start)
                    .buttonStyle(.primary)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canStart)
            }
        }
        .padding(24)
        .frame(width: 520)
        .background(Theme.panel)
        .animation(Theme.easeEnter, value: kind)
    }

    private func start() {
        let started = TikTokPipeline.shared.startNextPart(kind: kind, idea: trimmed, lead: agent, folder: folder,
                                                          runtime: runtime, context: context)
        dismiss()
        if let started {
            withAnimation(Theme.easeEnter) { store.openPart(started, for: agent) }
        }
    }
}
