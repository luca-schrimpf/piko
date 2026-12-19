import Foundation

/// `show_images`: puts pictures the agent made or found (drafts, logos, diagrams, screenshots) into the chat as a
/// gallery the user can click to enlarge, instead of only naming file paths.
enum GalleryTools {
    static let name = "show_images"
    static let maxImages = 12
    static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "gif", "heic", "heif", "webp", "svg", "tif", "tiff", "bmp", "pdf"]
    /// Videos play in the gallery (AVKit).
    static let videoExtensions: Set<String> = ["mp4", "mov", "m4v"]

    static func isVideo(_ url: URL) -> Bool { videoExtensions.contains(url.pathExtension.lowercased()) }

    static let specs: [ToolSpec] = [
        ToolSpec(name: name,
                 description: "Zeigt dem Nutzer Bilder und Videos direkt im Chat als Galerie (anklickbar und groß ansehbar, Videos zum Abspielen, bei mehreren zum Durchblättern; Audiodateien als Sprachnachricht zum Abspielen). Nutze das immer, wenn du Bilder oder Videos erstellt oder gefunden hast – z. B. Entwürfe, Logo-Konzepte, Diagramme, Screenshots, generierte Clips –, statt nur die Dateinamen zu nennen. Erlaubt: PNG, JPG, GIF, HEIC, WebP, SVG, TIFF, PDF, MP4, MOV, M4V, MP3, M4A, WAV; höchstens \(maxImages).",
                 properties: ["paths": ["type": "array", "items": ["type": "string"],
                                        "description": "Pfade der Bilder oder Videos: relativ zu deinem Ordner (z. B. \"Logo/konzept-a.svg\", \"Ergebnisse/clip.mp4\") oder absolut"],
                              "captions": ["type": "array", "items": ["type": "string"],
                                           "description": "Kurze Bildunterschrift je Bild, in derselben Reihenfolge (z. B. \"A – Der Punkt\"); leere Liste, wenn keine"]],
                 needsApproval: false),
    ]

    static func handles(_ toolName: String) -> Bool { toolName == name }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let paths = (call.arguments?["paths"] as? [Any] ?? []).compactMap { $0 as? String }
        let count = paths.count
        if count > 0, paths.allSatisfy({ isVideo(URL(fileURLWithPath: $0)) }) {
            return ("play.rectangle", count == 1 ? String(localized: "Zeigt ein Video") : String(localized: "Zeigt \(count) Videos"))
        }
        return ("photo.on.rectangle", count == 1 ? String(localized: "Zeigt ein Bild") : String(localized: "Zeigt \(count) Bilder"))
    }

    /// The pictures to show, checked: they exist and are images. `project`: a coding agent's project folder.
    static func resolve(_ call: ToolCall, workspace: Workspace, project: URL?) throws -> (urls: [URL], captions: [String]) {
        guard let args = call.arguments else {
            throw ToolError(String(localized: "Die Argumente waren kein gültiges JSON. Bitte erneut versuchen."))
        }
        let paths = (args["paths"] as? [Any] ?? []).compactMap { $0 as? String }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        guard !paths.isEmpty else { throw ToolError(String(localized: "Gib mindestens einen Bildpfad an.")) }
        guard paths.count <= maxImages else { throw ToolError(String(localized: "Höchstens \(maxImages) Bilder auf einmal.")) }
        var urls: [URL] = []
        for path in paths {
            guard let url = locate(path, workspace: workspace, project: project) else {
                throw ToolError(String(localized: "Das Bild „\(path)“ gibt es nicht. Speichere es zuerst oder prüfe den Pfad."))
            }
            guard imageExtensions.contains(url.pathExtension.lowercased()) || isVideo(url) || Waveform.isAudio(url) else {
                throw ToolError(String(localized: "„\(path)“ ist kein Bild oder Video (erlaubt: PNG, JPG, GIF, HEIC, WebP, SVG, TIFF, PDF, MP4, MOV, M4V)."))
            }
            urls.append(url.standardizedFileURL)
        }
        let captions = (args["captions"] as? [Any] ?? []).map { ($0 as? String ?? "").replacingOccurrences(of: "\n", with: " ") }
        return (urls, Array(captions.prefix(urls.count)))
    }

    /// A file the model named: absolute or ~, else in a coding agent's project, else in the agent's folder.
    static func locate(_ path: String, workspace: Workspace, project: URL?) -> URL? {
        let path = path.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !path.isEmpty else { return nil }
        var candidates: [URL] = []
        if path.hasPrefix("/") || path.hasPrefix("~") {
            candidates.append(URL(fileURLWithPath: (path as NSString).expandingTildeInPath))
        } else {
            if let project { candidates.append(project.appendingPathComponent(path)) }
            if let url = try? workspace.resolve(path) { candidates.append(url) }
        }
        var isDir: ObjCBool = false
        return candidates.first { FileManager.default.fileExists(atPath: $0.path, isDirectory: &isDir) && !isDir.boolValue }
    }

    static let promptHint = "Hast du Bilder oder Videos erstellt oder gefunden (Entwürfe, Logo-Konzepte, Diagramme, Screenshots, Clips), zeig sie dem Nutzer mit show_images direkt im Chat – mit kurzer Bildunterschrift je Bild –, statt nur die Dateinamen zu nennen."
}
