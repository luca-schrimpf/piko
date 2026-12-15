import SwiftData
import SwiftUI

/// "Automationen": recurring tasks per agent. List on the left, editor on the right.
struct AutomationsView: View {
    @Environment(\.modelContext) private var context
    @Environment(Scheduler.self) private var scheduler
    @Query(sort: \Schedule.createdAt) private var schedules: [Schedule]
    @Query(sort: \Agent.sortIndex) private var agents: [Agent]
    @State private var selectedID: UUID?
    var openChat: (Agent) -> Void

    private var selected: Schedule? { schedules.first { $0.id == selectedID } ?? schedules.first }

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Automationen")
                        .font(.display(15, .black))
                        .foregroundStyle(Theme.textStrong)
                    Spacer()
                    Button {
                        add()
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(width: 32, height: 32)
                            .glassEffect(.regular.interactive(), in: .circle)
                    }
                    .buttonStyle(.plain)
                    .help("Neue Automation")
                    .accessibilityLabel("Neue Automation")
                }
                .padding(.horizontal, 6)

                if schedules.isEmpty {
                    VStack(spacing: 10) {
                        GhostView(color: Theme.accent, mood: .sleeping, size: 44)
                        Text("Noch keine Automationen.\nLeg eine an, z. B. ein Morgen-Briefing um 8 Uhr.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 40)
                } else {
                    ScrollView {
                        VStack(spacing: 4) {
                            ForEach(schedules) { schedule in
                                row(schedule)
                            }
                        }
                    }
                    .scrollIndicators(.never)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .frame(width: 330)
            .frame(maxHeight: .infinity, alignment: .top)
            .frostedPanel()

            if let selected {
                ScheduleEditor(schedule: selected, agents: agents, openChat: openChat)
                    .id(selected.id)
            } else {
                Color.clear.frostedPanel()
            }
        }
    }

    private func row(_ schedule: Schedule) -> some View {
        let on = schedule.id == selected?.id
        let isRunning = scheduler.running.contains(schedule.id)
        return Button {
            selectedID = schedule.id
        } label: {
            HStack(spacing: 10) {
                if let agent = schedule.agent {
                    GhostView(agent: agent, mood: isRunning ? .writing : (schedule.isEnabled ? .idle : .sleeping), size: 30, animated: isRunning)
                        .frame(width: 34, height: 34)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(schedule.title)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(schedule.isEnabled ? Theme.text : Theme.muted)
                        .lineLimit(1)
                    Text(isRunning ? "läuft gerade …" : "\(schedule.agent?.name ?? "?") · \(schedule.summary)")
                        .font(.system(size: 12))
                        .foregroundStyle(isRunning ? Theme.ready : Theme.faint)
                        .lineLimit(1)
                }
                Spacer()
                if schedule.lastFailed {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(Theme.error)
                        .help("Letzter Lauf hat nicht geklappt")
                } else if !schedule.isEnabled {
                    Text("pausiert")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(Theme.faint)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? Color.white.opacity(0.08) : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func add() {
        let schedule = Schedule(title: "Neue Automation", prompt: "")
        context.insert(schedule)
        schedule.agent = agents.first { $0.isMain } ?? agents.first
        schedule.isEnabled = false
        try? context.save()
        selectedID = schedule.id
    }
}

private struct ScheduleEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(Scheduler.self) private var scheduler
    @Bindable var schedule: Schedule
    let agents: [Agent]
    var openChat: (Agent) -> Void
    @State private var confirmDelete = false

    private var time: Binding<Date> {
        Binding {
            Calendar.current.date(bySettingHour: schedule.hour, minute: schedule.minute, second: 0, of: .now) ?? .now
        } set: { date in
            let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
            schedule.hour = parts.hour ?? 8
            schedule.minute = parts.minute ?? 0
            changed()
        }
    }

    private var canEnable: Bool {
        !schedule.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && schedule.agent != nil
    }

    var body: some View {
        let isRunning = scheduler.running.contains(schedule.id)
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 14) {
                    if let agent = schedule.agent {
                        GhostView(agent: agent, mood: isRunning ? .writing : .idle, size: 48)
                            .frame(width: 54, height: 54)
                    }
                    TextField("Name", text: $schedule.title)
                        .textFieldStyle(.plain)
                        .font(.display(22, .black))
                        .foregroundStyle(Theme.textStrong)
                        .onSubmit(changed)
                    Spacer()
                    Toggle("Aktiv", isOn: Binding {
                        schedule.isEnabled
                    } set: { on in
                        schedule.isEnabled = on && canEnable
                        changed()
                    })
                    .toggleStyle(.switch)
                    .disabled(!canEnable && !schedule.isEnabled)
                    .help(canEnable ? "Automation an- oder ausschalten" : "Erst Agent und Auftrag festlegen")
                }

                field("Agent") {
                    Picker("Agent", selection: Binding {
                        schedule.agent?.id
                    } set: { id in
                        schedule.agent = agents.first { $0.id == id }
                        changed()
                    }) {
                        ForEach(agents) { agent in
                            Text(agent.name).tag(Optional(agent.id))
                        }
                    }
                    .labelsHidden()
                    .frame(maxWidth: 260)
                }

                field("Auftrag", hint: "Was der Agent jedes Mal tun soll – so, als würdest du ihm schreiben.") {
                    TextEditor(text: $schedule.prompt)
                        .font(.system(size: 14))
                        .scrollContentBackground(.hidden)
                        .padding(10)
                        .frame(minHeight: 110)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.035)))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.white.opacity(0.08)))
                        .onChange(of: schedule.prompt) { _, value in
                            if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, schedule.isEnabled {
                                schedule.isEnabled = false
                                changed()
                            }
                        }
                }

                field("Wann") {
                    VStack(alignment: .leading, spacing: 12) {
                        Picker("Rhythmus", selection: Binding {
                            schedule.kind
                        } set: {
                            schedule.kind = $0
                            changed()
                        }) {
                            ForEach(ScheduleKind.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(maxWidth: 380)

                        HStack(spacing: 12) {
                            switch schedule.kind {
                            case .daily:
                                DatePicker("Uhrzeit", selection: time, displayedComponents: .hourAndMinute)
                            case .weekly:
                                Picker("Tag", selection: Binding {
                                    schedule.weekday
                                } set: {
                                    schedule.weekday = $0
                                    changed()
                                }) {
                                    // Monday first, like a German calendar.
                                    ForEach([2, 3, 4, 5, 6, 7, 1], id: \.self) { day in
                                        Text(Calendar.current.weekdaySymbols[day - 1]).tag(day)
                                    }
                                }
                                .frame(maxWidth: 200)
                                DatePicker("um", selection: time, displayedComponents: .hourAndMinute)
                            case .interval:
                                Picker("Alle", selection: Binding {
                                    schedule.intervalMinutes
                                } set: {
                                    schedule.intervalMinutes = $0
                                    changed()
                                }) {
                                    ForEach([15, 30, 60, 120, 240, 480, 720], id: \.self) { minutes in
                                        Text(minutes < 60 ? "\(minutes) Minuten" : "\(minutes / 60) Stunden").tag(minutes)
                                    }
                                }
                                .frame(maxWidth: 220)
                            }
                        }
                        .fixedSize()
                    }
                }

                Toggle("Mitteilung mit dem Ergebnis schicken", isOn: $schedule.notify)
                    .toggleStyle(.checkbox)

                field("Status") {
                    VStack(alignment: .leading, spacing: 6) {
                        statusLine("calendar", schedule.isEnabled
                                   ? "Nächster Lauf: \(schedule.nextRunAt?.formatted(date: .abbreviated, time: .shortened) ?? "–")"
                                   : "Ausgeschaltet")
                        if schedule.agent?.status == .paused {
                            statusLine("pause.circle", "\(schedule.agent?.name ?? "Der Agent") ist pausiert – Läufe werden übersprungen.")
                        }
                        if let last = schedule.lastRunAt {
                            statusLine(schedule.lastFailed ? "exclamationmark.triangle" : "checkmark.circle",
                                       "Zuletzt: \(last.formatted(date: .abbreviated, time: .shortened))")
                            if !schedule.lastResult.isEmpty {
                                Text(schedule.lastResult)
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(schedule.lastFailed ? Theme.error : Theme.secondary)
                                    .lineLimit(4)
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.035)))
                                    .textSelection(.enabled)
                            }
                        }
                    }
                }

                HStack(spacing: 10) {
                    Button(isRunning ? "Läuft …" : "Jetzt ausführen", systemImage: "play.fill") {
                        scheduler.run(schedule)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(isRunning || !canEnable)
                    if let agent = schedule.agent, schedule.lastRunAt != nil {
                        Button("Chat öffnen", systemImage: "bubble.left") { openChat(agent) }
                            .buttonStyle(.bordered)
                    }
                    Spacer()
                    Button("Löschen", systemImage: "trash", role: .destructive) { confirmDelete = true }
                        .buttonStyle(.bordered)
                }
            }
            .padding(28)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .scrollIndicators(.never)
        .frostedPanel()
        .confirmationDialog("„\(schedule.title)“ löschen?", isPresented: $confirmDelete) {
            Button("Löschen", role: .destructive) {
                context.delete(schedule)
                try? context.save()
            }
        } message: {
            Text("Der Chat mit den bisherigen Ergebnissen bleibt erhalten.")
        }
        .onDisappear { try? context.save() }
    }

    private func changed() {
        schedule.reschedule()
        try? context.save()
    }

    private func field<Content: View>(_ title: String, hint: String? = nil, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.display(14, .black))
                .foregroundStyle(Theme.textStrong)
            if let hint {
                Text(hint)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.muted)
            }
            content()
        }
    }

    private func statusLine(_ icon: String, _ text: String) -> some View {
        Label(text, systemImage: icon)
            .font(.system(size: 13))
            .foregroundStyle(Theme.secondary)
    }
}
