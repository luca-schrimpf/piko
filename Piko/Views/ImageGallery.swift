import AppKit
import AVFoundation
import AVKit
import SwiftUI

/// Pictures and videos an agent shows with `show_images`: up to three side by side, more as a strip to scroll through.
/// A click opens them large (`ImageLightbox`), where arrows, keys and swipes page through them.
extension EnvironmentValues {
    /// Set in the video studio's chat: "Als Referenz" / "Verlängern" on a video hands it to the studio.
    @Entry var useVideoInStudio: ((URL, VideoStudio.Mode) -> Void)? = nil
    /// Set in a voice agent's chat: "Einsprechen" under an answer puts its text into the composer for the voice studio.
    @Entry var useTextInVoiceStudio: ((String) -> Void)? = nil
}

struct ImageGallery: View {
    let urls: [URL]
    let captions: [String]
    @Environment(\.useVideoInStudio) private var useVideoInStudio
    @State private var opened: OpenedImage?
    @State private var strip: Int? = 0

    private struct OpenedImage: Identifiable {
        let index: Int
        var id: Int { index }
    }

    private var tile: CGSize {
        switch urls.count {
        case 1: CGSize(width: 320, height: 240)
        case 2: CGSize(width: 220, height: 170)
        default: CGSize(width: 170, height: 140)
        }
    }

    var body: some View {
        Group {
            if urls.count <= 3 {
                HStack(alignment: .top, spacing: 10) {
                    ForEach(urls.indices, id: \.self) { index in
                        tileButton(index)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    ScrollView(.horizontal) {
                        LazyHStack(alignment: .top, spacing: 10) {
                            ForEach(urls.indices, id: \.self) { index in
                                tileButton(index).id(index)
                            }
                        }
                        .scrollTargetLayout()
                    }
                    .scrollTargetBehavior(.viewAligned)
                    .scrollPosition(id: $strip, anchor: .leading)
                    .scrollIndicators(.never)
                    .frame(height: tile.height + 26)
                    HStack(spacing: 8) {
                        pageButton("chevron.left", label: "Zurück") { strip = max(0, (strip ?? 0) - 3) }
                            .disabled((strip ?? 0) == 0)
                        Text("\(urls.count) Dateien · zum Blättern wischen")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.faint)
                        pageButton("chevron.right", label: "Weiter") { strip = min(urls.count - 1, (strip ?? 0) + 3) }
                            .disabled((strip ?? 0) >= urls.count - 3)
                    }
                }
            }
        }
        .sheet(item: $opened) { opened in
            ImageLightbox(urls: urls, captions: captions, start: opened.index)
        }
    }

    private func tileButton(_ index: Int) -> some View {
        Button {
            opened = OpenedImage(index: index)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                GalleryImage(url: urls[index], maxPixel: max(tile.width, tile.height) * 2)
                    .padding(GalleryTools.isVideo(urls[index]) ? 0 : 16)
                    .frame(width: tile.width, height: tile.height)
                    .overlay {
                        if GalleryTools.isVideo(urls[index]) {
                            Image(systemName: "play.fill")
                                .font(.system(size: 18, weight: .semibold))
                                .foregroundStyle(.white)
                                .frame(width: 46, height: 46)
                                .background(Circle().fill(.black.opacity(0.55)))
                        }
                    }
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(ImageBackdrop.light.color))
                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.hairline))
                if let caption = caption(index) {
                    Text(caption)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.secondary)
                        .lineLimit(1)
                        .frame(width: tile.width, alignment: .leading)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .help(GalleryTools.isVideo(urls[index]) ? "Abspielen" : "Groß ansehen")
        .accessibilityLabel(caption(index) ?? urls[index].lastPathComponent)
        .overlay(alignment: .topTrailing) {
            if let useVideoInStudio, GalleryTools.isVideo(urls[index]) {
                VStack(alignment: .trailing, spacing: 6) {
                    studioButton("Als Referenz", icon: "film.stack", help: "Dieses Video im Studio als Referenzvideo nehmen") {
                        useVideoInStudio(urls[index], .reference)
                    }
                    studioButton("Verlängern", icon: "arrow.right.to.line", help: "Dieses Video im Studio verlängern") {
                        useVideoInStudio(urls[index], .extend)
                    }
                }
                .padding(8)
            }
        }
    }

    private func studioButton(_ title: LocalizedStringKey, icon: String, help: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 8)
                .frame(height: 24)
                .background(Capsule().fill(.black.opacity(0.6)))
                .overlay(Capsule().strokeBorder(.white.opacity(0.2)))
        }
        .buttonStyle(PressableStyle())
        .help(help)
    }

    private func caption(_ index: Int) -> String? {
        index < captions.count && !captions[index].isEmpty ? captions[index] : nil
    }

    private func pageButton(_ symbol: String, label: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button {
            withAnimation(Theme.easeEnter) { action() }
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .frame(width: 26, height: 26)
                .raised(in: .circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Logos and drawings often have no background of their own; check them on light and on dark.
enum ImageBackdrop: String, CaseIterable {
    case light, dark

    var color: Color { self == .light ? Color(hex: "#F4F4F2") : Color(hex: "#141414") }
}

/// One picture, loaded off the main thread: bitmaps as a downscaled thumbnail, SVG and PDF through NSImage,
/// videos as a frame from their first second.
struct GalleryImage: View {
    let url: URL
    var maxPixel: CGFloat = 2000
    @State private var image: NSImage?
    @State private var failed = false

    var body: some View {
        Group {
            if let image {
                Image(nsImage: image)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
            } else {
                Image(systemName: failed ? "exclamationmark.triangle" : "photo")
                    .font(.system(size: 22))
                    .foregroundStyle(Color.gray)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: url) {
            let path = url.path
            let side = maxPixel
            let loaded = await Task.detached { () -> NSImage? in
                let file = URL(fileURLWithPath: path)
                if GalleryTools.isVideo(file) {
                    let generator = AVAssetImageGenerator(asset: AVURLAsset(url: file))
                    generator.appliesPreferredTrackTransform = true
                    generator.maximumSize = CGSize(width: side, height: side)
                    guard let frame = try? await generator.image(at: CMTime(seconds: 0.5, preferredTimescale: 600)).image else { return nil }
                    return NSImage(cgImage: frame, size: NSSize(width: frame.width, height: frame.height))
                }
                let vector = ["svg", "pdf"].contains(file.pathExtension.lowercased())
                if !vector, let source = CGImageSourceCreateWithURL(file as CFURL, nil),
                   let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                       kCGImageSourceCreateThumbnailFromImageAlways: true,
                       kCGImageSourceThumbnailMaxPixelSize: side,
                       kCGImageSourceCreateThumbnailWithTransform: true,
                   ] as CFDictionary) {
                    return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
                }
                return NSImage(contentsOf: file)
            }.value
            image = loaded
            failed = loaded == nil
        }
    }
}

/// The pictures large, one at a time: arrows, ←/→ keys or a swipe to page, light or dark backdrop.
struct ImageLightbox: View {
    let urls: [URL]
    let captions: [String]
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var index: Int
    @State private var backdrop: ImageBackdrop = .light
    @State private var drag: CGFloat = 0

    init(urls: [URL], captions: [String], start: Int) {
        self.urls = urls
        self.captions = captions
        _index = State(initialValue: min(max(0, start), urls.count - 1))
    }

    private var url: URL { urls[index] }
    private var caption: String? { index < captions.count && !captions[index].isEmpty ? captions[index] : nil }

    var body: some View {
        VStack(spacing: 0) {
            ZStack {
                backdrop.color
                Group {
                    if GalleryTools.isVideo(url) {
                        GalleryVideo(url: url)
                    } else {
                        GalleryImage(url: url)
                    }
                }
                    .id(url)
                    .padding(GalleryTools.isVideo(url) ? 0 : 48)
                    .offset(x: drag)
                    .transition(.opacity)
                if urls.count > 1 {
                    HStack {
                        arrow("chevron.left", label: "Vorheriges Bild") { go(-1) }
                            .disabled(index == 0)
                        Spacer()
                        arrow("chevron.right", label: "Nächstes Bild") { go(1) }
                            .disabled(index == urls.count - 1)
                    }
                    .padding(16)
                }
            }
            .clipped()
            .contentShape(Rectangle())
            // Videos keep their own scrubbing; swiping pages only through pictures.
            .gesture(DragGesture(minimumDistance: 12)
                .onChanged { drag = $0.translation.width * 0.4 }
                .onEnded { value in
                    let step = value.translation.width < -60 ? 1 : value.translation.width > 60 ? -1 : 0
                    withAnimation(Theme.easeEnter) { drag = 0 }
                    if step != 0 { go(step) }
                }, including: GalleryTools.isVideo(url) ? .subviews : .all)

            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(caption ?? url.lastPathComponent)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.textStrong)
                        .lineLimit(1)
                    Text(urls.count > 1 ? "\(index + 1) von \(urls.count) · \(url.lastPathComponent)" : url.lastPathComponent)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                Spacer()
                if !GalleryTools.isVideo(url) {
                SegmentedPicker(selection: $backdrop,
                                options: [(.light, String(localized: "Heller Hintergrund")), (.dark, String(localized: "Dunkler Hintergrund"))],
                                icons: [.light: "sun.max", .dark: "moon"])
                .help("Hintergrund hell oder dunkel")
                }
                Button("Im Finder zeigen") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                Button("Öffnen") { NSWorkspace.shared.open(url) }
                Button("Schließen") { dismiss() }
                    .keyboardShortcut(.cancelAction)
                    .buttonStyle(.primary)
            }
            .padding(16)
        }
        .frame(minWidth: 760, idealWidth: 900, minHeight: 600, idealHeight: 720)
        .background(Theme.background)
    }

    private func go(_ step: Int) {
        let next = index + step
        guard urls.indices.contains(next) else { return }
        if reduceMotion { index = next } else { withAnimation(.easeOut(duration: 0.18)) { index = next } }
    }

    private func arrow(_ symbol: String, label: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(Theme.textStrong)
                .frame(width: 40, height: 40)
                .raised(in: .circle)
        }
        .buttonStyle(.plain)
        .keyboardShortcut(symbol == "chevron.left" ? .leftArrow : .rightArrow, modifiers: [])
        .accessibilityLabel(label)
    }
}

/// A video in the large view: AppKit's player with the system controls (scrubbing, volume, full screen).
/// SwiftUI's own `VideoPlayer` crashes on this macOS when it is created, so it is not used.
struct GalleryVideo: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.controlsStyle = .floating
        view.showsFullScreenToggleButton = true
        view.videoGravity = .resizeAspect
        let player = AVPlayer(url: url)
        view.player = player
        player.play()
        return view
    }

    func updateNSView(_ view: AVPlayerView, context: Context) {
        guard (view.player?.currentItem?.asset as? AVURLAsset)?.url != url else { return }
        view.player?.pause()
        let player = AVPlayer(url: url)
        view.player = player
        player.play()
    }

    static func dismantleNSView(_ view: AVPlayerView, coordinator: ()) {
        view.player?.pause()
        view.player = nil
    }
}
