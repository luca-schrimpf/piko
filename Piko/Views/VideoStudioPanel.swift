import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// The video studio above the composer of an agent connected to Higgsfield. The text field below stays: what the
/// user writes there goes along as the description or extra wishes.
struct VideoStudioPanel: View {
    let agent: Agent
    let note: String
    let disabled: Bool
    /// A video from the chat handed over ("Als Referenz" / "Verlängern" on a video); taken over and cleared.
    @Binding var prefill: StudioPrefill?
    /// The files the text can mention, kept up to date for the composer ("@Video", "@Person 1", "@Bild 1").
    @Binding var references: [StudioReference]
    /// Videos made earlier in this chat, newest first, to pick as the reference or the video to extend.
    var chatVideos: [URL] = []
    var onGenerate: (VideoStudio.Order, VideoStudio.Model) -> Void

    @State private var mode: VideoStudio.Mode = .reference
    @State private var modelIDs: [VideoStudio.Mode: String] = [:]
    @State private var video: URL?
    @State private var videoSeconds: Double?
    @State private var people: [StudioPicture] = []
    @State private var seconds = 5
    /// "Mit Referenzvideo": length of the result, nil = as long as the reference video.
    @State private var referenceSeconds: Int?
    /// Piko is trimming the reference video before handing it over.
    @State private var trimming = false
    @State private var format = "9:16"
    @State private var expanded = true
    @State private var choosingModel = false
    @State private var problem: String?
    @State private var videoTargeted = false
    @State private var pictureTargeted = false
    @State private var choosingChatVideo = false

    struct StudioPicture: Identifiable, Equatable {
        let id = UUID()
        var url: URL
        var label = ""
    }

    static let maxPictures = 10

    private var models: [VideoStudio.Model] { VideoStudio.models(for: mode) }

    private var model: VideoStudio.Model {
        models.first { $0.id == modelIDs[mode] } ?? models[0]
    }

    private var hasNote: Bool { !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var credits: Double? {
        switch mode {
        case .create, .extend: model.credits(seconds: Double(seconds))
        case .reference: (referenceSeconds.map(Double.init) ?? videoSeconds).flatMap { model.credits(seconds: $0) }
        }
    }

    /// Lengths offered for the result. Models that keep the video's length can only go shorter (Piko trims).
    private var lengthChoices: [Int] {
        guard mode == .reference, model.usesPeople else { return model.durations }
        guard let videoSeconds else { return [] }
        return model.durations.filter { Double($0) < videoSeconds - 0.5 }
    }

    /// What is still missing before "Generieren" works, nil when ready.
    private var missing: String? {
        switch mode {
        case .create:
            return hasNote ? nil : String(localized: "Beschreib unten im Eingabefeld, was im Video passieren soll.")
        case .reference:
            if video == nil { return String(localized: "Leg ein Referenzvideo ab.") }
            if model.usesPeople, people.isEmpty { return String(localized: "Leg mindestens ein Foto einer Person ab.") }
            if !model.usesPeople, !hasNote { return String(localized: "Schreib unten, was am Video anders werden soll.") }
            return nil
        case .extend:
            return video == nil ? String(localized: "Leg das Video ab, das länger werden soll – oder klick unter einem fertigen Video auf „Verlängern“.") : nil
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            if expanded {
                slots
                controls
                footnote
            }
        }
        .padding(12)
        .raised(in: .rect(cornerRadius: 14))
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
        .animation(Theme.easeEnter, value: expanded)
        .animation(Theme.easeEnter, value: mode)
        .animation(Theme.easeEnter, value: people)
        .animation(Theme.easeEnter, value: video)
        .onAppear(perform: takePrefill)
        .onChange(of: currentReferences, initial: true) { references = currentReferences }
        .onChange(of: prefill) { takePrefill() }
    }

    private var currentReferences: [StudioReference] {
        var list: [StudioReference] = []
        if mode != .create, let video { list.append(StudioReference(name: "Video", url: video, isVideo: true)) }
        for (index, picture) in people.enumerated() {
            list.append(StudioReference(name: pictureName(index + 1), url: picture.url, isVideo: false))
        }
        return list
    }

    /// The name a picture goes by in the slot title, in "@…" mentions and in the order.
    private func pictureName(_ number: Int) -> String {
        model.usesPeople ? "Person \(number)" : "Bild \(number)"
    }

    /// "@Person 1" on a thumbnail: how to mention it in the text below.
    private func mentionTag(_ name: String) -> some View {
        Text("@" + name)
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .background(Capsule().fill(.black.opacity(0.6)))
            .padding(5)
            .help("Im Text mit „@\(name)“ erwähnen")
    }

    private func takePrefill() {
        guard let handed = prefill else { return }
        prefill = nil
        expanded = true
        mode = handed.mode
        useVideo(handed.url)
    }

    /// A video that already lives in the agent's folder (made in this chat): used as it is, not copied.
    private func useVideo(_ url: URL) {
        problem = nil
        video = url
        videoSeconds = nil
        Task { videoSeconds = await VideoStudio.duration(of: url) }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "film")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(Theme.accent)
            Text("Video-Studio")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.textStrong)
            Spacer()
            if expanded {
                SegmentedPicker(selection: $mode, options: VideoStudio.Mode.allCases.map { ($0, $0.label) })
                    .fixedSize()
            }
            Button {
                expanded.toggle()
            } label: {
                Image(systemName: expanded ? "chevron.down" : "chevron.up")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 24, height: 24)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(expanded ? "Studio einklappen" : "Studio aufklappen")
            .accessibilityLabel(expanded ? "Studio einklappen" : "Studio aufklappen")
        }
    }

    // MARK: Slots

    private var slots: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 12) {
                if mode != .create {
                    videoSlot
                }
                if mode != .create {
                    Rectangle().fill(Theme.hairline).frame(width: 1, height: 96)
                }
                ForEach($people) { $person in
                    pictureSlot($person)
                        .transition(.scale(scale: 0.9).combined(with: .opacity))
                }
                if people.count < Self.maxPictures {
                    addPictureSlot
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.never)
    }

    private var videoSlot: some View {
        VStack(alignment: .leading, spacing: 6) {
            slotTitle(mode == .extend ? String(localized: "Video zum Verlängern") : String(localized: "Referenzvideo"))
            Group {
                if let clip = video {
                    ZStack(alignment: .topTrailing) {
                        GalleryImage(url: clip, maxPixel: 360)
                            .frame(width: 150, height: 96)
                            .background(Color.black)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(alignment: .bottomLeading) {
                                if let videoSeconds {
                                    Text(Duration.seconds(videoSeconds).formatted(.time(pattern: .minuteSecond)))
                                        .font(.system(size: 11, weight: .medium).monospacedDigit())
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Capsule().fill(.black.opacity(0.6)))
                                        .padding(6)
                                }
                            }
                            .overlay(alignment: .bottomTrailing) { mentionTag("Video") }
                        removeButton(label: "Video entfernen") {
                            video = nil
                            videoSeconds = nil
                        }
                    }
                } else {
                    placeholder(icon: "film", text: String(localized: "Video ablegen\noder klicken"), size: CGSize(width: 150, height: 96),
                                targeted: videoTargeted) { pick(video: true) }
                }
            }
            .onDrop(of: [.fileURL], isTargeted: $videoTargeted) { providers in
                take(providers, video: true)
                return true
            }
            if !chatVideos.isEmpty {
                Button { choosingChatVideo = true } label: {
                    Label("Aus diesem Chat (\(chatVideos.count))", systemImage: "rectangle.stack.badge.play")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.secondary)
                        .frame(width: 150, height: 22)
                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.card))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Ein Video wählen, das in diesem Chat entstanden ist")
                .popover(isPresented: $choosingChatVideo, arrowEdge: .bottom) {
                    ChatVideoPicker(videos: chatVideos, selected: video) { picked in
                        choosingChatVideo = false
                        useVideo(picked)
                    }
                }
            }
        }
    }

    private func pictureSlot(_ person: Binding<StudioPicture>) -> some View {
        let index = (people.firstIndex { $0.id == person.wrappedValue.id } ?? 0) + 1
        return VStack(alignment: .leading, spacing: 6) {
            slotTitle(pictureName(index))
            ZStack(alignment: .topTrailing) {
                GalleryImage(url: person.wrappedValue.url, maxPixel: 240)
                    .scaledToFill()
                    .frame(width: 96, height: 96)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.hairline))
                    .overlay(alignment: .bottomLeading) { mentionTag(pictureName(index)) }
                removeButton(label: "Bild entfernen") { people.removeAll { $0.id == person.wrappedValue.id } }
            }
            TextField(model.usesPeople ? "z. B. Mann links" : "Wofür?", text: person.label)
                .textFieldStyle(.plain)
                .font(.system(size: 12))
                .padding(.horizontal, 6)
                .padding(.vertical, 4)
                .frame(width: 96)
                .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.card))
                .help("Wer im Video soll diese Person werden? Optional.")
        }
    }

    private var addPictureSlot: some View {
        VStack(alignment: .leading, spacing: 6) {
            slotTitle(model.usesPeople ? (people.isEmpty ? String(localized: "Person 1") : String(localized: "Weitere Person"))
                                       : String(localized: "Referenzbild (optional)"))
            placeholder(icon: model.usesPeople ? "person.badge.plus" : "photo.badge.plus",
                        text: String(localized: "Foto ablegen\noder klicken"), size: CGSize(width: 96, height: 96),
                        targeted: pictureTargeted) { pick(video: false) }
                .onDrop(of: [.fileURL, .image], isTargeted: $pictureTargeted) { providers in
                    take(providers, video: false)
                    return true
                }
        }
    }

    private func slotTitle(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Theme.muted)
            .lineLimit(1)
    }

    private func placeholder(icon: String, text: String, size: CGSize, targeted: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: icon)
                    .font(.system(size: 18))
                Text(text)
                    .font(.system(size: 11))
                    .multilineTextAlignment(.center)
            }
            .foregroundStyle(targeted ? Theme.textStrong : Theme.muted)
            .frame(width: size.width, height: size.height)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(targeted ? Theme.raisedHover : Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(targeted ? Theme.accent : Theme.text.opacity(0.18), style: StrokeStyle(lineWidth: 1, dash: [4, 4])))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
    }

    private func removeButton(label: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: "xmark")
                .font(.system(size: 8, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 18, height: 18)
                .background(Circle().fill(Color.black.opacity(0.7)))
                .overlay(Circle().strokeBorder(Color.white.opacity(0.25)))
        }
        .buttonStyle(.plain)
        .offset(x: 5, y: -5)
        .accessibilityLabel(label)
    }

    // MARK: Model, length, format, generate

    private var controls: some View {
        HStack(spacing: 10) {
            modelButton
            durationMenu
            if mode == .create {
                SegmentedPicker(selection: $format, options: VideoStudio.formats.map { ($0, $0) })
                    .fixedSize()
            }
            Spacer(minLength: 8)
            priceLabel
            Button(action: generate) {
                Label(trimming ? "Kürzt Video …" : "Generieren", systemImage: trimming ? "scissors" : "sparkles")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(missing == nil ? Theme.ink : Theme.muted)
                    .padding(.horizontal, 14)
                    .frame(height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(missing == nil ? Theme.accent : Theme.raisedHover))
            }
            .buttonStyle(PressableStyle())
            .disabled(missing != nil || trimming)
            .help(missing ?? String(localized: "Video mit \(model.name) erstellen"))
        }
        .onChange(of: mode) { fitSeconds() }
        .onChange(of: videoSeconds) { fitSeconds() }
        .onChange(of: modelIDs) { fitSeconds() }
    }

    /// Length of a new video, or seconds added when extending; each model offers what it can do.
    private var durationMenu: some View {
        Menu {
            if mode == .reference {
                Button {
                    referenceSeconds = nil
                } label: {
                    Text(videoSeconds.map { "Wie das Video (\(Self.clock($0)))" } ?? String(localized: "Wie das Video"))
                }
                if !lengthChoices.isEmpty { Divider() }
            }
            ForEach(lengthChoices, id: \.self) { value in
                Button {
                    if mode == .reference { referenceSeconds = value } else { seconds = value }
                } label: {
                    let price = model.credits(seconds: Double(value)).map { " · ≈ \($0.formatted()) Credits" } ?? ""
                    Text((mode == .extend ? "+ \(value) s" : "\(value) s") + price)
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: mode == .extend ? "plus.circle" : "clock")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                Text(lengthLabel)
                    .font(.system(size: 13, weight: .medium).monospacedDigit())
                    .foregroundStyle(Theme.textStrong)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(mode == .extend ? "Um wie viele Sekunden verlängern"
              : mode == .reference && model.usesPeople ? "Länge des Ergebnisses – kürzer als das Video heißt: Piko nimmt nur den Anfang"
              : "Länge des Videos")
    }

    private var lengthLabel: String {
        switch mode {
        case .extend: "+ \(seconds) s"
        case .create: "\(seconds) s"
        case .reference: referenceSeconds.map { "\($0) s" } ?? String(localized: "Wie Video")
        }
    }

    private static func clock(_ seconds: Double) -> String {
        Duration.seconds(seconds.rounded()).formatted(.time(pattern: .minuteSecond))
    }

    private var modelButton: some View {
        Button { choosingModel = true } label: {
            HStack(spacing: 8) {
                ModelIcon(model: model, size: 22)
                Text(model.name)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.textStrong)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .padding(.leading, 5)
            .padding(.trailing, 10)
            .frame(height: 32)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Videomodell wählen")
        .popover(isPresented: $choosingModel, arrowEdge: .bottom) {
            ModelList(models: models, selected: model.id, seconds: mode == .reference ? videoSeconds : Double(seconds)) { picked in
                modelIDs[mode] = picked.id
                choosingModel = false
            }
        }
    }

    private var priceLabel: some View {
        VStack(alignment: .trailing, spacing: 2) {
            if let credits {
                Text("≈ \(credits.formatted()) Credits")
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(Theme.textStrong)
            } else {
                Text("Preis nach Länge")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.secondary)
            }
            if model.freeRuns {
                Text("Gratis-Läufe möglich")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Theme.ready)
            } else {
                Text(model.resolution)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
            }
        }
    }

    private var footnote: some View {
        Text(problem ?? missing ?? (mode == .create
            ? String(localized: "Das Eingabefeld unten ist deine Beschreibung. Preise sind Schätzungen – der Agent prüft sie vor dem Start.")
            : mode == .extend
            ? String(localized: "Schreib unten, wie es weitergehen soll (optional). Bilder daneben sind Referenzen für die Fortsetzung. Preise sind Schätzungen – der Agent prüft sie vor dem Start.")
            : String(localized: "Im Eingabefeld unten kannst du noch Wünsche dazuschreiben. Preise sind Schätzungen – der Agent prüft sie vor dem Start.")))
            .font(.system(size: 11))
            .foregroundStyle(problem != nil ? Theme.error : Theme.muted)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func fitSeconds() {
        if !model.durations.contains(seconds) { seconds = model.durations.first ?? 5 }
        if let chosen = referenceSeconds, !lengthChoices.contains(chosen) { referenceSeconds = nil }
    }

    private func generate() {
        guard missing == nil, !trimming else { return }
        Task {
            var source = mode != .create ? video : nil
            // Person models keep the video's length: hand over only its beginning when a shorter length is chosen.
            if mode == .reference, model.usesPeople, let length = referenceSeconds, let clip = source {
                trimming = true
                defer { trimming = false }
                do {
                    source = try await VideoStudio.trim(clip, to: length)
                } catch {
                    problem = String(localized: "Das Video ließ sich nicht kürzen: \(error.localizedDescription)")
                    return
                }
            }
            let workspace = agent.workspace
            let order = VideoStudio.Order(
                mode: mode.rawValue, modelID: model.id, modelName: model.name,
                video: source.map(workspace.relative),
                people: people.map { .init(path: workspace.relative($0.url), label: $0.label.trimmingCharacters(in: .whitespaces)) },
                seconds: mode == .reference ? referenceSeconds : seconds, format: mode == .create ? format : nil,
                credits: credits, note: note.trimmingCharacters(in: .whitespacesAndNewlines))
            onGenerate(order, model)
            // A fresh start for the next video; the model and settings stay.
            video = nil
            videoSeconds = nil
            referenceSeconds = nil
            people = []
        }
    }

    // MARK: Files

    private func pick(video isVideo: Bool) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = isVideo ? [.movie] : [.image]
        panel.allowsMultipleSelection = !isVideo
        panel.prompt = String(localized: "Wählen")
        panel.message = isVideo ? String(localized: "Referenzvideo (4–30 Sekunden)") : String(localized: "Fotos der Personen")
        guard panel.runModal() == .OK else { return }
        add(panel.urls, video: isVideo)
    }

    private func take(_ providers: [NSItemProvider], video isVideo: Bool) {
        for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                guard let url, url.isFileURL else { return }
                Task { @MainActor in add([url], video: isVideo) }
            }
        }
    }

    /// Copies the files into the agent's folder; a video dropped on a picture slot still lands in the video slot.
    private func add(_ urls: [URL], video isVideo: Bool) {
        problem = nil
        for url in urls {
            let type = UTType(filenameExtension: url.pathExtension)
            let movie = type?.conforms(to: .movie) == true
            let picture = type?.conforms(to: .image) == true
            do {
                if movie {
                    guard GalleryTools.isVideo(url) else {
                        problem = String(localized: "Bitte ein MP4- oder MOV-Video.")
                        continue
                    }
                    let stored = try VideoStudio.store(url, for: agent)
                    if mode == .create { mode = .reference }
                    video = stored
                    videoSeconds = nil
                    Task { videoSeconds = await VideoStudio.duration(of: stored) }
                } else if picture, !isVideo || video != nil {
                    guard people.count < Self.maxPictures else { break }
                    people.append(StudioPicture(url: try VideoStudio.store(url, for: agent)))
                } else {
                    problem = String(localized: "„\(url.lastPathComponent)“ passt hier nicht – erwartet wird \(isVideo ? "ein Video" : "ein Foto").")
                }
            } catch {
                problem = String(localized: "Datei konnte nicht übernommen werden: \(error.localizedDescription)")
            }
        }
    }
}

/// The model's symbol on a small tile; models with free runs get a green tint.
struct ModelIcon: View {
    let model: VideoStudio.Model
    var size: CGFloat = 28

    var body: some View {
        Image(systemName: model.icon)
            .font(.system(size: size * 0.5, weight: .medium))
            .foregroundStyle(model.freeRuns ? Theme.ready : Theme.accent)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill((model.freeRuns ? Theme.ready : Theme.accent).opacity(0.14)))
    }
}

/// The models of one mode with what they are good for, price and free runs.
private struct ModelList: View {
    let models: [VideoStudio.Model]
    let selected: String
    let seconds: Double?
    var onPick: (VideoStudio.Model) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Videomodell")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 10)
                .padding(.bottom, 4)
            ForEach(models) { model in
                Button { onPick(model) } label: {
                    HStack(spacing: 10) {
                        ModelIcon(model: model, size: 30)
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(model.name)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(Theme.textStrong)
                                if model.freeRuns {
                                    Text("Gratis-Läufe")
                                        .font(.system(size: 10, weight: .semibold))
                                        .foregroundStyle(Theme.ready)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1)
                                        .background(Capsule().fill(Theme.ready.opacity(0.14)))
                                }
                            }
                            Text(model.blurb)
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.secondary)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 12)
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(price(model))
                                .font(.system(size: 12, weight: .medium).monospacedDigit())
                                .foregroundStyle(Theme.textStrong)
                            Text(model.resolution)
                                .font(.system(size: 11))
                                .foregroundStyle(Theme.muted)
                        }
                        Image(systemName: "checkmark")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(Theme.accent)
                            .opacity(model.id == selected ? 1 : 0)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(model.id == selected ? Theme.raised : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            Text("Preise: Schätzung von Higgsfield (720p), Stand Dezember 2026")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 10)
                .padding(.top, 6)
        }
        .padding(8)
        .frame(width: 430)
        .background(Theme.panel)
    }

    private func price(_ model: VideoStudio.Model) -> String {
        guard let perSecond = model.creditsPerSecond else { return String(localized: "nach Länge") }
        if let seconds, let credits = model.credits(seconds: seconds) {
            return String(localized: "≈ \(credits.formatted()) Credits")
        }
        return String(localized: "\(perSecond.formatted()) Cr / s")
    }
}

/// Stays above the chat while a studio video is being made: step, bar and time, until the agent is done.
struct VideoProgressBar: View {
    let job: VideoJob
    var onStop: () -> Void

    private static let steps: [VideoJob.Stage] = [.preparing, .uploading, .generating, .downloading]

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { timeline in
            let now = timeline.date
            let progress = job.progress(at: now)
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    AILoader(variant: .grid, size: 4)
                        .foregroundStyle(Theme.accent)
                        .frame(width: 18, height: 18)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(job.stage.label)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.textStrong)
                        Text(subtitle(now))
                            .font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    Text("\(Int((progress * 100).rounded())) %")
                        .font(.system(size: 13, weight: .semibold).monospacedDigit())
                        .foregroundStyle(Theme.textStrong)
                        .contentTransition(.numericText())
                    Button("Abbrechen", action: onStop)
                        .controlSize(.small)
                        .help("Stoppt den Agenten. Eine bereits gestartete Generierung läuft bei Higgsfield weiter.")
                }
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Theme.card)
                        Capsule().fill(Theme.accent)
                            .frame(width: max(8, geo.size.width * progress))
                            .animation(.easeOut(duration: 0.8), value: progress)
                    }
                }
                .frame(height: 6)
                HStack(spacing: 0) {
                    ForEach(Self.steps, id: \.rawValue) { step in
                        HStack(spacing: 5) {
                            Image(systemName: job.stage > step ? "checkmark.circle.fill" : job.stage == step ? "circle.dotted" : "circle")
                                .font(.system(size: 11))
                                .foregroundStyle(job.stage > step ? Theme.ready : job.stage == step ? Theme.accent : Theme.muted)
                            Text(shortLabel(step))
                                .font(.system(size: 11))
                                .foregroundStyle(job.stage >= step ? Theme.secondary : Theme.muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
            .padding(12)
            .raised(in: .rect(cornerRadius: 14))
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(job.stage.label), \(Int((progress * 100).rounded())) Prozent")
        }
    }

    private func subtitle(_ now: Date) -> String {
        let total = Duration.seconds(now.timeIntervalSince(job.started)).formatted(.time(pattern: .minuteSecond))
        var text = "\(job.modelName) · \(total)"
        if job.stage == .generating {
            let typical = max(1, Int((job.typicalSeconds / 60).rounded()))
            text += String(localized: " · meist etwa \(typical) Min.")
        }
        return text
    }

    private func shortLabel(_ step: VideoJob.Stage) -> String {
        switch step {
        case .preparing: String(localized: "Vorbereiten")
        case .uploading: String(localized: "Hochladen")
        case .generating: String(localized: "Generieren")
        case .downloading: String(localized: "Herunterladen")
        case .done: String(localized: "Fertig")
        }
    }
}

/// A studio order in the chat: what went in (video, people, model, settings) instead of the long instruction text.
struct StudioOrderCard: View {
    let order: VideoStudio.Order
    let workspace: Workspace

    private var model: VideoStudio.Model? {
        VideoStudio.allModels.first { $0.id == order.modelID }
    }

    private func url(_ path: String) -> URL? { try? workspace.resolve(path) }

    var body: some View {
        HStack {
            Spacer(minLength: 80)
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    if let model { ModelIcon(model: model, size: 22) }
                    Text(order.modelName)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.textStrong)
                    Text(VideoStudio.Mode(rawValue: order.mode)?.label ?? "")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                let pictures = order.people.compactMap { url($0.path) }
                if order.video != nil || !pictures.isEmpty {
                    HStack(spacing: 8) {
                        if let video = order.video.flatMap(url) {
                            GalleryImage(url: video, maxPixel: 240)
                                .frame(width: 96, height: 64)
                                .background(Color.black)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                .overlay(Image(systemName: "play.fill").font(.system(size: 12)).foregroundStyle(.white.opacity(0.85)))
                            if !pictures.isEmpty {
                                Image(systemName: "arrow.left.arrow.right")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(Theme.muted)
                            }
                        }
                        ForEach(Array(order.people.enumerated()), id: \.offset) { _, person in
                            if let picture = url(person.path) {
                                GalleryImage(url: picture, maxPixel: 160)
                                    .frame(width: 64, height: 64)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .help(person.label)
                            }
                        }
                    }
                }
                let extending = order.mode == VideoStudio.Mode.extend.rawValue
                let facts = [order.seconds.map { extending ? "+ \($0) s" : "\($0) s" }, order.format, order.credits.map { "≈ \($0.formatted()) Credits" }].compactMap { $0 }
                if !facts.isEmpty {
                    Text(facts.joined(separator: " · "))
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.secondary)
                }
                let labels = order.people.enumerated().filter { !$0.element.label.isEmpty }
                    .map { "Person \($0.offset + 1): \($0.element.label)" }
                if !order.note.isEmpty || !labels.isEmpty {
                    Text(([order.note] + labels).filter { !$0.isEmpty }.joined(separator: "\n"))
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.text)
                        .textSelection(.enabled)
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.raised))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline))
        }
    }
}

/// A video handed from the chat to the studio, with the mode to open it in.
struct StudioPrefill: Equatable {
    var url: URL
    var mode: VideoStudio.Mode
}

/// The videos of this chat as thumbnails to pick one from.
private struct ChatVideoPicker: View {
    let videos: [URL]
    let selected: URL?
    var onPick: (URL) -> Void

    private let columns = [GridItem(.adaptive(minimum: 112), spacing: 10)]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Videos aus diesem Chat")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.muted)
            ScrollView {
                LazyVGrid(columns: columns, alignment: .leading, spacing: 10) {
                    ForEach(videos, id: \.self) { url in
                        Button { onPick(url) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                GalleryImage(url: url, maxPixel: 280)
                                    .frame(width: 112, height: 112)
                                    .background(Color.black)
                                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .strokeBorder(url == selected ? Theme.accent : Theme.hairline, lineWidth: url == selected ? 2 : 1))
                                    .overlay(Image(systemName: "play.fill").font(.system(size: 12)).foregroundStyle(.white.opacity(0.85)))
                                Text(url.deletingPathExtension().lastPathComponent)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Theme.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                    .frame(width: 112, alignment: .leading)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(PressableStyle())
                    }
                }
            }
            .frame(maxHeight: 300)
        }
        .padding(12)
        .frame(width: 400)
        .background(Theme.panel)
    }
}
