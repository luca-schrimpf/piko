import AppKit
import SwiftData
import SwiftUI

/// "Dateien & Wissen": each agent's knowledge files and long-term memory.
struct KnowledgeView: View {
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @Binding var selectedAgentID: UUID?

    private var agent: Agent? {
        agents.first { $0.id == selectedAgentID } ?? agents.first { $0.isMain } ?? agents.first
    }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Agenten")
                    .font(.display(15, .black))
                    .foregroundStyle(Theme.textStrong)
                    .padding(.horizontal, 10)
                    .padding(.bottom, 6)
                ScrollView {
                    VStack(spacing: 4) {
                        ForEach(agents) { item in
                            let on = item.id == agent?.id
                            Button {
                                selectedAgentID = item.id
                            } label: {
                                HStack(spacing: 10) {
                                    GhostView(agent: item, mood: .idle, size: 28, animated: false)
                                        .frame(width: 32, height: 32)
                                    Text(item.name)
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(Theme.text)
                                    Spacer()
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? Color.white.opacity(0.08) : .clear))
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .scrollIndicators(.never)
            }
            .padding(16)
            .frame(width: 330)
            .frame(maxHeight: .infinity, alignment: .top)
            .frostedPanel()

            if let agent {
                AgentKnowledgePanel(agent: agent)
                    .id(agent.id)
            } else {
                Color.clear.frostedPanel()
            }
        }
    }
}

private struct KnowledgeFile: Identifiable, Hashable {
    let url: URL
    let size: Int64
    var id: URL { url }
}

private struct AgentKnowledgePanel: View {
    let agent: Agent

    private var workspace: Workspace { agent.workspace }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 14) {
                    GhostView(agent: agent, mood: .idle, size: 48)
                        .frame(width: 54, height: 54)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Wissen von \(agent.name)")
                            .font(.display(22, .black))
                            .foregroundStyle(Theme.textStrong)
                        Text("~/Piko/\(workspace.root.lastPathComponent)")
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(Theme.muted)
                            .textSelection(.enabled)
                    }
                    Spacer()
                    Button("Im Finder zeigen", systemImage: "folder") {
                        try? workspace.prepare()
                        NSWorkspace.shared.open(workspace.root)
                    }
                    .buttonStyle(.bordered)
                }

                KnowledgeArea(
                    knowledge: workspace.knowledge, memoryFile: workspace.memoryFile, memoryHeader: "",
                    color: agent.color, prepare: { try workspace.prepare() },
                    filesSubtitle: "\(agent.name) kann diese Dateien lesen und durchsuchen. Text, Markdown und PDF funktionieren am besten.",
                    memorySubtitle: "Was \(agent.name) sich über dich und seine Aufgaben merkt – gilt für alle Chats. Du kannst es hier ändern oder löschen.",
                    emptyMemory: "Noch leer. \(agent.name) füllt es, wenn er sich etwas merkt.")

                if let shared = workspace.shared {
                    Rectangle().fill(Color.white.opacity(0.08)).frame(height: 1)
                    HStack(spacing: 12) {
                        Image(systemName: "person.3.fill")
                            .font(.system(size: 20))
                            .foregroundStyle(agent.color)
                            .frame(width: 54)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Gemeinsam im Ordner „\(shared.name)“")
                                .font(.display(20, .black))
                                .foregroundStyle(Theme.textStrong)
                            Text(sharedMembers)
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Button("Im Finder zeigen", systemImage: "folder") {
                            try? shared.prepare()
                            NSWorkspace.shared.open(shared.root)
                        }
                        .buttonStyle(.bordered)
                    }
                    KnowledgeArea(
                        knowledge: shared.knowledge, memoryFile: shared.memoryFile,
                        memoryHeader: "# Gemeinsames Gedächtnis – \(shared.name)\n\n",
                        color: agent.color, prepare: { try shared.prepare() },
                        filesSubtitle: "Alle Agenten im Ordner können diese Dateien lesen, durchsuchen und ergänzen.",
                        memorySubtitle: "Was die Agenten im Ordner für alle festhalten, jeweils mit Namen. Du kannst es hier ändern oder löschen.",
                        emptyMemory: "Noch leer. Die Agenten füllen es, wenn sie etwas für alle festhalten.")
                    .id(shared.root)
                }
            }
            .padding(28)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        .frostedPanel()
    }

    private var sharedMembers: String {
        let names = (agent.folder?.agents ?? []).map(\.name).sorted()
        return names.isEmpty ? "" : String(localized: "Geteilt von \(names.joined(separator: ", "))")
    }
}

/// A sidebar folder's shared knowledge and memory, opened from the folder's context menu.
struct FolderKnowledgeSheet: View {
    let folder: AgentFolder
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let shared = folder.shared
        let members = folder.agents.map(\.name).sorted()
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(spacing: 12) {
                        Image(systemName: "person.3.fill")
                            .font(.system(size: 20))
                            .foregroundStyle(Theme.accent)
                            .frame(width: 40)
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Wissen im Ordner „\(folder.name)“")
                                .font(.display(20, .black))
                                .foregroundStyle(Theme.textStrong)
                            Text(members.isEmpty ? String(localized: "Noch keine Agenten im Ordner")
                                 : String(localized: "Geteilt von \(members.joined(separator: ", "))"))
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Button("Im Finder zeigen", systemImage: "folder") {
                            try? shared.prepare()
                            NSWorkspace.shared.open(shared.root)
                        }
                        .buttonStyle(.bordered)
                    }
                    KnowledgeArea(
                        knowledge: shared.knowledge, memoryFile: shared.memoryFile,
                        memoryHeader: "# Gemeinsames Gedächtnis – \(folder.name)\n\n",
                        color: Theme.accent, prepare: { try shared.prepare() },
                        filesSubtitle: "Alle Agenten im Ordner können diese Dateien lesen, durchsuchen und ergänzen.",
                        memorySubtitle: "Was die Agenten im Ordner für alle festhalten, jeweils mit Namen. Du kannst es hier ändern oder löschen.",
                        emptyMemory: "Noch leer. Die Agenten füllen es, wenn sie etwas für alle festhalten.")
                }
                .padding(24)
            }
            .scrollIndicators(.never)
            HStack {
                Spacer()
                Button("Fertig") { dismiss() }
                    .keyboardShortcut(.defaultAction)
                    .buttonStyle(.borderedProminent)
            }
            .padding(20)
        }
        .frame(width: 640, height: 720)
        .background(Theme.background.opacity(0.6))
    }
}

/// Knowledge files and a memory text: once for the agent, once for its folder's shared space.
private struct KnowledgeArea: View {
    let knowledge: URL
    let memoryFile: URL
    /// Written above the text when saving a memory file that didn't exist yet ("" = none).
    let memoryHeader: String
    let color: Color
    let prepare: () throws -> Void
    let filesSubtitle: String
    let memorySubtitle: String
    let emptyMemory: String

    @State private var files: [KnowledgeFile] = []
    @State private var memory = ""
    @State private var savedMemory = ""
    @State private var importing = false
    @State private var dropTargeted = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            section(title: "Dateien", subtitle: filesSubtitle) {
                VStack(spacing: 0) {
                    if files.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "tray.and.arrow.down")
                                .font(.system(size: 26))
                                .foregroundStyle(Theme.muted)
                            Text("Dateien hierher ziehen oder hinzufügen")
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 28)
                    } else {
                        ForEach(files) { file in
                            fileRow(file)
                            if file != files.last {
                                Rectangle().fill(Color.white.opacity(0.06)).frame(height: 1)
                            }
                        }
                    }
                }
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.035)))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(dropTargeted ? color : Color.white.opacity(0.08),
                                      style: StrokeStyle(lineWidth: dropTargeted ? 2 : 1, dash: dropTargeted ? [6, 5] : []))
                )
                .dropDestination(for: URL.self) { urls, _ in
                    add(urls.filter(\.isFileURL))
                    return true
                } isTargeted: { dropTargeted = $0 }

                Button("Dateien hinzufügen …", systemImage: "plus") { importing = true }
                    .buttonStyle(.bordered)
            }

            section(title: "Gedächtnis", subtitle: memorySubtitle) {
                TextEditor(text: $memory)
                    .font(.system(size: 13, design: .monospaced))
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .frame(minHeight: 160)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.035)))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.white.opacity(0.08)))
                HStack {
                    if memory.isEmpty {
                        Text(emptyMemory)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.faint)
                    }
                    Spacer()
                    Button("Gedächtnis sichern") { saveMemory() }
                        .buttonStyle(.borderedProminent)
                        .disabled(memory == savedMemory)
                }
            }

            if let problem {
                Text(problem)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.error)
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { add(urls) }
        }
        .onAppear(perform: reload)
    }

    private func section<Content: View>(title: String, subtitle: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.display(16, .black))
                .foregroundStyle(Theme.textStrong)
            Text(subtitle)
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.muted)
            content()
        }
    }

    private func fileRow(_ file: KnowledgeFile) -> some View {
        HStack(spacing: 12) {
            Image(nsImage: NSWorkspace.shared.icon(forFile: file.url.path))
                .resizable()
                .frame(width: 26, height: 26)
            VStack(alignment: .leading, spacing: 1) {
                Text(file.url.lastPathComponent)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(Theme.text)
                    .lineLimit(1)
                Text(ByteCountFormatter.string(fromByteCount: file.size, countStyle: .file))
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.faint)
            }
            Spacer()
            Button {
                NSWorkspace.shared.activateFileViewerSelecting([file.url])
            } label: {
                Image(systemName: "magnifyingglass")
            }
            .buttonStyle(.borderless)
            .help("Im Finder zeigen")
            Button {
                do {
                    try FileManager.default.trashItem(at: file.url, resultingItemURL: nil)
                    reload()
                } catch {
                    problem = error.localizedDescription
                }
            } label: {
                Image(systemName: "trash")
            }
            .buttonStyle(.borderless)
            .help("In den Papierkorb legen")
            .accessibilityLabel("\(file.url.lastPathComponent) in den Papierkorb legen")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }

    private var memoryText: String {
        (try? String(contentsOf: memoryFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }

    private func reload() {
        try? prepare()
        let urls = (try? FileManager.default.contentsOfDirectory(at: knowledge, includingPropertiesForKeys: [.fileSizeKey], options: [.skipsHiddenFiles])) ?? []
        files = urls.sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }.map {
            KnowledgeFile(url: $0, size: Int64((try? $0.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0))
        }
        memory = memoryText
        savedMemory = memory
    }

    private func add(_ urls: [URL]) {
        do {
            try prepare()
            for url in urls {
                var target = knowledge.appendingPathComponent(url.lastPathComponent)
                var n = 2
                while FileManager.default.fileExists(atPath: target.path) {
                    target = knowledge
                        .appendingPathComponent("\(url.deletingPathExtension().lastPathComponent) \(n)")
                        .appendingPathExtension(url.pathExtension)
                    n += 1
                }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                try FileManager.default.copyItem(at: url, to: target)
            }
            problem = nil
        } catch {
            problem = String(localized: "Datei konnte nicht übernommen werden: \(error.localizedDescription)")
        }
        reload()
    }

    private func saveMemory() {
        do {
            try prepare()
            let isNew = !FileManager.default.fileExists(atPath: memoryFile.path)
            let text = isNew && !memory.isEmpty ? memoryHeader + memory : memory
            try text.write(to: memoryFile, atomically: true, encoding: .utf8)
            savedMemory = memory
            problem = nil
        } catch {
            problem = String(localized: "Gedächtnis konnte nicht gesichert werden: \(error.localizedDescription)")
        }
    }
}
