import SwiftUI

struct SettingsView: View {
    var body: some View {
        TabView {
            APIKeysSettings()
                .tabItem { Label("API-Keys", systemImage: "key") }
            GeneralSettings()
                .tabItem { Label("Allgemein", systemImage: "gearshape") }
            ShortcutSettings()
                .tabItem { Label("Kürzel & Diktat", systemImage: "keyboard") }
        }
        .frame(width: 540, height: 540)
    }
}

struct APIKeysSettings: View {
    var body: some View {
        Form {
            ProviderKeySection(provider: .anthropic)
            ProviderKeySection(provider: .openai)
            ClaudeSubscriptionSection()
            CodexSection()
            ElevenLabsKeySection()
            Section {
                Text("Keys liegen nur im macOS-Schlüsselbund und werden nur an den jeweiligen Anbieter geschickt.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

/// "Codex": coding agents on OpenAI models run the local Codex CLI with its own login (ChatGPT or API key).
/// Piko stores nothing for it; it only looks whether the CLI is there and signed in.
struct CodexSection: View {
    @State private var installed = CodexClient.isInstalled
    @State private var status = CodexClient.loginStatus

    var body: some View {
        Section {
            HStack(spacing: 10) {
                ProviderLogo(provider: .openai, size: 18)
                Text("Codex")
                    .font(.headline)
                Spacer()
                statusLabel
            }
            if !installed {
                command(CodexClient.installCommand, label: "Installieren")
            } else if !status.loggedIn {
                command(CodexClient.loginCommand, label: "Anmelden")
            }
            HStack {
                Button("Status prüfen") { refresh() }
                Spacer()
                Link("Codex im Web", destination: URL(string: "https://chatgpt.com/codex")!)
            }
        } footer: {
            Text(installed
                 ? "Coding-Agenten mit einem OpenAI-Modell (z. B. der Video-Agent in TikTok-Projekten) arbeiten über Codex auf deinem Mac. Codex behält seine Anmeldung selbst; Piko speichert dafür nichts. Mit ChatGPT-Anmeldung zählt die Arbeit auf dein ChatGPT-Abo."
                 : "Codex ist nicht installiert. Führe den Befehl im Terminal aus (braucht Node.js), danach „codex login“ – dann klick auf „Status prüfen“.")
                .foregroundStyle(.secondary)
        }
        .onAppear(perform: refresh)
    }

    private func command(_ text: String, label: String) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(text)
                .font(.system(.body, design: .monospaced))
                .textSelection(.enabled)
            Button("Kopieren") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }
        }
    }

    @ViewBuilder private var statusLabel: some View {
        if !installed {
            Text("Codex nicht gefunden").foregroundStyle(.orange)
        } else if status.usesChatGPT {
            Label("Mit ChatGPT angemeldet", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        } else if status.loggedIn {
            Label("Mit API-Key angemeldet", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
        } else {
            Text("Nicht angemeldet").foregroundStyle(.orange)
        }
    }

    private func refresh() {
        installed = CodexClient.isInstalled
        status = CodexClient.loginStatus
    }
}

/// "Claude (Abo)": no key, Piko runs the local Claude Code with the user's own Claude login.
struct ClaudeSubscriptionSection: View {
    @State private var status: ClaudeCodeClient.LoginStatus?
    @State private var checking = false
    @State private var hasToken = false
    @State private var tokenInput = ""
    @State private var tokenError: String?
    private let loginCommand = "claude auth login --claudeai"
    private let tokenCommand = "claude setup-token"

    var body: some View {
        Section {
            HStack(spacing: 10) {
                ProviderLogo(provider: .claudeCode, size: 18)
                Text("Claude (Abo)")
                    .font(.headline)
                Spacer()
                statusLabel
            }
            if ClaudeCodeClient.isInstalled {
                // A long-lived token (about a year) instead of the login that has to refresh itself and can expire.
                HStack {
                    Text(hasToken ? "Langzeit-Token hinterlegt" : "Langzeit-Token (empfohlen)")
                        .foregroundStyle(hasToken ? Theme.ready : .primary)
                    Spacer()
                    Text(tokenCommand)
                        .font(.system(.body, design: .monospaced))
                        .textSelection(.enabled)
                    Button("Kopieren") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(tokenCommand, forType: .string)
                    }
                }
                SecureField(hasToken ? "Neuen Token einfügen, um ihn zu ersetzen" : "Token aus „claude setup-token“ einfügen (sk-ant-oat…)", text: $tokenInput)
                HStack {
                    if let tokenError {
                        Text(tokenError).foregroundStyle(Theme.error).font(.callout)
                    }
                    Spacer()
                    if hasToken {
                        Button("Entfernen", role: .destructive) {
                            KeychainStore.delete(account: ClaudeCodeClient.tokenAccount)
                            hasToken = false
                            Task { await check() }
                        }
                    }
                    Button("Sichern") { saveToken() }
                        .disabled(tokenInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            if ClaudeCodeClient.isInstalled, status?.usesSubscription != true, !hasToken {
                HStack {
                    Text(loginCommand)
                        .font(.system(.body, design: .monospaced))
                        .textSelection(.enabled)
                    Spacer()
                    Button("Kopieren") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(loginCommand, forType: .string)
                    }
                }
            }
            HStack {
                Button(checking ? "Prüfe …" : "Status prüfen") { Task { await check() } }
                    .disabled(checking)
                Spacer()
                Link("Abo-Limits ansehen", destination: Provider.claudeCode.consoleURL)
            }
        } footer: {
            Text(ClaudeCodeClient.isInstalled
                 ? "Piko nutzt dafür das Claude Code auf deinem Mac – es braucht keinen API-Key. Am zuverlässigsten: Führe „claude setup-token“ im Terminal aus und füge den Token hier ein; er gilt etwa ein Jahr. Sonst nutzt Piko die normale Anmeldung von Claude Code, die gelegentlich abläuft. Antworten zählen dann auf dein 5-Stunden- und Wochenlimit. In diesem Modus können Agenten Dateien nur lesen, sich nichts merken und keine anderen Agenten fragen."
                 : "Dafür muss Claude Code installiert sein (claude.com/claude-code). Danach meldest du es einmal mit deinem Claude-Abo an.")
                .foregroundStyle(.secondary)
        }
        .task {
            hasToken = KeychainStore.exists(account: ClaudeCodeClient.tokenAccount)
            await check()
        }
    }

    private func saveToken() {
        let token = tokenInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard token.hasPrefix("sk-ant-oat") else {
            tokenError = String(localized: "Das sieht nicht nach einem Token aus „claude setup-token“ aus (beginnt mit sk-ant-oat).")
            return
        }
        do {
            try KeychainStore.save(token, account: ClaudeCodeClient.tokenAccount)
            hasToken = true
            tokenInput = ""
            tokenError = nil
            Task { await check() }
        } catch {
            tokenError = error.localizedDescription
        }
    }

    @ViewBuilder private var statusLabel: some View {
        if !ClaudeCodeClient.isInstalled {
            Text("Claude Code nicht gefunden").foregroundStyle(.orange)
        } else if let status {
            if status.usesSubscription {
                Label("Mit Abo angemeldet", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
            } else if status.loggedIn {
                Text("Mit API-Key angemeldet, nicht mit Abo").foregroundStyle(.orange)
            } else {
                Text("Nicht angemeldet").foregroundStyle(.orange)
            }
        } else {
            Text(checking ? "…" : "Unbekannt").foregroundStyle(.secondary)
        }
    }

    private func check() async {
        checking = true
        status = await ClaudeCodeClient.loginStatus()
        checking = false
    }
}

struct ProviderKeySection: View {
    let provider: Provider
    @State private var stored: String?
    @State private var input = ""
    @State private var errorText: String?

    var body: some View {
        Section {
            HStack(spacing: 10) {
                ProviderLogo(provider: provider, size: 18)
                Text(provider.displayName).font(.headline)
                Spacer()
                if let stored {
                    Label("Hinterlegt · …\(stored.suffix(4))", systemImage: "checkmark.circle.fill")
                        .foregroundStyle(Theme.ready)
                        .font(.callout)
                } else {
                    Text("Nicht hinterlegt")
                        .foregroundStyle(.secondary)
                        .font(.callout)
                }
            }

            SecureField(stored == nil ? "API-Key einfügen (\(provider.keyPlaceholder))" : "Neuen Key einfügen, um ihn zu ersetzen", text: $input)

            HStack {
                Link("Key bei \(provider.companyName) erstellen", destination: provider.consoleURL)
                    .font(.callout)
                Spacer()
                if stored != nil {
                    Button("Entfernen", role: .destructive) {
                        KeychainStore.delete(account: provider.rawValue)
                        stored = nil
                    }
                }
                Button("Sichern") { save() }
                    .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }

            if let errorText {
                Text(errorText).foregroundStyle(Theme.error).font(.callout)
            }
        }
        .onAppear { stored = KeychainStore.read(account: provider.rawValue) }
    }

    private func save() {
        let key = input.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try KeychainStore.save(key, account: provider.rawValue)
            stored = key
            input = ""
            errorText = nil
        } catch {
            errorText = error.localizedDescription
        }
    }
}

struct GeneralSettings: View {
    @AppStorage("defaultModelID") private var defaultModelID = ModelCatalog.defaultModelID
    @AppStorage("showMenuBar") private var showMenuBar = true
    @AppStorage("notificationsEnabled") private var notificationsEnabled = true
    @AppStorage("totalBudgetUSD") private var totalBudget = 0.0
    @AppStorage("speechRate") private var speechRate = 1.0
    @AppStorage(VoiceCatalog.defaultKey) private var defaultVoice = "system:"
    @State private var launchAtLogin = LoginItem.isEnabled
    @State private var loginError: String?

    var body: some View {
        Form {
            Section {
                Toggle("Piko in der Menüleiste zeigen", isOn: $showMenuBar)
                Toggle("Mitteilungen (Automationen, Freigaben)", isOn: $notificationsEnabled)
                Toggle("Bei Anmeldung starten", isOn: Binding {
                    launchAtLogin
                } set: { on in
                    do {
                        try LoginItem.set(on)
                        loginError = nil
                    } catch {
                        loginError = "Ging nicht: \(error.localizedDescription)"
                    }
                    launchAtLogin = LoginItem.isEnabled
                })
                if let loginError {
                    Text(loginError).font(.callout).foregroundStyle(.red)
                }
            } header: {
                Text("Im Hintergrund")
            } footer: {
                Text("Mit Menüleiste läuft Piko weiter, wenn du das Fenster schließt – so laufen auch Automationen.")
                    .foregroundStyle(.secondary)
            }
            PhoneInboxSection()
            Section {
                TextField("Gesamtlimit pro Monat ($)", value: $totalBudget, format: .number.precision(.fractionLength(0...2)))
            } header: {
                Text("Budget")
            } footer: {
                Text("Für alle Agenten zusammen, 0 = kein Limit. Ab 80 % kommt eine Warnung, bei 100 % stoppt Piko neue Anfragen. Jeder Agent hat zusätzlich sein eigenes Budget im Editor.")
                    .foregroundStyle(.secondary)
            }
            Section {
                VoicePicker(selection: $defaultVoice)
                Slider(value: $speechRate, in: 0.7...1.4, step: 0.1) {
                    Text("Vorlese-Tempo")
                }
            } header: {
                Text("Sprache")
            } footer: {
                Text("Standardstimme für alle Agenten – im Agent-Editor kannst du jedem eine eigene Stimme geben und das automatische Vorlesen einschalten. Gratis und natürlicher: in Systemeinstellungen → Bedienungshilfen → Gesprochene Inhalte → Systemstimme → Stimmen verwalten eine deutsche Premium-Stimme (z. B. Anna oder Petra) laden. Diktieren mit dem Mikrofon im Eingabefeld (⇧⌘D).")
                    .foregroundStyle(.secondary)
            }
            Section("Neue Agenten") {
                Picker("Standardmodell", selection: $defaultModelID) {
                    Text("Auto").tag(ModelCatalog.autoID)
                    ForEach(ModelCatalog.all) { model in
                        Text(ModelCatalog.displayName(for: model.id)).tag(model.id)
                    }
                }
            }
            Section("Preise (Claude, pro 1 Mio. Tokens)") {
                ForEach(ModelCatalog.all.filter { $0.provider == .anthropic }) { model in
                    HStack {
                        Text(model.name)
                        Spacer()
                        Text("\(price(model.inputPerMTok)) $ ein · \(price(model.outputPerMTok)) $ aus")
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
            }
        }
        .formStyle(.grouped)
    }

    private func price(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...2)))
    }
}

/// Global shortcuts: quick window and hold-to-talk dictation into any text field.
struct ShortcutSettings: View {
    @AppStorage(QuickShortcut.storageKey) private var quick = QuickShortcut.standard
    @AppStorage(DictationShortcut.storageKey) private var dictation = DictationShortcut.standard
    @AppStorage(SnipShortcut.storageKey) private var snip = SnipShortcut.standard
    @State private var canCapture = CGPreflightScreenCaptureAccess()
    @AppStorage(SmartDictation.enabledKey) private var smart = true
    @AppStorage(SmartDictation.engineKey) private var engine = CleanupEngine.mac
    @AppStorage(SmartDictation.appStyleKey) private var appStyle = true
    @AppStorage(SmartDictation.vocabularyKey) private var vocabulary = ""
    @State private var trusted = TextInserter.isTrusted
    @State private var conflicts: Set<String> = []
    private let poll = Timer.publish(every: 1.5, on: .main, in: .common).autoconnect()

    var body: some View {
        Form {
            Section {
                Picker("Schnellfenster öffnen", selection: $quick) {
                    ForEach(QuickShortcut.allCases) { Text($0.label).tag($0) }
                }
            } header: {
                Text("Schnellfenster")
            } footer: {
                Text("Von überall eine Frage an Piko stellen, ohne das Hauptfenster zu öffnen. esc schließt es, ⌘↩ öffnet den Chat im Fenster.")
                    .foregroundStyle(.secondary)
            }
            Section {
                Picker("Gedrückt halten zum Diktieren", selection: $dictation) {
                    ForEach(DictationShortcut.allCases) { Text($0.label).tag($0) }
                }
                if dictation == .commandD {
                    Text("⌘D fehlt dann in allen anderen Apps (z. B. Duplizieren im Finder, „Nicht sichern“ in Dialogen).")
                        .font(.callout)
                        .foregroundStyle(Theme.waiting)
                }
                LabeledContent("Bedienungshilfen") {
                    if trusted {
                        Label("Erlaubt", systemImage: "checkmark.circle.fill")
                            .foregroundStyle(Theme.ready)
                    } else {
                        Button("Erlauben …") {
                            TextInserter.requestTrust()
                            TextInserter.openAccessibilitySettings()
                        }
                    }
                }
            } header: {
                Text("Diktieren in jedes Eingabefeld")
            } footer: {
                Text("Halte das Kürzel, sprich und lass los: Piko fügt den Text in das Feld ein, in dem du gerade schreibst – in jeder App. Kurz tippen statt halten diktiert freihändig, bis du nochmal tippst. Zum Einfügen braucht Piko das Recht „Bedienungshilfen“; ohne landet der Text in der Zwischenablage.")
                    .foregroundStyle(.secondary)
            }
            Section {
                Picker("Bereich in die Zwischenablage", selection: $snip) {
                    ForEach(SnipShortcut.allCases) { Text($0.label).tag($0) }
                }
                LabeledContent("Bildschirmaufnahme") {
                    if canCapture {
                        Label("Erlaubt", systemImage: "checkmark.circle.fill")
                            .foregroundStyle(Theme.ready)
                    } else {
                        Button("Erlauben …") {
                            if !CGRequestScreenCaptureAccess() { ScreenSnip.openScreenRecordingSettings() }
                        }
                    }
                }
            } header: {
                Text("Bildschirmausschnitt")
            } footer: {
                Text("Kürzel drücken, Bereich mit der Maus aufziehen: Der Ausschnitt liegt als Bild in der Zwischenablage, ⌘V fügt ihn ein. esc oder ein einfacher Klick bricht ab. Braucht das Recht „Bildschirmaufnahme“; nach dem Erlauben muss Piko evtl. einmal neu starten.")
                    .foregroundStyle(.secondary)
            }
            Section {
                Toggle("Intelligent aufräumen", isOn: $smart)
                if smart {
                    Picker("Aufräumen mit", selection: $engine) {
                        ForEach(CleanupEngine.allCases) { Text($0.label).tag($0) }
                    }
                    if let note = engineNote {
                        Text(note)
                            .font(.callout)
                            .foregroundStyle(Theme.waiting)
                    }
                    Toggle("Stil an die App anpassen", isOn: $appStyle)
                }
                LabeledContent("Eigene Wörter") {
                    TextField("", text: $vocabulary, prompt: Text("z. B. Namen, Firmen, Fachbegriffe"), axis: .vertical)
                        .lineLimit(1...4)
                        .multilineTextAlignment(.leading)
                }
            } header: {
                Text("Intelligentes Diktieren")
            } footer: {
                Text("Piko macht aus dem Gesagten, was du gemeint hast: ohne „ähm“, mit umgesetzten Versprechern („um drei, nein um vier“ → „um vier“) und richtiger Zeichensetzung. Er beantwortet nichts und formuliert nichts um. Gilt für das Mikrofon im Chat und das Kürzel. ⇧ beim Loslassen fügt den Text unbearbeitet ein, in Terminal und Code-Editoren bleibt er immer wörtlich. „Stil an die App anpassen“: in Mail etwas sorgfältiger, in Messenger-Apps locker. Eigene Wörter (durch Komma oder Zeile getrennt) und die Namen deiner Agenten erkennt Piko besser.")
                    .foregroundStyle(.secondary)
            }
            if !conflicts.isEmpty {
                Section {
                    Text("\(conflicts.sorted().joined(separator: ", ")) benutzt schon eine andere App. Wähl ein anderes Kürzel.")
                        .foregroundStyle(Theme.error)
                }
            }
        }
        .formStyle(.grouped)
        .onChange(of: quick) { apply() }
        .onChange(of: dictation) { apply() }
        .onChange(of: snip) { apply() }
        .onAppear { conflicts = QuickAccess.shared?.conflicts ?? [] }
        // The permission is granted in System Settings: notice it without a restart.
        .onReceive(poll) { _ in
            trusted = TextInserter.isTrusted
            canCapture = CGPreflightScreenCaptureAccess()
        }
    }

    /// Why the chosen engine may not work (then Piko inserts the raw text).
    private var engineNote: String? {
        switch engine {
        case .mac: SmartDictation.macProblem
        case .claudeAPI: KeychainStore.exists(account: Provider.anthropic.rawValue) ? nil
            : String(localized: "Kein Anthropic-API-Schlüssel hinterlegt (Einstellungen → API-Keys).")
        case .claudeAbo: String(localized: "Über das Abo dauert das Aufräumen einige Sekunden.")
        }
    }

    private func apply() {
        QuickAccess.shared?.applyShortcuts()
        conflicts = QuickAccess.shared?.conflicts ?? []
    }
}

/// Optional ElevenLabs key for very natural voices (free plan: about 10 minutes a month).
struct ElevenLabsKeySection: View {
    @State private var stored: String?
    @State private var input = ""
    @State private var errorText: String?
    private var catalog: VoiceCatalog { VoiceCatalog.shared }

    var body: some View {
        Section {
            HStack(spacing: 10) {
                Image(systemName: "waveform")
                    .frame(width: 18, height: 18)
                Text("ElevenLabs (Stimmen)").font(.headline)
                Spacer()
                if let stored {
                    Label("Hinterlegt · …\(stored.suffix(4))", systemImage: "checkmark.circle.fill")
                        .foregroundStyle(Theme.ready)
                        .font(.callout)
                } else {
                    Text("Optional")
                        .foregroundStyle(.secondary)
                        .font(.callout)
                }
            }
            SecureField(stored == nil ? "API-Key einfügen (sk_…)" : "Neuen Key einfügen, um ihn zu ersetzen", text: $input)
            HStack {
                Link("Key bei ElevenLabs erstellen", destination: URL(string: "https://elevenlabs.io/app/settings/api-keys")!)
                    .font(.callout)
                Spacer()
                if stored != nil {
                    Button("Entfernen", role: .destructive) {
                        KeychainStore.delete(account: VoiceCatalog.elevenAccount)
                        stored = nil
                        Task { await catalog.loadElevenVoices() }
                    }
                }
                Button("Sichern") { save() }
                    .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if let errorText {
                Text(errorText).foregroundStyle(Theme.error).font(.callout)
            } else if stored != nil, let problem = catalog.elevenProblem {
                Text(problem).foregroundStyle(Theme.error).font(.callout)
            } else if stored != nil {
                Text("\(catalog.elevenVoices.count) Stimmen geladen")
                    .foregroundStyle(.secondary)
                    .font(.callout)
            }
        } footer: {
            Text("Sehr natürliche Stimmen. Im Gratis-Plan reichen die Credits für etwa 10 Minuten Vorlesen im Monat. Beim Key reichen die Rechte „Text to Speech“ und „Voices: Read“.")
                .foregroundStyle(.secondary)
        }
        .onAppear { stored = KeychainStore.read(account: VoiceCatalog.elevenAccount) }
    }

    private func save() {
        let key = input.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try KeychainStore.save(key, account: VoiceCatalog.elevenAccount)
            stored = key
            input = ""
            errorText = nil
            Task { await catalog.loadElevenVoices() }
        } catch {
            errorText = error.localizedDescription
        }
    }
}

/// "Vom iPhone": the iCloud inbox the share-sheet Kurzbefehl writes to (see `PhoneInbox`).
struct PhoneInboxSection: View {
    @AppStorage(PhoneInbox.enabledKey) private var enabled = true

    var body: some View {
        Section {
            Toggle("Aufträge vom iPhone annehmen", isOn: $enabled)
            if !PhoneInbox.isAvailable {
                Text("iCloud Drive ist auf diesem Mac aus. Einschalten in Systemeinstellungen → Apple-Account → iCloud → iCloud Drive.")
                    .font(.callout)
                    .foregroundStyle(.orange)
            } else if enabled {
                HStack {
                    Text("iCloud Drive → Piko")
                        .font(.system(.body, design: .monospaced))
                    Spacer()
                    Button("Im Finder zeigen") {
                        try? FileManager.default.createDirectory(at: PhoneInbox.inbox, withIntermediateDirectories: true)
                        PhoneInbox.shared?.tick()
                        NSWorkspace.shared.activateFileViewerSelecting([PhoneInbox.inbox])
                    }
                }
            }
        } header: {
            Text("Vom iPhone")
        } footer: {
            Text("Teile auf dem iPhone ein Video (TikTok, YouTube, Instagram …) an den Kurzbefehl „Piko“: Piko schaut es hier auf dem Mac an und legt die Notizen im Wissen des gewählten Ordners ab. Die Antwort liegt danach in iCloud Drive → Piko → Antworten. Aufträge vom iPhone dürfen nur Videos ansehen und Notizen speichern. Der Mac muss dafür an sein; was kommt, während er schläft, erledigt Piko beim Aufwachen.")
                .foregroundStyle(.secondary)
        }
    }
}
