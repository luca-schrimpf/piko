import SwiftUI

/// Picks a voice from the Mac, OpenAI, ElevenLabs and Piko's own voices, with a "listen" button.
struct VoicePicker: View {
    @Binding var selection: String
    /// Agents can say "Standard" (empty) and follow the voice from Settings.
    var allowsDefault = false
    var sampleName = "Piko"
    /// Reading speed for the sample; 0 = speed from Settings.
    var rate: Double = 0

    private var catalog: VoiceCatalog { VoiceCatalog.shared }
    private var speaker: Speaker { Speaker.shared }
    private var library: LocalVoiceStore { LocalVoiceStore.shared }
    private static let sampleID = UUID()

    var body: some View {
        let ref = VoiceRef(selection)
        Picker("Stimme", selection: $selection) {
            if allowsDefault {
                Text("Standard (\(catalog.name(of: catalog.resolve(""))))").tag("")
            }
            Section(VoiceEngine.system.label) {
                Text("Beste Mac-Stimme (Siri, falls geladen)").tag("system:")
                ForEach(catalog.systemVoices) { voice in
                    Text(voice.name).tag("system:\(voice.id)")
                }
            }
            if catalog.hasOpenAIKey || ref.engine == .openai {
                Section(VoiceEngine.openai.label) {
                    ForEach(catalog.openAIVoices) { voice in
                        Text(voice.name).tag("openai:\(voice.id)")
                    }
                }
            }
            if catalog.hasElevenKey || ref.engine == .elevenlabs {
                Section(VoiceEngine.elevenlabs.label) {
                    ForEach(catalog.elevenVoices) { voice in
                        Text(voice.name).tag("elevenlabs:\(voice.id)")
                    }
                    if ref.engine == .elevenlabs, !catalog.elevenVoices.contains(where: { $0.id == ref.voice }) {
                        Text("ElevenLabs-Stimme").tag(selection)
                    }
                }
            }
            if library.hasVoices || ref.engine == .local {
                Section(VoiceEngine.local.label) {
                    ForEach(library.installedModels) { model in
                        ForEach(model.voices) { voice in
                            Text("\(voice.name) – \(model.name)").tag("local:\(voice.id)")
                        }
                    }
                    if ref.engine == .local, !library.installedModels.contains(where: { model in
                        model.voices.contains { "local:\($0.id)" == selection }
                    }) {
                        Text("Piko-Stimme (nicht geladen)").tag(selection)
                    }
                }
            }
        }
        HStack {
            Button {
                let voice = catalog.resolve(selection)
                speaker.toggle(sample, id: Self.sampleID, voice: voice, rate: rate)
            } label: {
                if speaker.speakingID == Self.sampleID, speaker.preparing {
                    AILoader(label: "Lädt", size: 4)
                } else if speaker.speakingID == Self.sampleID {
                    Label("Stopp", systemImage: "stop.circle")
                } else {
                    Label("Probe hören", systemImage: "play.circle")
                }
            }
            Spacer()
            if let problem = speaker.problem {
                Text(problem)
                    .font(.callout)
                    .foregroundStyle(Theme.error)
                    .lineLimit(2)
            }
        }
        .task {
            catalog.refreshKeys()
            if catalog.hasElevenKey, catalog.elevenVoices.isEmpty { await catalog.loadElevenVoices() }
            library.refresh()
        }
    }

    private var sample: String {
        String(localized: "Hallo, ich bin \(sampleName). So klinge ich, wenn ich dir deine Antworten vorlese.")
    }
}
