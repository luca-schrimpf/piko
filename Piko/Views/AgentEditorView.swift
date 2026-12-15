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
    @State private var macAssistant = false
    @State private var allowMacControl = false
    @State private var projectPath = ""
    @State private var allowCommands = false
    @State private var browserTesting = true
    @State private var allowBrowser = false
    @State private var voiceID = ""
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
            HStack(spacing: 18) {
                Button {
                    // Click the ghost to try its moods.
                    let all = GhostMood.allCases
                    previewMood = all[(all.firstIndex(of: previewMood)! + 1) % all.count]
                } label: {
                    GhostView(color: Color(hex: colorHex), mood: previewMood, size: 84, face: face, accessory: accessory)
                        .frame(width: 100, height: 100)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Klicken: Stimmungen ausprobieren")
                .accessibilityLabel("Stimmung ausprobieren, jetzt: \(Presence.label(for: previewMood))")
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Name", text: $name)
                        .textFieldStyle(.plain)
                        .font(.display(26, .black))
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
                                    .shadow(color: Color(hex: hex).opacity(0.5), radius: 6)
                            }
                            .buttonStyle(PressableStyle())
                            .accessibilityLabel("Farbe \(hex)")
                        }
                        ColorPicker("Eigene Farbe", selection: customColor, supportsOpacity: false)
                            .labelsHidden()
                            .help("Eigene Farbe wählen")
                    }
                    .padding(.vertical, 4)

                    Picker("Gesicht", selection: $face) {
                        ForEach(GhostFace.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)

                    LabeledContent("Accessoire") {
                        HStack(spacing: 6) {
                            ForEach(GhostAccessory.allCases) { item in
                                let on = accessory == item
                                Button {
                                    accessory = item
                                } label: {
                                    GhostView(color: Color(hex: colorHex), mood: .idle, size: 28, animated: false, face: face, accessory: item)
                                        .frame(width: 44, height: 44)
                                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? Color.white.opacity(0.12) : .clear))
                                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.accent : Color.white.opacity(0.08), lineWidth: 1.5))
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(PressableStyle())
                                .help(item.label)
                                .accessibilityLabel(item.label)
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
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
                    Picker("Gründlichkeit", selection: $effort) {
                        ForEach(Effort.allCases) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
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
                                    .font(.system(size: 12.5, design: .monospaced))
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

                Section {
                    Toggle(projectPath.isEmpty ? "Dateien ohne Nachfrage speichern und löschen" : "Dateien ohne Nachfrage ändern", isOn: $allowWrites)
                    Toggle("Websuche (≈ 0,01 $ pro Suche, plus gelesener Text)", isOn: $webSearch)
                    Toggle("Persönlicher Assistent", isOn: $macAssistant)
                    if macAssistant {
                        Toggle("Mac ohne Nachfrage steuern (Kurzbefehle, AppleScript)", isOn: $allowMacControl)
                    }
                } header: {
                    Text("Fähigkeiten")
                } footer: {
                    Text("Lesen, Suchen und Merken klappt immer – aber nur im eigenen Ordner unter ~/Piko. Gelöschte Dateien landen im Papierkorb. Als persönlicher Assistent legt der Agent Erinnerungen und Termine an, öffnet Apps und Webseiten und steuert deinen Mac mit Kurzbefehlen und AppleScript – beim ersten Mal fragt macOS nach der Erlaubnis.")
                        .foregroundStyle(Theme.faint)
                }

                Section {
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
                    .buttonStyle(.borderedProminent)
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

    private func traitChip(_ trait: AgentTrait) -> some View {
        let on = traits.contains(trait)
        return Button {
            withAnimation(.spring(duration: 0.2, bounce: 0)) {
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
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? Color(hex: colorHex).opacity(0.22) : Color.white.opacity(0.04)))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? Color(hex: colorHex).opacity(0.7) : Color.white.opacity(0.08)))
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
            voiceID = agent.voiceID
            macAssistant = agent.macAssistant
            allowMacControl = agent.allowMacControl
            projectPath = agent.projectPath
            allowCommands = agent.allowCommands
            browserTesting = agent.browserTesting
            allowBrowser = agent.allowBrowser
            modelID = agent.modelID
            effort = agent.effort
            budget = agent.monthlyBudgetUSD
            folderID = agent.folder?.id
        } else {
            modelID = defaultModelID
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
            agent.voiceID = voiceID
            agent.macAssistant = macAssistant
            agent.allowMacControl = macAssistant && allowMacControl
            agent.projectPath = projectPath
            agent.allowCommands = !projectPath.isEmpty && allowCommands
            agent.browserTesting = browserTesting
            agent.allowBrowser = browserTesting && allowBrowser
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
            agent.voiceID = voiceID
            agent.macAssistant = macAssistant
            agent.allowMacControl = macAssistant && allowMacControl
            agent.projectPath = projectPath
            agent.allowCommands = !projectPath.isEmpty && allowCommands
            agent.browserTesting = browserTesting
            agent.allowBrowser = browserTesting && allowBrowser
            agent.folder = folder
            onCreate(agent)
        }
        dismiss()
    }
}
