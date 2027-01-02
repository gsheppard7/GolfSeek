import Foundation

/// Port of `golfseek.ballistics`. Coefficients are the same literature defaults, not a personal fit.
/// Change them in Python first, then here, and rerun `golfseek-bench` against fresh reference shots.
public struct Launch: Codable, Sendable {
    public var ballSpeed: Double
    public var launchAngleDeg: Double
    public var aimDeg: Double
    public var spinRPM: Double
    public var spinAxisTiltDeg: Double

    public init(ballSpeed: Double, launchAngleDeg: Double, aimDeg: Double, spinRPM: Double, spinAxisTiltDeg: Double = 0) {
        self.ballSpeed = ballSpeed
        self.launchAngleDeg = launchAngleDeg
        self.aimDeg = aimDeg
        self.spinRPM = spinRPM
        self.spinAxisTiltDeg = spinAxisTiltDeg
    }
}

public struct Conditions: Codable, Sendable {
    public var windSpeed = 0.0
    public var windFromDeg = 0.0
    public var temperatureC = 20.0
    public var pressurePa = 101_325.0
    public var stimpFt = 10.0

    public init() {}
}

public struct PathPoint: Sendable {
    public let t: Double
    public let position: Vec3
}

public struct ShotResult: Sendable {
    public let landing: Vec3
    public let landingSurface: Surface
    public let rest: Vec3
    public let restSurface: Surface
    public let carry: Double
    public let total: Double
    public let flightTime: Double
    public let path: [PathPoint]
}

public enum Ballistics {
    static let gravity = 9.80665
    static let mass = 0.04593
    static let radius = 0.021335
    static let cd = 0.13
    static let clPerSpin = 0.40
    static let clMax = 0.34
    static let spinDecay = 20.0

    struct Contact {
        var restitution, impactFriction, rollingFriction, keep: Double
    }

    static func baseContact(_ s: Surface) -> Contact {
        switch s {
        case .fairway: Contact(restitution: 0.20, impactFriction: 0.56, rollingFriction: 0.46, keep: 0.44)
        case .tee: Contact(restitution: 0.22, impactFriction: 0.52, rollingFriction: 0.44, keep: 0.44)
        case .green: Contact(restitution: 0.22, impactFriction: 0.54, rollingFriction: 0.36, keep: 0.24)
        case .rough: Contact(restitution: 0.15, impactFriction: 0.72, rollingFriction: 0.64, keep: 0.16)
        case .deepRough: Contact(restitution: 0.12, impactFriction: 0.80, rollingFriction: 0.76, keep: 0.09)
        case .bunker: Contact(restitution: 0.08, impactFriction: 0.86, rollingFriction: 0.90, keep: 0.04)
        case .cartPath: Contact(restitution: 0.36, impactFriction: 0.38, rollingFriction: 0.26, keep: 0.76)
        case .treeCanopy: Contact(restitution: 0.15, impactFriction: 0.70, rollingFriction: 0.60, keep: 0.15)
        case .water, .unknown: Contact(restitution: 0.16, impactFriction: 0.70, rollingFriction: 0.60, keep: 0.22)
        }
    }

    @inline(__always)
    static func clamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }

    static func contact(_ s: Surface, spinRPM: Double, landingDeg: Double, stimpFt: Double) -> Contact {
        var c = baseContact(s)
        let stimp = clamp(stimpFt, 5, 15)
        let bite = 0.70 * clamp((spinRPM - 2400) / 7600, 0, 1) + 0.30 * clamp((landingDeg - 18) / 24, 0, 1)
        switch s {
        case .green:
            let ratio = stimp / 10
            c.keep = clamp(c.keep * (1.35 - 1.05 * bite) * (0.76 + 0.28 * ratio), 0.04, 0.55)
            c.rollingFriction = clamp(c.rollingFriction * (10 / stimp) * (0.90 + 0.75 * bite), 0.14, 0.75)
            c.restitution = clamp(c.restitution * (1.05 - 0.38 * bite) * (0.86 + 0.14 * ratio), 0.06, 0.36)
            c.impactFriction = clamp(c.impactFriction * (0.92 + 0.42 * bite), 0.32, 0.82)
        case .fairway, .tee:
            c.keep = clamp(c.keep * (1.10 - 0.65 * bite), 0.12, 0.54)
            c.rollingFriction *= 0.88 + 0.80 * bite
            c.restitution *= 1.04 - 0.25 * bite
            c.impactFriction *= 0.92 + 0.34 * bite
        default:
            break
        }
        return c
    }

    /// Flight, bounces and roll. Nil when the ball leaves mapped terrain or never lands.
    public static func simulate(
        _ launch: Launch, fromX x0: Double, z z0: Double,
        terrain: Terrain, surfaces: SurfaceMap, conditions: Conditions,
        dt: Double, maxTime: Double = 20, maxBounces: Int = 5, maxRoll: Double = 150, recordPath: Bool = false
    ) -> ShotResult? {
        guard launch.ballSpeed > 0, launch.launchAngleDeg > 0, dt > 0,
              let startHeight = terrain.groundHeight(x0, z0) else { return nil }
        let rad = Double.pi / 180
        let density = conditions.pressurePa / (287.05 * (conditions.temperatureC + 273.15))
        let bearing = conditions.windFromDeg * rad
        let wind = Vec3(-sin(bearing) * conditions.windSpeed, 0, cos(bearing) * conditions.windSpeed)
        let aim = launch.aimDeg * rad, loft = launch.launchAngleDeg * rad, tilt = launch.spinAxisTiltDeg * rad
        let flat = launch.ballSpeed * cos(loft)
        var v = Vec3(flat * cos(aim), launch.ballSpeed * sin(loft), flat * sin(aim))
        var p = Vec3(x0, startHeight + 0.01, z0)
        // aim x up gives the backspin axis, then tilt leans it toward up.
        var w = Vec3(-sin(aim) * cos(tilt), sin(tilt), cos(aim) * cos(tilt)) * (launch.spinRPM * 2 * .pi / 60)
        let decay = exp(-dt / spinDecay)
        let halfRhoArea = 0.5 * density * Double.pi * radius * radius

        var path: [PathPoint] = recordPath ? [PathPoint(t: 0, position: p)] : []
        var time = 0.0
        var landing: Vec3?
        var landingSurface = Surface.unknown

        func finish(_ rest: Vec3, _ surface: Surface) -> ShotResult {
            // Python rounds contact points to the millimeter before measuring carry.
            func mm(_ v: Vec3) -> Vec3 { Vec3(pyRound(v.x, 3), pyRound(v.y, 3), pyRound(v.z, 3)) }
            let first = mm(landing ?? rest)
            return ShotResult(
                landing: first, landingSurface: landingSurface, rest: mm(rest), restSurface: surface,
                carry: hypot(first.x - x0, first.z - z0), total: hypot(rest.x - x0, rest.z - z0),
                flightTime: time, path: path
            )
        }

        for bounce in 0...maxBounces {
            // Flight to the next contact.
            let deadline = time + maxTime
            var nextSample = time
            guard var g0 = terrain.groundHeight(p.x, p.z) else { return nil }
            var landed = false
            while time < deadline {
                let air = v - wind
                let speed = air.length
                var a = Vec3(0, -gravity, 0)
                if speed >= 1e-6 {
                    let spin = w.length
                    let c = Vec3(w.y * air.z - w.z * air.y, w.z * air.x - w.x * air.z, w.x * air.y - w.y * air.x)
                    let m = c.length
                    let drag = -halfRhoArea * cd * speed
                    var lift = 0.0
                    if spin > 1e-8, m > 1e-8 {
                        lift = halfRhoArea * min(clMax, clPerSpin * (radius * spin / speed)) * speed * speed / m
                    }
                    a = Vec3((drag * air.x + lift * c.x) / mass,
                             (drag * air.y + lift * c.y) / mass - gravity,
                             (drag * air.z + lift * c.z) / mass)
                }
                let vNext = v + a * dt
                let pNext = p + vNext * dt
                w = w * decay
                guard let g1 = terrain.groundHeight(pNext.x, pNext.z) else { return nil }
                let h0 = p.y - g0, h1 = pNext.y - g1
                if h0 >= -1e-6, h1 <= 1e-6, h0 - h1 > 1e-9, vNext.y <= 0.2 {
                    let f = clamp(h0 / (h0 - h1), 0, 1)
                    p = p + (pNext - p) * f
                    guard let g = terrain.groundHeight(p.x, p.z) else { return nil }
                    p.y = g
                    v = v + (vNext - v) * f
                    time += f * dt
                    if recordPath { path.append(PathPoint(t: time, position: p)) }
                    landed = true
                    break
                }
                p = pNext
                v = vNext
                g0 = g1
                time += dt
                if recordPath, time + 1e-9 >= nextSample {
                    path.append(PathPoint(t: time, position: p))
                    nextSample += max(dt, 0.04)
                }
            }
            guard landed else { return nil }

            let surface = surfaces.surface(x: p.x, z: p.z)
            if landing == nil {
                landing = p
                landingSurface = surface
            }
            if surface == .water || bounce >= maxBounces { return finish(p, surface) }

            let landingDeg = atan2(max(0, -v.y), max(hypot(v.x, v.z), 1e-9)) / rad
            let c = contact(surface, spinRPM: w.length * 60 / (2 * .pi), landingDeg: landingDeg, stimpFt: conditions.stimpFt)
            guard let n = terrain.normal(p.x, p.z) else { return nil }
            let into = v.dot(n)
            let tangent = v - n * into
            let slide = tangent.length
            let kept = slide > 1e-15 ? max(0, slide - c.impactFriction * abs(into)) / slide * c.keep : 0
            let rebound = -c.restitution * into
            v = n * rebound + tangent * kept
            if abs(rebound) < 1.5 {
                let rollStart = time
                guard let rest = roll(from: p, velocity: v, friction: c.rollingFriction, terrain: terrain,
                                      dt: max(dt, 0.01), maxDistance: maxRoll, record: { t, q in
                    if recordPath { path.append(PathPoint(t: rollStart + t, position: q)) }
                }) else { return nil }
                return finish(rest, surfaces.surface(x: rest.x, z: rest.z))
            }
            w = w * 0.55
            p.y += 0.02
        }
        return nil
    }

    private static func roll(
        from start: Vec3, velocity: Vec3, friction: Double, terrain: Terrain,
        dt: Double, maxDistance: Double, record: (Double, Vec3) -> Void
    ) -> Vec3? {
        guard let h = terrain.groundHeight(start.x, start.z) else { return nil }
        var p = Vec3(start.x, h, start.z), v = velocity
        var t = 0.0, nextSample = 0.08
        let g = Vec3(0, -gravity, 0)
        while t < 14 {
            guard let n = terrain.normal(p.x, p.z) else { return nil }
            v = v - n * v.dot(n)
            let speed = v.length
            if speed < 0.08 || hypot(p.x - start.x, p.z - start.z) >= maxDistance { break }
            let gn = g.dot(n)
            let a = g - n * gn - v * (friction * abs(gn) / speed)
            let vNext = v + a * dt
            var pNext = p + vNext * dt
            guard let height = terrain.groundHeight(pNext.x, pNext.z) else { break }
            pNext.y = height
            p = pNext
            v = vNext
            t += dt
            if t >= nextSample {
                record(t, p)
                nextSample += 0.08
            }
        }
        record(max(t, 0.05), p)
        return p
    }

    /// Runs launches across all cores. Results keep the input order.
    public static func simulateAll(
        _ launches: [Launch], fromX x: Double, z: Double,
        terrain: Terrain, surfaces: SurfaceMap, conditions: Conditions, dt: Double = 0.01
    ) -> [ShotResult?] {
        let chunk = 16
        return parallelMap((launches.count + chunk - 1) / chunk) { c in
            launches[(c * chunk)..<min(launches.count, (c + 1) * chunk)].map {
                simulate($0, fromX: x, z: z, terrain: terrain, surfaces: surfaces,
                         conditions: conditions, dt: dt, maxTime: 12)
            }
        }.flatMap { $0 }
    }
}
