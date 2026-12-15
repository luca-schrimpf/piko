import SwiftUI

/// Provider marks. These are simplified placeholders; swap in the official logo assets before distributing the app.
struct ProviderLogo: View {
    let provider: Provider
    var size: CGFloat = 14

    var body: some View {
        Group {
            switch provider {
            case .anthropic, .claudeCode:
                ClaudeMark()
                    .stroke(Theme.claude, style: StrokeStyle(lineWidth: size * 0.1, lineCap: .round))
            case .openai:
                OpenAIMark()
                    .stroke(Theme.text, lineWidth: size * 0.065)
            }
        }
        .frame(width: size, height: size)
        .accessibilityLabel(provider.companyName)
    }
}

struct ClaudeMark: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let u = rect.width / 24
        let c = CGPoint(x: rect.midX, y: rect.midY)
        for i in 0..<12 {
            let a = CGFloat(i) * .pi / 6
            let inner: CGFloat = 2.5 * u
            let outer: CGFloat = (i.isMultiple(of: 2) ? 9.5 : 7.5) * u
            p.move(to: CGPoint(x: c.x + cos(a) * inner, y: c.y + sin(a) * inner))
            p.addLine(to: CGPoint(x: c.x + cos(a) * outer, y: c.y + sin(a) * outer))
        }
        return p
    }
}

struct OpenAIMark: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let u = rect.width / 24
        let petal = Path(roundedRect: CGRect(x: 9 * u, y: 3 * u, width: 6 * u, height: 12.5 * u), cornerRadius: 3 * u)
        for k in 0..<6 {
            let angle = CGFloat(k) * .pi / 3
            let t = CGAffineTransform(translationX: rect.midX, y: rect.midY)
                .rotated(by: angle)
                .translatedBy(x: -rect.midX, y: -rect.midY)
            p.addPath(petal, transform: t)
        }
        return p.offsetBy(dx: rect.minX, dy: rect.minY)
    }
}
