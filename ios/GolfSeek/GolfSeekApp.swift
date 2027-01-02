import SwiftUI

@main
struct GolfSeekApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            Group {
                if model.course != nil {
                    TabView {
                        PlayView().toolbarBackground(.visible, for: .tabBar).tabItem { Label("Play", systemImage: "flag.fill") }
                        PlanView().toolbarBackground(.visible, for: .tabBar).tabItem { Label("Plan", systemImage: "map.fill") }
                        BagView().tabItem { Label("Bag", systemImage: "figure.golf") }
                        RoundView().tabItem { Label("Round", systemImage: "list.number") }
                    }
                    .sheet(isPresented: Binding(get: { model.scoring != nil }, set: { if !$0 { model.scoring = nil } })) {
                        if let hole = model.scoring { ScoreEditor(hole: hole) }
                    }
                } else if let problem = model.loadError {
                    ContentUnavailableView("Course didn't load", systemImage: "exclamationmark.triangle",
                                           description: Text(problem))
                } else {
                    ProgressView("Loading course")
                }
            }
            .environment(model)
            .tint(.fairway)
            .preferredColorScheme(.dark)
            .task { await model.load() }
        }
    }
}

extension Color {
    static let fairway = Color(red: 0.45, green: 0.86, blue: 0.47)
    static let planB = Color(red: 1.0, green: 0.76, blue: 0.3)
    static let hazard = Color(red: 1.0, green: 0.45, blue: 0.4)
}

extension ShapeStyle where Self == Color {
    static var fairway: Color { Color.fairway }
    static var planB: Color { Color.planB }
    static var hazard: Color { Color.hazard }
}
