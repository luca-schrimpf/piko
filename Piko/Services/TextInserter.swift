import AppKit
import ApplicationServices

/// Puts text into the text field the user has focused in any app (via the clipboard and ⌘V),
/// and finds where the caret is, so a ghost can fly there. Both need the Accessibility permission.
@MainActor
enum TextInserter {
    static var isTrusted: Bool { AXIsProcessTrusted() }

    /// Shows the system prompt that leads to Privacy & Security → Accessibility.
    static func requestTrust() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }

    static func openAccessibilitySettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    // MARK: Electron & Chromium

    private static var enabledApps: Set<pid_t> = []
    private static var activationObserver: NSObjectProtocol?

    /// Electron apps (Claude, Slack, VS Code, Discord …) build their accessibility tree only on request:
    /// without this they report no focused text field at all. Harmless for other apps.
    static func enableAccessibility(for app: NSRunningApplication?) {
        guard isTrusted, let app, app != NSRunningApplication.current, !enabledApps.contains(app.processIdentifier) else { return }
        let element = AXUIElementCreateApplication(app.processIdentifier)
        if AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success {
            enabledApps.insert(app.processIdentifier)
        }
    }

    /// Switches it on as soon as an app comes to the front, so the tree is ready when you dictate.
    static func watchApps() {
        guard activationObserver == nil else { return }
        enableAccessibility(for: NSWorkspace.shared.frontmostApplication)
        activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            MainActor.assumeIsolated { enableAccessibility(for: app) }
        }
    }

    /// Like `focusedTextElement()`, but gives an app that just built its tree a moment to report the field.
    static func focusedTextElement(waitingUpTo seconds: Double) async -> AXUIElement? {
        enableAccessibility(for: NSWorkspace.shared.frontmostApplication)
        let deadline = Date.now.addingTimeInterval(seconds)
        while true {
            if let element = focusedTextElement() { return element }
            guard Date.now < deadline else { return nil }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    // MARK: Focused field

    /// The focused UI element of the frontmost app, if it takes text.
    static func focusedTextElement() -> AXUIElement? {
        guard isTrusted, let element = focusedElement() else { return nil }
        var settable: DarwinBoolean = false
        let role = string(element, kAXRoleAttribute)
        let textRoles: Set<String> = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole, "AXSearchField", "AXWebArea"]
        if textRoles.contains(role ?? "") { return element }
        if AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue { return element }
        // Web content and Electron apps often only expose a selected text range.
        var range: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, &range) == .success { return element }
        return nil
    }

    /// System-wide first; some apps (Electron) only answer when asked directly.
    private static func focusedElement() -> AXUIElement? {
        var candidates = [AXUIElementCreateSystemWide()]
        if let app = NSWorkspace.shared.frontmostApplication { candidates.append(AXUIElementCreateApplication(app.processIdentifier)) }
        for source in candidates {
            var value: CFTypeRef?
            if AXUIElementCopyAttributeValue(source, kAXFocusedUIElementAttribute as CFString, &value) == .success,
               let value, CFGetTypeID(value) == AXUIElementGetTypeID() {
                return (value as! AXUIElement)
            }
        }
        return nil
    }

    /// Caret (or, failing that, the field's leading edge) in Cocoa screen coordinates (origin bottom-left).
    static func caretRect(of element: AXUIElement) -> CGRect? {
        var rangeValue: CFTypeRef?
        if AXUIElementCopyAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, &rangeValue) == .success, let rangeValue {
            var bounds: CFTypeRef?
            if AXUIElementCopyParameterizedAttributeValue(element, kAXBoundsForRangeParameterizedAttribute as CFString, rangeValue, &bounds) == .success,
               let bounds, CFGetTypeID(bounds) == AXValueGetTypeID() {
                var rect = CGRect.zero
                if AXValueGetValue(bounds as! AXValue, .cgRect, &rect), rect.height > 2, rect.height < 400, rect.origin != .zero {
                    return flipped(CGRect(x: rect.maxX, y: rect.minY, width: 2, height: rect.height))
                }
            }
        }
        guard let position = point(element, kAXPositionAttribute), let size = size(element, kAXSizeAttribute),
              size.width > 0, size.height > 0 else { return nil }
        // Unknown caret: aim at the start of the field, a single line high.
        let line = min(size.height, 22)
        return flipped(CGRect(x: position.x + 14, y: position.y + (size.height > 60 ? 10 : (size.height - line) / 2), width: 2, height: line))
    }

    /// Pastes `text` into the focused field and puts the old clipboard back afterwards.
    static func paste(_ text: String) {
        let board = NSPasteboard.general
        let saved: [NSPasteboardItem] = (board.pasteboardItems ?? []).map { item in
            let copy = NSPasteboardItem()
            for type in item.types {
                if let data = item.data(forType: type) { copy.setData(data, forType: type) }
            }
            return copy
        }
        board.clearContents()
        board.setString(text, forType: .string)
        let ours = board.changeCount

        let source = CGEventSource(stateID: .hidSystemState)
        let v = CGKeyCode(9) // kVK_ANSI_V
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: v, keyDown: down)
            event?.flags = .maskCommand
            event?.post(tap: .cghidEventTap)
        }
        // Give the app time to read the clipboard, then restore it (unless something else was copied meanwhile).
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
            guard board.changeCount == ours, !saved.isEmpty else { return }
            board.clearContents()
            board.writeObjects(saved)
        }
    }

    /// Without the permission: leave it on the clipboard for ⌘V.
    static func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    // MARK: AX helpers

    private static func string(_ element: AXUIElement, _ attribute: String) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
        return value as? String
    }

    private static func point(_ element: AXUIElement, _ attribute: String) -> CGPoint? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero
        return AXValueGetValue(value as! AXValue, .cgPoint, &point) ? point : nil
    }

    private static func size(_ element: AXUIElement, _ attribute: String) -> CGSize? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        var size = CGSize.zero
        return AXValueGetValue(value as! AXValue, .cgSize, &size) ? size : nil
    }

    /// AX uses a top-left origin on the primary screen; AppKit a bottom-left one.
    private static func flipped(_ rect: CGRect) -> CGRect {
        let height = NSScreen.screens.first?.frame.height ?? 0
        return CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height)
    }
}
