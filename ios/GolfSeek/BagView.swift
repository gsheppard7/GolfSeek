import GolfSeekCore
import SwiftUI

struct BagView: View {
    @Environment(AppModel.self) private var model
    @State private var adding = false
    @State private var deleting = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(model.flightClubs) { club in
                        NavigationLink(value: club.id) {
                            LabeledContent(club.name) {
                                Text("\(Int(club.typicalCarryYd ?? 0))").font(.body.bold().monospacedDigit())
                                    .foregroundStyle(.white)
                                + Text(" carry  ·  \(Int(club.maxCarryYd ?? 0)) max").monospacedDigit()
                            }
                        }
                    }
                } footer: {
                    Text("Carry yards. The caddie works out ball speed from these.")
                }
                Section("Usual miss") { MissEditor() }
            }
            .navigationTitle("Bag")
            .toolbar {
                Menu {
                    ForEach(model.golfers) { g in
                        Button { model.switchTo(g) } label: {
                            if g.id == model.player.id { Label(g.name, systemImage: "checkmark") } else { Text(g.name) }
                        }
                    }
                    Divider()
                    Button("New golfer", systemImage: "plus") { adding = true }
                    if model.golfers.count > 1 {
                        Button("Delete \(model.player.name)", systemImage: "trash", role: .destructive) { deleting = true }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "person.crop.circle")
                        Text(model.player.name).lineLimit(1)
                    }
                }
                .accessibilityLabel("Golfer, \(model.player.name)")
            }
            .sheet(isPresented: $adding) { NewGolfer() }
            .confirmationDialog("Delete \(model.player.name)?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete golfer", role: .destructive) { model.deleteGolfer() }
            } message: {
                Text("Their bag, shots, scores and plans are removed from this phone.")
            }
            .navigationDestination(for: String.self) { ClubEditor(id: $0) }
        }
    }
}

private struct NewGolfer: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var driver = 230.0
    @State private var skill = Skill.mid

    var body: some View {
        NavigationStack {
            Form {
                TextField("Name", text: $name)
                Section {
                    LabeledContent("Driver carry", value: "\(Int(driver)) yd")
                    Slider(value: $driver, in: 100...380, step: 5) { Text("Driver carry") }
                    Picker("Skill", selection: $skill) { ForEach(Skill.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                } footer: {
                    Text("Every other club is estimated from the driver. Correct each one in the bag.")
                }
            }
            .navigationTitle("New golfer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        model.addGolfer(name: name.trimmingCharacters(in: .whitespaces), driverCarryYd: driver, skill: skill)
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct MissEditor: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let miss = model.player.miss ?? Miss()
        Stepper(value: binding(\.lateralBiasYd), in: -40...40, step: 1) {
            LabeledContent("Side", value: miss.lateralBiasYd == 0 ? "Straight"
                : "\(Int(abs(miss.lateralBiasYd))) yd \(miss.lateralBiasYd > 0 ? "right" : "left")")
        }
        Stepper(value: binding(\.distanceBiasYd), in: -40...40, step: 1) {
            LabeledContent("Length", value: miss.distanceBiasYd == 0 ? "Pin high"
                : "\(Int(abs(miss.distanceBiasYd))) yd \(miss.distanceBiasYd > 0 ? "long" : "short")")
        }
    }

    private func binding(_ key: WritableKeyPath<Miss, Double>) -> Binding<Double> {
        Binding {
            (model.player.miss ?? Miss())[keyPath: key]
        } set: { value in
            var miss = model.player.miss ?? Miss()
            miss[keyPath: key] = value
            model.player.miss = miss
            model.refresh()
        }
    }
}

private struct ClubEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var club: Club?

    var body: some View {
        Form {
            if club != nil {
                Section("Distance") {
                    row("Normal carry", \.typicalCarryYd)
                    row("Longest carry", \.maxCarryYd)
                    row("Normal total", \.typicalTotalYd)
                    row("Longest total", \.maxTotalYd)
                }
                Section("Pattern") {
                    row("Distance spread", \.carryStdYd)
                    row("Side spread", \.lateralStdYd)
                }
                if let problem {
                    Text(problem).foregroundStyle(.hazard)
                }
            }
        }
        .navigationTitle(club?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            Button("Save") {
                guard let club, let i = model.player.clubs.firstIndex(where: { $0.id == id }) else { return }
                model.player.clubs[i] = club
                model.refresh()
                dismiss()
            }
            .disabled(problem != nil)
        }
        .onAppear { club = club ?? model.player.clubs.first { $0.id == id } }
    }

    private var problem: String? {
        guard let c = club, let carry = c.typicalCarryYd, let top = c.maxCarryYd,
              let total = c.typicalTotalYd, let topTotal = c.maxTotalYd,
              let spread = c.carryStdYd, let side = c.lateralStdYd else { return "Fill in every distance." }
        guard carry > 0, carry <= 400, topTotal <= 450 else { return "Distances must be between 1 and 400 yards." }
        guard top >= carry else { return "Longest carry must be at least the normal carry." }
        guard total >= carry, topTotal >= max(top, total) else { return "Totals must be at least the carry." }
        guard spread >= 0, side >= 0 else { return "Spread can't be negative." }
        return nil
    }

    private func row(_ title: String, _ key: WritableKeyPath<Club, Double?>) -> some View {
        LabeledContent(title) {
            HStack(spacing: 4) {
                TextField("Yards", value: Binding(get: { club?[keyPath: key] }, set: { club?[keyPath: key] = $0 }),
                          format: .number.precision(.fractionLength(0...1)))
                    .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                Text("yd")
            }
        }
    }
}
