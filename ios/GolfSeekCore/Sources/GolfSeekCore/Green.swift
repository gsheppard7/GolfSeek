import Foundation

/// One green's checked slope grid. Port of `golfseek.green_analysis`. Practice estimate, not a survey.
public struct Green: Codable, Sendable {
    public let hole: Int
    public let reason: String?
    let x0, z0, dx, dz: Double
    let rows, columns: Int
    /// Height, x slope, z slope for each node. Nil where the data is missing or noisy.
    let nodes: [Double?]
    /// One per cell, (rows - 1) by (columns - 1).
    let mask: [Bool]

    public struct Sample: Sendable {
        public let height, slopeX, slopeZ: Double
        /// Rise over run.
        public var grade: Double { hypot(slopeX, slopeZ) }
    }

    public struct Cell: Sendable {
        public let center: Point
        public let size: Double
        public let sample: Sample
    }

    private func node(_ r: Int, _ c: Int) -> (Double, Double, Double) {
        let k = 3 * (r * columns + c)
        return (nodes[k] ?? .nan, nodes[k + 1] ?? .nan, nodes[k + 2] ?? .nan)
    }

    public func sample(_ x: Double, _ z: Double) -> Sample? {
        guard reason == nil else { return nil }
        let a = (x - x0) / dx, b = (z - z0) / dz
        guard a.isFinite, b.isFinite, abs(a) < 1e6, abs(b) < 1e6 else { return nil }
        let j = Int(a.rounded(.down)), i = Int(b.rounded(.down))
        // A point on a shared edge may use either neighbor.
        for r in b == Double(i) ? [i, i - 1] : [i] {
            for c in a == Double(j) ? [j, j - 1] : [j] {
                guard r >= 0, r < rows - 1, c >= 0, c < columns - 1, mask[r * (columns - 1) + c] else { continue }
                let t = a - Double(c), s = b - Double(r)
                let p = node(r, c), q = node(r, c + 1), u = node(r + 1, c), v = node(r + 1, c + 1)
                func mix(_ k: KeyPath<(Double, Double, Double), Double>) -> Double {
                    (1 - s) * ((1 - t) * p[keyPath: k] + t * q[keyPath: k]) + s * ((1 - t) * u[keyPath: k] + t * v[keyPath: k])
                }
                return Sample(height: mix(\.0), slopeX: mix(\.1), slopeZ: mix(\.2))
            }
        }
        return nil
    }

    /// True when every cell the straight move crosses has good data.
    func clear(from a: Point, to b: Point) -> Bool {
        var cuts = [0.0, 1.0]
        func cut(_ start: Double, _ end: Double, _ origin: Double, _ d: Double) {
            let p = (start - origin) / d, q = (end - origin) / d
            let first = Int(min(p, q).rounded(.down)) + 1, last = Int(max(p, q).rounded(.up))
            guard first < last else { return }
            for k in first..<last { cuts.append((origin + Double(k) * d - start) / (end - start)) }
        }
        cut(a.x, b.x, x0, dx)
        cut(a.z, b.z, z0, dz)
        cuts.sort()
        for (p, q) in zip(cuts, cuts.dropFirst()) {
            let t = (p + q) / 2
            if sample(a.x + t * (b.x - a.x), a.z + t * (b.z - a.z)) == nil { return false }
        }
        return sample(b.x, b.z) != nil
    }

    public var cells: [Cell] {
        guard reason == nil else { return [] }
        return mask.indices.filter { mask[$0] }.compactMap { k in
            let r = k / (columns - 1), c = k % (columns - 1)
            let p = Point(x: x0 + (Double(c) + 0.5) * dx, z: z0 + (Double(r) + 0.5) * dz)
            return sample(p.x, p.z).map { Cell(center: p, size: dx, sample: $0) }
        }
    }

    /// Height lines every 10 cm.
    public func contours(interval: Double = 0.10) -> [(Point, Point)] {
        guard reason == nil else { return [] }
        var out: [(Point, Point)] = []
        for k in mask.indices where mask[k] {
            let i = k / (columns - 1), j = k % (columns - 1)
            let p = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)].map { r, c in
                (x: x0 + Double(c) * dx, z: z0 + Double(r) * dz, h: node(r, c).0)
            }
            for tri in [[p[0], p[1], p[2]], [p[0], p[2], p[3]]] {
                let low = tri.map(\.h).min()!, high = tri.map(\.h).max()!
                let first = Int((low / interval).rounded(.down)) + 1, last = Int((high / interval).rounded(.down)) + 1
                guard first < last else { continue }
                for n in first..<last {
                    let level = Double(n) * interval
                    var line: [Point] = []
                    for e in 0..<3 {
                        let a = tri[e], b = tri[(e + 1) % 3]
                        guard min(a.h, b.h) < level, level <= max(a.h, b.h) else { continue }
                        let t = (level - a.h) / (b.h - a.h)
                        line.append(Point(x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z)))
                    }
                    if line.count == 2 { out.append((line[0], line[1])) }
                }
            }
        }
        return out
    }
}

public struct PuttRead: Sendable {
    public enum Side: String, Sendable { case left, right, straight }
    public enum Outcome: String, Sendable {
        case holed, stopped
        case offGreen = "off_green"
        case edge = "unsafe_gap_or_edge"
        case timeLimit = "time_limit"
    }
    public struct Step: Sendable { public let point: Point, t, speed: Double }
    public struct Trial: Sendable {
        public let name: String
        public let outcome: Outcome
        public let remainingM: Double?
    }

    public let ball, cup, aim: Point
    public let distanceM, riseM, aimDeg, offsetM, speed: Double
    /// How far the same stroke would roll on a flat green of this speed.
    public let flatRollM: Double
    public let breaks: Side
    public let path: [Step]
    public let trials: [Trial]
}

public struct PuttError: Error, Equatable {
    public let reason: String
}

/// Port of `golfseek.putting`: a small-slope rolling ball with an aim and pace search.
public struct Putting: Sendable {
    static let captureM = 0.05, maxCaptureSpeed = 1.1
    static let rollG = Ballistics.gravity * 5 / 7

    public let green: Green
    /// Traced outline, used only to explain why a spot can't be read.
    let outline: SurfaceMap

    public init(green: Green, outline: SurfaceMap) {
        self.green = green
        self.outline = outline
    }

    static func resistance(stimpFt: Double) -> Double { 1.83 * 1.83 / (2 * stimpFt * 0.3048) }

    private struct Roll {
        var outcome = PuttRead.Outcome.timeLimit
        var path: [PuttRead.Step] = []
        var closest: (point: Point, speed: Double, t: Double)?
    }

    private func failure(_ p: Point) -> PuttRead.Outcome {
        outline.surface(x: p.x, z: p.z) == .green ? .edge : .offGreen
    }

    private func roll(_ ball: Point, _ cup: Point, _ angle: Double, _ speed: Double, _ drag: Double, capture: Bool = true) -> Roll {
        let dt = 0.025
        var out = Roll(), p = ball, vx = speed * cos(angle), vz = speed * sin(angle)
        var best = Double.infinity, elapsed = 0.0
        guard var slope = green.sample(p.x, p.z) else { return out }
        for _ in 0..<800 {
            let velocity = hypot(vx, vz)
            out.path.append(.init(point: p, t: elapsed, speed: velocity))
            if velocity < 0.005 {
                out.outcome = .stopped
                break
            }
            let ax = -Self.rollG * slope.slopeX, az = -Self.rollG * slope.slopeZ
            let decel = drag - (ax * vx + az * vz) / velocity
            let step = min(dt, decel > 0 ? velocity / decel : dt)
            let wx = vx + (ax - drag * vx / velocity) * step, wz = vz + (az - drag * vz / velocity) * step
            let dx = (vx + wx) * step / 2, dz = (vz + wz) * step / 2
            // Closest point on the step, so a cup between steps can't be skipped.
            let t = max(0, min(1, ((cup.x - p.x) * dx + (cup.z - p.z) * dz) / max(1e-18, dx * dx + dz * dz)))
            let near = Point(x: p.x + t * dx, z: p.z + t * dz)
            let miss = near.distance(to: cup), crossing = hypot(vx + t * (wx - vx), vz + t * (wz - vz))
            let made = capture && miss <= Self.captureM && crossing <= Self.maxCaptureSpeed
            let end = made ? near : Point(x: p.x + dx, z: p.z + dz)
            guard green.clear(from: p, to: end), !made || green.clear(from: near, to: cup) else {
                out.outcome = failure(end)
                break
            }
            if miss < best {
                best = miss
                out.closest = (near, crossing, elapsed + t * step)
            }
            if made {
                out.path.append(.init(point: cup, t: elapsed + t * step, speed: 0))
                out.outcome = .holed
                break
            }
            p = end
            (vx, vz) = (wx, wz)
            slope = green.sample(p.x, p.z)!
            elapsed += step
        }
        return out
    }

    private func solve(_ ball: Point, _ cup: Point, _ rise: Double, _ drag: Double) throws -> (angle: Double, speed: Double, roll: Roll) {
        let distance = ball.distance(to: cup), direct = atan2(cup.z - ball.z, cup.x - ball.x), finish = 0.45
        var angle = direct, energy = drag * distance + Self.rollG * rise + finish * finish / 2
        for _ in 0..<20 {
            guard energy > 0, energy <= 18, abs(angle - direct) <= 1.25 else { break }
            let speed = (2 * energy).squareRoot()
            let trial = roll(ball, cup, angle, speed, drag, capture: false)
            guard let c = trial.closest else { throw PuttError(reason: trial.outcome.rawValue) }
            let du = cup.x - c.point.x, dv = cup.z - c.point.z
            if hypot(du, dv) < 0.012, abs(c.speed - finish) < 0.08 {
                let replay = roll(ball, cup, angle, speed, drag)
                if replay.outcome == .holed { return (angle, speed, replay) }
            }
            if trial.outcome == .edge || trial.outcome == .offGreen, hypot(du, dv) > 0.1, c.t >= trial.path.last!.t - 0.001 {
                throw PuttError(reason: trial.outcome.rawValue)
            }
            let lateral = dv * cos(angle) - du * sin(angle)
            angle += max(-0.3, min(0.3, 0.85 * lateral / max(distance, speed * c.t * 0.65)))
            let short = max(0, du * cos(direct) + dv * sin(direct))
            energy += 0.8 * ((finish * finish - c.speed * c.speed) / 2 + (drag + Self.rollG * rise / distance) * short)
        }
        throw PuttError(reason: "no_solution")
    }

    public func read(ball: Point, cup: Point, stimpFt: Double) throws -> PuttRead {
        if let reason = green.reason { throw PuttError(reason: reason) }
        guard let from = green.sample(ball.x, ball.z) else { throw PuttError(reason: failure(ball).rawValue) }
        guard let to = green.sample(cup.x, cup.z) else { throw PuttError(reason: failure(cup).rawValue) }
        let d = ball.distance(to: cup)
        if d <= Self.captureM { throw PuttError(reason: "already_at_cup") }
        let drag = Self.resistance(stimpFt: min(15, max(5, stimpFt))), rise = to.height - from.height
        let (angle, speed, replay) = try solve(ball, cup, rise, drag)
        let direct = atan2(cup.z - ball.z, cup.x - ball.x), offset = d * tan(angle - direct)
        let cases: [(String, Double, Double, Double)] = [
            ("slower_green", 0, 1, 0.9), ("faster_green", 0, 1, 1.1), ("left", -1.5, 1, 1),
            ("right", 1.5, 1, 1), ("soft", 0, 0.95, 1), ("firm", 0, 1.05, 1),
        ]
        let trials = cases.map { name, turn, pace, faster -> PuttRead.Trial in
            let r = roll(ball, cup, angle + turn * .pi / 180, speed * pace, drag / faster)
            let rested = r.outcome == .holed || r.outcome == .stopped
            return .init(name: name, outcome: r.outcome, remainingM: rested ? r.path.last!.point.distance(to: cup) : nil)
        }
        let degrees = (angle * 180 / .pi).truncatingRemainder(dividingBy: 360)
        return PuttRead(
            ball: ball, cup: cup, aim: Point(x: cup.x - offset * sin(direct), z: cup.z + offset * cos(direct)),
            distanceM: d, riseM: rise, aimDeg: degrees < 0 ? degrees + 360 : degrees, offsetM: offset, speed: speed,
            flatRollM: speed * speed / (2 * drag),
            breaks: abs(offset) < 0.005 ? .straight : offset > 0 ? .left : .right,
            path: replay.path, trials: trials
        )
    }
}
