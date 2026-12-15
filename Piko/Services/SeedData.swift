import Foundation
import SwiftData

enum SeedData {
    /// Creates the main agent "Piko" on first launch.
    @discardableResult
    static func ensureMainAgent(in context: ModelContext) -> Agent? {
        let descriptor = FetchDescriptor<Agent>(predicate: #Predicate { $0.isMain })
        if let existing = try? context.fetch(descriptor).first { return existing }

        let piko = Agent(
            name: "Piko",
            role: "Hauptagent",
            systemPrompt: "Du bist Piko, der Hauptagent. Du beantwortest Fragen selbst oder leitest sie an den passenden Agenten weiter.",
            colorHex: "#5AA9FF",
            modelID: "claude-opus-5-5",
            effort: .medium,
            isMain: true,
            sortIndex: 0,
            monthlyBudgetUSD: 10
        )
        context.insert(piko)

        let chat = Chat(title: "Willkommen")
        context.insert(chat)
        chat.agent = piko

        let hello = Message(
            role: .assistant,
            text: "Hi, ich bin Piko! Frag mich alles – oder ich leite an Agenten weiter.\nLeg links mit + deine ersten Agenten und Ordner an."
        )
        context.insert(hello)
        hello.chat = chat

        try? context.save()
        return piko
    }
}
