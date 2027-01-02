import GolfSeekCore
import Observation
import SwiftUI

struct Scorecard: Codable {
    struct Hole: Codable, Identifiable {
        var id: Int { hole }
        let hole: Int
        let par, mensHandicap: Int?
        let yards: [String: Int]?

        enum CodingKeys: String, CodingKey {
            case hole, par, yards
            case mensHandicap = "mens_handicap"
        }
    }
    struct Tees: Codable, Identifiable {
        let id, name: String
    }
    let name: String
    let teeSets: [Tees]
    let holes: [Hole]

    enum CodingKeys: String, CodingKey {
        case name, holes
        case teeSets = "tee_sets"
    }
}

/// The round being played. Strokes include putts and penalties.
struct Round: Codable {
    struct Score: Codable, Equatable {
        var strokes, putts: Int
    }
    var started = Date()
    var scores: [Int: Score] = [:]
}

/// Anything the 3D view can play back, one path per swing.
struct Replay: Identifiable {
    let id = UUID()
    let title, subtitle: String
    let start, target, aim: Point
    let legs: [[PathPoint]]
}

/// The clubs and aim for both plans on one hole.
struct PlanChoice: Codable, Equatable {
    struct Side: Codable, Equatable {
        var clubs: [String]
        var aim = HolePlan.Aim.fairway
    }
    var a, b: Side
}

@MainActor @Observable
final class AppModel {
    enum TapMode { case ball, end }

    private(set) var course: CoursePack?
    private(set) var scorecard: Scorecard?
    private(set) var texture: UIImage?
    private(set) var loadError: String?

    var player = Player(id: "default", name: "Golfer", clubs: [], miss: nil) {
        didSet {
            if let i = golfers.firstIndex(where: { $0.id == player.id }) { golfers[i] = player } else { golfers.append(player) }
            save(golfers, "golfers")
            save(player.id, "current-golfer")
        }
    }
    private(set) var golfers: [Player] = []
    private var starterBag: Player?
    // Each golfer keeps their own shots, scores and plans.
    private(set) var shots: [LoggedShot] = [] { didSet { save(shots, "shots-\(player.id)") } }
    private(set) var round = Round() { didSet { save(round, "round-\(player.id)") } }
    /// The hole whose score is open for editing.
    var scoring: Int?
    var windMph = 0.0
    var windFromDeg = 270.0
    var stimpFt = 10.0
    var preference = Preference.balanced

    private(set) var hole = 1
    private(set) var shotNumber = 1
    private(set) var lie = Surface.tee
    var yards = 150
    var tapMode = TapMode.ball
    private(set) var advice: Advice?
    private(set) var answerMs: Double?
    var showingPlanB = false
    var message: String?
    var error: String?

    // What the golfer really hit, prefilled from the plan.
    var hitClubID = ""
    var hitYards: Int?
    var mishit = false

    /// Where the golfer says the hole is cut today, by hole number.
    private(set) var cups: [Int: Point] = [:] { didSet { save(cups, "cups") } }
    enum PuttTap { case ball, cup }
    var puttTap = PuttTap.ball
    private(set) var puttBall: Point?
    private(set) var putt: PuttRead?
    private(set) var puttProblem: String?
    private(set) var greenCells: [Green.Cell] = []
    private(set) var greenLines: [(Point, Point)] = []
    private(set) var rollStarted: Date?

    nonisolated static let planTrials = 60
    private(set) var plans = PlanChoice(a: .init(clubs: []), b: .init(clubs: []))
    private(set) var comparison: HoleComparison?
    private(set) var planProblem: String?
    private(set) var savedPlans: [Int: PlanChoice] = [:] { didSet { save(savedPlans, "plans-\(player.id)") } }
    private(set) var projection: [ProjectedHole]?
    private var plannedHole = 0
    private var planID = 0
    private var projectionKey = ""

    private(set) var finding = false
    var sighting = Sighting()
    private(set) var search: SearchResult?
    /// A club picked from the full list, shown instead of Plan A or B.
    private(set) var browsing: ClubOption?

    private var lastLocation = CaddieRequest.Location.tee
    private var requestID = 0

    var plan: ShotPlan? { showingPlanB ? advice?.planB ?? advice?.planA : advice?.planA }
    var holeInfo: CoursePack.Hole? { course?.info.holes.first { $0.hole == hole } }
    var pin: Point? { cups[hole] ?? holeInfo?.pin }
    var par: Int? { scorecard?.holes.first { $0.hole == hole }?.par }
    var holeCount: Int { course?.info.holes.count ?? 18 }
    var flightClubs: [Club] { player.clubs.filter { $0.flight != "not_modeled" && $0.typicalCarryYd != nil } }
    var calibration: Calibration { Calibration(shots: shots, player: player) }

    // MARK: Loading

    func load() async {
        guard course == nil else { return }
        do {
            guard let packs = Bundle.main.url(forResource: "CoursePacks", withExtension: nil) else {
                throw CocoaError(.fileNoSuchFile)
            }
            let directory = packs.appending(path: "sand-ridge")
            let loaded = try await Task.detached(priority: .userInitiated) {
                let card = try JSONDecoder().decode(
                    Scorecard.self, from: Data(contentsOf: directory.appending(path: "scorecard.json")))
                let image = UIImage(contentsOfFile: directory.appending(path: "texture.png").path)
                return (try CoursePack(directory: directory), card, image?.preparingForDisplay())
            }.value
            let starter = try JSONDecoder().decode(
                Player.self, from: Data(contentsOf: packs.appending(path: "default-player.json")))
            starterBag = starter
            cups = try saved("cups") ?? [:]
            (course, scorecard, texture) = loaded
            golfers = try saved("golfers") ?? [starter]
            let current: String? = try saved("current-golfer")
            try open(golfers.first { $0.id == current } ?? golfers.first ?? starter)
        } catch {
            loadError = error.localizedDescription
        }
    }

    // MARK: Golfers

    private func open(_ golfer: Player) throws {
        player = golfer
        shots = try saved("shots-\(golfer.id)") ?? []
        round = try saved("round-\(golfer.id)") ?? Round()
        savedPlans = try saved("plans-\(golfer.id)") ?? [:]
        (comparison, projection, projectionKey, plannedHole) = (nil, nil, "", 0)
        select(hole: hole)
    }

    func switchTo(_ golfer: Player) {
        do { try open(golfer) } catch { self.error = error.localizedDescription }
    }

    func addGolfer(name: String, driverCarryYd: Double, skill: Skill) {
        guard let starterBag else { return }
        switchTo(starterBag.scaled(id: UUID().uuidString, name: name, driverCarryYd: driverCarryYd, skill: skill))
    }

    func deleteGolfer() {
        guard golfers.count > 1 else { return }
        let gone = player.id
        golfers.removeAll { $0.id == gone }
        for kind in ["shots", "round", "plans"] { try? FileManager.default.removeItem(at: Self.file("\(kind)-\(gone)")) }
        switchTo(golfers[0])
    }

    private static func file(_ name: String) -> URL {
        // UI tests start from a clean golfer and never touch real saved shots.
        let testing = ProcessInfo.processInfo.arguments.contains("--ui-testing")
        let folder = testing ? URL.temporaryDirectory.appending(path: "ui-\(ProcessInfo.processInfo.processIdentifier)")
            : URL.applicationSupportDirectory
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appending(path: "\(name).json")
    }

    private func saved<T: Decodable>(_ name: String) throws -> T? {
        let url = Self.file(name)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
    }

    private func save<T: Encodable>(_ value: T, _ name: String) {
        do {
            try JSONEncoder().encode(value).write(to: Self.file(name), options: .atomic)
        } catch {
            self.error = "Could not save: \(error.localizedDescription)"
        }
    }

    // MARK: Caddie

    func select(hole next: Int) {
        hole = (next - 1 + holeCount) % holeCount + 1
        shotNumber = 1
        message = nil
        tapMode = .ball
        finding = false
        // Pick up where the golfer left this hole.
        if round.scores[hole] == nil, let last = shots.last(where: { $0.hole == hole && $0.date >= round.started }) {
            resume(after: last)
        } else {
            pick(.tee)
        }
    }

    /// Moves the caddie to the next ball.
    private func resume(after shot: LoggedShot) {
        // Water costs a penalty stroke.
        shotNumber = shot.shotNumber + (shot.endLie == .water ? 2 : 1)
        switch shot.endLie {
        case .green:
            lie = .green
            requestID += 1
            advice = nil
            openGreen(ball: shot.end)
        case .water:
            requestID += 1
            advice = nil
            error = "In the water, one penalty stroke. Tap the map where you drop."
        default:
            if let end = shot.end {
                lie = .unknown
                ask(.map(end))
            } else {
                lie = shot.endLie
                ask(yards: max(10, Int((shot.start.distance(to: shot.target) / yardM - (shot.distanceYd ?? 0)).rounded())))
            }
        }
    }

    // MARK: Score

    var scoreLine: String? {
        let played = (scorecard?.holes ?? []).filter { round.scores[$0.hole] != nil }
        guard !played.isEmpty else { return nil }
        let total = played.compactMap { round.scores[$0.hole]?.strokes }.reduce(0, +)
        let over = total - played.compactMap(\.par).reduce(0, +)
        return "\(total) (\(over == 0 ? "even" : String(format: "%+d", over)))"
    }

    func finishHole(putts: Int) {
        guard shotNumber > 1 else {
            // Nothing was logged on the way here, so ask for the score.
            round.scores[hole] = .init(strokes: max(par ?? 4, putts + 1), putts: putts)
            scoring = hole
            return
        }
        let done = hole, score = Round.Score(strokes: shotNumber - 1 + putts, putts: putts)
        round.scores[done] = score
        if done < holeCount { select(hole: done + 1) }
        message = "Hole \(done): \(score.strokes). Round \(scoreLine ?? "")"
    }

    func setScore(_ score: Round.Score?, hole: Int) { round.scores[hole] = score }

    func newRound() {
        round = Round()
        select(hole: 1)
    }

    func pick(_ next: Surface) {
        lie = next
        error = nil
        switch next {
        case .tee: ask(.tee)
        case .green:
            requestID += 1
            advice = nil
            openGreen()
        default:
            // Keep the spot when the golfer only corrects the lie.
            if case .map = lastLocation { ask(lastLocation) } else { ask(.distance(yards: Double(yards))) }
        }
    }

    func ask(yards value: Int) {
        yards = value
        ask(.distance(yards: Double(value)))
    }

    func tapped(_ point: Point) {
        if lie == .green, tapMode == .ball { return placePutt(point) }
        switch tapMode {
        case .ball:
            // With another club open, a tap aims it instead of moving the ball.
            if let browsing { return aim(browsing.clubID, at: point) }
            lie = .unknown
            ask(.map(point))
        case .end:
            log(endLie: nil, at: point)
        }
    }

    /// Conditions or the bag changed, so the current answer is stale.
    func refresh() {
        if lie == .green { readPutt() } else if advice != nil { ask(lastLocation) }
    }

    // MARK: Green

    private func openGreen(ball: Point? = nil) {
        puttTap = .ball
        puttBall = ball
        rollStarted = nil
        greenCells = course?.putting(hole)?.green.cells ?? []
        greenLines = course?.putting(hole)?.green.contours() ?? []
        readPutt()
    }

    private func placePutt(_ point: Point) {
        message = nil
        switch puttTap {
        case .ball:
            puttBall = point
        case .cup:
            guard course?.green(hole).surface(x: point.x, z: point.z) == .green else {
                puttProblem = "The hole has to be on this green."
                return
            }
            cups[hole] = point
            puttTap = .ball
        }
        readPutt()
    }

    func resetCup() {
        cups[hole] = nil
        readPutt()
    }

    private func readPutt() {
        putt = nil
        puttProblem = nil
        rollStarted = nil
        guard let putting = course?.putting(hole), let pin else {
            puttProblem = "This green isn't mapped."
            return
        }
        if putting.green.reason == nil, putting.green.sample(pin.x, pin.z) == nil {
            puttTap = .cup
            puttProblem = "There's no slope data where this hole is marked. Tap the colored area where the hole is today."
            return
        }
        guard let ball = puttBall else { return }
        do {
            let read = try putting.read(ball: ball, cup: pin, stimpFt: stimpFt)
            withAnimation(.snappy) { putt = read }
        } catch {
            puttProblem = switch (error as? PuttError)?.reason {
            case "off_green": "That putt starts or rolls off the mapped green."
            case "unsafe_gap_or_edge": "Too close to the green's edge to read."
            case "already_at_cup": "Your ball is at the hole."
            case "no_solution": "No line found that stops at the hole from here."
            default: "There isn't enough height data to read this green."
            }
        }
    }

    func rollPutt() { rollStarted = .now }

    private func ask(_ location: CaddieRequest.Location) {
        guard let course else { return }
        lastLocation = location
        error = nil
        requestID += 1
        let id = requestID
        var request = CaddieRequest(hole: hole, location: location, lie: lie == .unknown ? nil : lie)
        request.pin = cups[hole]
        request.conditions = conditions
        request.preference = preference
        let caddie = Caddie(course: course, player: player)
        Task {
            let (result, ms) = await Task.detached(priority: .userInitiated) { [request] in
                let clock = ContinuousClock(), start = clock.now
                let result = Result { try caddie.advise(request) }
                let spent = (clock.now - start).components
                return (result, Double(spent.seconds) * 1e3 + Double(spent.attoseconds) * 1e-15)
            }.value
            guard id == requestID else { return }
            switch result {
            case .success(let answer):
                withAnimation(.snappy) {
                    advice = answer
                    browsing = nil
                    showingPlanB = false
                }
                answerMs = ms
                lie = answer.lie
                yards = answer.distanceYd
                prefillHit()
            case .failure(let problem):
                advice = nil
                error = problem.localizedDescription
            }
        }
    }

    func show(planB: Bool) {
        withAnimation(.snappy) {
            showingPlanB = planB
            browsing = nil
        }
        prefillHit()
    }

    private func prefillHit() {
        guard let option = browsing ?? plan?.option else { return }
        hitClubID = option.clubID
        hitYards = Int((option.medianTotalM / yardM).rounded())
        mishit = false
    }

    func browse(_ option: ClubOption?) {
        withAnimation(.snappy) { browsing = option }
        prefillHit()
    }

    private var conditions: Conditions {
        var c = Conditions()
        c.windSpeed = windMph * 0.44704
        c.windFromDeg = windFromDeg
        c.stimpFt = stimpFt
        return c
    }

    private func aim(_ clubID: String, at point: Point) {
        guard let course, let advice else { return }
        if let option = Caddie(course: course, player: player)
            .shot(clubID, toward: point, from: advice, conditions: conditions, preference: preference) {
            browse(option)
        } else {
            error = "That shot doesn't finish on mapped ground."
        }
    }

    /// Opens any club in the bag on the caddie's line for it, or on the best line when it wasn't compared.
    func tryClub(_ club: Club) {
        guard let advice else { return }
        error = nil
        if let compared = advice.clubs.first(where: { $0.clubID == club.id && $0.odds != nil }) {
            browse(compared)
        } else {
            aim(club.id, at: advice.target)
        }
    }

    var shotReplay: Replay? {
        guard let course, let advice, let plan else { return nil }
        let option = browsing ?? plan.option
        let shot = browsing == nil ? plan.idealShot : Caddie(course: course, player: player).replay(option, from: advice, conditions: conditions)
        guard let shot else { return nil }
        let yards = Int((option.medianCarryM / yardM).rounded())
        return Replay(title: browsing == nil ? plan.headline : "\(option.clubName) · \(yards) yd",
                      subtitle: browsing == nil ? plan.aimText : "Your aim", start: advice.start, target: advice.target,
                      aim: option.aimPoint, legs: [shot.path])
    }

    /// The better plan's most typical simulated hole.
    var planReplay: Replay? {
        guard let planner, let c = comparison, c.hole == hole, let pin else { return nil }
        let trial = c.best.trials[c.best.typical], legs = planner.paths(of: trial, hole: hole, pin: pin)
        guard let first = trial.shots.first, !legs.isEmpty else { return nil }
        let putts = trial.putts.map { ", then \($0) putt\($0 == 1 ? "" : "s")" } ?? ""
        return Replay(title: "Plan \(c.aIsBest ? "A" : "B"), a typical hole",
                      subtitle: trial.shots.map(\.clubName).joined(separator: " → ") + putts,
                      start: first.from, target: pin, aim: first.rest, legs: legs)
    }

    // MARK: Plan

    func clubName(_ id: String) -> String { player.clubs.first { $0.id == id }?.name ?? id }

    private var planner: HolePlanner? {
        guard let course else { return nil }
        var p = HolePlanner(course: course, player: player)
        p.conditions = conditions
        p.preference = preference
        return p
    }

    /// Opens the saved plan for this hole, or sensible defaults.
    func openPlan() {
        guard let planner else { return }
        if plannedHole != hole {
            plannedHole = hole
            let known = Set(flightClubs.map(\.id))
            if let saved = savedPlans[hole], known.isSuperset(of: saved.a.clubs + saved.b.clubs) {
                plans = saved
            } else {
                let d = planner.defaultClubs(hole: hole, par: par, pin: pin)
                plans = PlanChoice(a: .init(clubs: d.a), b: .init(clubs: d.b))
            }
        }
        comparePlans()
    }

    func openPlan(from h: ProjectedHole) {
        guard let best = h.plans.first else { return }
        if h.hole != hole { select(hole: h.hole) }
        plannedHole = h.hole
        plans = PlanChoice(a: .init(clubs: best.clubs, aim: best.aim), b: .init(clubs: (h.plans.dropFirst().first ?? best).clubs))
        comparePlans()
    }

    func edit(_ side: WritableKeyPath<PlanChoice, PlanChoice.Side>, _ change: (inout PlanChoice.Side) -> Void) {
        change(&plans[keyPath: side])
        comparePlans()
    }

    func savePlan() { savedPlans[hole] = plans }

    private func comparePlans() {
        guard let planner else { return }
        planID += 1
        let id = planID, hole = hole, par = par, pin = pin, plans = plans
        Task {
            let result = await Task.detached(priority: .userInitiated) {
                Result { try planner.compare(hole: hole, a: plans.a.clubs, b: plans.b.clubs, aimA: plans.a.aim, aimB: plans.b.aim,
                                             par: par, pin: pin, trials: Self.planTrials) }
            }.value
            guard id == planID else { return }
            withAnimation(.snappy) {
                comparison = try? result.get()
                if case .failure(let e) = result { planProblem = e.localizedDescription } else { planProblem = nil }
            }
        }
    }

    func projectRound() async {
        guard let planner else { return }
        let pars = Dictionary(uniqueKeysWithValues: (scorecard?.holes ?? []).compactMap { h in h.par.map { (h.hole, $0) } })
        let key = "\(windMph) \(windFromDeg) \(stimpFt) \(preference) \(cups) \(player.clubs) \(String(describing: player.miss))"
        guard key != projectionKey else { return }
        projection = nil
        let cups = cups
        projection = await Task.detached(priority: .userInitiated) { planner.project(pars: pars, pins: cups) }.value
        projectionKey = key
    }

    // MARK: Find

    func startFinding() {
        sighting = Sighting()
        finding = true
        updateSearch()
    }

    func stopFinding() {
        finding = false
        search = nil
    }

    func foundBall() {
        stopFinding()
        tapMode = .end
    }

    func updateSearch() {
        guard finding, let course, let advice, let option = browsing ?? plan?.option else { return }
        var finder = BallFinder(course: course, player: player)
        finder.conditions = conditions
        do {
            let found = try finder.search(clubID: hitClubID, from: advice.start, toward: option.aimPoint, sighting: sighting)
            withAnimation(.snappy) { search = found }
        } catch {
            search = nil
            self.error = error.localizedDescription
        }
    }

    // MARK: Shot log

    func log(endLie: Surface?, at point: Point? = nil) {
        guard let course, let advice, let option = browsing ?? plan?.option else { return }
        let end = point.map { course.surfaces.surface(x: $0.x, z: $0.z) } ?? endLie ?? .unknown
        let club = player.clubs.first { $0.id == hitClubID }
        let shot = LoggedShot(
            hole: hole, shotNumber: shotNumber, clubID: club?.id ?? option.clubID, clubName: club?.name ?? option.clubName,
            plannedClubID: advice.planA.option.clubID, startLie: advice.lie, endLie: end, start: advice.start,
            target: advice.target, end: point, enteredYd: hitYards.map(Double.init), mishit: mishit,
            isPartial: option.isPartial
        )
        shots.append(shot)
        let distance = shot.distanceYd.map { " \(Int($0.rounded())) yd" } ?? ""
        message = "Saved \(shot.clubName)\(distance), \(end.label.lowercased())"
        tapMode = .ball
        browsing = nil
        resume(after: shot)
    }

    func holedOut() {
        log(endLie: .green)
        finishHole(putts: 0)
    }

    func undoShot() {
        guard let last = shots.popLast() else { return }
        message = "Removed \(last.clubName)"
        round.scores[last.hole] = nil
        hole = last.hole
        shotNumber = last.shotNumber
        lie = last.startLie
        ask(last.startLie == .tee ? .tee : .map(last.start))
    }

    func deleteShots(_ ids: Set<UUID>) { shots.removeAll { ids.contains($0.id) } }

    func applyCalibration() {
        player = calibration.applied(to: player)
        refresh()
    }
}

extension Surface {
    var label: String {
        switch self {
        case .deepRough: "Deep rough"
        case .treeCanopy: "Trees"
        case .cartPath: "Cart path"
        case .unknown: "Unmapped"
        default: rawValue.capitalized
        }
    }
}
