import Foundation

public enum Preference: String, Codable, CaseIterable, Sendable {
    case balanced, conservative, aggressive

    func cost(_ mean: Double, _ downside: Double) -> Double {
        switch self {
        case .balanced: mean + 0.15 * downside
        case .conservative: mean + 0.5 * downside
        case .aggressive: mean
        }
    }
}

public struct Point: Codable, Sendable, Hashable {
    public var x, z: Double

    public init(x: Double, z: Double) {
        self.x = x
        self.z = z
    }

    public func distance(to o: Point) -> Double { hypot(x - o.x, z - o.z) }
}

struct Line: Sendable {
    let club: FlightClub
    let carry: Double?
    let offset: Double
    let azimuth: Double
    var lengthYd: Double { carry ?? club.carry }
}

struct Finish: Sendable {
    let landing, rest: Point
    let carry, total: Double
    let surface: Surface
    let path: [PathPoint]
}

struct Evaluation: Sendable {
    let finishes: [Finish]
    let expected, downside, decisionCost: Double
    let green, fairway, rough, bunker, water, unknown: Double
    let medianRest: Point
}

/// Port of `golfseek.hole_strategy` with the preview position model the live caddie uses.
struct HoleStrategy: Sendable {
    let course: CoursePack
    let hole: Int
    let pin: Point
    let clubs: [FlightClub]
    let miss: Miss
    let conditions: Conditions
    let preference: Preference
    private let green: SurfaceMap
    private let windX, windZ: Double

    static let previewOffsets: [Double] = [0, -5, 5, -15, 15]

    init(course: CoursePack, player: Player, hole: Int, pin: Point, miss: Miss,
         conditions: Conditions, preference: Preference) {
        self.course = course
        self.hole = hole
        self.pin = pin
        self.miss = miss
        self.conditions = conditions
        self.preference = preference
        clubs = player.clubs.compactMap(\.full)
        green = course.green(hole)
        let bearing = conditions.windFromDeg * .pi / 180
        windX = -sin(bearing) * conditions.windSpeed
        windZ = cos(bearing) * conditions.windSpeed
    }

    func bearing(from p: Point) -> Double { atan2(pin.z - p.z, pin.x - p.x) * 180 / .pi }

    func lobCovers(_ yards: Double) -> Bool {
        clubs.contains { $0.id == "lob_wedge" && yards <= $0.maxCarry + 0.25 }
    }

    /// Strokes left after one flat-projected swing. Used for pruning and one-shot lookahead.
    func screen(_ line: Line, from p: Point, lie: Surface, draws n: Int) -> Double {
        let d = SwingDraws.screening, c = line.club, spec = LieSpec(lie)
        let scale = spec.speed * spec.speed
        let length = line.lengthYd * yardM
        let center = length + (max(0, c.total - c.carry) + miss.distanceBiasYd) * yardM
        let a = line.azimuth * .pi / 180, cosA = cos(a), sinA = sin(a)
        let replay = 2.35 + p.distance(to: pin) / 150
        var sum = 0.0
        for i in 0..<n {
            let mishit = d.strike[i] < c.mishit
            let along = max(0, center + c.carryStd * yardM * d.along[i]) * scale * (mishit ? 0.73 : 1)
            let across = (c.lateralStd * spec.lateral * d.across(i, rho: c.rho) * (mishit ? 1.8 : 1.2)
                + miss.lateralBiasYd) * yardM
            let drift = length * d.gustScale(i) / 100
            let q = Point(x: p.x + cosA * along - sinA * across + windX * drift,
                          z: p.z + sinA * along + cosA * across + windZ * drift)
            let surface = course.surfaces.surface(x: q.x, z: q.z)
            if surface == .water {
                sum += 1 + replay
                continue
            }
            let remaining = q.distance(to: pin)
            if surface == .green, green.surface(x: q.x, z: q.z) == .green {
                sum += remaining <= 6 * yardM ? 1 : 2
                continue
            }
            let extra = switch surface {
            case .unknown: 1.2
            case .bunker: 0.45
            case .deepRough: 0.4
            case .rough: 0.18
            default: 0.0
            }
            sum += 2.35 + remaining / 150 + extra
        }
        return 1 + sum / Double(n)
    }

    /// The few follow-up swings worth previewing from a lie.
    private func previewLines(from p: Point, lie: Surface) -> [Line] {
        let base = bearing(from: p), speed = LieSpec(lie).speed
        let target = p.distance(to: pin) / (speed * speed * yardM) - miss.distanceBiasYd
        let covered = lobCovers(target)
        var options: [(club: FlightClub, carry: Double?)] = []
        for c in clubs {
            if covered, c.id != "lob_wedge" { continue }
            if c.id == "driver", lie != .tee { continue }
            if c.isWedge, target <= c.maxCarry + (c.id == "lob_wedge" ? 0 : 8) {
                options.append((c, min(c.maxCarry, max(5, pyRound(target - 2)))))
            } else if c.carry <= target + 30 {
                options.append((c, nil))
            }
        }
        options.sort {
            let a = abs(($0.carry ?? $0.club.carry) - target), b = abs(($1.carry ?? $1.club.carry) - target)
            return a == b ? $0.club.id < $1.club.id : a < b
        }
        let kept = options.prefix(3) + options.dropFirst(5).prefix(1)
        return kept.flatMap { option in
            offsets(Self.previewOffsets, lengthYd: option.carry ?? option.club.carry).map {
                Line(club: option.club, carry: option.carry, offset: $0, azimuth: base + $0)
            }
        }
    }

    /// Every degree from 45 left to 45 right, for each club that could open the hole.
    func teeLines(from p: Point) -> [Line] {
        let base = bearing(from: p), target = p.distance(to: pin) / yardM - miss.distanceBiasYd
        let covered = lobCovers(target), sweep = (-45...45).map(Double.init)
        return clubs.flatMap { c -> [Line] in
            if covered, c.id != "lob_wedge" { return [] }
            var carries: [Double?] = []
            if c.isWedge, target <= c.maxCarry + (c.id == "lob_wedge" ? 0 : 8) {
                for v in [target, target - 3, target - 7] {
                    let carry = min(c.maxCarry, max(5, pyRound(v)))
                    if !carries.contains(carry) { carries.append(carry) }
                }
            } else if c.carry <= target + 30 {
                carries = [nil]
            }
            return carries.flatMap { carry in
                offsets(sweep, lengthYd: carry ?? c.carry).map { Line(club: c, carry: carry, offset: $0, azimuth: base + $0) }
            }
        }
    }

    /// Centers a sweep on the player's start-line correction. Always keeps the pin line first.
    func offsets(_ sweep: [Double], lengthYd: Double) -> [Double] {
        let correction = atan2(miss.lateralBiasYd, lengthYd) * 180 / .pi
        var out = [0.0]
        for v in sweep {
            let shifted = pyRound(v - correction, 1)
            if !out.contains(shifted) { out.append(shifted) }
        }
        return out
    }

    private func continuation(from p: Point, lie: Surface) -> Double {
        previewLines(from: p, lie: lie).reduce(8) { min($0, screen($1, from: p, lie: lie, draws: 16)) }
    }

    /// Full-terrain swings for one line, valued by what each finish leaves.
    func evaluate(_ line: Line, from p: Point, lie: Surface, draws d: SwingDraws, count n: Int) -> Evaluation? {
        let finishes = swings(line, from: p, lie: lie, draws: d, count: n)
        guard !finishes.isEmpty else { return nil }
        var water = 0, unknown = 0, greens = 0, future: [Double] = []
        for f in finishes {
            if f.surface == .water {
                water += 1
                continue
            }
            var at = f.rest, surface = f.surface
            if surface == .unknown {
                unknown += 1
                guard let drop = course.playableDrop(near: at) else {
                    future.append(8)
                    continue
                }
                (at, surface) = drop
            }
            if surface == .green, green.surface(x: at.x, z: at.z) == .green {
                if f.surface != .unknown { greens += 1 }
                future.append(at.distance(to: pin) / yardM <= 6 ? 1 : 2)
            } else {
                future.append(continuation(from: at, lie: surface))
            }
        }
        guard !future.isEmpty else { return nil }
        let missing = n - finishes.count
        // Water replays the same decision; a failed swing costs eight.
        let expected = (Double(n + water + unknown + 8 * missing) + future.reduce(0, +)) / Double(n - water)
        func share(_ s: Surface...) -> Double {
            Double(finishes.count { s.contains($0.surface) }) / Double(n)
        }
        let bunker = share(.bunker)
        let downside = Double(2 * water + unknown + 8 * missing) / Double(n) + 0.5 * bunker
        return Evaluation(
            finishes: finishes, expected: expected, downside: downside,
            decisionCost: preference.cost(expected, downside),
            green: Double(greens) / Double(n), fairway: share(.fairway), rough: share(.rough, .deepRough),
            bunker: bunker, water: share(.water), unknown: share(.unknown),
            medianRest: Point(x: median(finishes.map(\.rest.x)), z: median(finishes.map(\.rest.z)))
        )
    }

    func swings(_ line: Line, from p: Point, lie: Surface, draws d: SwingDraws, count: Int,
                recordPath: Bool = false) -> [Finish] {
        let c = line.club, spec = LieSpec(lie)
        let s = SpeedSolver.shared.swing(c, carryTargetYd: line.carry, distanceBiasYd: miss.distanceBiasYd)
        let typical = s.typical * spec.speed, maximum = s.maximum * spec.speed
        let carryYd = max(5, s.intendedYd + miss.distanceBiasYd), carryM = carryYd * yardM
        let lateralM = c.lateralStd * spec.lateral * yardM
        let sigma = atan(lateralM / carryM) * 180 / .pi
        let bias = atan(miss.lateralBiasYd * yardM / carryM) * 180 / .pi
        let spread = c.carryStd / carryYd
        let noisy = lateralM > 0 || c.carryStd > 0
        var air = conditions
        return (0..<count).compactMap { i in
            let mishit = d.strike[i] < c.mishit
            var speed = Ballistics.clamp(typical * (1 + 0.5 * spread * d.along[i]), typical * 0.62, maximum)
            var angle = c.launch + spec.launchAdd, spin = c.spin
            if noisy || mishit {
                angle += d.launch[2 * i] * (mishit ? 2.2 : 0.7)
                spin *= Ballistics.clamp(1 + 0.05 * d.launch[2 * i + 1], 0.8, 1.2)
            }
            if mishit {
                speed *= 0.85
                angle += 1.2
            }
            let aimError = bias + sigma * d.across(i, rho: c.rho) * (mishit ? 1.8 : 1.2)
            air.windSpeed = conditions.windSpeed * d.gustScale(i)
            guard let r = Ballistics.simulate(
                Launch(ballSpeed: speed, launchAngleDeg: Ballistics.clamp(angle, 4, 42),
                       aimDeg: line.azimuth + aimError, spinRPM: max(200, spin), spinAxisTiltDeg: aimError * 0.15),
                fromX: p.x, z: p.z, terrain: course.terrain, surfaces: course.surfaces,
                conditions: air, dt: 0.01, maxTime: 12, recordPath: recordPath
            ) else { return nil }
            return Finish(landing: Point(x: r.landing.x, z: r.landing.z), rest: Point(x: r.rest.x, z: r.rest.z),
                          carry: r.carry, total: r.total, surface: r.restSurface, path: r.path)
        }
    }
}

func median(_ values: [Double]) -> Double {
    let s = values.sorted(), m = s.count / 2
    return s.isEmpty ? .nan : s.count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2
}

/// Each index is written by exactly one worker.
private struct Slots<T>: @unchecked Sendable { let base: UnsafeMutablePointer<T?> }

/// Runs `body` for every index across the cores and keeps the order.
func parallelMap<T>(_ count: Int, _ body: @Sendable (Int) -> T) -> [T] {
    var out = [T?](repeating: nil, count: count)
    out.withUnsafeMutableBufferPointer { buffer in
        guard let base = buffer.baseAddress else { return }
        let slots = Slots(base: base)
        DispatchQueue.concurrentPerform(iterations: count) { slots.base[$0] = body($0) }
    }
    return out.map { $0! }
}
