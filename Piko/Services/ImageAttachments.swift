import AppKit
import Foundation
import UniformTypeIdentifiers

/// Pictures sent with a message (pasted, dropped or picked): saved in the agent's "Anhänge" folder, shown in the chat
/// and passed to the model as images (Claude Code reads them from the file).
enum ImageAttachments {
    /// Longest side after scaling down; enough for screenshots with small text.
    static let maxSide: CGFloat = 2000
    /// Stay well under the providers' 5 MB per-image limit.
    static let maxBytes = 3_500_000

    static func folder(for agent: Agent) -> URL {
        agent.workspace.root.appendingPathComponent("Anhänge", isDirectory: true)
    }

    static func isImage(_ url: URL) -> Bool {
        UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
    }

    /// Images on the clipboard: copied image files first, otherwise image data (screenshots, "Bild kopieren").
    /// Returns nil when the clipboard holds text to paste normally.
    static func fromPasteboard(_ pasteboard: NSPasteboard = .general) -> [NSImage]? {
        if let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] {
            let images = urls.filter(isImage).compactMap { NSImage(contentsOf: $0) }
            if !images.isEmpty { return images }
        }
        guard NSImage.canInit(with: pasteboard) else { return nil }
        // Browsers put the image's address next to the picture; real text wins.
        if let text = pasteboard.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty,
           !(text.hasPrefix("http") && !text.contains(where: \.isWhitespace)) {
            return nil
        }
        return NSImage(pasteboard: pasteboard).map { [$0] }
    }

    /// Scales the image down if needed and saves it as PNG (JPEG when PNG gets too large).
    static func save(_ image: NSImage, for agent: Agent, name: String? = nil) throws -> URL {
        guard var cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
            throw ToolError(String(localized: "Das Bild konnte nicht gelesen werden."))
        }
        let width = CGFloat(cg.width), height = CGFloat(cg.height)
        let scale = min(1, maxSide / max(width, height))
        if scale < 1, let scaled = scaled(cg, to: CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())) {
            cg = scaled
        }
        let rep = NSBitmapImageRep(cgImage: cg)
        var data = rep.representation(using: .png, properties: [:])
        var ext = "png"
        if (data?.count ?? 0) > maxBytes {
            data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
            ext = "jpg"
        }
        guard let data else { throw ToolError(String(localized: "Das Bild konnte nicht gespeichert werden.")) }

        let folder = folder(for: agent)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd 'um' HH.mm.ss"
        let stamp = formatter.string(from: .now)
        let base = (name.map { ($0 as NSString).deletingPathExtension } ?? "Bild \(stamp)")
        var target = folder.appendingPathComponent(base).appendingPathExtension(ext)
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent("\(base) \(n)").appendingPathExtension(ext)
            n += 1
        }
        try data.write(to: target)
        return target
    }

    /// An image file the user picked or dropped (HEIC, TIFF, … become PNG/JPEG).
    static func save(fileAt url: URL, for agent: Agent) throws -> URL {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let image = NSImage(contentsOf: url) else { throw ToolError(String(localized: "Das Bild konnte nicht gelesen werden.")) }
        return try save(image, for: agent, name: url.lastPathComponent)
    }

    private static func scaled(_ image: CGImage, to size: CGSize) -> CGImage? {
        guard let context = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(origin: .zero, size: size))
        return context.makeImage()
    }

    /// Media type and base64 data for an API request.
    static func encoded(_ url: URL) -> (mediaType: String, base64: String)? {
        guard let data = try? Data(contentsOf: url), data.count <= 5_000_000 else { return nil }
        let type = switch url.pathExtension.lowercased() {
        case "jpg", "jpeg": "image/jpeg"
        case "gif": "image/gif"
        case "webp": "image/webp"
        default: "image/png"
        }
        return (type, data.base64EncodedString())
    }
}
