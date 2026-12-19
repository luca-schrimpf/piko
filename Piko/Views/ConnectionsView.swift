import AppKit
import SwiftData
import SwiftUI

/// "Verbindungen": outside MCP servers (Higgsfield, Craftwork, Roblox Studio, Blender, ElevenLabs, your own). Add them from the catalog or by address,
/// sign in once, see their tools, and choose which agents use them.
struct ConnectionsView: View {
    @Environment(\.modelContext) private var context
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @State private var selectedName: String?
    @State private var addingOwn = false

    private var library: ConnectionLibrary { ConnectionLibrary.shared }
    private var selected: ConnectionEntry? {
        library.servers.first { $0.name == selectedName } ?? library.servers.first
    }
    private var missingPresets: [ConnectionPreset] {
        MCPConnection.catalog.filter { library.entry($0.connection.name) == nil }
    }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Verbindungen")
                        .font(.display(15, .medium))
                        .foregroundStyle(Theme.textStrong)
                    Spacer()
                    Menu {
                        ForEach(missingPresets) { preset in
                            Button { add(preset.connection) } label: {
                                Label { Text(preset.label) } icon: { ConnectionLogo(logo: preset.logo, icon: preset.icon) }
                            }
                        }
                        if !missingPresets.isEmpty { Divider() }
                        Button("Eigener Server …", systemImage: "link") { addingOwn = true }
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
                    .help("Verbindung hinzufügen")
                    .accessibilityLabel("Verbindung hinzufügen")
                }
                .padding(.horizontal, 6)

                ScrollView {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(library.servers) { entry in
                            row(entry)
                        }
                        if !missingPresets.isEmpty {
                            Text("Katalog")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Theme.faint)
                                .padding(.horizontal, 10)
                                .padding(.top, library.servers.isEmpty ? 0 : 14)
                            ForEach(missingPresets) { preset in
                                catalogRow(preset)
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
                Spacer(minLength: 0)
            }
            .padding(16)
            .frame(width: 330)
            .frame(maxHeight: .infinity, alignment: .top)
            .panel()

            if let selected {
                ConnectionDetail(entry: selected, agents: agents)
                    .id(selected.name)
            } else {
                VStack(spacing: 10) {
                    GhostView(color: Theme.text, mood: .sleeping, size: 44)
                    Text("Noch keine Verbindungen.\nNimm eine aus dem Katalog oder trag über + einen eigenen MCP-Server ein.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .panel()
            }
        }
        .onAppear {
            library.adopt(agents.flatMap(\.connections))
            library.checkUnknown()
        }
        .sheet(isPresented: $addingOwn) {
            AddConnectionSheet { connection in
                add(connection)
                addingOwn = false
            } cancel: {
                addingOwn = false
            }
        }
    }

    private func add(_ connection: MCPConnection) {
        library.add(connection)
        selectedName = connection.name
    }

    private func row(_ entry: ConnectionEntry) -> some View {
        let on = entry.name == selected?.name
        let users = agents.filter { $0.connections.contains { $0.name == entry.name } }.count
        return Button {
            selectedName = entry.name
        } label: {
            HStack(spacing: 10) {
                ConnectionLogo(logo: entry.logo, icon: entry.icon, size: 16)
                    .foregroundStyle(users > 0 && !entry.paused ? Theme.secondary : Theme.muted)
                    .frame(width: 30, height: 30)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.label)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    Text(entry.paused ? String(localized: "pausiert")
                         : users == 0 ? String(localized: "bei keinem Agenten an")
                         : users == 1 ? String(localized: "bei 1 Agenten an") : String(localized: "bei \(users) Agenten an"))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                        .lineLimit(1)
                }
                Spacer()
                ConnectionStatusDot(name: entry.name)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? Theme.raised : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func catalogRow(_ preset: ConnectionPreset) -> some View {
        HStack(spacing: 10) {
            ConnectionLogo(logo: preset.logo, icon: preset.icon, size: 16)
                .foregroundStyle(Theme.muted)
                .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 2) {
                Text(preset.label)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                Text(preset.blurb)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.faint)
                    .lineLimit(2)
            }
            Spacer()
            Button("Hinzufügen") { add(preset.connection) }
                .controlSize(.small)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }
}

/// A connection's mark: the service's own logo when Piko has one, otherwise its SF Symbol. Drawn in the current
/// foreground style, so logos stay one colour like the rest of the interface.
struct ConnectionLogo: View {
    let logo: String?
    let icon: String
    /// Unset: the logo's own size (16 pt), for menus.
    var size: CGFloat? = nil

    init(logo: String?, icon: String, size: CGFloat? = nil) {
        self.logo = logo
        self.icon = icon
        self.size = size
    }

    init(_ connection: MCPConnection, size: CGFloat? = nil) {
        let preset = MCPConnection.preset(connection.name)
        self.init(logo: preset?.logo, icon: preset?.icon ?? "link", size: size)
    }

    var body: some View {
        if let logo {
            if let size {
                Image(logo)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .frame(width: size, height: size)
                    .accessibilityHidden(true)
            } else {
                Image(logo).renderingMode(.template)
            }
        } else if let size {
            Image(systemName: icon).font(.system(size: size))
        } else {
            Image(systemName: icon)
        }
    }
}

/// Green when signed in and working, orange when it needs a sign-in, red when it can't be reached.
struct ConnectionStatusDot: View {
    let name: String

    var body: some View {
        let library = ConnectionLibrary.shared
        if library.checking.contains(name) {
            AILoader(variant: .bar, size: 3).foregroundStyle(Theme.muted)
        } else {
            let state = library.state(name)
            Circle()
                .fill(color(state))
                .frame(width: 8, height: 8)
                .help(Self.text(state))
        }
    }

    private func color(_ state: ConnectionState) -> Color {
        switch state {
        case .connected: Theme.ready
        case .needsAuth: Theme.waiting
        case .failed: Theme.error
        case .unknown: Theme.muted.opacity(0.5)
        }
    }

    static func text(_ state: ConnectionState) -> String {
        switch state {
        case .connected: String(localized: "Verbunden")
        case .needsAuth: String(localized: "Anmeldung nötig")
        case .failed: String(localized: "Nicht erreichbar")
        case .unknown: String(localized: "Noch nicht geprüft")
        }
    }
}

/// One server: status and sign-in, which agents use it, its skill and tools.
private struct ConnectionDetail: View {
    @Environment(\.modelContext) private var context
    let entry: ConnectionEntry
    let agents: [Agent]
    @State private var confirmRemove = false
    @State private var skillReview: ImportReview?
    @State private var loadingSkill = false
    @State private var problem: String?
    @State private var allTools = false

    private var library: ConnectionLibrary { ConnectionLibrary.shared }
    private var info: ConnectionInfo { library.info[entry.name] ?? ConnectionInfo() }
    private var skillID: String? {
        guard entry.preset?.skillURL != nil else { return nil }
        return SkillLibrary.shared.skills.first { $0.source == entry.preset?.skillURL?.absoluteString }?.id
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                header
                if let blurb = entry.preset?.blurb {
                    Text(blurb)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.secondary)
                }
                statusCard
                if let setup = entry.preset?.setup { setupSection(setup) }
                agentsSection
                if entry.preset?.skillURL != nil { skillSection }
                toolsSection
            }
            .padding(24)
        }
        .scrollIndicators(.never)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .panel()
        .confirmationDialog("„\(entry.label)“ entfernen?", isPresented: $confirmRemove) {
            Button("Entfernen", role: .destructive) {
                library.remove(entry.name, from: agents)
                try? context.save()
            }
        } message: {
            Text("Die Verbindung wird bei allen Agenten ausgeschaltet. Deine Anmeldung beim Dienst bleibt bestehen; du kannst sie jederzeit wieder hinzufügen.")
        }
        .sheet(item: $skillReview) { review in
            ImportReviewSheet(review: review) { chosen in
                installSkill(chosen)
                SkillLibrary.cleanUp(review.temporary)
                skillReview = nil
            } cancel: {
                SkillLibrary.cleanUp(review.temporary)
                skillReview = nil
            }
        }
        .alert("Hat nicht geklappt", isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(problem ?? "")
        }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 16) {
            ConnectionLogo(logo: entry.logo, icon: entry.icon, size: 22)
                .foregroundStyle(Theme.secondary)
                .frame(width: 48, height: 48)
                .raised(in: .rect(cornerRadius: 12))
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.label)
                    .font(.display(22, .medium))
                    .foregroundStyle(Theme.textStrong)
                Text(entry.url)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(Theme.faint)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .textSelection(.enabled)
            }
            Spacer()
            if let site = entry.preset?.website, let url = URL(string: site) {
                Button("Website") { NSWorkspace.shared.open(url) }
            }
            Button("Entfernen …", role: .destructive) { confirmRemove = true }
        }
    }

    private var statusCard: some View {
        let state = info.state
        let checking = library.checking.contains(entry.name)
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                ConnectionStatusDot(name: entry.name)
                Text(checking ? String(localized: "Wird geprüft …") : ConnectionStatusDot.text(state))
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.text)
                if let checked = info.checked, !checking {
                    Text(checked, format: .relative(presentation: .named))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                }
                Spacer()
                Toggle("Pausieren", isOn: Binding { entry.paused } set: { library.setPaused(entry.name, $0) })
                    .toggleStyle(.switch)
                    .controlSize(.small)
                    .help("Pausiert bekommt kein Agent diese Verbindung, bis du sie wieder anschaltest.")
            }
            if let missing = entry.connection.missingProgram {
                Label(entry.preset?.install ?? String(localized: "Das Programm „\(missing)“ ist auf diesem Mac nicht zu finden."),
                      systemImage: "exclamationmark.triangle")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.waiting)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text(statusHint(state))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                if !checking, !entry.connection.isLocal, state == .needsAuth || state == .failed {
                    Button("Anmelden") { library.signIn(entry.name) }
                        .buttonStyle(.primary)
                        .help("Öffnet das Terminal: dort /mcp eintippen, den Server wählen und im Browser bestätigen.")
                }
                Button("Erneut prüfen") { Task { await library.check(entry.name) } }
                    .disabled(checking)
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline))
    }

    private func statusHint(_ state: ConnectionState) -> String {
        if entry.connection.isLocal {
            switch state {
            case .connected:
                return String(localized: "Das Programm läuft auf diesem Mac. Agenten, bei denen die Verbindung an ist, können die Werkzeuge nutzen – solange die App dazu offen ist.")
            case .failed, .needsAuth:
                return String(localized: "Das Programm ist nicht gestartet oder hat nicht geantwortet. Prüf die Einrichtung unten und versuch es dann noch einmal.")
            case .unknown:
                return String(localized: "Piko hat das Programm noch nicht gestartet.")
            }
        }
        return switch state {
        case .connected:
            String(localized: "Claude Code ist angemeldet. Agenten, bei denen die Verbindung an ist, können die Werkzeuge nutzen.")
        case .needsAuth:
            String(localized: "Einmal anmelden: „Anmelden“ öffnet das Terminal. Dort /mcp eintippen, „\(entry.name)“ wählen, „Authenticate“ – dann im Browser bestätigen und mit /exit zurück. Piko prüft danach von selbst.")
        case .failed:
            String(localized: "Der Server hat nicht geantwortet. Prüf die Adresse, oder melde dich an, falls er eine Anmeldung braucht.")
        case .unknown:
            String(localized: "Piko hat den Server noch nicht gefragt.")
        }
    }

    private func setupSection(_ setup: String) -> some View {
        section("Einrichtung") {
            Text(setup)
                .font(.system(size: 13))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
    }

    private var agentsSection: some View {
        section("Agenten", hint: "Nur Agenten, bei denen die Verbindung an ist, bekommen ihre Werkzeuge. Verbindungen laufen über dein Claude-Abo: Ein Agent mit anderem Modell wechselt dabei auf die Abo-Variante.") {
            VStack(spacing: 2) {
                ForEach(agents) { agent in
                    HStack(spacing: 10) {
                        GhostView(agent: agent, mood: .idle, size: 24, animated: false)
                            .frame(width: 28, height: 28)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(agent.name)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Theme.text)
                            if !agent.usesSubscription {
                                Text("nutzt kein Abo-Modell")
                                    .font(.system(size: 12))
                                    .foregroundStyle(Theme.faint)
                            }
                        }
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
    }

    private func binding(for agent: Agent) -> Binding<Bool> {
        Binding {
            agent.connections.contains { $0.name == entry.name }
        } set: { on in
            if on {
                if !agent.connections.contains(where: { $0.name == entry.name }) { agent.connections.append(entry.connection) }
                agent.switchToSubscription()
                if let skillID, !agent.skillIDs.contains(skillID) { agent.skillIDs.append(skillID) }
            } else {
                agent.connections.removeAll { $0.name == entry.name }
            }
            try? context.save()
        }
    }

    private var skillSection: some View {
        section("Skill", hint: "\(entry.label) bietet eine Anleitung dazu an, wie ein Agent die Ressourcen gut aussucht und einbaut. Sie wird bei den Agenten mit dieser Verbindung angeschaltet.") {
            HStack(spacing: 10) {
                Image(systemName: "puzzlepiece.extension")
                    .foregroundStyle(Theme.secondary)
                if let skillID, let skill = SkillLibrary.shared.skill(skillID) {
                    let users = agents.filter { $0.skillIDs.contains(skill.id) }.count
                    Text("„\(skill.name)“ ist installiert – bei \(users) Agenten an")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.text)
                    Spacer()
                    Button("Aktualisieren") { loadSkill() }
                        .disabled(loadingSkill)
                } else {
                    Text("Noch nicht installiert")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                    Spacer()
                    Button("Skill ansehen …") { loadSkill() }
                        .disabled(loadingSkill)
                }
                if loadingSkill { AILoader(variant: .bar, size: 3).foregroundStyle(Theme.muted) }
            }
        }
    }

    private func loadSkill() {
        guard let url = entry.preset?.skillURL else { return }
        loadingSkill = true
        Task {
            defer { loadingSkill = false }
            do {
                let candidate = try await ConnectionLibrary.downloadSkill(url)
                skillReview = ImportReview(title: url.absoluteString, candidates: [candidate],
                                           temporary: candidate.folder, installed: Set(SkillLibrary.shared.skills.map(\.id)))
            } catch {
                problem = error.localizedDescription
            }
        }
    }

    private func installSkill(_ chosen: [SkillCandidate]) {
        do {
            let installed = try SkillLibrary.shared.install(chosen)
            for skill in installed {
                for agent in agents where agent.connections.contains(where: { $0.name == entry.name }) && !agent.skillIDs.contains(skill.id) {
                    agent.skillIDs.append(skill.id)
                }
            }
            try? context.save()
        } catch {
            problem = error.localizedDescription
        }
    }

    private var toolsSection: some View {
        let tools = info.tools
        return section(tools.isEmpty ? "Werkzeuge" : "Werkzeuge (\(tools.count))",
                       hint: tools.isEmpty ? "Sobald Piko angemeldet ist, steht hier, was der Server kann." : nil) {
            if !tools.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 6, alignment: .leading)], alignment: .leading, spacing: 6) {
                    ForEach(allTools ? tools : Array(tools.prefix(30)), id: \.self) { tool in
                        HStack(spacing: 6) {
                            Text((tool.hasPrefix(entry.name + "_") ? String(tool.dropFirst(entry.name.count + 1)) : tool)
                                .replacingOccurrences(of: "_", with: " "))
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(Theme.text)
                                .lineLimit(1)
                                .truncationMode(.middle)
                            Spacer(minLength: 0)
                            if let uses = info.uses[tool], uses > 0 {
                                Text("\(uses)×")
                                    .font(.system(size: 11))
                                    .foregroundStyle(Theme.faint)
                                    .help("So oft in Chats benutzt")
                            }
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.raised))
                    }
                }
                if tools.count > 30 {
                    Button(allTools ? "Weniger anzeigen" : "Alle \(tools.count) anzeigen") {
                        withAnimation(Theme.easeEnter) { allTools.toggle() }
                    }
                    .controlSize(.small)
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, hint: String? = nil, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.display(14, .medium))
                .foregroundStyle(Theme.textStrong)
            if let hint {
                Text(hint)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            content()
        }
    }
}

/// Your own server: a name and its address. Piko checks the address before adding it.
private struct AddConnectionSheet: View {
    var add: (MCPConnection) -> Void
    var cancel: () -> Void
    @State private var name = ""
    @State private var local = false
    @State private var address = ""
    @State private var checking = false
    @State private var problem: String?

    private var cleanedName: String { MCPConnection.cleanName(name) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Eigener MCP-Server")
                    .font(.display(20, .medium))
                    .foregroundStyle(Theme.textStrong)
                Text(local
                     ? "Für Programme auf diesem Mac, die per „stdio“ laufen (z. B. für Apps wie Blender oder Unity). Den Befehl findest du in der Anleitung unter „command“ und „args“ – hier beides in eine Zeile."
                     : "Für Server im Internet mit Anmeldung im Browser, wie Higgsfield oder Craftwork. Die Adresse steht meist in der Anleitung des Dienstes und endet oft auf /mcp.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Picker("Art", selection: $local) {
                Text("Im Internet").tag(false)
                Text("Auf diesem Mac").tag(true)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .onChange(of: local) { problem = nil }
            VStack(alignment: .leading, spacing: 6) {
                Text("Name").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
                TextField("z. B. notion", text: $name)
                    .textFieldStyle(.roundedBorder)
                if !name.isEmpty, cleanedName != name {
                    Text("Wird zu „\(cleanedName)“ (kleine Buchstaben, Ziffern, - und _).")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(local ? "Befehl" : "Adresse").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
                TextField(local ? "z. B. npx -y @scope/mcp-server" : "https://…/mcp", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(submit)
            }
            if let problem {
                Label(problem, systemImage: "exclamationmark.triangle")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.waiting)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                if checking { AILoader(variant: .bar, size: 4).foregroundStyle(Theme.muted) }
                Spacer()
                Button("Abbrechen", role: .cancel, action: cancel)
                    .keyboardShortcut(.cancelAction)
                Button("Prüfen und hinzufügen", action: submit)
                    .keyboardShortcut(.defaultAction)
                    .buttonStyle(.primary)
                    .disabled(checking || cleanedName.isEmpty || address.isEmpty)
            }
        }
        .padding(24)
        .frame(width: 480)
        .background(Theme.background.opacity(0.6))
    }

    private func submit() {
        var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        if !local, !text.contains("://") { text = "https://" + text }
        guard let connection = MCPConnection.make(name: name, url: text), connection.isLocal == local else {
            problem = cleanedName == "piko"
                ? String(localized: "„piko“ ist für Pikos eigene Werkzeuge reserviert.")
                : local ? String(localized: "Bitte einen Namen und einen Befehl angeben.")
                : String(localized: "Bitte einen Namen und eine https-Adresse angeben.")
            return
        }
        if ConnectionLibrary.shared.entry(connection.name) != nil {
            problem = String(localized: "Es gibt schon eine Verbindung namens „\(connection.name)“.")
            return
        }
        if local {
            if let missing = connection.missingProgram {
                problem = String(localized: "Das Programm „\(missing)“ ist auf diesem Mac nicht zu finden. Installier es zuerst oder gib den vollen Pfad an.")
                return
            }
            // Piko starts it right after adding and shows whether it came up.
            add(connection)
            return
        }
        problem = nil
        checking = true
        Task {
            defer { checking = false }
            do {
                try await ConnectionLibrary.looksLikeServer(connection.url)
                add(connection)
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}
