import GolfSeekCore
import SwiftUI

/// Narrows the search area from what the golfer saw.
struct FinderCard: View {
    @Environment(AppModel.self) private var model
    /// Closed at first, so the map keeps its room on small phones.
    @State private var showingDistance = false

    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Find my ball").font(.title3.bold())
                Spacer()
                Picker("Club you hit", selection: $model.hitClubID) {
                    ForEach(model.flightClubs) { Text($0.name).tag($0.id) }
                }
                .labelsHidden()
            }
            if let area = model.search?.areas.first {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Start about \(yards(area)) yd out").font(.headline).foregroundStyle(.fairway)
                    Text("Most likely \(area.likelySurface.label.lowercased()). Look between \(range(area)) yd.")
                        .font(.subheadline)
                }
            }
            choice("Started", Sighting.Side.allCases, $model.sighting.start)
            choice("Curved", Sighting.Side.allCases, $model.sighting.curve)
            choice("Strike", Sighting.Strike.allCases, $model.sighting.strike)
            if showingDistance { HStack(spacing: 6) {
                Text("Flew").font(.subheadline).foregroundStyle(.secondary).frame(width: 62, alignment: .leading)
                carry("At least", $model.sighting.carryMinYd)
                carry("At most", $model.sighting.carryMaxYd)
                Menu {
                    Picker("How sure are you?", selection: $model.sighting.confidence) {
                        Text("Just a guess").tag(Sighting.Confidence.low)
                        Text("Fairly sure").tag(Sighting.Confidence.medium)
                        Text("Very sure").tag(Sighting.Confidence.high)
                    }
                } label: {
                    pill(["low": "A guess", "medium": "Fairly sure", "high": "Very sure"][model.sighting.confidence.rawValue] ?? "")
                }
                .accessibilityLabel("How sure are you")
            } }
            HStack {
                Text("Modeled, not tracked. About half the likely finishes are in the inner shape, 90% in the outer.")
                    .font(.caption2).foregroundStyle(.secondary)
                if !showingDistance {
                    Spacer()
                    Button("Add distance") { withAnimation(.snappy) { showingDistance = true } }
                        .font(.subheadline.weight(.semibold)).frame(minHeight: 36).fixedSize()
                }
            }
            HStack(spacing: 10) {
                Button { model.stopFinding() } label: { Text("Cancel").frame(maxWidth: .infinity, minHeight: 36) }
                    .buttonStyle(.bordered).tint(.white)
                Button { model.foundBall() } label: { Text("Found it").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 36) }
                    .buttonStyle(.borderedProminent).foregroundStyle(.black)
            }
        }
        .onChange(of: model.hitClubID) { model.updateSearch() }
        .onChange(of: model.sighting.carryMinYd) { model.updateSearch() }
        .onChange(of: model.sighting.carryMaxYd) { model.updateSearch() }
        .onChange(of: model.sighting.confidence) { model.updateSearch() }
    }

    private func carry(_ title: String, _ value: Binding<Double?>) -> some View {
        Menu {
            Picker(title, selection: value) {
                Text("Not sure").tag(Double?.none)
                ForEach(Array(stride(from: 20.0, through: 320, by: 20)), id: \.self) { Text("\(Int($0)) yd").tag(Double?.some($0)) }
            }
        } label: {
            pill(value.wrappedValue.map { "\(title == "At least" ? "≥" : "≤") \(Int($0))" } ?? title)
        }
        .accessibilityLabel("Carried \(title.lowercased())")
    }

    private func pill(_ text: String) -> some View {
        Text(text).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8).foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 42).background(.white.opacity(0.1), in: .rect(cornerRadius: 10))
    }

    private func yards(_ a: SearchArea) -> Int {
        Int(((model.search?.from.distance(to: a.center) ?? 0) / yardM).rounded())
    }

    /// Distances across the nine-tenths outline, so a few stray shots don't stretch it.
    private func range(_ a: SearchArea) -> String {
        guard let from = model.search?.from else { return "" }
        let d = a.most.map { from.distance(to: $0) / yardM }
        return "\(Int((d.min() ?? 0).rounded())) and \(Int((d.max() ?? 0).rounded()))"
    }

    /// Tapping the chosen answer again clears it back to "not sure".
    private func choice<T: RawRepresentable & Hashable>(_ title: String, _ all: [T], _ value: Binding<T?>) -> some View
    where T.RawValue == String {
        HStack(spacing: 6) {
            Text(title).font(.subheadline).foregroundStyle(.secondary).frame(width: 62, alignment: .leading)
            ForEach(all, id: \.self) { item in
                let on = value.wrappedValue == item
                Button(item.rawValue.capitalized) {
                    value.wrappedValue = on ? nil : item
                    model.updateSearch()
                }
                .font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, minHeight: 42)
                .foregroundStyle(on ? .black : .white)
                .background(on ? Color.fairway : .white.opacity(0.1), in: .rect(cornerRadius: 10))
                .accessibilityLabel("\(title) \(item.rawValue)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .buttonStyle(.plain)
    }
}
