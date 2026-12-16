import SwiftData
import SwiftUI

enum AgentEditorTarget: Identifiable {
    case new
    case edit(Agent)

    var id: String {
        switch self {
        case .new: "new"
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
                LazyVStack(alignment: .leading, spacing: 4) {
                    ForEach(mainAgents) { row($0) }

                    ForEach(folders) { folder in
                        let items = members(of: folder)
                        if !items.isEmpty || search.isEmpty {
                            FolderHeader(title: folder.name, collapsed: collapsed.contains(folder.id)) {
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
                                    Text("Leer – zieh Agenten per Rechtsklick hierher.")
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
                            withAnimation(.spring(duration: 0.3, bounce: 0)) { unassignedCollapsed.toggle() }
                        }
                        if !unassignedCollapsed {
                            ForEach(unassigned) { row($0) }
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 16)
                .overlayPreferenceValue(GhostAnchorKey.self) { anchors in
                    HandoffLayer(handoffs: runtime.handoffs, anchors: anchors)
                }
            }
            .scrollIndicators(.never)
        }
        .frostedPanel()
        .sheet(item: $folderKnowledge) { folder in
            FolderKnowledgeSheet(folder: folder)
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
        HStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.muted)
                TextField("Suchen", text: $search)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
            }
            .padding(.horizontal, 14)
            .frame(height: 40)
            .glassEffect(.regular, in: .rect(cornerRadius: 14))

            Menu {
                Button("Neuer Agent …", systemImage: "plus") { editorTarget = .new }
                Button("Neuer Ordner …", systemImage: "folder.badge.plus") {
                    folderName = ""
                    showNewFolder = true
                }
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .frame(width: 40, height: 40)
                    .contentShape(Circle())
            }
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .fixedSize()
            .glassEffect(.regular.interactive(), in: .circle)
            .help("Neuer Agent oder Ordner")
        }
        .padding(.horizontal, 16)
        .padding(.top, 16)
        .padding(.bottom, 8)
    }

    private func row(_ agent: Agent) -> some View {
        let presence = Presence.of(agent, activity: runtime.activity[agent.id])
        return Button {
            selectedAgentID = agent.id
        } label: {
            AgentRow(agent: agent, presence: presence, selected: selectedAgentID == agent.id)
        }
        .anchorPreference(key: GhostAnchorKey.self, value: .bounds) { [agent.id: GhostAnchor(bounds: $0, inset: agent.isMain ? 12 : 10)] }
        .buttonStyle(PressableStyle())
        .contextMenu {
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
        withAnimation(.spring(duration: 0.3, bounce: 0)) {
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

/// Where each visible row's ghost sits, so a task can fly from one ghost to another.
struct GhostAnchor {
    let bounds: Anchor<CGRect>
    /// Row padding before the 44 pt ghost frame.
    let inset: CGFloat
}

struct GhostAnchorKey: PreferenceKey {
    static let defaultValue: [UUID: GhostAnchor] = [:]
    static func reduce(value: inout [UUID: GhostAnchor], nextValue: () -> [UUID: GhostAnchor]) {
        value.merge(nextValue()) { $1 }
    }
}

/// Draws the flights; rows that aren't visible (collapsed folder, search) simply get none.
private struct HandoffLayer: View {
    let handoffs: [AgentRuntime.Handoff]
    let anchors: [UUID: GhostAnchor]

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

    private func center(_ anchor: GhostAnchor, _ proxy: GeometryProxy) -> CGPoint {
        let rect = proxy[anchor.bounds]
        return CGPoint(x: rect.minX + anchor.inset + 22, y: rect.midY)
    }
}

/// A small ghost in the sender's colour arcs from one row to the other and lands with a soft ring.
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
                    GhostView(color: color, mood: handoff.returning ? .happy : .tool, size: 18, animated: false, face: handoff.face)
                        .frame(width: 18, height: 20)
                        .scaleEffect(0.6 + 0.4 * sin(.pi * t))
                        .opacity(min(1, t * 6, (1 - t) * 6))
                        .position(point(at: eased))
                }
                // Landing ring: starts as the ghost arrives.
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
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .rotationEffect(.degrees(collapsed ? 0 : 90))
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .tracking(0.2)
                Spacer()
                Image(systemName: "folder")
                    .font(.system(size: 12))
            }
            .foregroundStyle(Theme.muted)
            .padding(.horizontal, 10)
            .padding(.top, 14)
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
        let shape = RoundedRectangle(cornerRadius: 18, style: .continuous)
        HStack(spacing: 10) {
            GhostView(agent: agent, mood: presence.mood, size: agent.isMain ? 40 : 32)
                .frame(width: 44, height: 44)

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    // The name wins; the role tag only shows when there is room for it.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 7) {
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
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
            }
        }
        .padding(agent.isMain ? 12 : 10)
        .background(shape.fill(background))
        .overlay(shape.strokeBorder(border, lineWidth: 1))
        .contentShape(shape)
    }

    private var name: some View {
        Text(agent.name)
            .font(.display(15.5))
            .foregroundStyle(Theme.textStrong)
            .lineLimit(1)
            .truncationMode(.tail)
    }

    private var background: Color {
        if agent.isMain { return Theme.accent.opacity(selected ? 0.16 : 0.08) }
        return selected ? Color.white.opacity(0.07) : .clear
    }

    private var border: Color {
        if agent.isMain { return Theme.accent.opacity(0.28) }
        return selected ? Color.white.opacity(0.10) : .clear
    }
}
