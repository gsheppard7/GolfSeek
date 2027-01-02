import GolfSeekCore
import SwiftUI

/// The putt read. The map above it shows the slope and the roll.
struct GreenCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: 12) {
            if let putt = model.putt {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(feet(putt.distanceM)) putt · \(climb(putt.riseM))")
                            .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        Text(aim(putt)).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.7)
                        Text("Hit it like \(feet(putt.flatRollM)) on a flat green").font(.subheadline)
                    }
                    Spacer()
                    Button { model.rollPutt() } label: {
                        Image(systemName: "play.fill").font(.title3).frame(width: 48, height: 48)
                            .background(.white.opacity(0.12), in: .circle)
                    }
                    .accessibilityLabel("Roll this putt")
                }
                HStack {
                    ForEach(putt.trials.filter { Self.names[$0.name] != nil }, id: \.name) { trial in
                        VStack(spacing: 0) {
                            Text(result(trial)).font(.headline).monospacedDigit()
                                .foregroundStyle(trial.outcome == .holed ? .fairway : .white)
                                .lineLimit(1).minimumScaleFactor(0.7)
                            Text(Self.names[trial.name]!).font(.caption2).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .accessibilityElement(children: .combine)
                    }
                }
            } else {
                Text(model.puttProblem ?? "Tap the map where your ball is").font(.headline)
                    .foregroundStyle(model.puttProblem == nil ? .white : .hazard)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Picker("Tap to move", selection: $model.puttTap) {
                Text("Move ball").tag(AppModel.PuttTap.ball)
                Text("Move hole").tag(AppModel.PuttTap.cup)
            }
            .pickerStyle(.segmented)
            HStack(spacing: 6) {
                Text("Putts taken").font(.subheadline)
                Spacer()
                ForEach(1...4, id: \.self) { n in
                    Button("\(n)") { model.finishHole(putts: n) }
                        .font(.headline.monospacedDigit()).frame(width: 48, height: 44)
                        .background(.white.opacity(0.1), in: .rect(cornerRadius: 12))
                        .accessibilityLabel("Finished with \(n) putt\(n == 1 ? "" : "s")")
                }
            }
            .buttonStyle(.plain)
            HStack {
                Text("Practice read from 1 m terrain data, not a surveyed green.")
                    .font(.caption2).foregroundStyle(.secondary)
                Spacer()
                if model.cups[model.hole] != nil { Button("Reset hole") { model.resetCup() }.font(.caption) }
            }
        }
    }

    private static let names = ["soft": "5% soft", "firm": "5% firm", "left": "1.5° left", "right": "1.5° right"]

    private func feet(_ m: Double) -> String { "\(Int((m / 0.3048).rounded())) ft" }

    private func climb(_ m: Double) -> String {
        let inches = Int((abs(m) / 0.0254).rounded())
        return inches == 0 ? "level" : "\(inches) in \(m > 0 ? "uphill" : "downhill")"
    }

    private func result(_ t: PuttRead.Trial) -> String {
        switch t.outcome {
        case .holed: "In"
        case .stopped: "\(feet(t.remainingM ?? 0)) left"
        case .offGreen, .edge: "Off edge"
        case .timeLimit: "Rolls on"
        }
    }

    /// Same wording as the web green reader.
    private func aim(_ r: PuttRead) -> String {
        let m = abs(r.offsetM), side = r.offsetM > 0 ? "right" : "left"
        if r.breaks == .straight || m < 0.025 { return "Aim center" }
        if m < 0.065 { return "Aim \(side) edge" }
        if m < 0.135 { return "Aim 1 cup outside \(side)" }
        if m < 0.22 { return "Aim 2 cups outside \(side)" }
        if m < 0.305 { return "Aim 3 cups outside \(side)" }
        let half = (m / 0.3048 * 2).rounded() / 2
        return "Aim \(half == half.rounded() ? String(Int(half)) : String(format: "%.1f", half)) ft outside \(side)"
    }
}
