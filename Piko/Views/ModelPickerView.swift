import SwiftUI

/// Glass popover from the chat header: provider tabs, Auto card, model cards with ratings and prices, effort.
struct ModelPickerView: View {
    @Bindable var agent: Agent
    /// Tab: Claude or OpenAI. Under Claude, `subscription` switches between API key and Claude (Abo).
    @State private var provider: Provider
    @State private var subscription: Bool

    init(agent: Agent) {
        self.agent = agent
        let current = ModelCatalog.provider(for: agent.modelID)
        _provider = State(initialValue: current == .openai ? .openai : .anthropic)
        _subscription = State(initialValue: current == .claudeCode)
    }

    private var shownProvider: Provider {
        provider == .anthropic && subscription ? .claudeCode : provider
    }

    /// One card per model line, its versions newest first.
    private var families: [[AIModel]] {
        var order: [String] = []
        var groups: [String: [AIModel]] = [:]
        for model in ModelCatalog.all where model.provider == shownProvider {
            if groups[model.family] == nil { order.append(model.family) }
            groups[model.family, default: []].append(model)
        }
        return order.compactMap { groups[$0] }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                Text("Modell für \(agent.name)")
                    .font(.display(17, .medium))
                    .foregroundStyle(Theme.textStrong)
                Spacer()
                providerTabs
            }

            if provider == .anthropic {
                SegmentedPicker(selection: $subscription, options: [(false, String(localized: "Mit API-Key")), (true, String(localized: "Mit Claude-Abo"))])
            }

            autoCard
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(families, id: \.first!.id) { versions in
                    ModelCard(versions: versions, selectedID: agent.modelID) { id in
                        agent.modelID = id
                    }
                }
            }
            Rectangle().fill(Theme.hairline).frame(height: 1)

            VStack(alignment: .leading, spacing: 10) {
                Text("Gründlichkeit")
                    .font(.display(15, .medium))
                    .foregroundStyle(Theme.textStrong)
                HStack(spacing: 8) {
                    ForEach(Array(Effort.allCases.enumerated()), id: \.element) { index, effort in
                        effortButton(effort, dropSize: [11, 13, 17, 21][index])
                    }
                }
                Text("Je gründlicher, desto länger denkt \(agent.name) nach und desto mehr kostet die Antwort. Gilt ab der nächsten Nachricht.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(20)
        .frame(width: 548)
        .animation(Theme.easeEnter, value: agent.modelID)
        .animation(Theme.easeEnter, value: agent.effortRaw)
    }

    private var providerTabs: some View {
        HStack(spacing: 0) {
            ForEach(Provider.keyed) { item in
                let on = provider == item
                Button {
                    provider = item
                } label: {
                    HStack(spacing: 8) {
                        ProviderLogo(provider: item, size: 14)
                        Text(item.displayName)
                    }
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(on ? Theme.text : Theme.secondary)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(on ? Theme.raisedHover : .clear))
                    .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.card))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Theme.hairline))
        .animation(Theme.easeEnter, value: provider)
    }

    private var autoCard: some View {
        let on = agent.modelID == ModelCatalog.autoID
        return Button {
            agent.modelID = ModelCatalog.autoID
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.secondary)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.raised))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Auto")
                        .font(.display(15, .medium))
                        .foregroundStyle(Theme.textStrong)
                    Text("Piko wählt pro Nachricht: kurze Fragen → günstiges Modell, Analysen und Code → starkes Modell. Anbieter wie dein Standardmodell (\(ModelCatalog.provider(for: ModelCatalog.resolve(ModelCatalog.autoID)).companyName)).")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                if on {
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.accent)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? Theme.raised : Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.accent.opacity(0.7) : Theme.hairline, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressableStyle())
    }

    private func effortButton(_ effort: Effort, dropSize: CGFloat) -> some View {
        let on = agent.effort == effort
        return Button {
            agent.effort = effort
        } label: {
            VStack(spacing: 6) {
                Spacer(minLength: 0)
                Image(systemName: "drop.fill")
                    .font(.system(size: dropSize))
                Text(effort.label)
                    .font(.system(size: 13, weight: .medium))
            }
            .foregroundStyle(on ? Theme.text : Theme.muted)
            .padding(.bottom, 12)
            .frame(maxWidth: .infinity)
            .frame(height: 64)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? Theme.raised : .clear))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? Theme.accent.opacity(0.7) : Theme.hairline, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One model line ("Opus") with a version menu ("5.5", "5", …). Picking a version selects it.
private struct ModelCard: View {
    let versions: [AIModel]
    let selectedID: String
    let pick: (String) -> Void
    @State private var shownID: String?

    private var model: AIModel {
        versions.first { $0.id == (shownID ?? selectedID) } ?? versions[0]
    }
    private var selected: Bool { versions.contains { $0.id == selectedID } }

    private func price(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0...2))) + " $"
    }

    var body: some View {
        let color = Color(hex: model.colorHex)
        Button { pick(model.id) } label: {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    GhostView(color: color, mood: .idle, size: 22, animated: false)
                        .frame(width: 24, height: 24)
                    Text(model.family)
                        .font(.display(16, .medium))
                        .foregroundStyle(Theme.textStrong)
                    if versions.count == 1, !model.version.isEmpty {
                        Text(model.version)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Theme.secondary)
                    }
                    Spacer(minLength: 0)
                    if selected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.accent)
                    }
                    if versions.count > 1 {
                        // Room for the version menu laid over the card.
                        Color.clear.frame(width: 58, height: 1)
                    } else {
                        ProviderLogo(provider: model.provider, size: 14)
                    }
                }
                Text(model.blurb)
                    .font(.system(size: 13))
                    .lineSpacing(1.5)
                    .foregroundStyle(Theme.secondary)
                    .frame(minHeight: 36, alignment: .topLeading)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 12) {
                    Rating(symbol: "bolt", value: model.power, help: "Stärke")
                    Rating(symbol: "gauge.with.needle", value: model.speed, help: "Tempo")
                    Rating(symbol: "dollarsign", value: model.thrift, help: "Günstig")
                }
                VStack(alignment: .leading, spacing: 1) {
                    if model.provider == .claudeCode {
                        Text("Im Claude-Abo enthalten")
                        Text("zählt aufs 5-Std.- und Wochenlimit")
                    } else {
                        Text("\(price(model.inputPerMTok)) / \(price(model.outputPerMTok)) je 1 Mio. Tokens")
                            .help("Eingabe / Ausgabe")
                        Text("≈ \(model.typicalAnswerCost.formatted(.number.precision(.significantDigits(1...2)))) $ pro typische Antwort")
                    }
                }
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(selected ? Theme.raised : Theme.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(selected ? Theme.accent.opacity(0.7) : Theme.hairline, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressableStyle())
        .overlay(alignment: .topTrailing) {
            if versions.count > 1 { versionMenu.padding(.top, 12).padding(.trailing, 12) }
        }
        .accessibilityLabel("\(model.name): \(model.blurb)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

extension ModelCard {
    private var versionMenu: some View {
        Menu {
            ForEach(versions) { version in
                Button {
                    shownID = version.id
                    pick(version.id)
                } label: {
                    if version.id == selectedID {
                        Label(version.version, systemImage: "checkmark")
                    } else {
                        Text(version.version)
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(model.version)
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
            }
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 8)
            .frame(height: 24)
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.raisedHover))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Theme.hairline))
            .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Version wählen")
        .accessibilityLabel("Version von \(model.family): \(model.version)")
    }
}

private struct Rating: View {
    let symbol: String
    let value: Int
    let help: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: symbol)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(Theme.muted)
                .frame(width: 12)
            ForEach(1...5, id: \.self) { index in
                Circle()
                    .fill(index <= value ? Theme.secondary : Theme.raisedHover)
                    .frame(width: 5, height: 5)
            }
        }
        .help("\(help): \(value) von 5")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(help): \(value) von 5")
    }
}
