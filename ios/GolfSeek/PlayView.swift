import GolfSeekCore
import SwiftUI

struct PlayView: View {
    @Environment(AppModel.self) private var model
    @State private var camera = MapCamera()
    @State private var expanded = false
    @State private var showingConditions = false
    @State private var replay: Replay?
    @State private var topHeight: CGFloat = 0
    @State private var panelHeight: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            ZStack {
                CourseMap(insets: EdgeInsets(top: geo.safeAreaInsets.top + topHeight, leading: 0,
                                             bottom: geo.safeAreaInsets.bottom + panelHeight, trailing: 0),
                          camera: $camera)
                VStack(spacing: 0) {
                    topBar.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { topHeight = $0 }
                    Spacer(minLength: 0)
                    panel(maxHeight: geo.size.height * 0.72)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                            // The map keeps its framing while the details are open.
                            if !expanded { panelHeight = height }
                        }
                }
            }
        }
        .sheet(isPresented: $showingConditions, onDismiss: model.refresh) { ConditionsView() }
        .fullScreenCover(item: $replay) { shown in
            if let course = model.course, let texture = model.texture {
                ReplayView(course: course, texture: texture, replay: shown)
            }
        }
        .sensoryFeedback(.selection, trigger: model.hole)
        .sensoryFeedback(.success, trigger: model.shots.count)
    }

    // MARK: Top bar

    private var topBar: some View {
        HStack(spacing: 4) {
            Button { model.select(hole: model.hole - 1) } label: {
                Image(systemName: "chevron.left").frame(width: 44, height: 48)
            }
            .accessibilityLabel("Previous hole")
            Menu {
                ForEach(1...model.holeCount, id: \.self) { h in Button("Hole \(h)") { model.select(hole: h) } }
            } label: {
                VStack(spacing: 1) {
                    Text("Hole \(model.hole)" + (model.par.map { " · Par \($0)" } ?? "")).font(.headline)
                    Text("Shot \(model.shotNumber)" + (model.scoreLine.map { " · \($0)" } ?? "")).font(.caption).foregroundStyle(.secondary)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
            }
            Button { model.select(hole: model.hole + 1) } label: {
                Image(systemName: "chevron.right").frame(width: 44, height: 48)
            }
            .accessibilityLabel("Next hole")
            Divider().frame(height: 28)
            Button { showingConditions = true } label: {
                HStack(spacing: 5) {
                    // Points where the wind is going, as seen on this map.
                    Image(systemName: "location.north.fill")
                        .rotationEffect(.degrees(model.windFromDeg + 180) + .radians(camera.rotation))
                        .opacity(model.windMph > 0 ? 1 : 0.35)
                    Text("\(Int(model.windMph.rounded()))").monospacedDigit() + Text(" mph").font(.caption)
                }
                .frame(minWidth: 78, minHeight: 48)
            }
            .accessibilityLabel("Wind \(Int(model.windMph.rounded())) miles per hour. Change conditions")
        }
        .padding(.horizontal, 6)
        .background(.ultraThinMaterial, in: .rect(cornerRadius: 18))
        .padding(.horizontal, 12)
    }

    // MARK: Panel

    private func panel(maxHeight: CGFloat) -> some View {
        VStack(spacing: 12) {
            if let message = model.message {
                Label(message, systemImage: "checkmark.circle.fill")
                    .font(.footnote).foregroundStyle(.fairway)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if model.finding {
                FinderCard()
            } else if model.tapMode == .end {
                endPrompt
            } else {
                liePicker
                if let error = model.error {
                    Text(error).font(.subheadline).foregroundStyle(.hazard).frame(maxWidth: .infinity, alignment: .leading)
                }
                if model.lie == .green {
                    GreenCard()
                } else {
                    if model.lie != .tee { YardagePicker() }
                    if let advice = model.advice, let plan = model.plan { callout(advice, plan, maxHeight: maxHeight) }
                }
            }
        }
        .padding(14)
        .background(.regularMaterial, in: .rect(cornerRadius: 24))
        .padding(.horizontal, 8)
        .padding(.bottom, 6)
    }

    private var liePicker: some View {
        HStack(spacing: 6) {
            ForEach([Surface.tee, .fairway, .rough, .bunker, .green], id: \.self) { lie in
                let on = model.lie == lie || (lie == .rough && model.lie == .deepRough)
                Button(lie.label) { model.pick(lie) }
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1).minimumScaleFactor(0.75)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .foregroundStyle(on ? .black : .white)
                    .background(on ? Color.fairway : .white.opacity(0.1), in: .rect(cornerRadius: 12))
                    .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Where is your ball")
    }

    private func callout(_ advice: Advice, _ plan: ShotPlan, maxHeight: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(advice.distanceYd) yd to pin · \(advice.elevationNote)")
                        .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                    if let other = model.browsing {
                        Text("\(other.clubName) · \(Int((other.medianCarryM / yardM).rounded())) yd").font(.title.bold()).lineLimit(1).minimumScaleFactor(0.7)
                        Text("\(String(format: "%.2f", other.expectedStrokes)) strokes left, \(String(format: "%.2f", advice.planA.option.expectedStrokes)) with the best club").font(.subheadline)
                        Text("Tap the map to aim it yourself").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text(plan.headline).font(.title.bold()).lineLimit(1).minimumScaleFactor(0.7)
                        Text(plan.aimText).font(.subheadline)
                    }
                }
                Spacer()
                if model.browsing != nil {
                    Button("Back") { model.browse(nil) }.fontWeight(.semibold).frame(minWidth: 48, minHeight: 48)
                        .accessibilityLabel("Back to the caddie's pick")
                }
                Button { replay = model.shotReplay } label: {
                    Image(systemName: "play.fill").font(.title3).frame(width: 48, height: 48)
                        .background(.white.opacity(0.12), in: .circle)
                }
                .accessibilityLabel("Watch this shot in 3D")
            }
            if let odds = (model.browsing ?? plan.option).odds { OddsStrip(odds: odds) }
            if let b = advice.planB {
                Picker("Plan", selection: Binding(get: { model.showingPlanB }, set: { model.show(planB: $0) })) {
                    Text("Best: \(advice.planA.option.clubName)").tag(false)
                    Text("Plan B: \(b.option.clubName)").tag(true)
                }
                .pickerStyle(.segmented)
            }
            if expanded {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        reason("Why", plan.why.joined(separator: " · "))
                        reason("Best case", plan.bestCase)
                        reason("Avoid", plan.avoid.joined(separator: " · "))
                        if let next = plan.nextShot { reason("Next", next) }
                        clubList(advice)
                        Divider()
                        LogCard { withAnimation(.snappy) { expanded = false } }
                        if let ms = model.answerMs {
                            Text("Modeled estimate, worked out on this phone in \(ms < 10 ? String(format: "%.1f", ms) : String(Int(ms))) ms. The course map and pins are not verified.")
                                .font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                }
                .frame(maxHeight: maxHeight * 0.52)
                .scrollBounceBehavior(.basedOnSize)
            }
            Button {
                withAnimation(.snappy) { expanded.toggle() }
            } label: {
                Label(expanded ? "Less" : "Why, and log your shot", systemImage: expanded ? "chevron.down" : "chevron.up")
                    .font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 36)
            }
        }
    }

    /// The caddie's ranking first, then the rest of the bag.
    private func clubs(_ advice: Advice) -> [Club] {
        let ranked = advice.clubs.filter { $0.odds != nil }.map(\.clubID)
        return ranked.compactMap { id in model.flightClubs.first { $0.id == id } } + model.flightClubs.filter { !ranked.contains($0.id) }
    }

    /// Tapping a club shows its pattern on the map.
    private func clubList(_ advice: Advice) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Try another club").font(.caption.weight(.bold)).foregroundStyle(.fairway)
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach(clubs(advice)) { club in
                        let on = model.browsing?.clubID == club.id
                        Button {
                            // Closes the details so the pattern on the map shows.
                            withAnimation(.snappy) { expanded = false }
                            model.tryClub(club)
                        } label: {
                            VStack(spacing: 0) {
                                Text(club.name).font(.subheadline.weight(.semibold))
                                if let compared = advice.clubs.first(where: { $0.clubID == club.id && $0.odds != nil }) {
                                    Text(compared.expectedStrokes, format: .number.precision(.fractionLength(2))).font(.caption).monospacedDigit()
                                }
                            }
                            .padding(.horizontal, 12).frame(height: 48)
                            .foregroundStyle(on ? .black : .white)
                            .background(on ? .white : .white.opacity(0.1), in: .rect(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Try \(club.name)")
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    private func reason(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption.weight(.bold)).foregroundStyle(.fairway)
            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var endPrompt: some View {
        HStack {
            Text("Tap the map where your ball finished").font(.headline)
            Spacer()
            Button("Cancel") { model.tapMode = .ball }.frame(minHeight: 44)
        }
    }
}

private struct OddsStrip: View {
    let odds: ClubOption.Odds

    var body: some View {
        HStack {
            cell("Green", odds.green)
            cell("Fairway", odds.fairway)
            cell("Rough", odds.rough)
            cell("Bunker", odds.bunker, risky: odds.bunker >= 0.1)
            cell("Water", odds.water, risky: odds.water >= 0.05)
            if odds.unknown > 0 { cell("Unmapped", odds.unknown, risky: odds.unknown >= 0.05) }
        }
    }

    private func cell(_ name: String, _ value: Double, risky: Bool = false) -> some View {
        VStack(spacing: 0) {
            Text(value, format: .percent.precision(.fractionLength(0))).font(.headline).monospacedDigit()
                .foregroundStyle(risky ? .hazard : .white)
            Text(name).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

private struct YardagePicker: View {
    @Environment(AppModel.self) private var model
    @State private var typed = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            TextField("Yards", text: $typed)
                .keyboardType(.numberPad)
                .focused($focused)
                .font(.title3.bold().monospacedDigit())
                .multilineTextAlignment(.center)
                .frame(width: 72, height: 44)
                .background(.white.opacity(0.1), in: .rect(cornerRadius: 12))
                .accessibilityLabel("Yards to pin")
            ScrollView(.horizontal) {
                HStack(spacing: 6) {
                    ForEach([220, 180, 150, 125, 100, 75, 50], id: \.self) { yd in
                        Button("\(yd)") { model.ask(yards: yd) }
                            .font(.subheadline.monospacedDigit())
                            .frame(width: 50, height: 44)
                            .background(.white.opacity(0.08), in: .rect(cornerRadius: 12))
                    }
                }
            }
            .scrollIndicators(.hidden)
        }
        .buttonStyle(.plain)
        .onChange(of: model.yards, initial: true) { typed = String(model.yards) }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Get club") {
                    focused = false
                    if let yards = Int(typed) { model.ask(yards: yards) }
                }
                .fontWeight(.semibold)
            }
        }
    }
}

private struct LogCard: View {
    @Environment(AppModel.self) private var model
    let done: () -> Void

    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Where did it end up?").font(.headline)
                Spacer()
                if !model.shots.isEmpty { Button("Undo last") { model.undoShot(); done() }.font(.subheadline) }
            }
            HStack {
                Picker("Club you hit", selection: $model.hitClubID) {
                    ForEach(model.flightClubs) { Text($0.name).tag($0.id) }
                }
                .labelsHidden()
                Spacer()
                TextField("Yards", value: $model.hitYards, format: .number)
                    .keyboardType(.numberPad).multilineTextAlignment(.trailing).frame(width: 52)
                    .accessibilityLabel("Yards you hit it")
                Text("yd").foregroundStyle(.secondary)
                Toggle("Mishit", isOn: $model.mishit).toggleStyle(.button)
            }
            .frame(minHeight: 44)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                ForEach([Surface.fairway, .rough, .bunker, .green, .water], id: \.self) { end in
                    button(end.label) { model.log(endLie: end) }
                }
                button("Tap map") { model.tapMode = .end }
            }
            HStack(spacing: 8) {
                button("In the hole") { model.holedOut() }
                button("Can't find it") { model.startFinding() }
            }
        }
    }

    private func button(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button {
            action()
            done()
        } label: {
            Text(title).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 46)
                .background(.white.opacity(0.1), in: .rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}

struct ConditionsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                Section("Wind") {
                    LabeledContent("Speed", value: "\(Int(model.windMph)) mph")
                    Slider(value: $model.windMph, in: 0...40, step: 1) { Text("Wind speed") }
                    LabeledContent("From", value: "\(compass) (\(Int(model.windFromDeg))°)")
                    Slider(value: $model.windFromDeg, in: 0...355, step: 5) { Text("Wind direction") }
                }
                Section("Green speed") {
                    Picker("Stimp", selection: $model.stimpFt) {
                        Text("8 ft, soft").tag(8.0)
                        Text("10 ft, standard").tag(10.0)
                        Text("12 ft, fast").tag(12.0)
                        Text("13 ft, tour").tag(13.0)
                    }
                }
                Section("How to play it") {
                    Picker("Style", selection: $model.preference) {
                        ForEach([Preference.conservative, .balanced, .aggressive], id: \.self) {
                            Text($0.rawValue.capitalized).tag($0)
                        }
                    }
                    .pickerStyle(.segmented)
                }
            }
            .navigationTitle("Conditions")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }

    private var compass: String {
        ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Int((model.windFromDeg / 45).rounded()) % 8]
    }
}
