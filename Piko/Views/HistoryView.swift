import SwiftData
import SwiftUI

/// "Verlauf": every chat of every agent – including Piko's orders and automation runs – searchable.
struct HistoryView: View {
    @Query(sort: \Chat.updatedAt, order: .reverse) private var chats: [Chat]
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @State private var search = ""
    @State private var agentFilter: UUID?
    @State private var kind: Kind = .all
    @State private var chatToDelete: Chat?
    @Environment(\.modelContext) private var context
    @Environment(AgentRuntime.self) private var runtime
    var open: (Chat) -> Void

    enum Kind: String, CaseIterable, Identifiable {
        case all, chats, automations, orders
        var id: String { rawValue }
        var label: String {
            switch self {
            case .all: String(localized: "Alle")
            case .chats: String(localized: "Chats")
            case .automations: String(localized: "Automationen")
            case .orders: String(localized: "Aufträge von Piko")
            }
        }
    }

    private struct Hit: Identifiable {
        let chat: Chat
        let snippet: String
        var id: UUID { chat.id }
    }

    private var hits: [Hit] {
        let query = search.trimmingCharacters(in: .whitespaces)
        return chats.compactMap { chat -> Hit? in
            guard let agent = chat.agent, !chat.messages.isEmpty else { return nil }
            if let agentFilter, agent.id != agentFilter { return nil }
            switch kind {
            case .all: break
            case .chats: if chat.title.hasPrefix("⏱") || chat.title == AgentRuntime.delegationChatTitle { return nil }
            case .automations: if !chat.title.hasPrefix("⏱") { return nil }
            case .orders: if chat.title != AgentRuntime.delegationChatTitle { return nil }
            }
            let readable = chat.sortedMessages.filter { $0.role == .user || $0.role == .assistant }
            if query.isEmpty {
                return Hit(chat: chat, snippet: Notifier.plain(readable.last?.text ?? ""))
            }
            if chat.title.localizedCaseInsensitiveContains(query) {
                return Hit(chat: chat, snippet: Notifier.plain(readable.last?.text ?? ""))
            }
            guard let match = readable.last(where: { $0.text.localizedCaseInsensitiveContains(query) }) else { return nil }
            return Hit(chat: chat, snippet: Self.snippet(Notifier.plain(match.text), around: query))
        }
    }

    var body: some View {
        let hits = hits
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                Text("Verlauf")
                    .font(.display(24, .black))
                    .foregroundStyle(Theme.textStrong)
                Spacer()
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Theme.faint)
                    TextField("In allen Chats suchen", text: $search)
                        .textFieldStyle(.plain)
                }
                .padding(.horizontal, 14)
                .frame(width: 300, height: 36)
                .glassEffect(.regular, in: .capsule)
            }

            HStack(spacing: 10) {
                Picker("Art", selection: $kind) {
                    ForEach(Kind.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 440)
                Picker("Agent", selection: $agentFilter) {
                    Text("Alle Agenten").tag(UUID?.none)
                    ForEach(agents) { Text($0.name).tag(Optional($0.id)) }
                }
                .labelsHidden()
                .frame(width: 180)
                Spacer()
                Text(hits.count == 1 ? "1 Chat" : "\(hits.count) Chats")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.faint)
            }

            if hits.isEmpty {
                VStack(spacing: 10) {
                    GhostView(color: Theme.accent, mood: .thinking, size: 44)
                    Text(search.isEmpty ? "Hier ist noch nichts." : "Nichts gefunden für „\(search)“.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 60)
                Spacer()
            } else {
                ScrollView {
                    LazyVStack(spacing: 4) {
                        ForEach(hits) { hit in
                            row(hit)
                        }
                    }
                }
                .scrollIndicators(.never)
            }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .frostedPanel()
        .confirmationDialog(
            "„\(chatToDelete?.title ?? "")“ löschen?",
            isPresented: Binding(get: { chatToDelete != nil }, set: { if !$0 { chatToDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button("Chat löschen", role: .destructive) {
                if let chat = chatToDelete {
                    context.delete(chat)
                    try? context.save()
                }
                chatToDelete = nil
            }
        } message: {
            Text("Alle Nachrichten dieses Chats werden gelöscht. Das lässt sich nicht rückgängig machen.")
        }
    }

    private func row(_ hit: Hit) -> some View {
        let chat = hit.chat
        let cost = chat.messages.reduce(0) { $0 + $1.costUSD }
        return Button {
            open(chat)
        } label: {
            HStack(spacing: 12) {
                if let agent = chat.agent {
                    GhostView(agent: agent, mood: .idle, size: 30, animated: false)
                        .frame(width: 34, height: 34)
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(chat.title)
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                        Text(chat.agent?.name ?? "")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(chat.agent?.color ?? Theme.muted)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Capsule().fill((chat.agent?.color ?? Theme.muted).opacity(0.14)))
                    }
                    Text(hit.snippet)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 16)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(chat.updatedAt.formatted(.relative(presentation: .named)))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.faint)
                    Text("\(chat.messages.filter { $0.role != .tool }.count) Nachr.\(cost > 0 ? " · " + (cost < 0.01 ? "< 0,01 $" : cost.formatted(.number.precision(.fractionLength(2))) + " $") : "")")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.faint)
                        .monospacedDigit()
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.035)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Öffnen", systemImage: "bubble.left") { open(chat) }
            Divider()
            Button("Chat löschen …", systemImage: "trash", role: .destructive) { chatToDelete = chat }
                .disabled(chat.agent.map { runtime.isBusy($0.id) } ?? false)
        }
    }

    /// ~120 characters around the first match.
    static func snippet(_ text: String, around query: String) -> String {
        guard let range = text.range(of: query, options: .caseInsensitive) else { return text }
        let start = text.index(range.lowerBound, offsetBy: -50, limitedBy: text.startIndex) ?? text.startIndex
        let end = text.index(range.upperBound, offsetBy: 70, limitedBy: text.endIndex) ?? text.endIndex
        return (start > text.startIndex ? "…" : "") + text[start..<end] + (end < text.endIndex ? "…" : "")
    }
}
