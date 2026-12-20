import SwiftData
import SwiftUI

/// Create or edit an agent. Changes are applied only on "Sichern"/"Anlegen".
struct AgentEditorView: View {
    let target: AgentEditorTarget
    var onCreate: (Agent) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @Query(sort: \AgentFolder.sortIndex) private var folders: [AgentFolder]
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @AppStorage("defaultModelID") private var defaultModelID = ModelCatalog.defaultModelID

    @State private var name = ""
    @State private var role = ""
    @State private var systemPrompt = ""
    @State private var colorHex = Theme.agentPalette[1]
    @State private var face: GhostFace = .classic
    @State private var accessory: GhostAccessory = .none
    @State private var previewMood: GhostMood = .idle
    @State private var allowWrites = false
    @State private var webSearch = false
    @State private var speakReplies = false
    @State private var speechRate = 0.0
    @State private var traits: [AgentTrait] = []
    @State private var skillIDs: [String] = []
    @State private var macAssistant = false
    @State private var allowMacControl = false
    @State private var projectPath = ""
    @State private var allowCommands = false
    @State private var canCreateAgents = false
    @State private var skillQuery = ""
    @State private var skillLimit = AgentEditorView.skillPage
    @State private var browserTesting = true
    @State private var allowBrowser = false
    @State private var connections: [MCPConnection] = []
    @State private var allowUploads = false
    @State private var voiceID = ""
    @State private var voiceStudio = false
    @State private var allowVoiceovers = false
    @State private var modelID = ModelCatalog.defaultModelID
    @State private var effort: Effort = .standard
    @State private var budget: Double = 5
    @State private var folderID: UUID?
    @State private var confirmDelete = false
    @State private var loaded = false

    private var editing: Agent? {
        if case .edit(let agent) = target { return agent }
        return nil
    }

    private var canSave: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 20) {
                Button {
                    // Click the orb to try its moods.
                    let all = GhostMood.allCases
                    previewMood = all[(all.firstIndex(of: previewMood)! + 1) % all.count]
                } label: {
                    GhostView(color: Color(hex: colorHex), mood: previewMood, size: 84, face: face, gaze: true)
                        .frame(width: 100, height: 100)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Klicken: Stimmungen ausprobieren")
                .accessibilityLabel("Stimmung ausprobieren, jetzt: \(Presence.label(for: previewMood))")
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Name", text: $name)
                        .textFieldStyle(.plain)
                        .font(.display(26, .medium))
                    TextField("Rolle, z. B. Belegsammler", text: $role)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.secondary)
                }
            }
            .padding(24)

            Form {
                Section("Maskottchen") {
                    HStack(spacing: 10) {
                        ForEach(Theme.agentPalette, id: \.self) { hex in
                            Button {
                                colorHex = hex
                            } label: {
                                Circle()
                                    .fill(Color(hex: hex))
                                    .frame(width: 26, height: 26)
                                    .overlay(Circle().strokeBorder(.white, lineWidth: colorHex == hex ? 2.5 : 0))
                            }
                            .buttonStyle(PressableStyle())
                            .accessibilityLabel("Farbe \(hex)")
                        }
                        ColorPicker("Eigene Farbe", selection: customColor, supportsOpacity: false)
                            .labelsHidden()
                            .help("Eigene Farbe wählen")
                    }
                    .padding(.vertical, 4)

                    LabeledContent("Gesicht") {
                        SegmentedPicker(selection: $face, options: GhostFace.allCases.map { ($0, $0.label) })
                    }
                }

                Section {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], alignment: .leading, spacing: 8) {
                        ForEach(AgentTrait.allCases) { trait in
                            traitChip(trait)
                        }
                    }
                    .padding(.vertical, 2)
                } header: {
                    Text("Persönlichkeit")
                } footer: {
                    Text("Wie der Agent antwortet. Für alles Weitere gibt es das Feld darunter.")
                        .foregroundStyle(Theme.faint)
                }

                Section {
                    TextEditor(text: $systemPrompt)
                        .font(.system(size: 13))
                        .frame(minHeight: 90)
                        .scrollContentBackground(.hidden)
                } header: {
                    Text("Rolle & Verhalten")
                } footer: {
                    Text("Was soll der Agent können, wie soll er antworten? Das ist sein Systemprompt.")
                        .foregroundStyle(Theme.faint)
                }

                Section("Modell") {
                    Picker("Modell", selection: $modelID) {
                        Text("Auto – Piko wählt pro Nachricht").tag(ModelCatalog.autoID)
                        ForEach(ModelCatalog.all) { model in
                            Text("\(model.name) – \(model.blurb)").tag(model.id)
                        }
                    }
                    LabeledContent("Gründlichkeit") {
                        SegmentedPicker(selection: $effort, options: Effort.allCases.map { ($0, $0.label) })
                    }
                    TextField("Monatsbudget ($)", value: $budget, format: .number.precision(.fractionLength(0...2)))
                }

                if editing?.isMain != true {
                    Section {
                        if projectPath.isEmpty {
                            Button {
                                chooseProject()
                            } label: {
                                Label("Projektordner wählen …", systemImage: "folder.badge.plus")
                            }
                        } else {
                            HStack(spacing: 10) {
                                Image(systemName: "chevron.left.forwardslash.chevron.right")
                                    .foregroundStyle(Theme.secondary)
                                Text(displayPath(projectPath))
                                    .font(.system(size: 13, design: .monospaced))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                    .textSelection(.enabled)
                                Spacer()
                                Button("Im Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: projectPath)]) }
                                    .controlSize(.small)
                                Button("Ändern …") { chooseProject() }
                                    .controlSize(.small)
                                Button("Entfernen") { projectPath = "" }
                                    .controlSize(.small)
                            }
                            Toggle("Befehle ohne Nachfrage ausführen (Terminal)", isOn: $allowCommands)
                            Toggle("Im Browser testen (Chrome)", isOn: $browserTesting)
                                .help("Öffnet Seiten in deinem Chrome, klickt sich durch und prüft Konsole und Netzwerk-Anfragen. Braucht die Erweiterung „Claude in Chrome“.")
                            if browserTesting {
                                Toggle("Chrome ohne Nachfrage steuern", isOn: $allowBrowser)
                            }
                        }
                    } header: {
                        Text("Code-Projekt")
                    } footer: {
                        Text(projectPath.isEmpty
                             ? "Mit einem Projektordner wird der Agent zum Coding-Agenten: Er arbeitet wie Claude Code direkt in deinem Projekt – liest Code, ändert Dateien und führt Befehle aus. Läuft über dein Claude-Abo."
                             : "Läuft über Claude Code mit einem Abo-Modell (bei „Auto“: Opus 5.5). Jeder Chat ist eine eigene Sitzung, die sich an alles darin erinnert. Änderungen und Befehle zeigt Piko dir vorher als Diff zur Freigabe – außer du erlaubst sie hier immer. Im Browser testet der Agent in deinem Chrome (Erweiterung „Claude in Chrome“); beim ersten Browser-Schritt einer Aufgabe fragt Piko dich.")
                            .foregroundStyle(Theme.faint)
                    }
                }

                connectionsSection

                Section {
                    Toggle(projectPath.isEmpty ? "Dateien ohne Nachfrage speichern und löschen" : "Dateien ohne Nachfrage ändern", isOn: $allowWrites)
                    Toggle("Websuche (≈ 0,01 $ pro Suche, plus gelesener Text)", isOn: $webSearch)
                    Toggle("Persönlicher Assistent", isOn: $macAssistant)
                    if macAssistant {
                        Toggle("Mac ohne Nachfrage steuern (Kurzbefehle, AppleScript)", isOn: $allowMacControl)
                    }
                    if editing?.isMain != true {
                        Toggle("Darf Agenten anlegen und Skills vergeben", isOn: $canCreateAgents)
                    }
                } header: {
                    Text("Fähigkeiten")
                } footer: {
                    Text("Lesen, Suchen und Merken klappt immer – aber nur im eigenen Ordner unter ~/Piko. Gelöschte Dateien landen im Papierkorb. Als persönlicher Assistent legt der Agent Erinnerungen und Termine an, öffnet Apps und Webseiten und steuert deinen Mac mit Kurzbefehlen und AppleScript – beim ersten Mal fragt macOS nach der Erlaubnis. Darf ein Agent Agenten anlegen, leitet er andere wie ein Dirigent: Er gibt ihnen Aufträge, legt neue Agenten an und schaltet Skills an – neue Agenten und Skills bestätigst du jedes Mal.")
                        .foregroundStyle(Theme.faint)
                }

                Section {
                    if SkillLibrary.shared.skills.isEmpty {
                        Text("Noch keine Skills in deiner Bibliothek")
                            .foregroundStyle(Theme.muted)
                    } else {
                        TextField("Skills durchsuchen", text: $skillQuery, prompt: Text("Skills durchsuchen …"))
                            .labelsHidden()
                            .onChange(of: skillQuery) { skillLimit = Self.skillPage }
                        let shown = visibleSkills
                        ForEach(shown.items) { skill in
                            skillToggle(skill)
                        }
                        if shown.items.isEmpty {
                            Text("Kein Skill passt zu „\(skillQuery)“.")
                                .foregroundStyle(Theme.muted)
                        }
                        if shown.hidden > 0 {
                            Button("\(shown.hidden) weitere anzeigen") { skillLimit += Self.skillPage }
                                .buttonStyle(.link)
                        }
                    }
                } header: {
                    Text("Skills")
                } footer: {
                    Text("Skills sind Anleitungen für bestimmte Aufgaben. Der Agent sieht nur Name und Beschreibung und lädt einen Skill erst, wenn eine Aufgabe dazu passt. Hinzufügen und ansehen kannst du Skills im Bereich „Skills“ links.")
                        .foregroundStyle(Theme.faint)
                }

                Section {
                    Toggle("Voice-Studio über dem Chat (Piko-Stimmen)", isOn: $voiceStudio)
                    Toggle("Antworten automatisch vorlesen", isOn: $speakReplies)
                    VoicePicker(selection: $voiceID, allowsDefault: true,
                                sampleName: name.isEmpty ? "Piko" : name, rate: speechRate)
                    HStack {
                        Slider(value: Binding(get: { speechRate > 0 ? speechRate : Speaker.defaultSpeed },
                                              set: { speechRate = $0 }),
                               in: 0.6...1.6, step: 0.05) {
                            Text("Tempo")
                        }
                        Text(speechRate > 0 ? "\(speechRate.formatted(.number.precision(.fractionLength(2))))×" : String(localized: "Standard"))
                            .monospacedDigit()
                            .foregroundStyle(Theme.secondary)
                            .frame(width: 70, alignment: .trailing)
                        if speechRate > 0 {
                            Button("Zurücksetzen") { speechRate = 0 }
                                .controlSize(.small)
                        }
                    }
                } header: {
                    Text("Sprachausgabe")
                } footer: {
                    Text("Vorlesen geht immer auch per Lautsprecher-Knopf unter jeder Antwort. Online-Stimmen klingen natürlicher, brauchen aber einen Key in den Einstellungen.")
                        .foregroundStyle(Theme.faint)
                }

                if editing?.isMain != true {
                    Section("Ordner") {
                        Picker("Ordner", selection: $folderID) {
                            Text("Nicht zugeordnet").tag(UUID?.none)
                            ForEach(folders) { folder in
                                Text(folder.name).tag(Optional(folder.id))
                            }
                        }
                    }
                }
            }
            .formStyle(.grouped)
            .scrollContentBackground(.hidden)

            HStack {
                if let agent = editing, !agent.isMain {
                    Button("Löschen …", role: .destructive) { confirmDelete = true }
                }
                Spacer()
                Button("Abbrechen", role: .cancel) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(editing == nil ? "Anlegen" : "Sichern") { save() }
                    .keyboardShortcut(.defaultAction)
                    .buttonStyle(.primary)
                    .disabled(!canSave)
            }
            .padding(20)
        }
        .frame(width: 560, height: 760)
        .background(Theme.background.opacity(0.6))
        .onAppear(perform: load)
        .confirmationDialog("„\(name)“ löschen?", isPresented: $confirmDelete) {
            Button("Agent und alle Chats löschen", role: .destructive) {
                if let agent = editing { context.delete(agent) }
                dismiss()
            }
        } message: {
            Text("Das lässt sich nicht rückgängig machen.")
        }
    }

    /// Outside MCP servers from the "Verbindungen" section; they only work through "Claude (Abo)".
    /// Skills shown at a time; the list of a big library made the editor lag.
    static let skillPage = 20

    /// The agent's own skills first, then the rest, filtered by the search; at most `skillLimit` of the rest.
    private var visibleSkills: (items: [Skill], hidden: Int) {
        let query = skillQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let all = SkillLibrary.shared.skills.filter {
            query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.description.localizedCaseInsensitiveContains(query)
        }
        let on = all.filter { skillIDs.contains($0.id) }
        let rest = all.filter { !skillIDs.contains($0.id) }
        return (on + rest.prefix(skillLimit), max(0, rest.count - skillLimit))
    }

    private func skillToggle(_ skill: Skill) -> some View {
        Toggle(isOn: Binding {
            skillIDs.contains(skill.id)
        } set: { on in
            skillIDs.removeAll { $0 == skill.id }
            if on { skillIDs.append(skill.id) }
        }) {
            VStack(alignment: .leading, spacing: 2) {
                Text(skill.name)
                if !skill.description.isEmpty {
                    Text(skill.description)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                        .lineLimit(2)
                }
            }
        }
    }

    private var connectionsSection: some View {
        let library = ConnectionLibrary.shared
        // The list, plus any the agent has that the list doesn't know yet (e.g. from a template).
        let known = library.servers.map(\.connection)
        let all = known + connections.filter { c in !known.contains { $0.name == c.name } }
        return Section {
            ForEach(all) { connection in
                Toggle(isOn: Binding {
                    connections.contains { $0.name == connection.name }
                } set: { on in
                    if on {
                        if !connections.contains(where: { $0.name == connection.name }) { connections.append(connection) }
                        useSubscriptionModel()
                    } else {
                        connections.removeAll { $0.name == connection.name }
                    }
                }) {
                    HStack(spacing: 8) {
                        ConnectionStatusDot(name: connection.name)
                        ConnectionLogo(connection, size: 14)
                            .foregroundStyle(Theme.secondary)
                        Text(connection.label)
                        if library.isPaused(connection.name) {
                            Text("pausiert")
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.faint)
                        }
                    }
                }
            }
            Button {
                AppRouter.shared.openSection = .connections
                dismiss()
            } label: {
                Label(all.isEmpty ? "Verbindung hinzufügen …" : "Verbindungen verwalten …", systemImage: "point.3.connected.trianglepath.dotted")
            }
            if !connections.isEmpty {
                Toggle("Dateien ohne Nachfrage hochladen", isOn: $allowUploads)
                if ModelCatalog.provider(for: modelID) != .claudeCode {
                    Label("Verbindungen gehen nur mit einem Abo-Modell (Claude Abo).", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(Theme.waiting)
                    Button("Abo-Modell nehmen") { useSubscriptionModel() }
                        .controlSize(.small)
                }
            }
        } header: {
            Text("Verbindungen")
        } footer: {
            Text("Über eine Verbindung nutzt der Agent einen anderen Dienst, z. B. Higgsfield für Videos und Bilder oder Craftwork für Design-Ressourcen. Hinzufügen, anmelden und die Werkzeuge ansehen kannst du links unter „Verbindungen“. Kostet etwas Credits, nennt dir der Agent vorher den Preis und fragt.")
                .foregroundStyle(Theme.faint)
        }
    }

    /// Connections and coding run through Claude Code: switch to the Abo variant of the chosen model.
    private func useSubscriptionModel() {
        guard ModelCatalog.provider(for: modelID) != .claudeCode else { return }
        if ModelCatalog.model(for: ModelCatalog.subscriptionPrefix + modelID) != nil {
            modelID = ModelCatalog.subscriptionPrefix + modelID
        } else {
            modelID = "abo:claude-opus-5-5"
        }
    }

    private func traitChip(_ trait: AgentTrait) -> some View {
        let on = traits.contains(trait)
        return Button {
            withAnimation(Theme.easeEnter) {
                if on {
                    traits.removeAll { $0 == trait }
                } else {
                    traits.removeAll { $0 == trait.opposite }
                    traits.append(trait)
                }
            }
        } label: {
            Label(trait.label, systemImage: trait.symbol)
                .font(.system(size: 12, weight: .medium))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .foregroundStyle(on ? Theme.textStrong : Theme.secondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(on ? Theme.raised : Theme.card))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(on ? Theme.accent.opacity(0.7) : Theme.hairline))
                .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func displayPath(_ path: String) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return path.hasPrefix(home) ? "~" + path.dropFirst(home.count) : path
    }

    private func chooseProject() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = String(localized: "Wählen")
        panel.message = String(localized: "Ordner des Code-Projekts, in dem der Agent arbeiten soll")
        if !projectPath.isEmpty { panel.directoryURL = URL(fileURLWithPath: projectPath) }
        guard panel.runModal() == .OK, let url = panel.url, let valid = CodingTools.validProject(url.path) else { return }
        projectPath = valid
        // Coding agents run through Claude Code: switch to the Abo variant of the chosen model.
        if ModelCatalog.provider(for: modelID) == .anthropic, ModelCatalog.model(for: ModelCatalog.subscriptionPrefix + modelID) != nil {
            modelID = ModelCatalog.subscriptionPrefix + modelID
        } else if modelID != ModelCatalog.autoID, ModelCatalog.provider(for: modelID) != .claudeCode {
            modelID = "abo:claude-opus-5-5"
        }
        if accessory == .none { accessory = .glasses }
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        if let agent = editing {
            name = agent.name
            role = agent.role
            systemPrompt = agent.systemPrompt
            colorHex = agent.colorHex
            face = agent.face
            accessory = agent.accessory
            allowWrites = agent.allowWrites
            webSearch = agent.webSearch
            speakReplies = agent.speakReplies
            speechRate = agent.speechRate
            traits = agent.traits
            skillIDs = agent.skillIDs
            voiceID = agent.voiceID
            voiceStudio = agent.voiceStudio
            allowVoiceovers = agent.allowVoiceovers
            macAssistant = agent.macAssistant
            allowMacControl = agent.allowMacControl
            projectPath = agent.projectPath
            allowCommands = agent.allowCommands
            canCreateAgents = agent.canCreateAgents
            browserTesting = agent.browserTesting
            allowBrowser = agent.allowBrowser
            connections = agent.connections
            allowUploads = agent.allowUploads
            modelID = agent.modelID
            effort = agent.effort
            budget = agent.monthlyBudgetUSD
            folderID = agent.folder?.id
        } else {
            modelID = defaultModelID
            if case .newVideo = target {
                name = "Video"
                role = "Erstellt Videos und Bilder mit Higgsfield"
                systemPrompt = "Du erstellst für den Nutzer Videos und Bilder mit Higgsfield – aus Text, aus seinen Referenzvideos und Fotos, z. B. Personen in einem Video durch Gesichter von Fotos ersetzen. Frag kurz nach, was fehlt (Länge, Format 9:16 oder 16:9, Stil), schlag passende Modelle mit Preis vor und generiere erst nach seinem Ja. Zeig fertige Videos immer im Chat."
                connections = [.higgsfield]
                accessory = .headphones
                modelID = "abo:claude-sonnet-5-5"
                if ModelCatalog.model(for: modelID) == nil { useSubscriptionModel() }
            } else if case .newVoice = target {
                name = "Voice"
                role = "Schreibt Sprechertexte und spricht sie ein"
                systemPrompt = "Du schreibst für den Nutzer Texte zum Einsprechen – Werbespots, Intros, Erklärvideos, Podcasts, Hörbücher – und sprichst sie ein (make_voiceover mit engine local: Piko-Stimmen, laufen gratis auf seinem Mac, 31 Sprachen). Schreib so, wie gesprochen wird: Zahlen und Abkürzungen ausgeschrieben, kurze Sätze, keine Markdown-Zeichen. Regieanweisungen setzt du in eckigen Klammern in den Text, sie gelten für den folgenden Satz: [lacht], [flüstert], [seufzt], [aufgeregt], [traurig], [ironisch], Pausen als [Pause], [kurze Pause] oder [Pause 2s]. Piko spielt sie beim Einsprechen, statt sie vorzulesen. Setz sie sparsam ein, dort wo sie wirken. Über dem Chat hat der Nutzer das Voice-Studio, wo er Modell und Stimme wählt und selbst einspricht; nimmst du selbst auf, nimm seine dort gewählte Stimme, wenn er nichts anderes sagt. Zeig Aufnahmen immer im Chat."
                voiceStudio = true
                allowVoiceovers = true
                accessory = .headphones
                modelID = "abo:claude-sonnet-5-5"
                if ModelCatalog.model(for: modelID) == nil { useSubscriptionModel() }
            }
            let used = Set(agents.map(\.colorHex))
            colorHex = Theme.agentPalette.first { !used.contains($0) } ?? Theme.agentPalette.randomElement()!
            face = GhostFace.allCases.randomElement()!
        }
    }

    /// Bridges the system color picker to the stored hex value.
    private var customColor: Binding<Color> {
        Binding {
            Color(hex: colorHex)
        } set: { color in
            guard let rgb = NSColor(color).usingColorSpace(.sRGB) else { return }
            colorHex = String(format: "#%02X%02X%02X",
                              Int((rgb.redComponent * 255).rounded()),
                              Int((rgb.greenComponent * 255).rounded()),
                              Int((rgb.blueComponent * 255).rounded()))
        }
    }

    private func save() {
        let trimmedName = name.trimmingCharacters(in: .whitespaces)
        let trimmedRole = role.trimmingCharacters(in: .whitespaces)
        let folder = folders.first { $0.id == folderID }

        if let agent = editing {
            agent.name = trimmedName
            agent.role = trimmedRole.isEmpty ? "Agent" : trimmedRole
            agent.systemPrompt = systemPrompt
            agent.colorHex = colorHex
            agent.face = face
            agent.accessory = accessory
            agent.allowWrites = allowWrites
            agent.webSearch = webSearch
            agent.speakReplies = speakReplies
            agent.speechRate = speechRate
            agent.traits = traits
            agent.skillIDs = skillIDs.filter { SkillLibrary.shared.skill($0) != nil }
            agent.voiceID = voiceID
            agent.voiceStudio = voiceStudio
            agent.allowVoiceovers = allowVoiceovers
            agent.macAssistant = macAssistant
            agent.allowMacControl = macAssistant && allowMacControl
            agent.projectPath = projectPath
            agent.allowCommands = !projectPath.isEmpty && allowCommands
            agent.canCreateAgents = !agent.isMain && canCreateAgents
            agent.browserTesting = browserTesting
            agent.allowBrowser = browserTesting && allowBrowser
            agent.connections = connections
            ConnectionLibrary.shared.adopt(connections)
            agent.allowUploads = !connections.isEmpty && allowUploads
            agent.modelID = modelID
            agent.effort = effort
            agent.monthlyBudgetUSD = max(0, budget)
            if !agent.isMain { agent.folder = folder }
        } else {
            let agent = Agent(
                name: trimmedName,
                role: trimmedRole.isEmpty ? "Agent" : trimmedRole,
                systemPrompt: systemPrompt,
                colorHex: colorHex,
                modelID: modelID,
                effort: effort,
                sortIndex: (agents.map(\.sortIndex).max() ?? 0) + 1,
                monthlyBudgetUSD: max(0, budget)
            )
            context.insert(agent)
            agent.face = face
            agent.accessory = accessory
            agent.allowWrites = allowWrites
            agent.webSearch = webSearch
            agent.speakReplies = speakReplies
            agent.speechRate = speechRate
            agent.traits = traits
            agent.skillIDs = skillIDs.filter { SkillLibrary.shared.skill($0) != nil }
            agent.voiceID = voiceID
            agent.voiceStudio = voiceStudio
            agent.allowVoiceovers = allowVoiceovers
            agent.macAssistant = macAssistant
            agent.allowMacControl = macAssistant && allowMacControl
            agent.projectPath = projectPath
            agent.allowCommands = !projectPath.isEmpty && allowCommands
            agent.canCreateAgents = canCreateAgents
            agent.browserTesting = browserTesting
            agent.allowBrowser = browserTesting && allowBrowser
            agent.connections = connections
            ConnectionLibrary.shared.adopt(connections)
            agent.allowUploads = !connections.isEmpty && allowUploads
            agent.folder = folder
            onCreate(agent)
        }
        dismiss()
    }
}
