import Foundation
import UniformTypeIdentifiers

/// Files to and from an outside connection (Higgsfield …). The connection's own tools only hand out addresses:
/// `upload_file` sends one of the agent's files to an upload address it got (e.g. from media_upload),
/// `download_file` saves a finished result (e.g. a video from jobs_wait) into the agent's "Ergebnisse" folder.
enum MediaTools {
    static let uploadName = "upload_file"
    static let downloadName = "download_file"
    static let resultsFolder = "Ergebnisse"
    static let maxUploadBytes = 2_000_000_000
    static let maxDownloadBytes: Int64 = 4_000_000_000

    static let specs: [ToolSpec] = [
        ToolSpec(name: uploadName,
                 description: "Lädt eine Datei des Nutzers (z. B. ein Referenzvideo oder Gesichtsbild aus „Wissen/“) an eine Upload-Adresse hoch, die dir ein Verbindungs-Werkzeug gegeben hat (z. B. die URL aus media_upload von Higgsfield) – per HTTP PUT mit den Datei-Bytes. Danach bestätigst du den Upload beim Dienst (z. B. media_confirm). Der Nutzer muss das meist erst erlauben.",
                 properties: ["path": ["type": "string", "description": "Pfad der Datei: relativ zu deinem Ordner (z. B. \"Wissen/clip.mp4\") oder absolut"],
                              "upload_url": ["type": "string", "description": "Die https-Upload-Adresse genau so, wie der Dienst sie geliefert hat"],
                              "content_type": ["type": "string", "description": "MIME-Typ, den der Dienst verlangt (z. B. \"video/mp4\"), oder \"\" – dann nach der Dateiendung"],
                              "headers": ["type": "object", "description": "Zusätzliche HTTP-Header, die der Dienst für den Upload verlangt, sonst {}",
                                          "additionalProperties": ["type": "string"]]],
                 needsApproval: true),
        ToolSpec(name: downloadName,
                 description: "Lädt ein fertiges Ergebnis (Video, Bild, Audio) von einer https-Adresse in deinen Ordner unter „Ergebnisse/“, z. B. die Video-URL aus jobs_wait. Gibt den Pfad zurück; Videos und Bilder zeigst du danach mit show_images im Chat.",
                 properties: ["url": ["type": "string", "description": "https-Adresse der Datei"],
                              "file_name": ["type": "string", "description": "Dateiname mit Endung (z. B. \"tanz-gesichtertausch.mp4\"), oder \"\" für den Namen aus der Adresse"]],
                 needsApproval: false),
    ]

    static func handles(_ name: String) -> Bool { name == uploadName || name == downloadName }

    static func summary(for call: ToolCall) -> (icon: String, text: String) {
        let args = call.arguments ?? [:]
        if call.name == uploadName {
            let file = ((args["path"] as? String ?? "") as NSString).lastPathComponent
            let host = URL(string: args["upload_url"] as? String ?? "")?.host() ?? ""
            return ("arrow.up.doc", String(localized: "Lädt „\(file)“ hoch\(host.isEmpty ? "" : " (\(host))")"))
        }
        let name = (args["file_name"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            ?? URL(string: args["url"] as? String ?? "")?.lastPathComponent ?? ""
        return ("arrow.down.doc", String(localized: "Lädt „\(name)“ herunter"))
    }

    /// The approval card for an upload: which file, how large, to which host.
    static func approval(for call: ToolCall, workspace: Workspace, project: URL?, agentName: String) -> (title: String, detail: String, preview: String) {
        let args = call.arguments ?? [:]
        let path = args["path"] as? String ?? ""
        let host = URL(string: args["upload_url"] as? String ?? "")?.host() ?? "?"
        let file = GalleryTools.locate(path, workspace: workspace, project: project)
        let size = file.flatMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize }
            .map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? "?"
        return (String(localized: "\(agentName) möchte eine Datei hochladen"),
                String(localized: "„\((path as NSString).lastPathComponent)“ (\(size)) geht an \(host)."),
                file?.path ?? path)
    }

    static func upload(_ call: ToolCall, workspace: Workspace, project: URL?) async throws -> String {
        let args = call.arguments ?? [:]
        let path = (args["path"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let file = GalleryTools.locate(path, workspace: workspace, project: project) else {
            throw ToolError(String(localized: "Die Datei „\(path)“ gibt es nicht. Prüfe den Pfad (z. B. mit list_files)."))
        }
        guard let target = URL(string: (args["upload_url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)),
              target.scheme == "https", target.host() != nil else {
            throw ToolError(String(localized: "upload_url muss eine https-Adresse sein."))
        }
        let size = (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size > 0 else { throw ToolError(String(localized: "Die Datei ist leer.")) }
        guard size <= maxUploadBytes else { throw ToolError(String(localized: "Die Datei ist größer als 2 GB.")) }

        var request = URLRequest(url: target, timeoutInterval: 900)
        request.httpMethod = "PUT"
        let given = (args["content_type"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let type = given.isEmpty ? (UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream") : given
        request.setValue(type, forHTTPHeaderField: "Content-Type")
        for (key, value) in args["headers"] as? [String: Any] ?? [:] {
            if let value = value as? String { request.setValue(value, forHTTPHeaderField: key) }
        }
        let (body, response) = try await URLSession.shared.upload(for: request, fromFile: file)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let text = String(decoding: body.prefix(600), as: UTF8.self)
            throw ToolError(String(localized: "Der Upload wurde abgelehnt (HTTP \(status)). \(text)"))
        }
        let shown = ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)
        return String(localized: "Hochgeladen: \(file.lastPathComponent) (\(shown), \(type)). Bestätige den Upload jetzt beim Dienst (z. B. media_confirm).")
    }

    static func download(_ call: ToolCall, workspace: Workspace) async throws -> String {
        let args = call.arguments ?? [:]
        guard let source = URL(string: (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)),
              source.scheme == "https", source.host() != nil else {
            throw ToolError(String(localized: "url muss eine https-Adresse sein."))
        }
        let (temp, response) = try await URLSession.shared.download(for: URLRequest(url: source, timeoutInterval: 900))
        defer { try? FileManager.default.removeItem(at: temp) }
        let http = response as? HTTPURLResponse
        guard let status = http?.statusCode, (200..<300).contains(status) else {
            throw ToolError(String(localized: "Herunterladen nicht geklappt (HTTP \(http?.statusCode ?? 0))."))
        }
        guard response.expectedContentLength <= maxDownloadBytes else { throw ToolError(String(localized: "Die Datei ist zu groß.")) }

        // A clean file name: given, from the address, or "Ergebnis"; the extension from the server's type if missing.
        var name = (args["file_name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty { name = source.lastPathComponent }
        name = (name as NSString).lastPathComponent.replacingOccurrences(of: ":", with: "-")
        if name.isEmpty || name == "/" { name = "Ergebnis" }
        if (name as NSString).pathExtension.isEmpty,
           let ext = response.mimeType.flatMap({ UTType(mimeType: $0)?.preferredFilenameExtension }) {
            name += "." + ext
        }

        let folder = workspace.root.appendingPathComponent(resultsFolder, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var target = folder.appendingPathComponent(name)
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            n += 1
        }
        try FileManager.default.moveItem(at: temp, to: target)
        let size = (try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize).map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? ""
        return String(localized: "Gespeichert als „\(resultsFolder)/\(target.lastPathComponent)“ (\(size)). Zeig es dem Nutzer jetzt mit show_images.")
    }

    /// For the system prompt of an agent with connections.
    static func promptHint(_ connections: [MCPConnection], viaClaudeCode: Bool) -> String {
        let names = connections.map(\.label).joined(separator: ", ")
        let p = viaClaudeCode ? "mcp__piko__" : ""
        var text = """
        Du bist mit \(names) verbunden; deren Werkzeuge heißen mcp__<name>__<werkzeug> (z. B. \(connections[0].toolPrefix)…). \
        Dateien des Nutzers liegen meist unter „Wissen/“ (im Chat als 📎 genannt). Ein Dienst kann keine Pfade auf dem Mac lesen: \
        Hol dir beim Dienst eine Upload-Adresse, lade die Datei mit \(p)upload_file dorthin hoch und bestätige den Upload beim Dienst. \
        Fertige Ergebnisse lädst du mit \(p)download_file in deinen Ordner und zeigst sie mit \(p)show_images im Chat (auch Videos). \
        Zeigst du dem Nutzer mehrere Ergebnisse eines Dienstes zum Aussuchen (Icons, Komponenten, Vorlagen, Schriften, Mockups …), \
        dann mit \(p)show_cards als Karten – Vorschaubild, Titel, kurzer Text, kostenlos oder Premium, Link – statt als Textliste. \
        Wenn die Werkzeuge der Verbindung fehlen, ist der Nutzer dort nicht angemeldet: sag ihm, er soll links unter „Verbindungen“ auf „Anmelden“ klicken.
        """
        let local = connections.filter(\.isLocal)
        if !local.isEmpty {
            text += """
            \n\n\(local.map(\.label).joined(separator: ", ")) läuft als Programm auf diesem Mac: Das kann Dateien direkt lesen und schreiben, \
            gib ihm volle Pfade (dein Ordner ist \(Workspace.base.path)/…). Hochladen ist dafür nicht nötig. \
            Fehlen seine Werkzeuge oder schlagen sie fehl, ist meist die App zu oder ihr MCP-Server aus: sag dem Nutzer, \
            er soll sie öffnen und unter „Verbindungen“ die Einrichtung prüfen.
            """
        }
        if connections.contains(where: { $0.name == MCPConnection.roblox.name }) {
            text += """
            \n\nRoblox Studio: Ruf zuerst list_roblox_studios auf und gib die studio_id bei jedem Aufruf mit. \
            Erkunde das Spiel mit search_game_tree, inspect_instance, script_search und script_grep, bevor du etwas änderst. \
            Skripte schreibst und änderst du mit multi_edit (datamodel_type Edit), Instanzen baust du mit execute_luau. \
            Teste mit start_stop_play, get_console_output und screen_capture und behebe Fehler selbst. \
            Speichere mit save_place; veröffentliche nie von selbst. Fertige Modelle: search_asset und insert_asset. \
            Eigene Modelle aus Blender (FBX/OBJ) oder Sounds lädst du mit open_cloud_invoke hoch (Assets-API, Datei aus dem freigegebenen \
            Upload-Ordner) und fügst sie danach per Asset-ID ein; fehlt die Erlaubnis, sag dem Nutzer, er soll sie in Studio \
            unter „MCP“ → „MCP Permissions“ geben. generate_mesh, generate_avatar und generate_animation erzeugen Inhalte mit KI.
            """
        }
        if connections.contains(where: { $0.name == MCPConnection.blender.name }) {
            text += """
            \n\nBlender: Schau dir die Szene erst an (Objekt-Übersicht), bevor du etwas änderst, und lösch nichts ohne Rückfrage. \
            Zum Bauen nutzt du Python (bpy); prüf das Ergebnis mit einem Screenshot oder Render. \
            Für Roblox exportierst du als FBX (Maßstab beachten: 1 Stud ≈ 0,28 m, Y nach oben) in deinen Ordner.
            """
        }
        if connections.contains(where: { $0.name == MCPConnection.elevenlabs.name }) {
            text += """
            \n\nElevenLabs: Jede Erzeugung kostet Credits aus dem Konto des Nutzers. Nenne vor dem Erzeugen kurz, was du machst \
            (z. B. 3 Soundeffekte à 2 s), und warte bei größeren Mengen auf sein Ja. Lade Ergebnisse in deinen Ordner.
            """
        }
        if connections.contains(where: { $0.name == MCPConnection.craftwork.name }) {
            text += """
            \n\nCraftwork: Design-Ressourcen (UI-Kits, Icons, Schriften, Mockups, 3D, animierte React-Komponenten, Vorlagen). \
            Suchen ist kostenlos; Premium-Downloads verbrauchen das Monatskontingent des Nutzers (kostenlos 5 im Monat). \
            Zeig vor einem Download, den der Nutzer nicht selbst ausgewählt hat, kurz die Auswahl und frag. \
            Wenn du den Skill „craftwork-design“ hast, lade ihn mit use_skill, bevor du eine Seite oder Oberfläche gestaltest.
            """
        }
        if connections.contains(where: { $0.name == MCPConnection.higgsfield.name }) {
            text += """
            \n\nHiggsfield: Jede Generierung kostet Credits aus dem Higgsfield-Abo des Nutzers. Bevor du etwas generierst, \
            such passende Modelle (models_explore), schätze die Kosten (estimate_video_cost, estimate_image_cost …), \
            nenne dem Nutzer Modell, Länge, Auflösung und Credits – bei Auswahl gern 2–3 Modelle mit Preis zur Wahl – \
            und generiere erst nach seinem ausdrücklichen Ja. Wählt der Nutzer ein Modell selbst, nimm genau dieses. \
            Warte auf Ergebnisse mit jobs_wait und lade sie dann herunter. \
            Personen in einem vorhandenen Video durch Personen von Fotos ersetzen (Gesichtertausch): nimm das Modell „Higgsfield Isekai“ \
            (cameo; Video 4–30 s, 1–10 Fotos) – schau mit balance, ob noch Gratis-Läufe dafür da sind. Alternativen: Genjutsu Motion Control \
            (Bewegung eines Videos auf Personen von Bildern übertragen) und Genjutsu Replace Object (hf_mult_replace_object). \
            Günstig mit Referenzvideo und zum Bearbeiten: Muse Video 2.0 (muse_video_2_0, 720p). \
            Unbegrenzte Gratis-Generierungen der Website gibt es über diese Verbindung nicht. \
            Echte Gesichter fremder Menschen nur, wenn der Nutzer sagt, dass die Person einverstanden ist.
            """
        }
        return text
    }
}
