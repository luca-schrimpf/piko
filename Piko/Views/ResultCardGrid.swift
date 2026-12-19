import AppKit
import AVFoundation
import SwiftUI

/// `show_cards` in the chat: results from a connection as cards. Preview on top, then title, a line of text,
/// free or premium, and the link. Icons get small square tiles, components and templates wide ones.
struct ResultCardGrid: View {
    let cards: ResultCards

    private var columns: [GridItem] {
        cards.style == .icons
            ? [GridItem(.adaptive(minimum: 112, maximum: 144), spacing: 8, alignment: .top)]
            : [GridItem(.adaptive(minimum: 220, maximum: 300), spacing: 12, alignment: .top)]
    }

    var body: some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: cards.style == .icons ? 8 : 12) {
            ForEach(Array(cards.items.enumerated()), id: \.offset) { _, item in
                ResultCardView(item: item, style: cards.style, monochrome: cards.monochrome)
            }
        }
        .frame(maxWidth: cards.style == .icons ? 640 : 760, alignment: .leading)
    }
}

private struct ResultCardView: View {
    let item: ResultCard
    let style: ResultCards.Style
    let monochrome: Bool
    @State private var hovering = false

    private var url: URL? { URL(string: item.link) }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: style == .icons ? 10 : Theme.radiusCard, style: .continuous) }

    var body: some View {
        Button {
            if let url { NSWorkspace.shared.open(url) }
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                preview
                caption
            }
            .background(hovering && url != nil ? Theme.raised : Theme.card, in: shape)
            .clipShape(shape)
            .overlay(shape.strokeBorder(Theme.hairline, lineWidth: 1))
            .contentShape(shape)
        }
        .buttonStyle(PressableStyle())
        .disabled(url == nil)
        .onHover { inside in
            withAnimation(Theme.ease) { hovering = inside }
            if url != nil { if inside { NSCursor.pointingHand.push() } else { NSCursor.pop() } }
        }
        .help(url?.host().map { String(localized: "Auf \($0) öffnen") } ?? "")
        .contextMenu {
            if let url {
                Button("Im Browser öffnen") { NSWorkspace.shared.open(url) }
                Button("Link kopieren") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(url.absoluteString, forType: .string)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel([item.title, item.subtitle, priceText ?? ""].filter { !$0.isEmpty }.joined(separator: ", "))
    }

    @ViewBuilder private var preview: some View {
        let inner = ResultPreview(item: item, monochrome: monochrome, playing: hovering, iconSize: style == .icons ? 36 : 44)
        if style == .icons {
            inner
                .frame(maxWidth: .infinity)
                .aspectRatio(1.25, contentMode: .fit)
                .background(Theme.raised.opacity(0.5))
        } else {
            Color.clear
                .aspectRatio(16 / 10, contentMode: .fit)
                .overlay { inner }
                .clipped()
                .background(Theme.raised.opacity(0.5))
        }
    }

    private var caption: some View {
        VStack(alignment: .leading, spacing: style == .icons ? 2 : 4) {
            Text(item.title)
                .font(.system(size: style == .icons ? 12 : 13, weight: .medium))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .help(item.title)
            if !item.subtitle.isEmpty, style == .icons {
                Text(item.subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(1)
            }
            if !item.subtitle.isEmpty, style == .wide {
                Text(item.subtitle)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.secondary)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 6) {
                if let priceText {
                    Circle()
                        .fill(item.isFree ? Theme.ready : Color.clear)
                        .overlay(Circle().strokeBorder(item.isFree ? Color.clear : Theme.muted, lineWidth: 1))
                        .frame(width: 6, height: 6)
                    Text(priceText)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 0)
                if url != nil {
                    Image(systemName: "arrow.up.right")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(hovering ? Theme.text : Theme.muted)
                }
            }
            .padding(.top, style == .icons ? 0 : 2)
        }
        .padding(.horizontal, style == .icons ? 10 : 12)
        .padding(.vertical, style == .icons ? 8 : 10)
    }

    private var priceText: String? {
        item.isFree ? String(localized: "Kostenlos") : item.isPremium ? String(localized: "Premium") : nil
    }
}

/// The picture of a card: inline SVG, a remote image (SVG too), or a muted video that plays while hovered.
private struct ResultPreview: View {
    let item: ResultCard
    let monochrome: Bool
    let playing: Bool
    let iconSize: CGFloat
    @State private var image: NSImage?
    @State private var failed = false

    var body: some View {
        Group {
            if item.isVideo, let url = URL(string: item.image) {
                LoopingVideo(url: url, playing: playing)
            } else if let image {
                if tinted(image) {
                    Image(nsImage: image)
                        .renderingMode(.template)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFit()
                        .foregroundStyle(Theme.text)
                        .frame(width: iconSize, height: iconSize)
                } else if isSmallGraphic(image) {
                    Image(nsImage: image)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFit()
                        .frame(width: iconSize, height: iconSize)
                } else {
                    Image(nsImage: image)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFill()
                }
            } else {
                Image(systemName: failed || (item.svg.isEmpty && item.image.isEmpty) ? "photo" : "circle.dotted")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.muted.opacity(0.6))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .transition(.opacity)
        .task(id: item) { await load() }
    }

    /// Single-colour icons take the text colour, so black ones show on the dark chat. Decided from the pixels:
    /// a small graphic with transparency whose ink is dark and grey. Colourful icons and photos keep their colours.
    private func tinted(_ image: NSImage) -> Bool {
        guard isSmallGraphic(image) else { return false }
        if monochrome, !item.svg.isEmpty || item.image.lowercased().contains(".svg") { return true }
        return Self.isDarkGreyInk(image)
    }

    static func isDarkGreyInk(_ image: NSImage) -> Bool {
        let side = 24
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                         bytesPerRow: side * 4, bitsPerPixel: 32) else { return false }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        image.draw(in: NSRect(x: 0, y: 0, width: side, height: side), from: .zero, operation: .copy, fraction: 1)
        NSGraphicsContext.restoreGraphicsState()
        guard let data = rep.bitmapData else { return false }
        var ink = 0.0, clear = 0, light = 0.0, chroma = 0.0
        for i in 0..<(side * side) {
            let a = Double(data[i * 4 + 3]) / 255
            guard a > 0.2 else { clear += 1; continue }
            // Premultiplied: undo it to read the real colour.
            let r = Double(data[i * 4]) / 255 / a, g = Double(data[i * 4 + 1]) / 255 / a, b = Double(data[i * 4 + 2]) / 255 / a
            ink += 1
            light += 0.2126 * r + 0.7152 * g + 0.0722 * b
            chroma += max(r, g, b) - min(r, g, b)
        }
        // Needs a transparent ground (an icon, not a photo) and ink that is dark and nearly grey.
        guard ink > 0, clear > side * side / 5 else { return false }
        return light / ink < 0.35 && chroma / ink < 0.18
    }

    private func isSmallGraphic(_ image: NSImage) -> Bool {
        !item.svg.isEmpty || item.image.lowercased().contains(".svg") || max(image.size.width, image.size.height) <= 256
    }

    private func load() async {
        guard !item.isVideo else { return }
        if !item.svg.isEmpty {
            image = NSImage(data: Data(item.svg.utf8))
            failed = image == nil
            return
        }
        guard let url = URL(string: item.image) else { return }
        let loaded = await PreviewCache.shared.image(for: url)
        withAnimation(Theme.ease) {
            image = loaded
            failed = loaded == nil
        }
    }
}

/// Previews loaded once per Piko session.
actor PreviewCache {
    static let shared = PreviewCache()
    private var images: [URL: NSImage] = [:]
    private var running: [URL: Task<NSImage?, Never>] = [:]

    func image(for url: URL) async -> NSImage? {
        if let image = images[url] { return image }
        if let task = running[url] { return await task.value }
        let task = Task<NSImage?, Never> {
            var request = URLRequest(url: url, timeoutInterval: 20)
            request.setValue("Piko", forHTTPHeaderField: "User-Agent")
            guard let (data, response) = try? await URLSession.shared.data(for: request),
                  (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
                  data.count < 15_000_000 else { return nil }
            return NSImage(data: data)
        }
        running[url] = task
        let image = await task.value
        running[url] = nil
        if let image { images[url] = image }
        return image
    }
}

/// An animated preview (e.g. a component's motion): first frame at rest, plays muted on a loop while hovered.
private struct LoopingVideo: NSViewRepresentable {
    let url: URL
    let playing: Bool

    func makeNSView(context: Context) -> PlayerView {
        let view = PlayerView()
        view.load(url)
        return view
    }

    func updateNSView(_ view: PlayerView, context: Context) {
        view.setPlaying(playing && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    }

    final class PlayerView: NSView {
        private let player = AVQueuePlayer()
        private var looper: AVPlayerLooper?
        private let playerLayer = AVPlayerLayer()

        override init(frame: NSRect) {
            super.init(frame: frame)
            wantsLayer = true
            playerLayer.player = player
            playerLayer.videoGravity = .resizeAspectFill
            layer?.addSublayer(playerLayer)
            player.isMuted = true
        }

        required init?(coder: NSCoder) { nil }

        override func layout() {
            super.layout()
            playerLayer.frame = bounds
        }

        func load(_ url: URL) {
            looper = AVPlayerLooper(player: player, templateItem: AVPlayerItem(url: url))
        }

        func setPlaying(_ playing: Bool) {
            if playing { player.play() } else { player.pause() }
        }
    }
}
