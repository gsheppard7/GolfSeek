import GolfSeekCore
import SwiftUI

/// The scorecard, and every shot logged along the way.
struct RoundView: View {
    @Environment(AppModel.self) private var model
    @AppStorage("tees") private var tees = ""
    @State private var showingShots = false
    @State private var confirming = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Show", selection: $showingShots) {
                        Text("Scorecard").tag(false)
                        Text("Shots").tag(true)
                    }
                    .pickerStyle(.segmented)
                }
                .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                if showingShots { ShotList() } else { card }
            }
            .navigationTitle("Round")
            .toolbar {
                if !showingShots, model.scoreLine != nil { Button("New round") { confirming = true } }
            }
            .confirmationDialog("Start a new round?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Clear this scorecard", role: .destructive) { model.newRound() }
            } message: {
                Text("Your logged shots stay, so your bag can still learn from them.")
            }
        }
    }

    @ViewBuilder private var card: some View {
        let sets = model.scorecard?.teeSets ?? [], tee = sets.first { $0.id == tees } ?? sets.first
        Section {
            LabeledContent("Score") {
                Text(model.scoreLine ?? "Not started").font(.title3.bold().monospacedDigit()).foregroundStyle(.white)
            }
            if !model.round.scores.isEmpty {
                LabeledContent("Putts", value: "\(model.round.scores.values.map(\.putts).reduce(0, +))")
            }
            Picker("Tees", selection: Binding(get: { tee?.id ?? "" }, set: { tees = $0 })) {
                ForEach(sets) { Text($0.name).tag($0.id) }
            }
        } footer: {
            Text("Tees change the yardages listed here. The caddie starts from one mapped tee per hole, so tap the map if you play another.")
        }
        ForEach([("Front nine", 1...9), ("Back nine", 10...18)], id: \.0) { title, range in
            Section(title) {
                ForEach((model.scorecard?.holes ?? []).filter { range.contains($0.hole) }) { h in
                    Button { model.scoring = h.hole } label: { row(h, yards: tee.flatMap { h.yards?[$0.id] }) }
                        .accessibilityLabel("Hole \(h.hole) score")
                }
            }
        }
    }

    private func row(_ h: Scorecard.Hole, yards: Int?) -> some View {
        HStack {
            Text("\(h.hole)").font(.headline.monospacedDigit()).frame(width: 28, alignment: .leading)
            VStack(alignment: .leading) {
                Text("Par \(h.par.map(String.init) ?? "–")").fontWeight(.semibold)
                Text([yards.map { "\($0) yd" }, h.mensHandicap.map { "handicap \($0)" }].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if let score = model.round.scores[h.hole] {
                VStack(alignment: .trailing) {
                    Text("\(score.strokes)").font(.title3.bold().monospacedDigit())
                        .foregroundStyle(h.par.map { score.strokes < $0 } == true ? .fairway : .white)
                    Text("\(score.putts) putt\(score.putts == 1 ? "" : "s")").font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text("–").foregroundStyle(.secondary)
            }
        }
        .foregroundStyle(.white)
        .contentShape(Rectangle())
    }
}

struct ScoreEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let hole: Int
    @State private var score = Round.Score(strokes: 4, putts: 2)

    var body: some View {
        NavigationStack {
            Form {
                Stepper(value: $score.strokes, in: 1...20) {
                    LabeledContent("Score") { Text("\(score.strokes)").font(.title2.bold().monospacedDigit()).foregroundStyle(.white) }
                }
                Stepper(value: $score.putts, in: 0...10) { LabeledContent("Putts", value: "\(score.putts)") }
                if score.putts > score.strokes { Text("Putts can't be more than the score.").foregroundStyle(.hazard) }
                if model.round.scores[hole] != nil {
                    Button("Clear this hole", role: .destructive) {
                        model.setScore(nil, hole: hole)
                        dismiss()
                    }
                }
            }
            .navigationTitle("Hole \(hole)" + (model.scorecard?.holes.first { $0.hole == hole }?.par.map { " · Par \($0)" } ?? ""))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Button("Save") {
                    model.setScore(score, hole: hole)
                    dismiss()
                }
                .disabled(score.putts > score.strokes)
            }
        }
        .presentationDetents([.medium])
        .onAppear {
            score = model.round.scores[hole]
                ?? .init(strokes: model.scorecard?.holes.first { $0.hole == hole }?.par ?? 4, putts: 2)
        }
    }
}

private struct ShotList: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.shots.isEmpty {
            ContentUnavailableView("No shots yet", systemImage: "figure.golf",
                                   description: Text("Log where a shot ended up on the Play tab."))
                .listRowBackground(Color.clear)
        } else {
            calibration
            Section("Shots") {
                let recent = Array(model.shots.reversed())
                ForEach(recent) { shot in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(shot.clubName).fontWeight(.semibold)
                            Spacer()
                            if let yards = shot.distanceYd { Text("\(Int(yards.rounded())) yd").monospacedDigit() }
                        }
                        Text("Hole \(shot.hole), shot \(shot.shotNumber) · \(shot.startLie.label) to \(shot.endLie.label.lowercased())\(shot.mishit ? " · mishit" : "")")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                .onDelete { rows in model.deleteShots(Set(rows.map { recent[$0].id })) }
            }
        }
    }

    @ViewBuilder private var calibration: some View {
        let c = model.calibration
        Section {
            ForEach(c.clubs) { row in
                LabeledContent {
                    if row.ready {
                        Text("\(Int(row.currentCarry)) → \(Int(row.suggestedCarry.rounded())) carry").monospacedDigit()
                    } else {
                        Text("\(row.cleanShots) of \(Calibration.minimumClubShots) shots")
                    }
                } label: {
                    Text(row.name)
                }
            }
            if c.biasReady {
                LabeledContent("Side miss", value: String(format: "%.1f → %.1f yd", c.currentBias, c.suggestedBias))
            }
            Button("Update my bag") { model.applyCalibration() }.disabled(!c.hasSuggestions)
        } header: {
            Text("From your shots")
        } footer: {
            Text("Log \(Calibration.minimumClubShots) or more clean full shots with a club to adjust its distance. Your bag only changes when you tap Update.")
        }
    }
}
