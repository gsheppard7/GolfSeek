import Foundation

/// Port of `golfseek.shot_browser.browse_clubs` and `golfseek.caddie_live.advise_shot`.
public struct CaddieRequest: Sendable {
    public enum Location: Sendable {
        case tee
        case distance(yards: Double)
        case map(Point)
    }

    public var hole: Int
    public var location: Location
    public var lie: Surface?
    public var pin: Point?
    public var conditions = Conditions()
    public var preference = Preference.balanced
    public var miss: Miss?

    public init(hole: Int, location: Location, lie: Surface? = nil) {
        self.hole = hole
        self.location = location
        self.lie = lie
    }
}

public struct CaddieError: LocalizedError {
    public let errorDescription: String?

    init(_ message: String) { errorDescription = message }
}

public struct ClubOption: Sendable, Identifiable {
    public var id: String { clubID }
    public let clubID, clubName: String
    public let carryTargetYd: Double?
    public let offsetDeg, azimuthDeg: Double
    public let expectedStrokes, decisionCost: Double
    public let medianCarryM, medianTotalM, medianRemainingM: Double
    /// Nil when the club was only screened, not flown over the terrain.
    public let odds: Odds?
    public let aimPoint, medianRest: Point
    /// Where each simulated swing finished.
    public let finishes: [Point]
    public var isPartial: Bool { carryTargetYd != nil }

    public struct Odds: Sendable {
        public let green, fairway, rough, bunker, water, unknown: Double
    }
}

extension ClubOption {
    init(_ line: Line, _ e: Evaluation, aimPoint: Point, pin: Point) {
        self.init(
            clubID: line.club.id, clubName: line.club.name, carryTargetYd: line.carry,
            offsetDeg: pyRound(line.offset, 1), azimuthDeg: line.azimuth,
            expectedStrokes: pyRound(e.expected, 3), decisionCost: e.decisionCost,
            medianCarryM: pyRound(median(e.finishes.map(\.carry)), 2),
            medianTotalM: pyRound(median(e.finishes.map(\.total)), 2),
            medianRemainingM: pyRound(median(e.finishes.map { $0.rest.distance(to: pin) }), 2),
            odds: .init(green: e.green, fairway: e.fairway, rough: e.rough,
                        bunker: e.bunker, water: e.water, unknown: e.unknown),
            aimPoint: aimPoint, medianRest: e.medianRest, finishes: e.finishes.map(\.rest)
        )
    }
}

public struct ShotPlan: Sendable {
    public let option: ClubOption
    public let headline, aimText, bestCase: String
    public let why, avoid: [String]
    public let nextShot: String?
    /// The same swing with no miss in it.
    public let idealShot: ShotResult?
}

public struct Advice: Sendable {
    public let hole: Int
    public let start, target: Point
    public let lie: Surface
    public let locationNote: String?
    public let distanceYd, elevationChangeYd: Int
    public let elevationNote: String
    public let planA: ShotPlan
    public let planB: ShotPlan?
    public let clubs: [ClubOption]
}

public struct Caddie: Sendable {
    public let course: CoursePack
    public var player: Player

    public init(course: CoursePack, player: Player) {
        self.course = course
        self.player = player
    }

    static let pickableLies: Set<Surface> = [.tee, .fairway, .rough, .deepRough, .bunker, .green]

    public func advise(_ request: CaddieRequest) throws -> Advice {
        guard let info = course.info.holes.first(where: { $0.hole == request.hole }) else {
            throw CaddieError("Hole must be between 1 and 18.")
        }
        guard let pin = request.pin ?? info.pin else {
            throw CaddieError("Hole \(request.hole) has no mapped pin.")
        }
        let start: Point, note: String?
        var picked = request.lie
        switch request.location {
        case .tee:
            guard let tee = info.tee else {
                throw CaddieError("Hole \(request.hole) has no mapped tee. Pick your spot on the map or enter yardage.")
            }
            (start, note, picked) = (tee, "Hole \(request.hole) tee.", .tee)
        case .distance(let yards):
            guard yards.isFinite, (5...650).contains(yards) else {
                throw CaddieError("Distance must be between 5 and 650 yards.")
            }
            let lie = picked ?? .fairway
            (start, note) = try course.place(yards: yards, hole: request.hole, pin: pin, tee: info.tee, lie: lie)
            picked = lie
        case .map(let point):
            (start, note) = (point, nil)
        }
        return try advise(request, start: start, pin: pin, picked: picked, note: note)
    }

    private func advise(_ request: CaddieRequest, start: Point, pin: Point, picked: Surface?, note: String?) throws -> Advice {
        guard let startHeight = course.terrain.groundHeight(start.x, start.z) else {
            throw CaddieError("Pick a ball position on valid terrain.")
        }
        let distance = start.distance(to: pin)
        guard distance >= 1 else { throw CaddieError("Pick a target at least 1 meter away from the ball.") }
        let detected = course.surfaces.surface(x: start.x, z: start.z)
        let chosen = picked.flatMap { Self.pickableLies.contains($0) ? $0 : nil }
        var lie = chosen ?? detected
        if lie == .water {
            throw CaddieError("Ball is in water. Pick a drop/replay location or override the lie.")
        }
        var lieNote = note
        if lie == .unknown {
            lie = .rough
            lieNote = note ?? "Unmapped ground treated as rough for preview."
        }

        let miss = request.miss ?? player.miss ?? Miss()
        let strategy = HoleStrategy(course: course, player: player, hole: request.hole, pin: pin, miss: miss,
                                    conditions: request.conditions, preference: request.preference)
        let swingLie = chosen ?? detected
        let options = browse(strategy, start: start, lie: lie, swingLie: swingLie, distance: distance)
        guard let best = options.first else { throw CaddieError("No eligible flight clubs in this bag for this lie.") }
        let second = options.dropFirst().first { $0.odds != nil && $0.clubID != best.clubID }

        let climb = (course.terrain.groundHeight(pin.x, pin.z) ?? startHeight) - startHeight
        let elevation = Int(pyRound(pyRound(climb, 2) / yardM))
        let elevationNote = elevation >= 2 ? "+\(elevation) yd uphill" : elevation <= -2 ? "\(elevation) yd downhill" : "level"
        let distanceYd = Int(pyRound(pyRound(distance, 2) / yardM))
        let words = Wording(
            player: player, options: options, fromTee: lie == .tee,
            target: lie == .tee && distanceYd > 235 ? "the landing area" : "the pin", elevation: elevationNote
        )
        let replays = parallelMap(second == nil ? 1 : 2) { i in
            idealShot(i == 0 ? best : second!, from: start, lie: swingLie, conditions: request.conditions)
        }
        return Advice(
            hole: request.hole, start: start, target: pin, lie: lie, locationNote: lieNote,
            distanceYd: distanceYd, elevationChangeYd: elevation, elevationNote: elevationNote,
            planA: words.planA(best, ideal: replays[0]),
            planB: second.map { words.planB($0, best: best, ideal: replays[1]) },
            clubs: options
        )
    }

    private func browse(_ s: HoleStrategy, start: Point, lie: Surface, swingLie: Surface, distance: Double) -> [ClubOption] {
        let base = s.bearing(from: start), lieSpeed = LieSpec(lie).speed
        let targetYd = distance / (lieSpeed * lieSpeed * yardM) - s.miss.distanceBiasYd
        // The 58° is the only club at or under its full carry.
        let covered = s.lobCovers(targetYd)
        let eligible: [(club: FlightClub, carry: Double?)] = s.clubs.compactMap { c in
            if covered, c.id != "lob_wedge" { return nil }
            if c.id == "driver", lie != .tee { return nil }
            if c.isWedge, targetYd <= c.maxCarry + 8, targetYd >= 5 {
                return (c, min(c.maxCarry, max(5, pyRound(targetYd))))
            }
            if c.carry > max(targetYd + 80, 120), targetYd < 100 { return nil }
            return (c, nil)
        }
        // Best line per club on flat projections.
        let screened = parallelMap(eligible.count) { i -> (cost: Double, line: Line) in
            let (club, carry) = eligible[i]
            return s.offsets([-18, -12, -8, -4, 0, 4, 8, 12, 18], lengthYd: carry ?? club.carry)
                .map { offset -> (cost: Double, line: Line) in
                    let line = Line(club: club, carry: carry, offset: offset, azimuth: base + offset)
                    return (s.screen(line, from: start, lie: lie, draws: 32), line)
                }
                .min { ($0.cost, abs($0.line.offset)) < ($1.cost, abs($1.line.offset)) }!
        }
        let ranked = screened.enumerated()
            .sorted { ($0.element.cost, $0.offset) < ($1.element.cost, $1.offset) }.map(\.element)

        // Six clubs get full terrain flights. The rest keep their screened estimate.
        let options = parallelMap(ranked.count) { i -> ClubOption in
            let (cost, line) = ranked[i]
            let a = line.azimuth * .pi / 180
            func along(_ r: Double) -> Point { Point(x: start.x + r * cos(a), z: start.z + r * sin(a)) }
            if i < 6, let e = s.evaluate(line, from: start, lie: swingLie, draws: .browser, count: 20) {
                return ClubOption(line, e, aimPoint: along(min(e.medianRest.distance(to: start), distance)), pin: s.pin)
            }
            let carry = line.lengthYd * yardM * lieSpeed
            return ClubOption(
                clubID: line.club.id, clubName: line.club.name, carryTargetYd: line.carry,
                offsetDeg: pyRound(line.offset, 1), azimuthDeg: line.azimuth,
                expectedStrokes: pyRound(cost, 3), decisionCost: pyRound(cost, 3),
                medianCarryM: pyRound(carry, 2), medianTotalM: pyRound(carry, 2),
                medianRemainingM: pyRound(abs(distance - carry), 2), odds: nil,
                aimPoint: along(carry), medianRest: along(carry), finishes: []
            )
        }
        func key(_ o: ClubOption) -> (Int, Double, Double, Double) {
            (o.odds == nil ? 1 : 0, o.decisionCost, pyRound(o.odds?.water ?? 0, 3), abs(o.offsetDeg))
        }
        return options.enumerated().sorted {
            let a = key($0.element), b = key($1.element)
            return a == b ? $0.offset < $1.offset : a < b
        }.map(\.element)
    }

    /// Any club at any spot the golfer picks, from the same ball as `advice`.
    public func shot(_ clubID: String, toward aim: Point, from advice: Advice, conditions: Conditions, preference: Preference) -> ClubOption? {
        let s = HoleStrategy(course: course, player: player, hole: advice.hole, pin: advice.target,
                             miss: player.miss ?? Miss(), conditions: conditions, preference: preference)
        let start = advice.start, reach = start.distance(to: aim), speed = LieSpec(advice.lie).speed
        guard let club = s.clubs.first(where: { $0.id == clubID }), reach >= 1 else { return nil }
        let target = reach / (speed * speed * yardM) - s.miss.distanceBiasYd
        let partial = club.isWedge && target <= club.maxCarry + 8
        let azimuth = atan2(aim.z - start.z, aim.x - start.x) * 180 / .pi
        let line = Line(club: club, carry: partial ? min(club.maxCarry, max(5, pyRound(target))) : nil,
                        offset: remainder(azimuth - s.bearing(from: start), 360), azimuth: azimuth)
        guard let e = s.evaluate(line, from: start, lie: advice.lie, draws: .browser, count: 20) else { return nil }
        let a = azimuth * .pi / 180, r = e.medianRest.distance(to: start)
        return ClubOption(line, e, aimPoint: Point(x: start.x + r * cos(a), z: start.z + r * sin(a)), pin: s.pin)
    }

    /// The same swing with no miss in it, for the 3D view.
    public func replay(_ option: ClubOption, from advice: Advice, conditions: Conditions) -> ShotResult? {
        idealShot(option, from: advice.start, lie: advice.lie, conditions: conditions)
    }

    private func idealShot(_ o: ClubOption, from start: Point, lie: Surface, conditions: Conditions) -> ShotResult? {
        guard let club = player.clubs.first(where: { $0.id == o.clubID })?.full else { return nil }
        let spec = LieSpec(lie)
        let speeds = SpeedSolver.shared.swing(club, carryTargetYd: o.carryTargetYd, distanceBiasYd: 0)
        return Ballistics.simulate(
            Launch(ballSpeed: speeds.typical * spec.speed, launchAngleDeg: club.launch + spec.launchAdd,
                   aimDeg: o.azimuthDeg, spinRPM: club.spin),
            fromX: start.x, z: start.z, terrain: course.terrain, surfaces: course.surfaces,
            conditions: conditions, dt: 0.004, recordPath: true
        )
    }
}

/// Plain-English lines built only from the simulated odds. Same thresholds and text as the web caddie.
private struct Wording {
    let player: Player
    let options: [ClubOption]
    let fromTee: Bool
    let target, elevation: String

    private func yards(_ m: Double) -> Int? { m == 0 ? nil : Int(pyRound(m / yardM)) }
    private func percent(_ v: Double) -> String { "\(Int(pyRound(pyRound(v, 3) * 100)))%" }

    private func aim(_ o: ClubOption) -> String {
        if abs(o.offsetDeg) < 1.5 || o.medianCarryM < 10 { return "Aim straight at \(target)" }
        let side = o.offsetDeg > 0 ? "right" : "left"
        let yd = Int(pyRound(abs(tan(o.offsetDeg * .pi / 180) * o.medianCarryM) / yardM))
        return yd <= 2 ? "Aim slightly \(side) of \(target)" : "Aim \(yd) yd \(side) of \(target)"
    }

    private func closestClub(_ yards: Int) -> String? {
        player.clubs.filter { $0.flight != "not_modeled" && ($0.typicalCarryYd ?? 0) > 0 }
            .min { abs($0.typicalCarryYd! - Double(yards)) < abs($1.typicalCarryYd! - Double(yards)) }?.name
    }

    private func odds(_ o: ClubOption) -> [String] {
        guard let p = o.odds else { return [] }
        if p.green >= 0.25 { return ["\(percent(p.green)) green hit rate"] }
        return fromTee ? ["\(percent(p.fairway)) fairway"] : []
    }

    private func dangers(_ o: ClubOption) -> [String] {
        guard let p = o.odds else { return [] }
        var out: [String] = []
        if p.water >= 0.05 { out.append("Water in play (\(percent(p.water)))") }
        if p.bunker >= 0.10 { out.append("Bunker risk (\(percent(p.bunker)))") }
        if p.rough >= 0.35, p.green < 0.45 { out.append("Rough miss (\(percent(p.rough)))") }
        return out
    }

    private func bestCase(_ o: ClubOption) -> String {
        let left = yards(o.medianRemainingM), total = yards(o.medianTotalM) ?? yards(o.medianCarryM) ?? 0
        if let p = o.odds, p.green >= 0.15 {
            if let left, left > 12 {
                return "Clean strike lands on the green (est. \(left) yd remaining to pin) for a birdie look."
            }
            return "Clean strike holds the green inside realistic birdie range."
        }
        if let left, left > 20 {
            return closestClub(left).map { "Finds the fairway at ~\(total) yd, leaving ~\(left) yd (\($0))." }
                ?? "Finds the fairway at ~\(total) yd, leaving ~\(left) yd in."
        }
        return "Advances cleanly to ~\(total) yd total."
    }

    private func next(_ o: ClubOption) -> String? {
        guard let left = yards(o.medianRemainingM), left >= 25, let club = closestClub(left) else { return nil }
        return "Leaves ~\(left) yd → \(club) into the green"
    }

    private func headline(_ o: ClubOption) -> String {
        if let carry = o.carryTargetYd { return "\(o.clubName) (\(Int(pyRound(carry))) yd)" }
        return o.clubName + (yards(o.medianCarryM).map { " · \($0) yd" } ?? "")
    }

    private func two(_ v: Double) -> String { String(format: "%.2f", v) }

    private func plan(_ o: ClubOption, why: [String], avoid: [String], ideal: ShotResult?) -> ShotPlan {
        ShotPlan(option: o, headline: headline(o), aimText: aim(o), bestCase: bestCase(o),
                 why: why + (elevation == "level" ? [] : [elevation]),
                 avoid: avoid.isEmpty ? ["Big hazards look clear on this line"] : avoid,
                 nextShot: next(o), idealShot: ideal)
    }

    func planA(_ o: ClubOption, ideal: ShotResult?) -> ShotPlan {
        var why = ["Lowest modeled score (\(two(o.expectedStrokes)) strokes left)"] + odds(o)
        if options.count > 1, options[1].odds != nil {
            let gain = options[1].expectedStrokes - o.expectedStrokes
            if gain >= 0.04 { why.append("saves \(two(gain)) vs \(options[1].clubName)") }
        }
        let water = o.odds?.water ?? 0
        if water <= 0.01, options.prefix(4).contains(where: { ($0.odds?.water ?? 0) >= 0.1 }) {
            why.append("keeps water out of play")
        }
        var avoid = dangers(o)
        if water < 0.05, let wet = options.dropFirst().prefix(3).first(where: { ($0.odds?.water ?? 0) >= 0.15 }) {
            avoid.append("Aggressive \(wet.clubName) brings water (\(percent(wet.odds!.water)))")
        }
        return plan(o, why: why, avoid: avoid, ideal: ideal)
    }

    func planB(_ o: ClubOption, best: ClubOption, ideal: ShotResult?) -> ShotPlan {
        var why = ["Runner-up score (\(two(o.expectedStrokes)) strokes left)"]
        let gap = o.expectedStrokes - best.expectedStrokes
        if gap >= 0.01 { why.append("+\(two(gap)) vs \(best.clubName)") }
        return plan(o, why: why + odds(o), avoid: dangers(o), ideal: ideal)
    }
}
