import SwiftUI
import AppKit

/// Piko app icon: the white logo ghost (eyes only) on a dark glass tile.
/// Build: swiftc -parse-as-library -o icon Piko/Mascot/GhostView.swift Piko/Design/Theme.swift Piko/Models/Models.swift Piko/Views/Presence.swift tools/AppIcon-render.swift
struct Icon: View {
    var body: some View {
        ZStack {
            Color.clear
            let tile = RoundedRectangle(cornerRadius: 185, style: .continuous)
            ZStack {
                LinearGradient(colors: [Color(hex: "#17171C"), Color(hex: "#050505")], startPoint: .top, endPoint: .bottom)
                Ellipse().fill(Color(hex: "#5AA9FF")).frame(width: 560, height: 520).blur(radius: 110).opacity(0.30).offset(x: -120, y: -170)
                Ellipse().fill(Color(hex: "#9B7BFF")).frame(width: 520, height: 480).blur(radius: 110).opacity(0.22).offset(x: 170, y: 150)
                Canvas { ctx, size in
                    GhostRenderer.draw(in: ctx, canvasSize: size, ghostSize: 470, color: .white, mood: .idle, face: .classic, mono: true, t: 0.0)
                }
                .offset(y: 10)
                .shadow(color: .white.opacity(0.25), radius: 40)
            }
            .frame(width: 824, height: 824)
            .clipShape(tile)
            .overlay(tile.strokeBorder(LinearGradient(colors: [.white.opacity(0.28), .white.opacity(0.06)], startPoint: .top, endPoint: .bottom), lineWidth: 4))
            .shadow(color: .black.opacity(0.5), radius: 24, y: 14)
        }
        .frame(width: 1024, height: 1024)
    }
}

@MainActor func run() {
    let r = ImageRenderer(content: Icon())
    r.scale = 1
    guard let cg = r.cgImage else { print("render failed"); return }
    let rep = NSBitmapImageRep(cgImage: cg)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    print("ok")
}
@main struct Entry { @MainActor static func main() { run() } }
