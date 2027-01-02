import Foundation

public let yardM = 0.9144

public struct Club: Codable, Sendable, Identifiable, Hashable {
    public var id: String
    public var name: String
    public var typicalCarryYd: Double?
    public var typicalTotalYd: Double?
    public var maxCarryYd: Double?
    public var maxTotalYd: Double?
    public var carryStdYd: Double?
    public var lateralStdYd: Double?
    public var launchAngleDeg: Double?
    public var spinRpm: Double?
    public var mishitProbability: Double?
    public var carryLateralCorrelation: Double?
    public var flight: String?

    enum CodingKeys: String, CodingKey {
        case id, name, flight
        case typicalCarryYd = "typical_carry_yd"
        case typicalTotalYd = "typical_total_yd"
        case maxCarryYd = "max_carry_yd"
        case maxTotalYd = "max_total_yd"
        case carryStdYd = "carry_std_yd"
        case lateralStdYd = "lateral_std_yd"
        case launchAngleDeg = "launch_angle_deg"
        case spinRpm = "spin_rpm"
        case mishitProbability = "mishit_probability"
        case carryLateralCorrelation = "carry_lateral_correlation"
    }

    var full: FlightClub? { FlightClub(self) }
}

/// A club with everything a full swing needs. The putter has none of it.
struct FlightClub: Hashable, Sendable {
    let id, name: String
    let carry, total, maxCarry, maxTotal, carryStd, lateralStd, launch, spin, mishit, rho: Double

    init?(_ c: Club) {
        guard c.flight != "not_modeled", let carry = c.typicalCarryYd, carry > 0,
              let maxCarry = c.maxCarryYd, let maxTotal = c.maxTotalYd,
              let launch = c.launchAngleDeg, let spin = c.spinRpm else { return nil }
        id = c.id
        name = c.name
        self.carry = carry
        total = c.typicalTotalYd ?? carry
        self.maxCarry = maxCarry
        self.maxTotal = maxTotal
        carryStd = c.carryStdYd ?? 6
        lateralStd = c.lateralStdYd ?? 8
        self.launch = launch
        self.spin = spin
        mishit = c.mishitProbability ?? 0.08
        rho = c.carryLateralCorrelation ?? 0.2
    }

    static let wedges: Set<String> = ["pitching_wedge", "gap_wedge", "sand_wedge", "lob_wedge"]
    var isWedge: Bool { Self.wedges.contains(id) }
}

public struct Miss: Codable, Sendable, Hashable {
    public var lateralBiasYd = 0.0
    public var distanceBiasYd = 0.0
    public var executionRate = 0.7

    enum CodingKeys: String, CodingKey {
        case lateralBiasYd = "lateral_bias_yd"
        case distanceBiasYd = "distance_bias_yd"
        case executionRate = "execution_rate"
    }

    public init(lateralBiasYd: Double = 0, distanceBiasYd: Double = 0, executionRate: Double = 0.7) {
        self.lateralBiasYd = lateralBiasYd
        self.distanceBiasYd = distanceBiasYd
        self.executionRate = executionRate
    }
}

public struct Player: Codable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var clubs: [Club]
    public var miss: Miss?

    public init(id: String, name: String, clubs: [Club], miss: Miss?) {
        self.id = id
        self.name = name
        self.clubs = clubs
        self.miss = miss
    }
}

/// Port of the presets in `golfseek.profiles`.
public enum Skill: String, CaseIterable, Sendable {
    case low = "Low handicap", mid = "Mid handicap", high = "High handicap"

    var factors: (execution: Double, spread: Double, mishit: Double) {
        switch self {
        case .low: (0.85, 0.75, 0.5)
        case .mid: (0.7, 1, 1)
        case .high: (0.55, 1.35, 1.6)
        }
    }
}

extension Player {
    /// A starting bag for a new golfer, stretched from this one by driver carry.
    public func scaled(id: String, name: String, driverCarryYd: Double, skill: Skill) -> Player {
        let scale = driverCarryYd / (clubs.first { $0.id == "driver" }?.typicalCarryYd ?? 280), f = skill.factors
        func stretched(_ v: Double?) -> Double? { v.map { pyRound(max(5, $0 * scale), 1) } }
        func spread(_ v: Double?) -> Double? { v.map { pyRound(max(1, $0 * f.spread), 1) } }
        var out = self
        (out.id, out.name, out.miss) = (id, name, Miss(executionRate: f.execution))
        out.clubs = clubs.map { c in
            guard c.flight != "not_modeled" else { return c }
            var c = c
            c.typicalCarryYd = stretched(c.typicalCarryYd)
            c.typicalTotalYd = stretched(c.typicalTotalYd)
            c.maxCarryYd = stretched(c.maxCarryYd)
            c.maxTotalYd = stretched(c.maxTotalYd)
            c.carryStdYd = spread(c.carryStdYd)
            c.lateralStdYd = spread(c.lateralStdYd)
            c.mishitProbability = c.mishitProbability.map { pyRound(min(0.8, max(0, $0 * f.mishit)), 3) }
            return c
        }
        return out
    }
}

struct Speeds: Sendable {
    var typical, maximum: Double
    /// Yards the swing is centered on, before the distance tendency.
    var intendedYd: Double
}

/// Solves ball speeds on a calm flat fairway, as `golfseek.player` does. Results are cached.
final class SpeedSolver: @unchecked Sendable {
    static let shared = SpeedSolver()

    private struct Key: Hashable { let target, launch, spin, floor: Double }
    private let lock = NSLock()
    private var carries: [Key: Double] = [:]
    private var references: [FlightClub: (Double, Double)] = [:]
    private let terrain: Terrain
    private let surfaces = SurfaceMap([], unmapped: .fairway)

    private init() {
        terrain = try! Terrain(width: 400, height: 20, spacing: 2, originEasting: 1, originNorthing: 39,
                               baseElevation: 100, elevation: [Float](repeating: 100, count: 8000),
                               valid: [UInt8](repeating: 1, count: 8000))
    }

    private func flat(_ speed: Double, _ launch: Double, _ spin: Double) -> (carry: Double, total: Double) {
        guard let r = Ballistics.simulate(
            Launch(ballSpeed: speed, launchAngleDeg: launch, aimDeg: 0, spinRPM: spin), fromX: 20, z: 20,
            terrain: terrain, surfaces: surfaces, conditions: Conditions(), dt: 0.01, maxTime: 15, maxRoll: .infinity
        ) else { return (.infinity, .infinity) }
        return (r.carry, r.total)
    }

    private func speed(carryM: Double, _ launch: Double, _ spin: Double, floor: Double = 12) -> Double {
        let key = Key(target: carryM, launch: launch, spin: spin, floor: floor)
        if let known = lock.withLock({ carries[key] }) { return known }
        var lo = floor, hi = 90.0
        for _ in 0..<16 {
            let mid = (lo + hi) / 2
            if flat(mid, launch, spin).carry < carryM { lo = mid } else { hi = mid }
        }
        let answer = (lo + hi) / 2
        lock.withLock { carries[key] = answer }
        return answer
    }

    private func maxSpeed(carryM: Double, totalM: Double, _ launch: Double, _ spin: Double) -> Double {
        var lo = 12.0, hi = 90.0, best = 12.0
        for _ in 0..<14 {
            let mid = (lo + hi) / 2
            let shot = flat(mid, launch, spin)
            if shot.carry <= carryM + 0.4, shot.total <= totalM + 0.4 {
                best = mid
                lo = mid
            } else {
                hi = mid
            }
        }
        return best
    }

    private func reference(_ c: FlightClub) -> (typical: Double, maximum: Double) {
        if let known = lock.withLock({ references[c] }) { return known }
        let maxCarry = c.maxCarry * yardM, maxTotal = c.maxTotal * yardM
        let headroom = maxSpeed(carryM: maxCarry - 3, totalM: maxTotal - 3, c.launch, c.spin)
        let fits = maxSpeed(carryM: maxCarry, totalM: maxTotal, c.launch, c.spin)
        let typical = min(speed(carryM: c.carry * yardM, c.launch, c.spin), fits)
        let answer = (typical, max(headroom, typical))
        lock.withLock { references[c] = answer }
        return answer
    }

    func swing(_ c: FlightClub, carryTargetYd: Double?, distanceBiasYd: Double) -> Speeds {
        let base = reference(c)
        var s = Speeds(typical: base.typical, maximum: base.maximum, intendedYd: c.carry)
        if let wanted = carryTargetYd {
            let target = min(c.maxCarry, max(5, wanted))
            let ceiling = min(c.maxCarry, target + max(1, c.carryStd))
            let intended = speed(carryM: target * yardM, c.launch, c.spin, floor: 4)
            let top = min(base.maximum, max(speed(carryM: ceiling * yardM, c.launch, c.spin, floor: 4), intended))
            s = Speeds(typical: min(intended, top), maximum: top, intendedYd: pyRound(target, 1))
        }
        guard abs(distanceBiasYd) >= 0.05 else { return s }
        let intended = max(5, s.intendedYd)
        let delta = speed(carryM: max(5, intended + distanceBiasYd) * yardM, c.launch, c.spin, floor: 4)
            - speed(carryM: intended * yardM, c.launch, c.spin, floor: 4)
        let typical = max(4, s.typical + delta)
        s.maximum = min(base.maximum, max(typical, s.maximum + delta))
        s.typical = min(typical, s.maximum)
        return s
    }
}

/// Python's half-to-even rounding.
@inline(__always)
func pyRound(_ v: Double, _ places: Int = 0) -> Double {
    if places == 0 { return v.rounded(.toNearestOrEven) }
    let scale = pow(10, Double(places))
    return (v * scale).rounded(.toNearestOrEven) / scale
}

struct LieSpec: Sendable {
    let speed, lateral, launchAdd: Double

    /// Full-swing assumptions from `golfseek.lie`, not a measured fitting.
    init(_ lie: Surface) {
        switch lie {
        case .tee, .fairway, .green: (speed, lateral, launchAdd) = (1, 1, 0)
        case .rough: (speed, lateral, launchAdd) = (0.90, 1.35, 0)
        case .deepRough: (speed, lateral, launchAdd) = (0.82, 1.60, 0)
        case .bunker: (speed, lateral, launchAdd) = (0.78, 1.50, 2)
        default: (speed, lateral, launchAdd) = (0.95, 1.15, 0)
        }
    }
}
