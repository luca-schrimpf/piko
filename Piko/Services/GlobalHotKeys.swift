import AppKit
import Carbon.HIToolbox

/// System-wide shortcuts through Carbon hot keys: they report press *and* release (for hold-to-talk)
/// and need no Accessibility permission. A registered combo is taken away from other apps.
@MainActor
final class GlobalHotKeys {
    static let shared = GlobalHotKeys()

    struct Combo: Equatable {
        let keyCode: UInt32
        let modifiers: UInt32
    }

    private struct Entry {
        let ref: EventHotKeyRef
        let pressed: () -> Void
        let released: () -> Void
    }

    private var entries: [UInt32: Entry] = [:]
    private var handlerInstalled = false
    private static let signature: OSType = 0x5049_4B4F // "PIKO"

    /// Registers (or replaces) the shortcut with this id; `nil` removes it. Returns false if another app already owns the combo.
    @discardableResult
    func register(id: UInt32, combo: Combo?, pressed: @escaping () -> Void, released: @escaping () -> Void = {}) -> Bool {
        unregister(id)
        guard let combo else { return true }
        installHandler()
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(combo.keyCode, combo.modifiers, EventHotKeyID(signature: Self.signature, id: id),
                                         GetApplicationEventTarget(), 0, &ref)
        guard status == noErr, let ref else { return false }
        entries[id] = Entry(ref: ref, pressed: pressed, released: released)
        return true
    }

    func unregister(_ id: UInt32) {
        if let entry = entries.removeValue(forKey: id) { UnregisterEventHotKey(entry.ref) }
    }

    fileprivate func fire(id: UInt32, pressed: Bool) {
        guard let entry = entries[id] else { return }
        pressed ? entry.pressed() : entry.released()
    }

    private func installHandler() {
        guard !handlerInstalled else { return }
        handlerInstalled = true
        var types = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
                     EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            guard let event else { return OSStatus(eventNotHandledErr) }
            var hotKey = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                           nil, MemoryLayout<EventHotKeyID>.size, nil, &hotKey)
            guard status == noErr, hotKey.signature == GlobalHotKeys.signature else { return OSStatus(eventNotHandledErr) }
            let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
            // Carbon delivers hot keys on the main thread.
            MainActor.assumeIsolated { GlobalHotKeys.shared.fire(id: hotKey.id, pressed: pressed) }
            return noErr
        }, types.count, &types, nil, nil)
    }
}

// MARK: - Choices in Settings

/// Shortcut for the quick window (press once).
enum QuickShortcut: String, CaseIterable, Identifiable {
    case optionSpace, commandShiftSpace, controlOptionSpace, off

    static let storageKey = "quickShortcut"
    static let standard = QuickShortcut.optionSpace
    var id: String { rawValue }

    var label: String {
        switch self {
        case .optionSpace: "⌥ Leertaste"
        case .commandShiftSpace: "⇧⌘ Leertaste"
        case .controlOptionSpace: "⌃⌥ Leertaste"
        case .off: String(localized: "Aus")
        }
    }

    var combo: GlobalHotKeys.Combo? {
        let space = UInt32(kVK_Space)
        switch self {
        case .optionSpace: return .init(keyCode: space, modifiers: UInt32(optionKey))
        case .commandShiftSpace: return .init(keyCode: space, modifiers: UInt32(cmdKey | shiftKey))
        case .controlOptionSpace: return .init(keyCode: space, modifiers: UInt32(controlKey | optionKey))
        case .off: return nil
        }
    }

    static var current: QuickShortcut {
        QuickShortcut(rawValue: UserDefaults.standard.string(forKey: storageKey) ?? "") ?? standard
    }
}

/// Shortcut for hold-to-talk dictation into any text field.
enum DictationShortcut: String, CaseIterable, Identifiable {
    case optionD, controlOptionD, commandD, off

    static let storageKey = "dictationShortcut"
    static let standard = DictationShortcut.optionD
    var id: String { rawValue }

    var label: String {
        switch self {
        case .optionD: "⌥ D"
        case .controlOptionD: "⌃⌥ D"
        case .commandD: "⌘ D"
        case .off: String(localized: "Aus")
        }
    }

    /// Short form for hints in the widget.
    var keys: String { label.replacingOccurrences(of: " ", with: "") }

    var combo: GlobalHotKeys.Combo? {
        let d = UInt32(kVK_ANSI_D)
        switch self {
        case .optionD: return .init(keyCode: d, modifiers: UInt32(optionKey))
        case .controlOptionD: return .init(keyCode: d, modifiers: UInt32(controlKey | optionKey))
        case .commandD: return .init(keyCode: d, modifiers: UInt32(cmdKey))
        case .off: return nil
        }
    }

    static var current: DictationShortcut {
        DictationShortcut(rawValue: UserDefaults.standard.string(forKey: storageKey) ?? "") ?? standard
    }
}
