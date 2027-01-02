import Foundation
import GolfSeekCore

private struct PlanCases: Codable {
    struct Plan: Codable {
        let clubs: [String]
        let aim: String
        let scores: [Int?]
        let first: [[Double]]
        let tee_offset: Double
        let cost: Double?
        let default_clubs: [String]
    }
    struct Compare: Codable {
        let hole: Int
        let par: Int?
        let seed, count: Int
        let wind, wind_from: Double
        let preference: String
        let a, b: Plan
        let best: String
        let seconds: Double
    }
    struct Hole: Codable {
        let hole: Int
        let club: String?
        let offset, mean: Double?
        let alternatives: [String]
    }
    struct Projection: Codable {
        let count, seed: Int
        let pars: [String: Int]
        let holes: [Hole]
        let seconds: Double
    }
    struct Find: Codable {
        let club: String
        let from, toward: [Double]
        let start, curve, strike: String?
        let confidence: String
        let carry_min, carry_max: Double?
        let wind, wind_from: Double
        let draws, seed: Int
        /// center x, center z, share, near, far
        let areas: [[Double]]
        let seconds: Double
    }
    let compares: [Compare]
    let projection: Projection
    let finds: [Find]
}

/// Compares hole plans, the 18-hole projection and ball searches with Python's.
func checkPlans(_ pack: CoursePack, cases url: URL, player playerURL: URL) throws -> Bool {
    let reference = try JSONDecoder().decode(PlanCases.self, from: Data(contentsOf: url))
    let player = try JSONDecoder().decode(Player.self, from: Data(contentsOf: playerURL))
    let clock = ContinuousClock()
    func timed<T>(_ body: () throws -> T) rethrows -> (T, Double) {
        let start = clock.now, value = try body(), d = (clock.now - start).components
        return (value, Double(d.seconds) + Double(d.attoseconds) * 1e-18)
    }
    var ok = true, slowest = 0.0, good = 0
    func report(_ text: String) {
        print("  " + text)
        ok = false
    }

    for c in reference.compares {
        var planner = HolePlanner(course: pack, player: player)
        planner.conditions.windSpeed = c.wind
        planner.conditions.windFromDeg = c.wind_from
        planner.preference = Preference(rawValue: c.preference)!
        let (r, seconds) = try timed {
            try planner.compare(hole: c.hole, a: c.a.clubs, b: c.b.clubs, aimA: .init(rawValue: c.a.aim)!,
                                aimB: .init(rawValue: c.b.aim)!, par: c.par, trials: c.count, seed: c.seed)
        }
        slowest = max(slowest, seconds)
        var problems: [String] = []
        let defaults = planner.defaultClubs(hole: c.hole, par: c.par)
        for (label, s, p, suggested) in [("A", r.a, c.a, defaults.a), ("B", r.b, c.b, defaults.b)] {
            if s.trials.map(\.score) != p.scores { problems.append("\(label) scores \(s.trials.map { $0.score ?? 0 }) | python \(p.scores.map { $0 ?? 0 })") }
            if abs(s.teeOffsetDeg - p.tee_offset) > 0.01 { problems.append("\(label) tee line \(s.teeOffsetDeg) | python \(p.tee_offset)") }
            if abs((s.decisionCost ?? -1) - (p.cost ?? -1)) > 1e-6 { problems.append("\(label) cost \(s.decisionCost ?? -1) | python \(p.cost ?? -1)") }
            if suggested != p.default_clubs { problems.append("\(label) default \(suggested) | python \(p.default_clubs)") }
            let far = zip(s.trials, p.first).map { hypot($0.shots[0].rest.x - $1[0], $0.shots[0].rest.z - $1[1]) }.max() ?? 0
            if far > 0.01 { problems.append("\(label) tee shots differ by \(far) m") }
        }
        if (r.aIsBest ? "plan_a" : "plan_b") != c.best { problems.append("recommends the other plan") }
        if problems.isEmpty { good += 1 } else { report("hole \(c.hole) seed \(c.seed): " + problems.joined(separator: "; ")) }
    }
    let python = reference.compares.map(\.seconds).sorted()
    print("plans: \(good) of \(reference.compares.count) comparisons identical; slowest \(slowest * 1000) ms, python median \(python[python.count / 2] * 1000) ms")

    let p = reference.projection
    let (holes, seconds) = timed {
        HolePlanner(course: pack, player: player).project(
            pars: Dictionary(uniqueKeysWithValues: p.pars.map { (Int($0.key)!, $0.value) }), trials: p.count, seed: p.seed)
    }
    var same = 0
    for (s, q) in zip(holes, p.holes) {
        let best = s.plans.first
        if s.hole == q.hole, best?.clubs.first == q.club, abs((best?.stats.mean ?? 0) - (q.mean ?? 0)) < 0.001,
           abs((best?.teeOffsetDeg ?? 0) - (q.offset ?? 0)) < 0.01, s.plans.dropFirst().map({ $0.clubs[0] }) == q.alternatives {
            same += 1
        } else {
            report("projection hole \(q.hole): \(best?.clubs.first ?? "-") \(best?.stats.mean ?? 0) \(best?.teeOffsetDeg ?? 0) | python \(q.club ?? "-") \(q.mean ?? 0) \(q.offset ?? 0)")
        }
    }
    print("projection: \(same) of \(p.holes.count) holes identical; \(seconds * 1000) ms, python \(p.seconds * 1000) ms")

    good = 0
    slowest = 0
    for (i, f) in reference.finds.enumerated() {
        var finder = BallFinder(course: pack, player: player)
        finder.conditions.windSpeed = f.wind
        finder.conditions.windFromDeg = f.wind_from
        var seen = Sighting()
        seen.start = f.start.flatMap(Sighting.Side.init)
        seen.curve = f.curve.flatMap(Sighting.Side.init)
        seen.strike = f.strike.flatMap(Sighting.Strike.init)
        seen.confidence = .init(rawValue: f.confidence)!
        seen.carryMinYd = f.carry_min
        seen.carryMaxYd = f.carry_max
        let (r, seconds) = try timed {
            try finder.search(clubID: f.club, from: Point(x: f.from[0], z: f.from[1]), toward: Point(x: f.toward[0], z: f.toward[1]),
                              sighting: seen, draws: f.draws, seed: f.seed)
        }
        slowest = max(slowest, seconds)
        let mine = r.areas.map { [$0.center.x, $0.center.z, $0.share, $0.nearM, $0.farM] }
        if mine.count == f.areas.count, zip(mine.joined(), f.areas.joined()).allSatisfy({ abs($0 - $1) < 0.01 }) {
            good += 1
        } else {
            report("find \(i): \(mine) | python \(f.areas)")
        }
    }
    let times = reference.finds.map(\.seconds).sorted()
    print("finder: \(good) of \(reference.finds.count) searches identical; slowest \(slowest * 1000) ms, python median \(times[times.count / 2] * 1000) ms")
    return ok
}
