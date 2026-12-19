import AppKit
import SwiftUI

/// A file in the video studio that the text can point at with "@Name" ("@Video", "@Person 1", "@Bild 2").
struct StudioReference: Equatable, Identifiable {
    var name: String
    var url: URL
    var isVideo: Bool
    var id: String { name }
    var token: String { "@" + name }

    func matches(_ typed: String) -> Bool {
        guard !typed.isEmpty else { return true }
        let typed = typed.lowercased()
        let name = name.lowercased()
        return name.hasPrefix(typed) || name.replacingOccurrences(of: " ", with: "").hasPrefix(typed.replacingOccurrences(of: " ", with: ""))
    }
}

/// The "@…" the caret is in: what was typed after "@", where it sits in the text, which suggestion is chosen.
struct MentionQuery: Equatable {
    var text: String
    var range: NSRange
    var selected = 0
}

/// The composer of the video agent: a text field where "@Name" points at a studio file. Mentions are marked,
/// typing "@" offers the files (↑ ↓ ↩ or a click), and hovering a mention shows the file.
struct MentionTextEditor: NSViewRepresentable {
    @Binding var text: String
    var placeholder: String
    var references: [StudioReference]
    var disabled: Bool
    @Binding var query: MentionQuery?
    /// Set by the suggestion list; inserted at the "@" and cleared.
    @Binding var pick: StudioReference?
    var maxHeight: CGFloat = 216
    var onSubmit: () -> Void

    static let font = NSFont.systemFont(ofSize: 15)
    static let inset = NSSize(width: 7, height: 8)

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)

        let textView = MentionTextView(frame: .zero, textContainer: container)
        textView.coordinator = context.coordinator
        textView.delegate = context.coordinator
        textView.drawsBackground = false
        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.textContainerInset = Self.inset
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.minSize = .zero
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        textView.insertionPointColor = NSColor(Theme.text)
        textView.typingAttributes = Coordinator.baseAttributes
        textView.placeholder = placeholder
        textView.string = text

        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.documentView = textView

        context.coordinator.textView = textView
        context.coordinator.restyle()
        DispatchQueue.main.async { textView.window?.makeFirstResponder(textView) }
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        let coordinator = context.coordinator
        let oldReferences = coordinator.parent.references
        coordinator.parent = self
        guard let textView = coordinator.textView else { return }
        if textView.string != text {
            // Changed from outside (sent, dictation): take it over, caret at the end.
            textView.string = text
            textView.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
            coordinator.restyle()
            textView.scrollToEndOfDocument(nil)
            if text.isEmpty { DispatchQueue.main.async { textView.window?.makeFirstResponder(textView) } }
        } else if oldReferences != references {
            coordinator.restyle()
        }
        textView.isEditable = !disabled
        textView.isSelectable = true
        textView.alphaValue = disabled ? 0.45 : 1
        if textView.placeholder != placeholder {
            textView.placeholder = placeholder
            textView.needsDisplay = true
        }
        if let pick {
            DispatchQueue.main.async {
                coordinator.insert(pick)
                self.pick = nil
            }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSScrollView, context: Context) -> CGSize? {
        let width = proposal.width ?? 400
        let padding = (context.coordinator.textView?.textContainer?.lineFragmentPadding ?? 5) * 2
        let available = max(width - Self.inset.width * 2 - padding, 20)
        let lineHeight = NSLayoutManager().defaultLineHeight(for: Self.font)
        var measured = text.isEmpty ? lineHeight : NSAttributedString(string: text, attributes: [.font: Self.font])
            .boundingRect(with: NSSize(width: available, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading])
            .height
        if text.hasSuffix("\n") { measured += lineHeight }
        let height = min(max(ceil(measured), lineHeight) + Self.inset.height * 2, maxHeight)
        return CGSize(width: width, height: height)
    }

    // MARK: Coordinator

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: MentionTextEditor
        weak var textView: MentionTextView?
        /// Where the mentions are, for marking and hovering.
        private(set) var tokens: [(range: NSRange, reference: StudioReference)] = []

        static var baseAttributes: [NSAttributedString.Key: Any] {
            [.font: MentionTextEditor.font, .foregroundColor: NSColor(Theme.text)]
        }

        init(_ parent: MentionTextEditor) { self.parent = parent }

        var suggestions: [StudioReference] {
            guard let query = parent.query else { return [] }
            return parent.references.filter { $0.matches(query.text) }
        }

        func textDidChange(_ notification: Notification) {
            guard let textView else { return }
            parent.text = textView.string
            restyle()
            updateQuery()
            textView.scrollRangeToVisible(textView.selectedRange())
            textView.closePreview()
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            updateQuery()
        }

        /// Is the caret right after "@…"? Then offer the matching files.
        func updateQuery() {
            guard let textView else { return }
            let selection = textView.selectedRange()
            let string = textView.string as NSString
            guard selection.length == 0, !parent.references.isEmpty, selection.location <= string.length else { return setQuery(nil) }
            let at = string.range(of: "@", options: .backwards, range: NSRange(location: 0, length: selection.location))
            guard at.location != NSNotFound else { return setQuery(nil) }
            if at.location > 0, let before = Unicode.Scalar(string.character(at: at.location - 1)),
               !CharacterSet.whitespacesAndNewlines.contains(before) {
                return setQuery(nil)
            }
            let typedRange = NSRange(location: at.location + 1, length: selection.location - at.location - 1)
            let typed = string.substring(with: typedRange)
            guard !typed.contains("\n"), typed.count <= 20, typed.last?.isWhitespace != true else { return setQuery(nil) }
            let matching = parent.references.filter { $0.matches(typed) }
            // Nothing fits, or the name is already complete: no list.
            let complete = matching.count == 1 && matching[0].name.caseInsensitiveCompare(typed) == .orderedSame
            guard !matching.isEmpty, !complete else { return setQuery(nil) }
            let selected = min(parent.query?.selected ?? 0, matching.count - 1)
            setQuery(MentionQuery(text: typed, range: NSRange(location: at.location, length: selection.location - at.location), selected: selected))
        }

        private func setQuery(_ query: MentionQuery?) {
            if parent.query != query { parent.query = query }
        }

        func insert(_ reference: StudioReference) {
            guard let textView, let query = parent.query else { return }
            let token = reference.token + " "
            guard NSMaxRange(query.range) <= (textView.string as NSString).length,
                  textView.shouldChangeText(in: query.range, replacementString: token) else { return }
            textView.textStorage?.replaceCharacters(in: query.range, with: NSAttributedString(string: token, attributes: Self.baseAttributes))
            textView.setSelectedRange(NSRange(location: query.range.location + (token as NSString).length, length: 0))
            textView.didChangeText()
            parent.query = nil
            textView.window?.makeFirstResponder(textView)
        }

        func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            let list = suggestions
            if !list.isEmpty, var query = parent.query {
                switch selector {
                case #selector(NSResponder.moveDown(_:)):
                    query.selected = (query.selected + 1) % list.count
                    parent.query = query
                    return true
                case #selector(NSResponder.moveUp(_:)):
                    query.selected = (query.selected - 1 + list.count) % list.count
                    parent.query = query
                    return true
                case #selector(NSResponder.insertNewline(_:)), #selector(NSResponder.insertTab(_:)):
                    insert(list[min(query.selected, list.count - 1)])
                    return true
                case #selector(NSResponder.cancelOperation(_:)):
                    parent.query = nil
                    return true
                default:
                    break
                }
            }
            if selector == #selector(NSResponder.insertNewline(_:)) {
                let flags = NSApp.currentEvent?.modifierFlags.intersection(.deviceIndependentFlagsMask) ?? []
                if flags.contains(.shift) || flags.contains(.option) {
                    textView.insertNewlineIgnoringFieldEditor(nil)
                } else {
                    parent.onSubmit()
                }
                return true
            }
            return false
        }

        /// Marks every "@Name" that names a studio file (the longest name wins: "@Person 10" before "@Person 1").
        func restyle() {
            guard let textView, let storage = textView.textStorage else { return }
            let string = storage.string as NSString
            var found: [(range: NSRange, reference: StudioReference)] = []
            for reference in parent.references.sorted(by: { $0.name.count > $1.name.count }) {
                var search = NSRange(location: 0, length: string.length)
                while search.length > 0 {
                    let range = string.range(of: reference.token, options: .caseInsensitive, range: search)
                    guard range.location != NSNotFound else { break }
                    let end = NSMaxRange(range)
                    let endsWord = end >= string.length || !CharacterSet.alphanumerics.contains(Unicode.Scalar(string.character(at: end)) ?? " ")
                    if endsWord, !found.contains(where: { NSIntersectionRange($0.range, range).length > 0 }) {
                        found.append((range, reference))
                    }
                    search = NSRange(location: end, length: string.length - end)
                }
            }
            storage.beginEditing()
            storage.setAttributes(Self.baseAttributes, range: NSRange(location: 0, length: storage.length))
            for token in found {
                storage.addAttribute(.foregroundColor, value: NSColor(Theme.accent), range: token.range)
            }
            storage.endEditing()
            textView.typingAttributes = Self.baseAttributes
            tokens = found
            textView.needsDisplay = true
        }

        func token(at index: Int) -> (range: NSRange, reference: StudioReference)? {
            tokens.first { NSLocationInRange(index, $0.range) }
        }
    }
}

/// The text view behind `MentionTextEditor`: draws the placeholder and the mention chips, and shows a preview on hover.
final class MentionTextView: NSTextView {
    weak var coordinator: MentionTextEditor.Coordinator?
    var placeholder = ""
    private var preview: NSPopover?
    private var previewRange: NSRange?

    override func drawBackground(in rect: NSRect) {
        super.drawBackground(in: rect)
        guard let coordinator, let layoutManager, let textContainer else { return }
        NSColor(Theme.accent).withAlphaComponent(0.16).setFill()
        for token in coordinator.tokens {
            let glyphs = layoutManager.glyphRange(forCharacterRange: token.range, actualCharacterRange: nil)
            layoutManager.enumerateEnclosingRects(forGlyphRange: glyphs, withinSelectedGlyphRange: NSRange(location: NSNotFound, length: 0),
                                                  in: textContainer) { box, _ in
                let chip = box.offsetBy(dx: self.textContainerOrigin.x, dy: self.textContainerOrigin.y).insetBy(dx: -3, dy: 0)
                NSBezierPath(roundedRect: chip, xRadius: 5, yRadius: 5).fill()
            }
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard string.isEmpty, !placeholder.isEmpty else { return }
        let padding = textContainer?.lineFragmentPadding ?? 5
        let origin = NSPoint(x: textContainerOrigin.x + padding, y: textContainerOrigin.y)
        (placeholder as NSString).draw(at: origin, withAttributes: [.font: MentionTextEditor.font, .foregroundColor: NSColor(Theme.muted)])
    }

    // MARK: Hover preview

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        for area in trackingAreas where area.owner === self && area.userInfo?["mentions"] != nil { removeTrackingArea(area) }
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInActiveApp, .inVisibleRect],
                                       owner: self, userInfo: ["mentions": true]))
    }

    override func mouseMoved(with event: NSEvent) {
        super.mouseMoved(with: event)
        guard let coordinator, let layoutManager, let textContainer else { return }
        let point = convert(event.locationInWindow, from: nil)
        let inContainer = NSPoint(x: point.x - textContainerOrigin.x, y: point.y - textContainerOrigin.y)
        let glyph = layoutManager.glyphIndex(for: inContainer, in: textContainer)
        let glyphBox = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: textContainer)
        guard glyphBox.insetBy(dx: -2, dy: -2).contains(inContainer),
              let token = coordinator.token(at: layoutManager.characterIndexForGlyph(at: glyph)) else {
            closePreview()
            return
        }
        guard previewRange != token.range else { return }
        closePreview()
        let glyphs = layoutManager.glyphRange(forCharacterRange: token.range, actualCharacterRange: nil)
        let box = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
            .offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y)
        let popover = NSPopover()
        popover.behavior = .applicationDefined
        popover.animates = true
        popover.contentViewController = NSHostingController(rootView: MentionPreview(reference: token.reference))
        popover.show(relativeTo: box, of: self, preferredEdge: .minY)
        preview = popover
        previewRange = token.range
    }

    override func mouseExited(with event: NSEvent) {
        super.mouseExited(with: event)
        closePreview()
    }

    override func keyDown(with event: NSEvent) {
        closePreview()
        super.keyDown(with: event)
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if newWindow == nil { closePreview() }
        super.viewWillMove(toWindow: newWindow)
    }

    func closePreview() {
        preview?.close()
        preview = nil
        previewRange = nil
    }
}

/// What a mention points at: the picture or the video's first frame, with its name.
struct MentionPreview: View {
    let reference: StudioReference

    var body: some View {
        GalleryImage(url: reference.url, maxPixel: 480)
            .scaledToFill()
            .frame(width: 200, height: 200)
            .background(Color.black)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay {
                if reference.isVideo {
                    Image(systemName: "play.fill")
                        .font(.system(size: 18))
                        .foregroundStyle(.white.opacity(0.9))
                        .shadow(radius: 4)
                }
            }
            .overlay(alignment: .bottomLeading) {
                Text(reference.token)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.white)
                    .shadow(color: .black.opacity(0.7), radius: 3)
                    .padding(10)
            }
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Theme.hairline))
            .padding(8)
    }
}

/// The files offered after typing "@" in the composer.
struct MentionSuggestions: View {
    let references: [StudioReference]
    let selected: Int
    var onPick: (StudioReference) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(references.enumerated()), id: \.element.id) { index, reference in
                Button { onPick(reference) } label: {
                    HStack(spacing: 10) {
                        GalleryImage(url: reference.url, maxPixel: 120)
                            .scaledToFill()
                            .frame(width: 30, height: 30)
                            .background(Color.black)
                            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        Text(reference.token)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.textStrong)
                        Spacer(minLength: 0)
                        Image(systemName: reference.isVideo ? "film" : "photo")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.muted)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(index == selected ? Theme.raisedHover : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(6)
        .frame(width: 240)
        .background(RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous).fill(Theme.raised))
        .overlay(RoundedRectangle(cornerRadius: Theme.radiusCard, style: .continuous).strokeBorder(Theme.hairline))
    }
}
