import AppKit
import SwiftData
import SwiftUI

/// "Skills": Piko's skill library. Add skills from a folder, a ZIP, GitHub or Claude Code on this Mac,
/// look at what's inside, and switch them on per agent.
struct SkillsView: View {
    @Environment(\.modelContext) private var context
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @State private var selectedID: String?
    @State private var review: ImportReview?
    @State private var askingLink = false
    @State private var link = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var query = ""
    @State private var page = 0

    /// Skills per page: a long list all at once made the section lag.
    private static let pageSize = 30

    private var library: SkillLibrary { SkillLibrary.shared }
    private var matches: [Skill] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return library.skills }
        return library.skills.filter { $0.name.localizedCaseInsensitiveContains(text) || $0.description.localizedCaseInsensitiveContains(text) }
    }
    private var pageCount: Int { max(1, (matches.count + Self.pageSize - 1) / Self.pageSize) }
    private var selected: Skill? { library.skills.first { $0.id == selectedID } ?? library.skills.first }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Skills")
                        .font(.display(15, .medium))
                        .foregroundStyle(Theme.textStrong)
                    Spacer()
                    if busy { AILoader(variant: .bar, size: 4).foregroundStyle(Theme.muted) }
                    Menu {
                        Button("Ordner wählen …", systemImage: "folder") { chooseFolder() }
                        Button("ZIP-Datei wählen …", systemImage: "doc.zipper") { chooseZip() }
                        Button("Von GitHub …", systemImage: "link") { link = ""; askingLink = true }
                        Divider()
                        Button("Von Claude Code auf diesem Mac …", systemImage: "desktopcomputer") { fromThisMac() }
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 14, weight: .medium))
                            .frame(width: 32, height: 32)
                            .raised(in: .circle)
                    }
                    .menuStyle(.button)
                    .menuIndicator(.hidden)
                    .buttonStyle(.plain)
                    .fixedSize()
                    .disabled(busy)
                    .help("Skill hinzufügen")
                    .accessibilityLabel("Skill hinzufügen")
                }
                .padding(.horizontal, 6)

                if library.skills.isEmpty {
                    VStack(spacing: 10) {
                        GhostView(color: Theme.text, mood: .sleeping, size: 44)
                        Text("Noch keine Skills.\nFüge welche über + hinzu, z. B. aus einem GitHub-Repository oder von Claude Code auf diesem Mac.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 40)
                } else {
                    searchField
                    let all = matches
                    let current = min(page, pageCount - 1)
                    let slice = all.dropFirst(current * Self.pageSize).prefix(Self.pageSize)
                    ScrollView {
                        LazyVStack(spacing: 4) {
                            ForEach(Array(slice)) { skill in
                                row(skill)
                            }
                        }
                    }
                    .scrollIndicators(.never)
                    .id(current)
                    if all.isEmpty {
                        Text("Kein Skill passt zu „\(query)“.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                            .padding(.horizontal, 10)
                    }
                    if pageCount > 1 { pager(current: current, total: all.count) }
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .frame(width: 330)
            .frame(maxHeight: .infinity, alignment: .top)
            .panel()

            if let selected {
                SkillDetail(skill: selected, agents: agents)
                    .id(selected.id)
            } else {
                Color.clear.panel()
            }
        }
        .onAppear { library.reload() }
        .sheet(item: $review) { review in
            ImportReviewSheet(review: review) { chosen in
                do {
                    let installed = try library.install(chosen)
                    if let first = installed.first { selectedID = first.id }
                } catch {
                    problem = error.localizedDescription
                }
                SkillLibrary.cleanUp(review.temporary)
                self.review = nil
            } cancel: {
                SkillLibrary.cleanUp(review.temporary)
                self.review = nil
            }
        }
        .alert("Skill von GitHub", isPresented: $askingLink) {
            TextField("https://github.com/…", text: $link)
            Button("Laden") { fromGitHub(link) }
            Button("Abbrechen", role: .cancel) {}
        } message: {
            Text("Link zu einem Repository oder zu einem Ordner darin (…/tree/main/skills/name). Piko zeigt dir vor dem Hinzufügen, was drin ist.")
        }
        .alert("Hat nicht geklappt", isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
        }
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12))
                .foregroundStyle(Theme.faint)
            TextField("Suchen", text: $query, prompt: Text("Skills durchsuchen …"))
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .onChange(of: query) { page = 0 }
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Suche leeren")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.raised))
    }

    private func pager(current: Int, total: Int) -> some View {
        HStack(spacing: 8) {
            Button {
                page = current - 1
            } label: {
                Image(systemName: "chevron.left").frame(width: 24, height: 24)
            }
            .disabled(current == 0)
            .accessibilityLabel("Vorherige Seite")
            Spacer()
            Text("Seite \(current + 1) von \(pageCount) · \(total) Skills")
                .font(.system(size: 12))
                .foregroundStyle(Theme.faint)
                .monospacedDigit()
            Spacer()
            Button {
                page = current + 1
            } label: {
                Image(systemName: "chevron.right").frame(width: 24, height: 24)
            }
            .disabled(current >= pageCount - 1)
            .accessibilityLabel("Nächste Seite")
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.secondary)
        .padding(.horizontal, 6)
    }

    private func row(_ skill: Skill) -> some View {
        let on = skill.id == selected?.id
        let users = agents.filter { $0.skillIDs.contains(skill.id) }.count
        return Button {
            selectedID = skill.id
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "puzzlepiece.extension")
                    .font(.system(size: 16))
                    .foregroundStyle(users > 0 ? Theme.secondary : Theme.muted)
                    .frame(width: 30, height: 30)
                VStack(alignment: .leading, spacing: 2) {
                    Text(skill.name)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    Text(users == 0 ? String(localized: "bei keinem Agenten an") : users == 1 ? String(localized: "bei 1 Agenten an") : String(localized: "bei \(users) Agenten an"))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                        .lineLimit(1)
                }
                Spacer()
                if skill.hasScripts {
                    Image(systemName: "terminal")
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.faint)
                        .help("Enthält Skripte")
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? Theme.raised : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: Adding

    private func present(_ candidates: [SkillCandidate], title: String, temporary: URL? = nil) {
        guard !candidates.isEmpty else {
            SkillLibrary.cleanUp(temporary)
            problem = String(localized: "Darin wurde kein Skill gefunden. Ein Skill ist ein Ordner mit einer Datei SKILL.md.")
            return
        }
        review = ImportReview(title: title, candidates: candidates, temporary: temporary,
                              installed: Set(library.skills.map(\.id)))
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = String(localized: "Wählen")
        panel.message = String(localized: "Ordner eines Skills (mit SKILL.md) oder ein Ordner mit mehreren Skills, z. B. ein Plugin")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        present(SkillLibrary.candidates(in: url, source: url.path), title: url.lastPathComponent)
    }

    private func chooseZip() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.allowedContentTypes = [.zip]
        panel.prompt = String(localized: "Wählen")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let folder = try await SkillLibrary.unzip(url)
                present(SkillLibrary.candidates(in: folder, source: url.lastPathComponent), title: url.lastPathComponent, temporary: folder)
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func fromGitHub(_ link: String) {
        guard !link.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let folder = try await SkillLibrary.download(gitHub: link)
                let source = link.trimmingCharacters(in: .whitespacesAndNewlines)
                present(SkillLibrary.candidates(in: folder, source: source), title: source, temporary: folder)
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func fromThisMac() {
        present(SkillLibrary.onThisMac(), title: String(localized: "Claude Code auf diesem Mac"))
    }
}

struct ImportReview: Identifiable {
    let id = UUID()
    let title: String
    let candidates: [SkillCandidate]
    /// Temporary folder to delete afterwards (ZIP, GitHub).
    let temporary: URL?
    /// Library ids already installed, to mark updates.
    let installed: Set<String>
}

/// Shows what would be added (with each SKILL.md to read) before anything is copied.
struct ImportReviewSheet: View {
    let review: ImportReview
    var install: ([SkillCandidate]) -> Void
    var cancel: () -> Void
    @State private var chosen: Set<URL> = []
    @State private var expanded: URL?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Skills hinzufügen")
                    .font(.display(20, .medium))
                    .foregroundStyle(Theme.textStrong)
                Text(review.title)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text("Skills sind Anleitungen für deine Agenten und können Skripte enthalten. Füge nur Skills aus Quellen hinzu, denen du vertraust – sieh dir die Anleitung ruhig vorher an.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .padding(.top, 4)
            }
            .padding(24)

            ScrollView {
                VStack(spacing: 8) {
                    ForEach(review.candidates) { candidate in
                        card(candidate)
                    }
                }
                .padding(.horizontal, 24)
            }

            HStack {
                if review.candidates.count > 1 {
                    Button(chosen.count == review.candidates.count ? "Keine" : "Alle") {
                        chosen = chosen.count == review.candidates.count ? [] : Set(review.candidates.map(\.id))
                    }
                }
                Spacer()
                Button("Abbrechen", role: .cancel, action: cancel)
                    .keyboardShortcut(.cancelAction)
                Button(chosen.count <= 1 ? "Hinzufügen" : "\(chosen.count) hinzufügen") {
                    install(review.candidates.filter { chosen.contains($0.id) })
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.primary)
                .disabled(chosen.isEmpty)
            }
            .padding(20)
        }
        .frame(width: 600, height: 620)
        .background(Theme.background.opacity(0.6))
        .onAppear {
            // A single skill is meant to be added; from a big list the user picks.
            if review.candidates.count == 1 { chosen = [review.candidates[0].id] }
        }
    }

    private func card(_ candidate: SkillCandidate) -> some View {
        let isOn = chosen.contains(candidate.id)
        let isOpen = expanded == candidate.id
        let isUpdate = review.installed.contains(SkillLibrary.slug(for: candidate.name, fallback: candidate.folder.lastPathComponent))
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                Toggle("", isOn: Binding {
                    isOn
                } set: { on in
                    if on { chosen.insert(candidate.id) } else { chosen.remove(candidate.id) }
                })
                .toggleStyle(.checkbox)
                .labelsHidden()
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(candidate.name)
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Theme.textStrong)
                        if isUpdate { badge("ersetzt vorhandenen", Theme.waiting) }
                        if candidate.hasScripts { badge("enthält Skripte", Theme.waiting) }
                    }
                    if !candidate.description.isEmpty {
                        Text(candidate.description)
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.secondary)
                            .lineLimit(isOpen ? nil : 2)
                    }
                    Text(candidate.files.isEmpty ? String(localized: "Nur SKILL.md") : String(localized: "SKILL.md + \(candidate.files.count) Dateien"))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                }
                Spacer()
                Button(isOpen ? "Ausblenden" : "Ansehen") {
                    withAnimation(Theme.easeEnter) { expanded = isOpen ? nil : candidate.id }
                }
                .controlSize(.small)
            }
            if isOpen {
                ScrollView {
                    Text(candidate.instructions)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                }
                .frame(maxHeight: 260)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.black.opacity(0.35)))
                if !candidate.files.isEmpty {
                    Text(candidate.files.prefix(30).joined(separator: "\n") + (candidate.files.count > 30 ? "\n…" : ""))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.muted)
                        .textSelection(.enabled)
                }
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(isOn ? 0.07 : 0.035)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline))
    }

    private func badge(_ text: LocalizedStringKey, _ color: Color) -> some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(color)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(RoundedRectangle(cornerRadius: 4, style: .continuous).fill(Theme.raised))
    }
}

/// One skill: what it does, which agents use it, its instructions and files.
private struct SkillDetail: View {
    @Environment(\.modelContext) private var context
    let skill: Skill
    let agents: [Agent]
    @State private var confirmRemove = false
    @State private var problem: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                HStack(alignment: .top, spacing: 16) {
                    Image(systemName: "puzzlepiece.extension")
                        .font(.system(size: 22))
                        .foregroundStyle(Theme.secondary)
                        .frame(width: 48, height: 48)
                        .raised(in: .rect(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(skill.name)
                            .font(.display(22, .medium))
                            .foregroundStyle(Theme.textStrong)
                        if !skill.source.isEmpty {
                            Text("Aus \(skill.source)")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.faint)
                                .lineLimit(1)
                                .truncationMode(.middle)
                                .textSelection(.enabled)
                        }
                    }
                    Spacer()
                    Button("Im Finder zeigen") { NSWorkspace.shared.activateFileViewerSelecting([skill.manifest]) }
                    Button("Entfernen …", role: .destructive) { confirmRemove = true }
                }

                if !skill.description.isEmpty {
                    Text(skill.description)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.secondary)
                        .textSelection(.enabled)
                }

                section("Agenten", hint: "Nur Agenten, bei denen der Skill an ist, sehen ihn. Sie laden ihn selbst, wenn eine Aufgabe dazu passt.") {
                    VStack(spacing: 2) {
                        ForEach(agents) { agent in
                            HStack(spacing: 10) {
                                GhostView(agent: agent, mood: .idle, size: 24, animated: false)
                                    .frame(width: 28, height: 28)
                                Text(agent.name)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(Theme.text)
                                Spacer()
                                Toggle(agent.name, isOn: binding(for: agent))
                                    .toggleStyle(.switch)
                                    .controlSize(.small)
                                    .labelsHidden()
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }

                if skill.hasScripts {
                    Label("Dieser Skill enthält Skripte. Coding-Agenten können sie ausführen (mit deiner Freigabe); alle anderen nutzen nur die Anleitung.",
                          systemImage: "terminal")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.waiting)
                }

                section("Anleitung (SKILL.md)") {
                    Text(skill.instructions)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.black.opacity(0.3)))
                }

                if !skill.files.isEmpty {
                    section("Weitere Dateien (\(skill.files.count))") {
                        Text(skill.files.prefix(100).joined(separator: "\n") + (skill.files.count > 100 ? "\n…" : ""))
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(Theme.muted)
                            .textSelection(.enabled)
                    }
                }
            }
            .padding(24)
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .panel()
        .confirmationDialog("„\(skill.name)“ entfernen?", isPresented: $confirmRemove) {
            Button("In den Papierkorb legen", role: .destructive) {
                do {
                    try SkillLibrary.shared.remove(skill, from: agents)
                    try? context.save()
                } catch {
                    problem = error.localizedDescription
                }
            }
        } message: {
            Text("Der Skill wird bei allen Agenten ausgeschaltet. Der Ordner landet im Papierkorb.")
        }
        .alert("Hat nicht geklappt", isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
        }
    }

    private func binding(for agent: Agent) -> Binding<Bool> {
        Binding {
            agent.skillIDs.contains(skill.id)
        } set: { on in
            if on {
                if !agent.skillIDs.contains(skill.id) { agent.skillIDs.append(skill.id) }
            } else {
                agent.skillIDs.removeAll { $0 == skill.id }
            }
            try? context.save()
        }
    }

    private func section<Content: View>(_ title: LocalizedStringKey, hint: LocalizedStringKey? = nil, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.display(14, .medium))
                .foregroundStyle(Theme.textStrong)
            if let hint {
                Text(hint)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
            }
            content()
        }
    }
}
