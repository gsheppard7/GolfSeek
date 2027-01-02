import Foundation
import GolfSeekCore

// Usage: golfseek-bench <course pack directory> <reference-shots.json> <reference-caddie.json> <player.json> <reference-putts.json> <reference-plans.json>
// Compares Swift shots and caddie answers with Python's, then times both.

struct Reference: Codable {
    struct Shot: Codable {
        let x, z: Double
        let launch: Launch
        let conditions: Conditions
        /// Nil when Python refused the shot, for example because it left mapped terrain.
        let carry, total, restX, restZ: Double?
        let landingSurface, restSurface: String?
    }
    let dt: Double
    let pythonSecondsPerShot: Double
    let shots: [Shot]
}

guard CommandLine.arguments.count == 7 else {
    print("usage: golfseek-bench <course pack directory> <reference-shots.json> <reference-caddie.json> <player.json> <reference-putts.json> <reference-plans.json>")
    exit(2)
}
let pack = try CoursePack(directory: URL(filePath: CommandLine.arguments[1]))
let reference = try JSONDecoder().decode(Reference.self, from: Data(contentsOf: URL(filePath: CommandLine.arguments[2])))

func run(_ s: Reference.Shot) -> ShotResult? {
    Ballistics.simulate(s.launch, fromX: s.x, z: s.z, terrain: pack.terrain, surfaces: pack.surfaces,
                        conditions: s.conditions, dt: reference.dt, maxTime: 12)
}

var worstCarry = 0.0, worstRest = 0.0, surfaceMismatches = 0, outcomeMismatches = 0, refused = 0, far = 0
var landedShots: [Reference.Shot] = []
for (i, s) in reference.shots.enumerated() {
    let result = run(s)
    guard let carry = s.carry, let restX = s.restX, let restZ = s.restZ else {
        refused += 1
        if result != nil { outcomeMismatches += 1 }
        continue
    }
    landedShots.append(s)
    guard let r = result else {
        outcomeMismatches += 1
        continue
    }
    let miss = hypot(r.rest.x - restX, r.rest.z - restZ)
    worstCarry = max(worstCarry, abs(r.carry - carry))
    worstRest = max(worstRest, miss)
    let sameSurface = r.landingSurface.rawValue == s.landingSurface && r.restSurface.rawValue == s.restSurface
    if !sameSurface { surfaceMismatches += 1 }
    if miss > 0.01 || !sameSurface {
        far += 1
        if far <= 8 {
            print("  shot \(i): rest off \(miss) m, \(s.landingSurface ?? "-")->\(s.restSurface ?? "-") vs \(r.landingSurface.rawValue)->\(r.restSurface.rawValue)")
        }
    }
}
print("parity: \(landedShots.count) landed and \(refused) refused by Python; \(outcomeMismatches) outcome mismatches, \(surfaceMismatches) surface mismatches, \(far) differ by more than 1 cm or by surface")
print("worst carry difference \(worstCarry) m, worst rest difference \(worstRest) m")

let clock = ContinuousClock()
func seconds(_ body: () -> Void) -> Double {
    let d = clock.measure(body).components
    return Double(d.seconds) + Double(d.attoseconds) * 1e-18
}
guard let first = landedShots.first else {
    print("no landed reference shots")
    exit(1)
}
let single = seconds { for s in landedShots { _ = run(s) } } / Double(landedShots.count)
let many = (0..<20_000).map { i -> Launch in
    var l = first.launch
    l.aimDeg += Double(i % 41 - 20) * 0.25
    l.ballSpeed *= 1 - Double(i % 17) * 0.005
    return l
}
let parallel = seconds {
    _ = Ballistics.simulateAll(many, fromX: first.x, z: first.z, terrain: pack.terrain,
                               surfaces: pack.surfaces, conditions: first.conditions, dt: reference.dt)
}
print("python  \(reference.pythonSecondsPerShot * 1e6) us per shot")
print("swift   \(single * 1e6) us per shot on one core (\(reference.pythonSecondsPerShot / single)x)")
print("swift   20000 shots on all cores in \(parallel) s")

let caddieOK = try checkCaddie(pack, cases: URL(filePath: CommandLine.arguments[3]), player: URL(filePath: CommandLine.arguments[4]))
let puttsOK = try checkPutts(pack, cases: URL(filePath: CommandLine.arguments[5]))
let plansOK = try checkPlans(pack, cases: URL(filePath: CommandLine.arguments[6]), player: URL(filePath: CommandLine.arguments[4]))
exit(outcomeMismatches == 0 && far == 0 && caddieOK && puttsOK && plansOK ? 0 : 1)
