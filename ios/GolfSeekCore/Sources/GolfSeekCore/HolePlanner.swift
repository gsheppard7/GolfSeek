import Foundation

public struct PlannedShot: Sendable {
    public let clubID, clubName: String
    public let lie, surface: Surface
    public let from, rest: Point
    /// Where play continues after unmapped ground.
    public let drop: Point?
    public let carryM, totalM: Double
    let line: Line
    let seed: Int
}

public struct HoleTrial: Sendable {
    public let shots: [PlannedShot]
    public let penalties: Int
    public let putts: Int?
    /// Nil when the hole wasn't finished in eight swings.
    public let rawScore: Int?
    /// Capped at double bogey.
    public let score: Int?
}

public struct PlanStats: Sendable {
    public let finished, unfinished: Int
    public let mean: Double?
    public let best, p25, p75, p90, worst: Int?
    public let penaltyHoles: Int

    init(_ trials: [HoleTrial], _ score: (HoleTrial) -> Int?) {
        let s = trials.compactMap(score).sorted()
        func at(_ f: Double) -> Int? {
            s.isEmpty ? nil : s[max(0, min(s.count - 1, Int((f * Double(s.count)).rounded(.up)) - 1))]
        }
        finished = s.count
        unfinished = trials.count - s.count
        mean = s.isEmpty ? nil : Double(s.reduce(0, +)) / Double(s.count)
        best = s.first
        p25 = at(0.25)
        p75 = at(0.75)
        p90 = at(0.9)
        worst = s.last
        penaltyHoles = trials.count { $0.penalties > 0 }
    }
}

public struct HolePlan: Sendable, Identifiable {
    public enum Aim: String, Codable, Sendable { case fairway, pin }

    public var id: String { clubs.joined(separator: "-") + aim.rawValue }
    public let clubs: [String]
    public let name: String
    public let aim: Aim
    public let trials: [HoleTrial]
    public let stats: PlanStats
    public let decisionCost: Double?
    public let teeOffsetDeg: Double
    /// The real trial closest to the average score.
    public let typical: Int

    public func teeShare(_ s: Surface...) -> Double {
        Double(trials.count { $0.shots.first.map { s.contains($0.surface) } ?? false }) / Double(max(1, trials.count))
    }
}

public struct HoleComparison: Sendable {
    public let hole: Int
    public let a, b: HolePlan
    public let aIsBest: Bool
    public var best: HolePlan { aIsBest ? a : b }
}

public struct ProjectedHole: Sendable, Identifiable {
    public var id: Int { hole }
    public let hole: Int
    public let par: Int?
    public let distanceM: Double
    /// Best first. Empty when no opening could be completed.
    public let plans: [HolePlan]
}

/// Port of `golfseek.hole_planner` and `golfseek.tee_aim`.
public struct HolePlanner: Sendable {
    public let course: CoursePack
    public let player: Player
    public var conditions = Conditions()
    public var preference = Preference.balanced

    public init(course: CoursePack, player: Player) {
        self.course = course
        self.player = player
    }

    private struct Setup {
        let strategy: HoleStrategy
        let tee: Point
        let par: Int?
    }

    private func setup(_ hole: Int, pin: Point?, par: Int?) throws -> Setup {
        guard let info = course.info.holes.first(where: { $0.hole == hole }), let tee = info.tee, let pin = pin ?? info.pin else {
            throw CaddieError("Hole \(hole) needs a mapped tee and green.")
        }
        let s = HoleStrategy(course: course, player: player, hole: hole, pin: pin, miss: player.miss ?? Miss(),
                             conditions: conditions, preference: preference)
        guard !s.clubs.isEmpty else { throw CaddieError("Add a flight club to your bag.") }
        return Setup(strategy: s, tee: tee, par: par)
    }

    /// Sensible first guesses: an aggressive Plan A and a safer Plan B.
    public func defaultClubs(hole: Int, par: Int?, pin: Point? = nil) -> (a: [String], b: [String]) {
        guard let s = try? setup(hole, pin: pin, par: par) else { return ([], []) }
        let clubs = s.strategy.clubs, yards = s.tee.distance(to: s.strategy.pin) / yardM
        func first(_ ids: String...) -> String? { ids.first { id in clubs.contains { $0.id == id } } }
        if par == 3 || yards < 245 {
            let near = clubs.enumerated().sorted {
                let x = abs($0.element.carry - yards), y = abs($1.element.carry - yards)
                return x == y ? $0.offset < $1.offset : x < y
            }.map(\.element.id)
            return ([near[0]], [near.count > 1 ? near[1] : near[0]])
        }
        let teeA = first("driver") ?? clubs[0].id
        var teeB = first("wood3", "iron2") ?? teeA
        if par == 5 || yards >= 470 {
            return ([teeA, first("wood3", "iron4") ?? teeA], [teeB, first("iron7", "iron8") ?? teeB])
        }
        if teeB == teeA { teeB = first("iron4") ?? teeB }
        return ([teeA], [teeB])
    }

    public func compare(hole: Int, a: [String], b: [String], aimA: HolePlan.Aim = .fairway, aimB: HolePlan.Aim = .fairway,
                        par: Int?, pin: Point? = nil, trials: Int = 20, seed: Int = 7) throws -> HoleComparison {
        let s = try setup(hole, pin: pin, par: par)
        let plans = [(a, aimA), (b, aimB)].map { plan(s, $0.0, $0.1, trials: trials, seed: seed) }
        guard plans.contains(where: { $0.decisionCost != nil }) else {
            throw CaddieError("Neither plan has a playable opening and completed trial.")
        }
        return HoleComparison(hole: hole, a: plans[0], b: plans[1],
                              aIsBest: (plans[0].decisionCost ?? .infinity) <= (plans[1].decisionCost ?? .infinity))
    }

    /// The two strongest openings on every hole, played out on the same seeds.
    public func project(pars: [Int: Int], pins: [Int: Point] = [:], trials: Int = 24, seed: Int = 7) -> [ProjectedHole] {
        let holes = course.info.holes
        return parallelMap(holes.count) { i -> ProjectedHole? in
            let hole = holes[i].hole
            guard let s = try? setup(hole, pin: pins[hole], par: pars[hole]) else { return nil }
            let st = s.strategy, lines = st.teeLines(from: s.tee)
            let costs = lines.map { st.screen($0, from: s.tee, lie: .tee, draws: 40) }
            let order = lines.indices.sorted {
                (costs[$0], abs(lines[$0].offset), lines[$0].club.id, lines[$0].offset)
                    < (costs[$1], abs(lines[$1].offset), lines[$1].club.id, lines[$1].offset)
            }
            var finalists: [Line] = []
            for k in order where finalists.count < 3 && !finalists.contains(where: { $0.club.id == lines[k].club.id }) {
                finalists.append(lines[k])
            }
            let scored = finalists.compactMap { line -> (Double, Double, Double, String)? in
                guard let e = st.evaluate(line, from: s.tee, lie: .tee, draws: .aim, count: 12) else { return nil }
                return (e.decisionCost, pyRound(e.water, 3), abs(pyRound(line.offset, 1)), line.club.id)
            }.sorted { $0 < $1 }
            let ids = scored.isEmpty ? finalists.prefix(2).map(\.club.id) : scored.prefix(2).map(\.3)
            let plans = ids.map { plan(s, [$0], .fairway, trials: trials, seed: seed) }.filter { $0.decisionCost != nil }
            return ProjectedHole(hole: hole, par: s.par, distanceM: s.tee.distance(to: st.pin), plans: plans.sorted {
                ($0.decisionCost!, $0.teeShare(.water), abs($0.teeOffsetDeg)) < ($1.decisionCost!, $1.teeShare(.water), abs($1.teeOffsetDeg))
            })
        }.compactMap { $0 }
    }

    /// Flies each swing of a trial again, keeping the ball's path.
    public func paths(of trial: HoleTrial, hole: Int, pin: Point? = nil) -> [[PathPoint]] {
        guard let s = try? setup(hole, pin: pin, par: nil) else { return [] }
        return trial.shots.compactMap { shot in
            s.strategy.swings(shot.line, from: shot.from, lie: shot.lie, draws: SwingDraws(seed: shot.seed, count: 1),
                              count: 1, recordPath: true).first?.path
        }
    }

    // MARK: Trials

    private func plan(_ s: Setup, _ clubs: [String], _ aim: HolePlan.Aim, trials count: Int, seed: Int) -> HolePlan {
        let st = s.strategy
        // Every trial opens from the same spot, so the tee line is chosen once.
        let firstClub = clubs.first.flatMap { id in st.clubs.first { $0.id == id } }
        let opening = firstClub.map { pickLine(s, $0, aim, from: s.tee, lie: teeLie(s), isTee: teeLie(s) == .tee) }
        let trials = parallelMap(count) { play(s, clubs, aim, opening: opening, seed: seed + $0 * 10) }
        let stats = PlanStats(trials, \.score)
        var typical = 0
        if let mean = stats.mean {
            let gap = trials.map { $0.score.map { abs(Double($0) - mean) } ?? .infinity }
            typical = gap.indices.min { gap[$0] < gap[$1] } ?? 0
        }
        return HolePlan(
            clubs: clubs, name: clubs.compactMap { id in st.clubs.first { $0.id == id }?.name }.joined(separator: " → "),
            aim: aim, trials: trials, stats: stats, decisionCost: cost(s, trials),
            teeOffsetDeg: pyRound(opening?.offset ?? 0, 1), typical: typical
        )
    }

    private func teeLie(_ s: Setup) -> Surface { course.surfaces.surface(x: s.tee.x, z: s.tee.z) }

    /// Ranked on uncapped scores, so a blowup still counts against the plan.
    private func cost(_ s: Setup, _ trials: [HoleTrial]) -> Double? {
        let raw = PlanStats(trials, \.rawScore)
        guard let mean = raw.mean, let first = trials.first(where: { !$0.shots.isEmpty })?.shots[0],
              let card = s.strategy.evaluate(first.line, from: first.from, lie: first.lie, draws: .aim, count: 32) else { return nil }
        let downside = max(card.downside, Double(raw.p90!) - mean)
        return preference.cost(mean + 8 * Double(raw.unfinished) / Double(trials.count), downside)
    }

    private func play(_ s: Setup, _ clubs: [String], _ aim: HolePlan.Aim, opening: Line?, seed: Int) -> HoleTrial {
        let st = s.strategy, green = course.green(st.hole)
        var p = s.tee, penalties = 0, shots: [PlannedShot] = [], putts: Int?
        while shots.count < 8 {
            let swing = shots.count, lie = course.surfaces.surface(x: p.x, z: p.z)
            let isTee = swing == 0 && lie == .tee
            let forced = swing < clubs.count ? st.clubs.first { $0.id == clubs[swing] } : nil
            let line: Line
            if swing == 0, let opening {
                line = opening
            } else if let forced {
                line = pickLine(s, forced, aim, from: p, lie: lie, isTee: isTee)
            } else {
                guard let (club, carry) = approach(st, p.distance(to: st.pin), lie) else { break }
                let picked = isTee ? pickLine(s, club, aim, from: p, lie: lie, isTee: true) : nil
                line = Line(club: club, carry: carry, offset: picked?.offset ?? 0, azimuth: picked?.azimuth ?? st.bearing(from: p))
            }
            guard let f = st.swings(line, from: p, lie: lie, draws: SwingDraws(seed: seed + swing, count: 1), count: 1).first else { break }
            let drop = f.surface == .unknown ? course.playableDrop(near: f.rest) : nil
            shots.append(PlannedShot(clubID: line.club.id, clubName: line.club.name, lie: lie, surface: f.surface,
                                     from: p, rest: f.rest, drop: drop?.0, carryM: f.carry, totalM: f.total, line: line, seed: seed + swing))
            // Water replays from the same spot.
            if f.surface == .water {
                penalties += 1
                continue
            }
            var surface = f.surface
            p = f.rest
            if surface == .unknown {
                penalties += 1
                guard let drop else { break }
                (p, surface) = drop
            }
            if surface == .green, green.surface(x: p.x, z: p.z) == .green {
                putts = Self.putts(yards: p.distance(to: st.pin) / yardM, seed: seed * 31 + 777, execution: st.miss.executionRate)
                break
            }
        }
        let raw = putts.map { shots.count + penalties + $0 }
        return HoleTrial(shots: shots, penalties: penalties, putts: putts, rawScore: raw,
                         score: raw.map { min($0, s.par.map { $0 + 2 } ?? .max) })
    }

    /// Distance-based putting odds. Not a green read.
    static func putts(yards: Double, seed: Int, execution: Double) -> Int {
        let rate = min(1, max(0, execution))
        let miss = max(0.45, min(1.75, 1 + (0.7 - rate) * 2.5)), make = max(0.65, min(1.3, 1 + (rate - 0.7) * 0.9))
        let (one, three): (Double, Double) = switch yards {
        case ...2: (0.75, 0)
        case ...6: (0.30, 0.02)
        case ...12: (0.08, 0.08)
        case ...20: (0.03, 0.18)
        default: (0.01, 0.32)
        }
        let p1 = min(0.95, max(0, one * make))
        var p3 = min(0.55, max(0, three * miss))
        if p1 + p3 > 0.98 { p3 = max(0, 0.98 - p1) }
        var random = PythonRandom(seed)
        let u = random.uniform()
        return u < p1 ? 1 : u < p1 + p3 ? 3 : 2
    }

    private func approach(_ st: HoleStrategy, _ distance: Double, _ lie: Surface) -> (FlightClub, Double?)? {
        let target = distance / yardM / LieSpec(lie).speed
        func nearest(_ clubs: [FlightClub]) -> FlightClub? { clubs.min { abs($0.carry - target) < abs($1.carry - target) } }
        let wedges = st.lobCovers(target) ? st.clubs.filter { $0.id == "lob_wedge" } : st.clubs.filter { $0.isWedge && $0.maxCarry >= target }
        if let wedge = nearest(wedges) { return (wedge, min(wedge.maxCarry, max(5, pyRound(target / 5) * 5))) }
        return nearest(st.clubs.filter { $0.id != "driver" }).map { ($0, nil) }
    }

    private func pickLine(_ s: Setup, _ club: FlightClub, _ aim: HolePlan.Aim, from p: Point, lie: Surface, isTee: Bool) -> Line {
        let st = s.strategy, base = st.bearing(from: p), speed = LieSpec(lie).speed
        let target = p.distance(to: st.pin) / (speed * speed * yardM) - st.miss.distanceBiasYd
        let partial = club.isWedge && target <= club.maxCarry + 6 && target >= 5
        let carry = partial ? min(club.maxCarry, max(5, pyRound(target))) : nil
        func line(_ offset: Double) -> Line { Line(club: club, carry: carry, offset: offset, azimuth: base + offset) }
        guard aim == .fairway else { return line(0) }
        if isTee, carry == nil { return line(teeOffset(st, club, from: p, base: base, lie: lie)) }
        return st.offsets([-18, -12, -8, -4, 0, 4, 8, 12, 18], lengthYd: carry ?? club.carry).map(line)
            .map { (cost: st.screen($0, from: p, lie: lie, draws: 32), line: $0) }
            .min { ($0.cost, abs($0.line.offset), $0.line.offset) < ($1.cost, abs($1.line.offset), $1.line.offset) }!.line
    }

    // MARK: Tee line

    /// Turns the simulated pattern to find the line with the most room, then checks it on the real terrain.
    private func teeOffset(_ st: HoleStrategy, _ club: FlightClub, from p: Point, base: Double, lie: Surface) -> Double {
        guard let fairway = course.fairwayOutline(st.hole) else { return 0 }
        let driver = club.id == "driver"
        func pattern(_ shift: Double) -> [(Point, Point)] {
            st.swings(Line(club: club, carry: nil, offset: shift, azimuth: base + shift), from: p, lie: lie, draws: .aim, count: 64)
                .map { ($0.landing, $0.rest) }
        }
        var rows = pattern(0)
        guard !rows.isEmpty else { return 0 }
        var candidate = 0.0, costs: [(shift: Double, cost: Double)] = []
        for round in 0..<3 {
            costs.append((candidate, lineCost(st, fairway, rows, driver) + 4 * (1 - Double(rows.count) / 64) + abs(candidate) * 0.001))
            if round == 2 { break }
            let now = rows
            let turned = parallelMap(181) { k -> Double in
                let offset = -45 + Double(k) * 0.5, a = offset * .pi / 180, c = cos(a), s = sin(a)
                func turn(_ q: Point) -> Point {
                    let x = q.x - p.x, z = q.z - p.z
                    return Point(x: x * c - z * s + p.x, z: x * s + z * c + p.z)
                }
                return lineCost(st, fairway, now.map { (turn($0.0), turn($0.1)) }, driver) + abs(offset) * 0.001
            }
            let change = -45 + Double(turned.indices.min { turned[$0] < turned[$1] }!) * 0.5
            candidate = max(-45, min(45, candidate + change))
            if costs.contains(where: { $0.shift == candidate }) { break }
            rows = pattern(candidate)
            if rows.isEmpty { break }
        }
        return costs.min { $0.cost < $1.cost }!.shift
    }

    private func lineCost(_ st: HoleStrategy, _ fairway: Outline, _ rows: [(Point, Point)], _ driver: Bool) -> Double {
        let green = course.green(st.hole)
        func risk(_ q: Point) -> Double {
            switch course.surfaces.surface(x: q.x, z: q.z) {
            case .green where green.surface(x: q.x, z: q.z) == .green: -0.3
            case .fairway where fairway.contains(q): 0
            case .water, .unknown: 4
            case .bunker: 2
            case .deepRough: 1.5
            default: 1
            }
        }
        let n = Double(rows.count)
        var cost = rows.reduce(0) { $0 + 0.25 * risk($1.0) + 0.75 * risk($1.1) } / n
        cost += rows.reduce(0) { $0 + $1.1.distance(to: st.pin) } / n / (driver ? 125 : 350)
        // Reward a middle finish with room on both sides.
        let mid = Point(x: median(rows.map(\.1.x)), z: median(rows.map(\.1.z)))
        switch course.surfaces.surface(x: mid.x, z: mid.z) {
        case .fairway where fairway.contains(mid): cost -= 0.5 + min(18, fairway.edgeDistance(mid)) * (driver ? 0.015 : 0.023)
        case .green where green.surface(x: mid.x, z: mid.z) == .green: cost -= 1
        default: break
        }
        return cost
    }
}

/// A hole's merged fairway, for room-to-the-edge checks.
struct Outline: Sendable {
    let polygons: [[[Double]]]
    private let map: SurfaceMap

    init(_ polygons: [[[Double]]]) {
        self.polygons = polygons
        map = SurfaceMap(polygons.map { SurfaceArea(surface: .fairway, hole: nil, rings: $0) })
    }

    func contains(_ p: Point) -> Bool { map.surface(x: p.x, z: p.z) == .fairway }

    func edgeDistance(_ p: Point) -> Double {
        var best = Double.infinity
        for ring in polygons.joined() {
            var ax = ring[ring.count - 2], az = ring[ring.count - 1]
            for i in stride(from: 0, to: ring.count, by: 2) {
                let bx = ring[i], bz = ring[i + 1], dx = bx - ax, dz = bz - az
                let t = Ballistics.clamp(((p.x - ax) * dx + (p.z - az) * dz) / max(dx * dx + dz * dz, 1e-18), 0, 1)
                best = min(best, hypot(ax + t * dx - p.x, az + t * dz - p.z))
                (ax, az) = (bx, bz)
            }
        }
        return best
    }
}
