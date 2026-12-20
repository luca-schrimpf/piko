import SwiftData
import SwiftUI

enum AgentEditorTarget: Identifiable {
    case new
    /// A new agent filled in for video with Higgsfield.
    case newVideo
    /// A new agent filled in for speech with Piko's own voices.
    case newVoice
    case edit(Agent)

    var id: String {
        switch self {
        case .new: "new"
        case .newVideo: "newVideo"
        case .newVoice: "newVoice"
        case .edit(let agent): agent.id.uuidString
        }
    }
}

struct AgentListView: View {
    @Environment(\.modelContext) private var context
    @Environment(AgentRuntime.self) private var runtime
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @Query(sort: \AgentFolder.sortIndex) private var folders: [AgentFolder]
    @Binding var selectedAgentID: UUID?

    @State private var search = ""
    @State private var collapsed: Set<UUID> = []
    @State private var unassignedCollapsed = false
    @State private var editorTarget: AgentEditorTarget?
    @State private var showNewFolder = false
    @State private var folderToRename: AgentFolder?
    @State private var folderKnowledge: AgentFolder?
    @State private var folderName = ""
    @State private var agentToDelete: Agent?
    @State private var showNewTikTok = false

    private func matches(_ agent: Agent) -> Bool {
        let q = search.trimmingCharacters(in: .whitespaces)
        return q.isEmpty || agent.name.localizedCaseInsensitiveContains(q) || agent.role.localizedCaseInsensitiveContains(q)
    }

    private var mainAgents: [Agent] { agents.filter { $0.isMain && matches($0) } }
    private var unassigned: [Agent] { agents.filter { !$0.isMain && $0.folder == nil && matches($0) } }
    private func members(of folder: AgentFolder) -> [Agent] {
        folder.agents.filter(matches).sorted { $0.sortIndex < $1.sortIndex }
    }

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 2) {
                    ForEach(mainAgents) { row($0) }

                    ForEach(folders) { folder in
                        let items = members(of: folder)
                        if !items.isEmpty || search.isEmpty {
                            FolderHeader(title: folder.name, collapsed: collapsed.contains(folder.id),
                                         icon: folder.isTikTokProject ? "play.rectangle" : nil) {
                                toggle(folder.id)
                            }
                            .contextMenu {
                                Button("Wissen anzeigen", systemImage: "books.vertical") {
                                    folderKnowledge = folder
                                }
                                Divider()
                                Button("Umbenennen …") {
                                    folderName = folder.name
                                    folderToRename = folder
                                }
                                Button("Ordner löschen", role: .destructive) {
                                    context.delete(folder)
                                }
                            }
                            if !collapsed.contains(folder.id) {
                                if items.isEmpty {
                                    Text("Leer – Agenten per Rechtsklick hierher verschieben")
                                        .font(.system(size: 12))
                                        .foregroundStyle(Theme.faint)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                }
                                ForEach(items) { row($0) }
                            }
                        }
                    }

                    if !unassigned.isEmpty {
                        FolderHeader(title: String(localized: "Nicht zugeordnet"), collapsed: unassignedCollapsed) {
                            withAnimation(Theme.easeEnter) { unassignedCollapsed.toggle() }
                        }
                        if !unassignedCollapsed {
                            ForEach(unassigned) { row($0) }
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 16)
                .overlayPreferenceValue(OrbAnchorKey.self) { anchors in
                    HandoffLayer(handoffs: runtime.handoffs, anchors: anchors)
                }
            }
            .scrollIndicators(.never)
        }
        .panel()
        .sheet(item: $folderKnowledge) { folder in
            FolderKnowledgeSheet(folder: folder)
        }
        .sheet(isPresented: $showNewTikTok) {
            NewTikTokProjectSheet { lead in
                if let folder = lead.folder { collapsed.remove(folder.id) }
                selectedAgentID = lead.id
            }
        }
        .sheet(item: $editorTarget) { target in
            AgentEditorView(target: target) { created in
                selectedAgentID = created.id
            }
        }
        .alert("Neuer Ordner", isPresented: $showNewFolder) {
            TextField("Name", text: $folderName)
            Button("Anlegen") { createFolder() }
            Button("Abbrechen", role: .cancel) {}
        }
        .alert("Ordner umbenennen", isPresented: Binding(get: { folderToRename != nil }, set: { if !$0 { folderToRename = nil } })) {
            TextField("Name", text: $folderName)
            Button("Sichern") {
                let name = folderName.trimmingCharacters(in: .whitespaces)
                if !name.isEmpty { folderToRename?.name = name }
                folderToRename = nil
            }
            Button("Abbrechen", role: .cancel) { folderToRename = nil }
        }
        .confirmationDialog(
            "„\(agentToDelete?.name ?? "")“ löschen?",
            isPresented: Binding(get: { agentToDelete != nil }, set: { if !$0 { agentToDelete = nil } })
        ) {
            Button("Agent und alle Chats löschen", role: .destructive) {
                if let agent = agentToDelete {
                    if selectedAgentID == agent.id { selectedAgentID = agents.first { $0.isMain }?.id }
                    context.delete(agent)
                }
                agentToDelete = nil
            }
        } message: {
            Text("Das lässt sich nicht rückgängig machen.")
        }
    }

    private var toolbar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                TextField("Suchen", text: $search)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
            }
            .padding(.horizontal, 12)
            .frame(height: 32)
            .raised(in: .rect(cornerRadius: 8))

            Menu {
                Button("Neuer Agent …", systemImage: "plus") { editorTarget = .new }
                Button("Neuer Video-Agent …", systemImage: "film") { editorTarget = .newVideo }
                Button("Neuer Voice-Agent …", systemImage: "waveform") { editorTarget = .newVoice }
                Button("Neues TikTok-Projekt …", systemImage: "play.rectangle.on.rectangle") { showNewTikTok = true }
                Button("Neuer Ordner …", systemImage: "folder.badge.plus") {
                    folderName = ""
                    showNewFolder = true
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(Theme.text)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .fixedSize()
            .raised(in: .rect(cornerRadius: 8))
            .help("Neuer Agent, Ordner oder TikTok-Projekt")
        }
        .padding(.horizontal, 12)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    private func row(_ agent: Agent) -> some View {
        let presence = Presence.of(agent, activity: runtime.activity[agent.id])
        return Button {
            selectedAgentID = agent.id
        } label: {
            AgentRow(agent: agent, presence: presence, selected: selectedAgentID == agent.id)
        }
        .anchorPreference(key: OrbAnchorKey.self, value: .bounds) { [agent.id: OrbAnchor(bounds: $0, inset: agent.isMain ? 12 : 10)] }
        .buttonStyle(PressableStyle())
        .contextMenu {
            if agent.tiktokLead, agent.folder != nil {
                Button("Projekt-Übersicht", systemImage: "play.rectangle") {
                    selectedAgentID = agent.id
                    TikTokProjects.shared.show(.home, for: agent)
                }
                Button("Projekt-Einstellungen …", systemImage: "list.number") {
                    selectedAgentID = agent.id
                    TikTokProjects.shared.openSettings(for: agent)
                }
                Divider()
            }
            Button("Bearbeiten …", systemImage: "slider.horizontal.3") { editorTarget = .edit(agent) }
            if !agent.isMain {
                Menu("In Ordner verschieben") {
                    Button("Nicht zugeordnet") { agent.folder = nil }
                    ForEach(folders) { folder in
                        Button(folder.name) { agent.folder = folder }
                    }
                }
            }
            Button(agent.status == .paused ? "Fortsetzen" : "Pausieren",
                   systemImage: agent.status == .paused ? "play" : "pause") {
                agent.status = agent.status == .paused ? .ready : .paused
            }
            if !agent.isMain {
                Divider()
                Button("Löschen …", systemImage: "trash", role: .destructive) { agentToDelete = agent }
            }
        }
    }

    private func toggle(_ id: UUID) {
        withAnimation(Theme.easeEnter) {
            if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
        }
    }

    private func createFolder() {
        let name = folderName.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        let folder = AgentFolder(name: name, sortIndex: (folders.map(\.sortIndex).max() ?? 0) + 1)
        context.insert(folder)
    }
}

// MARK: - Handoffs

/// Where each visible row's orb sits, so a task can fly from one orb to another.
struct OrbAnchor {
    let bounds: Anchor<CGRect>
    /// Row padding before the 44 pt orb frame.
    let inset: CGFloat
}

struct OrbAnchorKey: PreferenceKey {
    static let defaultValue: [UUID: OrbAnchor] = [:]
    static func reduce(value: inout [UUID: OrbAnchor], nextValue: () -> [UUID: OrbAnchor]) {
        value.merge(nextValue()) { $1 }
    }
}

/// Draws the flights; rows that aren't visible (collapsed folder, search) simply get none.
private struct HandoffLayer: View {
    let handoffs: [AgentRuntime.Handoff]
    let anchors: [UUID: OrbAnchor]

    var body: some View {
        GeometryReader { proxy in
            ForEach(handoffs) { handoff in
                if let from = anchors[handoff.from], let to = anchors[handoff.to] {
                    HandoffFlight(handoff: handoff, from: center(from, proxy), to: center(to, proxy))
                }
            }
        }
        .allowsHitTesting(false)
    }

    private func center(_ anchor: OrbAnchor, _ proxy: GeometryProxy) -> CGPoint {
        let rect = proxy[anchor.bounds]
        return CGPoint(x: rect.minX + anchor.inset + 22, y: rect.midY)
    }
}

/// A small orb in the sender's colour arcs from one row to the other and lands with a soft ring.
/// With Reduce Motion only the ring at the destination fades in and out.
private struct HandoffFlight: View {
    let handoff: AgentRuntime.Handoff
    let from: CGPoint
    let to: CGPoint
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation) { timeline in
            let elapsed = timeline.date.timeIntervalSince(handoff.start)
            let t = min(1, max(0, elapsed / AgentRuntime.Handoff.duration))
            let color = Color(hex: handoff.colorHex)
            ZStack {
                if !reduceMotion, t < 1 {
                    let eased = t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2
                    OrbView(color: color, mood: handoff.returning ? .happy : .tool, size: 18, animated: false, face: handoff.face)
                        .frame(width: 18, height: 20)
                        .scaleEffect(0.6 + 0.4 * sin(.pi * t))
                        .opacity(min(1, t * 6, (1 - t) * 6))
                        .position(point(at: eased))
                }
                // Landing ring: starts as the orb arrives.
                let landing = reduceMotion ? min(1, elapsed / 0.8) : (elapsed - AgentRuntime.Handoff.duration * 0.8) / 0.5
                if landing > 0, landing < 1 {
                    Circle()
                        .strokeBorder(color.opacity(0.7 * (1 - landing)), lineWidth: 2)
                        .frame(width: 30, height: 30)
                        .scaleEffect(reduceMotion ? 1.2 : 0.8 + 0.7 * landing)
                        .position(to)
                }
            }
        }
    }

    /// A gentle arc that bows out to the right of the list, so it never hides the names.
    private func point(at t: Double) -> CGPoint {
        let control = CGPoint(x: max(from.x, to.x) + 40 + abs(to.y - from.y) * 0.15, y: (from.y + to.y) / 2)
        let u = 1 - t
        return CGPoint(x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
                       y: u * u * from.y + 2 * u * t * control.y + t * t * to.y)
    }
}

struct FolderHeader: View {
    let title: String
    let collapsed: Bool
    var icon: String? = nil
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .semibold))
                    .rotationEffect(.degrees(collapsed ? 0 : 90))
                    .frame(width: 12)
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 11))
                }
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                Spacer()
            }
            .foregroundStyle(Theme.muted)
            .padding(.horizontal, 10)
            .padding(.top, 20)
            .padding(.bottom, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct AgentRow: View {
    let agent: Agent
    let presence: Presence
    let selected: Bool

    private var preview: String {
        guard let last = agent.lastMessage else { return agent.role }
        // Plain text for the one-line preview: drop Markdown marks.
        let plain = (try? AttributedString(markdown: last.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            .map { String($0.characters) } ?? last.text
        return plain.split(separator: "\n")
            .map { $0.drop { $0 == "#" || $0 == " " } }
            .joined(separator: " ")
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        HStack(spacing: 10) {
            // Only working orbs move in the list; idle ones rest, so a long list costs no frames.
            OrbView(agent: agent, mood: presence.mood, size: agent.isMain ? 40 : 32,
                      animated: presence.mood != .idle && presence.mood != .sleeping)
                .frame(width: 44, height: 44)

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    // The name wins; the role tag only shows when there is room for it.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            name.fixedSize()
                            RoleTag(text: agent.role).fixedSize()
                        }
                        name
                    }
                    .help("\(agent.name) – \(agent.role)")
                    Spacer(minLength: 4)
                    Text(presence.shortLabel)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(presence.color)
                        .lineLimit(1)
                        .fixedSize()
                }
                Text(preview)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, agent.isMain ? 10 : 8)
        .background(shape.fill(selected ? Theme.raised : .clear))
        .overlay(shape.strokeBorder(selected ? Theme.hairline : .clear, lineWidth: 1))
        .contentShape(shape)
        .animation(Theme.ease, value: selected)
    }

    private var name: some View {
        Text(agent.name)
            .font(.display(15, .medium))
            .foregroundStyle(Theme.text)
            .lineLimit(1)
            .truncationMode(.tail)
    }

}
