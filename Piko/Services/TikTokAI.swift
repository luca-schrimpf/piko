import Foundation

/// Which AI does what in a TikTok project: a text model (Claude or OpenAI) for story and scripts, and a coding agent
/// (Claude Code) that builds the videos in code with the style's skill. Recommends a fitting pair from what is set up on this Mac and from the project's settings,
/// and fixes the models of the helpers Regie creates, so they start with the user's choice.
enum TikTokAI {
    /// The companies for story and scripts. Gemini may follow.
    enum Company: String, CaseIterable, Identifiable {
        case claude, openai

        var id: String { rawValue }
        var name: String { self == .claude ? "Claude" : "OpenAI" }
        var maker: String { self == .claude ? "Anthropic" : "OpenAI" }
        /// For the logo.
        var provider: Provider { self == .claude ? .anthropic : .openai }

        static func of(_ modelID: String) -> Company {
            ModelCatalog.provider(for: modelID) == .openai ? .openai : .claude
        }
    }

    /// How Claude is reached: the subscription (Claude Code login) or an API key.
    enum Access: String, CaseIterable, Identifiable {
        case subscription, apiKey
        var id: String { rawValue }
        var label: String { self == .subscription ? String(localized: "Claude-Abo") : String(localized: "API-Schlüssel") }
    }

    struct Recommendation: Equatable {
        let modelID: String
        let reason: String
    }

    // MARK: What is set up

    static var subscriptionReady: Bool { ClaudeCodeClient.isInstalled }
    static func hasKey(_ provider: Provider) -> Bool { KeychainStore.exists(account: provider.rawValue) }

    /// Codex CLI installed and signed in: the video agent may use OpenAI models.
    static var codexReady: Bool { CodexClient.isConnected }

    /// Whether the model can run right now, and if not, what's missing.
    /// For a coding agent: Codex on an OpenAI model; else Claude Code and, on an API model, the key.
    static func videoReadiness(_ modelID: String) -> String? {
        if ModelCatalog.provider(for: modelID) == .openai {
            guard CodexClient.isInstalled else { return String(localized: "Codex ist auf diesem Mac nicht installiert") }
            return CodexClient.loginStatus.loggedIn ? nil : String(localized: "Codex ist nicht angemeldet")
        }
        guard ClaudeCodeClient.isInstalled else { return String(localized: "Claude Code ist auf diesem Mac nicht installiert") }
        return ModelCatalog.provider(for: modelID) == .anthropic && !hasKey(.anthropic) ? String(localized: "Kein Claude-API-Schlüssel hinterlegt") : nil
    }

    static func readiness(_ modelID: String) -> String? {
        switch ModelCatalog.provider(for: modelID) {
        case .claudeCode: subscriptionReady ? nil : String(localized: "Claude-Abo ist nicht verbunden (Claude Code fehlt)")
        case .anthropic: hasKey(.anthropic) ? nil : String(localized: "Kein Claude-API-Schlüssel hinterlegt")
        case .openai: hasKey(.openai) ? nil : String(localized: "Kein OpenAI-API-Schlüssel hinterlegt")
        }
    }

    // MARK: Story models

    /// The newest version of each line, strongest first (Fable and Astra only on purpose: they are expensive).
    static func storyModels(_ company: Company, access: Access) -> [AIModel] {
        let source: [AIModel] = switch company {
        case .claude: access == .subscription ? ModelCatalog.claudeSubscription : ModelCatalog.claudeAPI
        case .openai: ModelCatalog.openAI.filter { $0.family != "GPT" }
        }
        var seen = Set<String>()
        return source.filter { seen.insert($0.family).inserted }
    }

    /// Opus (or Sol) writes the strongest hooks and stories; when the user writes the scripts, Sonnet (or Terra)
    /// is enough to check and tighten them.
    static func recommendedStory(for project: TikTokProject) -> Recommendation {
        let writes = project.scriptMode == .assistant
        let claude = writes ? "claude-opus-5-5" : "claude-sonnet-5-5"
        let what = writes
            ? String(localized: "schreibt starke Hooks, Geschichten mit Spannung und natürliche Sprechertexte")
            : String(localized: "reicht, um deine Skripte zu prüfen, zu kürzen und Ideen zu liefern")
        if subscriptionReady {
            return Recommendation(modelID: ModelCatalog.subscriptionPrefix + claude,
                                  reason: String(localized: "Dein Claude-Abo ist verbunden: keine Kosten pro Skript. \(ModelCatalog.displayName(for: claude)) \(what)."))
        }
        if hasKey(.anthropic) {
            return Recommendation(modelID: claude, reason: String(localized: "Dein Claude-API-Schlüssel ist hinterlegt. \(ModelCatalog.displayName(for: claude)) \(what)."))
        }
        if hasKey(.openai) {
            let openAI = writes ? "gpt-6.2-sol" : "gpt-6.1-terra"
            return Recommendation(modelID: openAI, reason: String(localized: "Dein OpenAI-Schlüssel ist hinterlegt. \(ModelCatalog.displayName(for: openAI)) ist ausgewogen zwischen Können und Preis."))
        }
        return Recommendation(modelID: ModelCatalog.subscriptionPrefix + claude,
                              reason: String(localized: "Noch ist nichts verbunden. Am einfachsten ist dein Claude-Abo – ohne Kosten pro Skript."))
    }

    static func storyText(_ modelID: String) -> String {
        guard let model = ModelCatalog.model(for: modelID) else { return "–" }
        return "\(ModelCatalog.displayName(for: model.id)) (\(Company.of(modelID).name))"
    }

    // MARK: Video (coding agent)

    /// The coding agent that builds the videos.
    enum VideoAgent: String, CaseIterable, Identifiable {
        case claudeCode, codex
        var id: String { rawValue }
        static func of(_ modelID: String) -> VideoAgent {
            ModelCatalog.provider(for: modelID) == .openai ? .codex : .claudeCode
        }
    }

    /// The videos are code: a coding agent builds them as an animation with the style's skill (the two GitHub
    /// collections are made for Claude Code) and renders an MP4. Claude models run through Claude Code, billed to the
    /// Claude subscription or to the Claude API key; OpenAI models through Codex with its own login.
    static func videoModels(access: Access) -> [AIModel] { storyModels(.claude, access: access) }
    static var codexModels: [AIModel] { storyModels(.openai, access: .apiKey) }
    static func videoModel(_ id: String) -> AIModel? {
        (videoModels(access: .subscription) + videoModels(access: .apiKey) + codexModels).first { $0.id == id }
    }

    /// Styles with depth, camera moves or many moving parts: more code to get right.
    private static let demanding: Set<String> = [
        "animation-zach-3d-films", "animation-low-poly", "animation-ps2", "animation-map-route", "animation-breakdown",
        "animation-minecraft", "animation-roblox", "animation-sims", "animation-kurzgesagt", "animation-vox",
        "animation-anthropic", "stickman-a9", "shorts-painted", "shorts-bright", "shorts-inventor", "shorts-minecraft",
    ]

    static func recommendedVideo(for project: TikTokProject) -> Recommendation {
        // No Claude Code here, but Codex is connected: it does the work.
        if !ClaudeCodeClient.isInstalled, codexReady {
            let strong = project.styleKind == .custom || demanding.contains(project.stylePreset) || project.typicalSeconds >= 60
            let id = strong ? "gpt-6.2-sol" : "gpt-6.1-terra"
            return Recommendation(modelID: id, reason: String(localized: "Codex ist verbunden. \(ModelCatalog.displayName(for: id)) baut den Animationscode über dein Codex-Konto."))
        }
        // The subscription when it's there, else the API key; Claude Code does the work either way.
        let prefix = subscriptionReady || !hasKey(.anthropic) ? ModelCatalog.subscriptionPrefix : ""
        let opus = prefix + "claude-opus-5-5"
        let sonnet = prefix + "claude-sonnet-5-5"
        let missing = !ClaudeCodeClient.isInstalled ? " " + String(localized: "Dafür braucht Piko Claude Code auf diesem Mac.")
            : prefix.isEmpty ? " " + String(localized: "Läuft über deinen Claude-API-Schlüssel.") : ""
        if project.styleKind == .custom {
            return Recommendation(modelID: opus, reason: String(localized: "Ein eigener Stil wird aus deinen Referenzbildern neu gebaut – Opus trifft den Look am genauesten.") + missing)
        }
        if demanding.contains(project.stylePreset) {
            return Recommendation(modelID: opus, reason: String(localized: "Dein Stil hat Tiefe, Kamerafahrten und viele bewegte Teile – Opus schreibt den Animationscode am saubersten.") + missing)
        }
        if project.typicalSeconds >= 60 {
            return Recommendation(modelID: opus, reason: String(localized: "Lange Videos heißen viele Szenen im Code – Opus behält den Überblick.") + missing)
        }
        return Recommendation(modelID: sonnet, reason: String(localized: "Dein Stil ist schlicht und die Videos kurz – Sonnet baut das schnell und schont dein Abo-Limit.") + missing)
    }

    static func videoText(_ id: String) -> String {
        guard let model = videoModel(id) else { return "–" }
        if model.provider == .openai { return "\(model.name) (OpenAI Codex)" }
        return model.provider == .claudeCode ? "\(model.name) · Abo (Claude Code)" : "\(model.name) · API-Schlüssel (Claude Code)"
    }

    // MARK: Helpers

    /// What `create_agent` gives a helper of a TikTok project: its model, a project folder for a coding agent and a
    /// note for its briefing.
    static func helper(for project: TikTokProject, folder: AgentFolder, purpose: String) -> (model: String?, projectPath: String, note: String) {
        if purpose == "video" {
            let model = videoModel(project.videoModel)?.id ?? recommendedVideo(for: project).modelID
            let space = folder.shared
            try? space.prepare()
            let style: String
            if let preset = project.styleEntry {
                style = "Stil „\(preset.name)“: nutze den Skill „\(preset.skill)“ aus \(preset.source.url) (Repo bei Bedarf nach Skills/ in diesem Ordner klonen und die Anleitung des Skills befolgen)."
            } else {
                let refs = project.referenceImages.joined(separator: ", ")
                style = "Eigener Stil „\(project.styleText)“: bau den Look nach den Referenzbildern \(refs) in diesem Ordner nach. \(project.customStyleNotes)"
            }
            let note = "Du baust die Videos dieses TikTok-Projekts als Coding-Agent: als Animation im Code, gerendert zu einer MP4-Datei "
                + "(keine KI-Videogenerierung wie Higgsfield). \(style) Format \(project.format.rawValue) (\(project.format.label)), "
                + "Videolänge \(project.lengthText). Sprechertext und Stimme kommen von Regie. Jedes fertige Video kommt nach Parts/Part NN/Video/, deine Arbeitsdateien nach Parts/Part NN/Arbeitsdateien/."
            return (model, space.root.path, note)
        }
        guard ModelCatalog.model(for: project.storyModel) != nil else { return (nil, "", "") }
        return (project.storyModel, "", "")
    }

    /// The part of Regie's briefing that says which helper gets which AI.
    static func helperRules(for project: TikTokProject) -> String {
        """

        ## KI-Modelle
        Story, Ideen und Skripte laufen auf \(storyText(project.storyModel)). Die Videos baut ein Coding-Agent mit \
        \(videoText(project.videoModel)) als Animation im Code, mit dem Skill des Stils – keine KI-Videogenerierung. \
        Wenn du mit create_agent Helfer anlegst: purpose „story“ für Ideen, Recherche und Skripte, purpose „video“ für den \
        Helfer, der die Videos baut. Piko gibt ihnen dann automatisch das gewählte Modell; der Video-Helfer arbeitet als \
        Coding-Agent im Projektordner. Du musst weder model noch project_path angeben.
        """
    }
}
