import Foundation

/// What the golfer saw. Anything nil means "not sure".
public struct Sighting: Sendable {
    public enum Side: String, CaseIterable, Sendable { case left, straight, right }
    public enum Strike: String, CaseIterable, Sendable { case good, average, mishit }
    public enum Confidence: String, CaseIterable, Sendable { case low, medium, high }

    public var start: Side?
    public var curve: Side?
    public var strike: Strike?
    public var confidence = Confidence.medium
    public var carryMinYd, carryMaxYd: Double?

    public init() {}

    fileprivate func weight(_ s: BallFinder.Swing) -> Double {
        var w = 1.0
        switch start {
        case .right: w *= s.early < -8 ? 0.05 : s.early > 2 ? 2.2 : 1
        case .left: w *= s.early > 8 ? 0.05 : s.early < -2 ? 2.2 : 1
        case .straight: w *= abs(s.early) > 18 ? 0.35 : 1
        case nil: break
        }
        switch curve {
        case .right: w *= s.curve < -6 ? 0.08 : s.curve > 2 ? 2 : 1
        case .left: w *= s.curve > 6 ? 0.08 : s.curve < -2 ? 2 : 1
        default: break
        }
        let carry = s.carry / yardM
        if let low = carryMinYd, carry < low - 8 { w *= 0.15 }
        if let high = carryMaxYd, carry > high + 8 { w *= 0.15 }
        if strike == .mishit, !s.mishit { w *= 0.45 }
        if strike == .good, s.mishit { w *= 0.3 }
        switch confidence {
        case .low: w = 1 + 0.35 * (w - 1)
        case .medium: break
        case .high: w = pow(w, 1.15)
        }
        if start == nil, curve == nil, strike == nil, carryMinYd == nil, carryMaxYd == nil { w = max(w, 0.85) }
        return max(w, 1e-4)
    }
}

public struct SearchArea: Sendable, Identifiable {
    public let id: Int
    /// Start looking here.
    public let center: Point
    public let share, nearM, farM: Double
    /// Outlines around half, and nine tenths, of this group.
    public let half, most: [Point]
    public let surfaces: [Surface: Int]
    public var likelySurface: Surface { surfaces.max { ($0.value, $1.key.rawValue) < ($1.value, $0.key.rawValue) }?.key ?? .unknown }
}

public struct SearchResult: Sendable {
    public let from: Point
    public let areas: [SearchArea]
    public let rests: [Point]
    public let sparse: Bool
}

/// Port of `golfseek.localize`: simulated swings weighted by what the golfer saw. Not a found-ball claim.
public struct BallFinder: Sendable {
    public let course: CoursePack
    public let player: Player
    public var conditions = Conditions()

    public init(course: CoursePack, player: Player) {
        self.course = course
        self.player = player
    }

    fileprivate struct Swing {
        let rest: Point
        let surface: Surface
        let carry, early, curve: Double
        let mishit: Bool
    }

    public func search(clubID: String, from p: Point, toward target: Point, sighting: Sighting,
                       draws: Int = 400, seed: Int = 1) throws -> SearchResult {
        guard let club = player.clubs.first(where: { $0.id == clubID })?.full else { throw CaddieError("Pick the club you hit.") }
        if let low = sighting.carryMinYd, let high = sighting.carryMaxYd, low > high {
            throw CaddieError("The shortest carry can't be more than the longest.")
        }
        let aim = atan2(target.z - p.z, target.x - p.x)
        let swings = swings(club, p, aim * 180 / .pi, draws, seed)
        guard !swings.isEmpty else { throw CaddieError("No simulated shots finished on mapped ground from there.") }
        let weights = swings.map(sighting.weight), total = weights.reduce(0, +)
        var sum = 0.0
        let cumulative = weights.map { w -> Double in
            sum += w / total
            return sum
        }
        var random = NumpyRandom(seed)
        let chosen = (0..<max(swings.count, 80)).map { _ -> Swing in
            let u = random.uniform()
            return swings[min(cumulative.firstIndex { $0 / sum > u } ?? swings.count - 1, swings.count - 1)]
        }
        let areas = Self.areas(chosen.map { ($0.rest, $0.surface) }, from: p, aim: aim)
        return SearchResult(from: p, areas: areas, rests: swings.map(\.rest), sparse: swings.count < 30)
    }

    private func swings(_ c: FlightClub, _ p: Point, _ aimDeg: Double, _ count: Int, _ seed: Int) -> [Swing] {
        let miss = player.miss ?? Miss(), spec = LieSpec(course.surfaces.surface(x: p.x, z: p.z))
        let s = SpeedSolver.shared.swing(c, carryTargetYd: nil, distanceBiasYd: miss.distanceBiasYd)
        let typical = s.typical * spec.speed, maximum = s.maximum * spec.speed, floor = typical * 0.62
        let carryM = max(5, s.intendedYd + miss.distanceBiasYd) * yardM
        let sigma = atan(c.lateralStd * spec.lateral * yardM / carryM) * 180 / .pi
        let bias = atan(miss.lateralBiasYd * yardM / carryM) * 180 / .pi
        let launch = c.launch + spec.launchAdd
        // Draw in Python's order first, then fly them across the cores.
        var r = NumpyRandom(seed)
        let launches = (0..<count).map { _ -> (Launch, Bool) in
            let mishit = r.uniform() < c.mishit
            let speed, angle, spin, scale: Double
            if mishit {
                let quality = r.uniform(0.35, 0.7)
                speed = floor + (typical - floor) * quality * 0.85
                angle = launch + r.normal(1.2, 2.2)
                spin = c.spin * r.uniform(0.7, 1.4)
                scale = 1.8
            } else {
                let quality = Ballistics.clamp(r.normal(0.45, 0.12), 0.05, 1)
                speed = Ballistics.clamp(typical + (maximum - typical) * ((quality - 0.45) / 0.55), floor, maximum)
                angle = launch + r.normal(0, 0.7 + (1 - quality) * 0.8)
                spin = c.spin * Ballistics.clamp(r.normal(1, 0.04 + (1 - quality) * 0.05), 0.8, 1.2)
                scale = 1 + (1 - quality) * 0.4
            }
            let error = r.normal(bias, sigma * scale)
            return (Launch(ballSpeed: speed, launchAngleDeg: Ballistics.clamp(angle, 4, 42), aimDeg: aimDeg + error,
                           spinRPM: max(200, spin), spinAxisTiltDeg: error * 0.15), mishit)
        }
        let a = aimDeg * .pi / 180, ux = -sin(a), uz = cos(a)
        return parallelMap(count) { i -> Swing? in
            guard let f = Ballistics.simulate(launches[i].0, fromX: p.x, z: p.z, terrain: course.terrain, surfaces: course.surfaces,
                                              conditions: conditions, dt: 0.01, maxTime: 12) else { return nil }
            let early = ((f.landing.x - p.x) * ux + (f.landing.z - p.z) * uz) * 0.35
            let side = (f.rest.x - p.x) * ux + (f.rest.z - p.z) * uz
            return Swing(rest: Point(x: f.rest.x, z: f.rest.z), surface: f.restSurface, carry: f.carry,
                         early: early, curve: side - early, mishit: launches[i].1)
        }.compactMap { $0 }
    }

    // MARK: Areas

    /// Port of `golfseek.areas`: splits clear gaps, then outlines the densest half and nine tenths.
    static func areas(_ rows: [(Point, Surface)], from p: Point, aim: Double) -> [SearchArea] {
        let xy = rows.map { Point(x: pyRound($0.0.x, 3), z: pyRound($0.0.z, 3)) }
        let rel = xy.map { Point(x: pyRound($0.x - p.x, 6), z: pyRound($0.z - p.z, 6)) }
        let distance = rel.map { hypot($0.x, $0.z) }, lateral = rel.map { -$0.x * sin(aim) + $0.z * cos(aim) }
        var groups = [Array(xy.indices)]
        let least = max(3, Int((Double(xy.count) * 0.12).rounded(.up)))
        for values in [distance, lateral] {
            groups = groups.flatMap { group -> [[Int]] in
                guard group.count >= 2 * least else { return [group] }
                let order = group.enumerated().sorted { (values[$0.element], $0.offset) < (values[$1.element], $1.offset) }.map(\.element)
                let cuts = least...(order.count - least)
                let gap = cuts.map { values[order[$0]] - values[order[$0 - 1]] }
                let k = gap.indices.min { (-gap[$0], $0) < (-gap[$1], $1) }!
                let cut = cuts.lowerBound + k
                return gap[k] >= 18 ? [Array(order[..<cut]), Array(order[cut...])] : [group]
            }
        }
        func mean(_ g: [Int], _ v: [Double]) -> Double { g.reduce(0) { $0 + v[$1] } / Double(g.count) }
        groups.sort { (-$0.count, mean($0, distance), mean($0, lateral)) < (-$1.count, mean($1, distance), mean($1, lateral)) }

        return groups.enumerated().map { id, g in
            let mx = median(g.map { rel[$0].x }), mz = median(g.map { rel[$0].z })
            let sx = max(1, median(g.map { abs(rel[$0].x - mx) })), sz = max(1, median(g.map { abs(rel[$0].z - mz) }))
            let radius = g.map { pyRound(hypot((rel[$0].x - mx) / sx, (rel[$0].z - mz) / sz), 8) }
            let ranked = g.indices.sorted { (radius[$0], $0) < (radius[$1], $1) }
            func band(_ f: Double) -> [Point] {
                let limit = radius[ranked[Int((Double(g.count) * f).rounded(.up)) - 1]]
                return hull(g.indices.filter { radius[$0] <= limit }.map { xy[g[$0]] })
            }
            return SearchArea(
                id: id, center: xy[g[ranked[0]]], share: Double(g.count) / Double(xy.count),
                nearM: g.map { distance[$0] }.min()!, farM: g.map { distance[$0] }.max()!,
                half: band(0.5), most: band(0.9),
                surfaces: Dictionary(g.map { (rows[$0].1, 1) }, uniquingKeysWith: +)
            )
        }
    }

    private static func hull(_ points: [Point]) -> [Point] {
        let p = Array(Set(points)).sorted { ($0.x, $0.z) < ($1.x, $1.z) }
        guard p.count > 2 else { return p }
        func side(_ points: [Point]) -> [Point] {
            var out: [Point] = []
            for q in points {
                while out.count > 1 {
                    let a = out[out.count - 2], b = out[out.count - 1]
                    if (b.x - a.x) * (q.z - a.z) - (b.z - a.z) * (q.x - a.x) > 0 { break }
                    out.removeLast()
                }
                out.append(q)
            }
            return out.dropLast()
        }
        return side(p) + side(p.reversed())
    }
}
