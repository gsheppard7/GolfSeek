import GolfSeekCore
import SwiftUI

/// Two ways to play a hole, or all 18 at once. Answers update as clubs change.
struct PlanView: View {
    @Environment(AppModel.self) private var model
    @State private var wholeRound = false
    @State private var camera = MapCamera()
    @State private var topHeight: CGFloat = 0
    @State private var panelHeight: CGFloat = 0
    @State private var replay: Replay?

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if !wholeRound {
                    CourseMap(insets: EdgeInsets(top: geo.safeAreaInsets.top + topHeight, leading: 0,
                                                 bottom: geo.safeAreaInsets.bottom + panelHeight, trailing: 0),
                              planning: true, camera: $camera)
                }
                VStack(spacing: 8) {
                    VStack(spacing: 6) {
                        Picker("Show", selection: $wholeRound) {
                            Text("This hole").tag(false)
                            Text("All 18").tag(true)
                        }
                        .pickerStyle(.segmented)
                        if !wholeRound { holeStepper }
                    }
                    .padding(8)
                    .background(.ultraThinMaterial, in: .rect(cornerRadius: 18))
                    .padding(.horizontal, 12)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { topHeight = $0 }
                    if wholeRound {
                        RoundPlan { wholeRound = false }
                    } else {
                        Spacer(minLength: 0)
                        HolePlanCard { replay = model.planReplay }
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { panelHeight = $0 }
                    }
                }
            }
        }
        .fullScreenCover(item: $replay) { shown in
            if let course = model.course, let texture = model.texture {
                ReplayView(course: course, texture: texture, replay: shown)
            }
        }
        .onAppear { model.openPlan() }
        .onChange(of: model.hole) { model.openPlan() }
    }

    private var holeStepper: some View {
        HStack {
            Button { model.select(hole: model.hole - 1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 40) }
                .accessibilityLabel("Previous hole")
            Spacer()
            Text("Hole \(model.hole)" + (model.par.map { " · Par \($0)" } ?? "")).font(.headline)
            Spacer()
            Button { model.select(hole: model.hole + 1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 40) }
                .accessibilityLabel("Next hole")
        }
    }
}

private struct HolePlanCard: View {
    @Environment(AppModel.self) private var model
    let watch: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let problem = model.planProblem {
                Text(problem).font(.subheadline).foregroundStyle(.hazard)
            }
            row("A", .fairway, \.a, model.comparison?.a, best: model.comparison?.aIsBest == true)
            Divider()
            row("B", .planB, \.b, model.comparison?.b, best: model.comparison?.aIsBest == false)
            HStack {
                Text("\(AppModel.planTrials) simulated holes each. Dots are tee shots.")
                    .font(.caption2).foregroundStyle(.secondary)
                Spacer()
                Button("Watch", systemImage: "play.fill", action: watch).font(.subheadline.weight(.semibold)).frame(minHeight: 40)
                    .accessibilityLabel("Watch a typical hole in 3D")
                if model.savedPlans[model.hole] == model.plans {
                    Label("Saved", systemImage: "checkmark").font(.subheadline).foregroundStyle(.secondary).frame(minHeight: 40)
                } else {
                    Button("Save plan") { model.savePlan() }.font(.subheadline.weight(.semibold)).frame(minHeight: 40)
                }
            }
        }
        .padding(14)
        .background(.regularMaterial, in: .rect(cornerRadius: 24))
        .padding(.horizontal, 8).padding(.bottom, 6)
    }

    private func row(_ name: String, _ color: Color, _ key: WritableKeyPath<PlanChoice, PlanChoice.Side>,
                     _ plan: HolePlan?, best: Bool) -> some View {
        let side = model.plans[keyPath: key]
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Plan \(name)").font(.headline).foregroundStyle(color)
                if best { Text("Better").font(.caption.bold()).padding(.horizontal, 7).padding(.vertical, 2).background(color.opacity(0.25), in: .capsule) }
                Spacer()
                if let mean = plan?.stats.mean {
                    Text(mean, format: .number.precision(.fractionLength(2))).font(.title2.bold().monospacedDigit())
                    Text("avg").font(.caption).foregroundStyle(.secondary)
                }
            }
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(Array(side.clubs.enumerated()), id: \.offset) { i, id in
                        Menu {
                            ForEach(model.flightClubs) { c in Button(c.name) { model.edit(key) { $0.clubs[i] = c.id } } }
                            if side.clubs.count > 1 {
                                Divider()
                                Button("Remove", role: .destructive) { model.edit(key) { _ = $0.clubs.remove(at: i) } }
                            }
                        } label: {
                            chip("\(i + 1). \(model.clubName(id))")
                        }
                        .accessibilityLabel("Plan \(name) shot \(i + 1), \(model.clubName(id))")
                    }
                    if side.clubs.count < 4 {
                        Menu {
                            ForEach(model.flightClubs) { c in Button(c.name) { model.edit(key) { $0.clubs.append(c.id) } } }
                        } label: {
                            Image(systemName: "plus").frame(width: 40, height: 40).background(.white.opacity(0.1), in: .rect(cornerRadius: 10))
                        }
                        .accessibilityLabel("Add a shot to plan \(name)")
                    }
                    Button { model.edit(key) { $0.aim = $0.aim == .pin ? .fairway : .pin } } label: {
                        chip(side.aim == .pin ? "At the pin" : "Safest line")
                    }
                    .accessibilityHint("Switches the aim")
                }
            }
            .scrollIndicators(.hidden)
            if let plan {
                let s = plan.stats
                Text("Usually \(s.p25 ?? 0)–\(s.p75 ?? 0), worst \(s.worst ?? 0) · \(percent(plan.teeShare(.fairway))) fairway · \(percent(Double(s.penaltyHoles) / Double(plan.trials.count))) with a penalty")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func chip(_ text: String) -> some View {
        Text(text).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
            .padding(.horizontal, 12).frame(height: 40).background(.white.opacity(0.1), in: .rect(cornerRadius: 10))
    }

    private func percent(_ v: Double) -> String { "\(Int((v * 100).rounded()))%" }
}

private struct RoundPlan: View {
    @Environment(AppModel.self) private var model
    let open: () -> Void

    var body: some View {
        List {
            if let holes = model.projection {
                let means = holes.compactMap { $0.plans.first?.stats.mean }, total = means.reduce(0, +)
                let par = holes.compactMap(\.par).reduce(0, +)
                Section {
                    LabeledContent("Average round") {
                        Text("\(String(format: "%.1f", total)) (\(String(format: "%+.1f", total - Double(par))))")
                            .font(.title3.bold().monospacedDigit()).foregroundStyle(.white)
                    }
                } footer: {
                    Text("Model estimate from your bag. Each hole is capped at double bogey, and putts are odds by distance.")
                }
                Section("Best opening on each hole") {
                    ForEach(holes) { h in
                        Button {
                            model.openPlan(from: h)
                            open()
                        } label: {
                            HStack {
                                Text("\(h.hole)").font(.headline.monospacedDigit()).frame(width: 28, alignment: .leading)
                                VStack(alignment: .leading) {
                                    Text(h.plans.first?.name ?? "No plan").fontWeight(.semibold)
                                    Text("Par \(h.par.map(String.init) ?? "–") · \(Int((h.distanceM / yardM).rounded())) yd")
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if let mean = h.plans.first?.stats.mean {
                                    Text(mean, format: .number.precision(.fractionLength(2))).monospacedDigit()
                                }
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                            }
                            .foregroundStyle(.white)
                            .contentShape(Rectangle())
                        }
                    }
                }
            } else {
                ProgressView("Playing 18 holes").frame(maxWidth: .infinity)
            }
        }
        .task { await model.projectRound() }
    }
}
