import SwiftUI
import AppKit

/// Piko app icon: the pale logo orb with its face on a graphite tile.
/// Build (needs the app built first, for its metallib):
///   swiftc -parse-as-library -o icon Piko/Mascot/GhostView.swift Piko/Design/Theme.swift Piko/Models/Models.swift Piko/Views/Presence.swift tools/AppIcon-render.swift
///   ./icon out.png build/dd/Build/Products/Debug/Piko.app/Contents/Resources/default.metallib
struct Icon: View {
    var body: some View {
        ZStack {
            Color.clear
            let tile = RoundedRectangle(cornerRadius: 185, style: .continuous)
            ZStack {
                LinearGradient(colors: [Color(hex: "#232326"), Color(hex: "#0F0F11")], startPoint: .top, endPoint: .bottom)
                GhostView.logo(size: 600, animated: false)
                    .offset(y: 6)
            }
            .frame(width: 824, height: 824)
            .clipShape(tile)
            .overlay(tile.strokeBorder(.white.opacity(0.09), lineWidth: 3))
            .compositingGroup()
            .shadow(color: .black.opacity(0.45), radius: 22, y: 12)
        }
        .frame(width: 1024, height: 1024)
    }
}

@MainActor func run() {
    let args = CommandLine.arguments
    GhostView.shaders = ShaderLibrary(url: URL(fileURLWithPath: args[2]))
    let r = ImageRenderer(content: Icon().environment(\.displayScale, 1))
    r.scale = 1
    guard let cg = r.cgImage else { print("render failed"); return }
    let rep = NSBitmapImageRep(cgImage: cg)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[1]))
    print("ok")
}
@main struct Entry { @MainActor static func main() { run() } }
