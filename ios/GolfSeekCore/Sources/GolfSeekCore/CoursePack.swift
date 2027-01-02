import Foundation

/// Files written by `ios/scripts/export_course.py`.
public struct CoursePack: Sendable {
    public struct Info: Codable, Sendable {
        public let courseId: String
        public let courseName: String
        public let verified: Bool
        public let width: Int
        public let height: Int
        public let spacing: Double
        public let originEasting: Double
        public let originNorthing: Double
        public let baseElevation: Double
        public let areas: [SurfaceArea]
        public let holes: [Hole]
        /// Playable ground for unmapped drops: polygons, each a list of rings.
        let dropArea, dropInterior: [[[Double]]]
        /// Each hole's merged fairway, by hole number.
        let fairways: [String: [[[Double]]]]
    }

    public struct Hole: Codable, Sendable {
        public let hole: Int
        public let tee: Point?
        /// An interior point of the traced green. Not a club pin sheet.
        public let pin: Point?

        enum CodingKeys: String, CodingKey { case hole, tee, pin }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            hole = try c.decode(Int.self, forKey: .hole)
            tee = try c.decodeIfPresent([Double].self, forKey: .tee).map { Point(x: $0[0], z: $0[1]) }
            pin = try c.decodeIfPresent([Double].self, forKey: .pin).map { Point(x: $0[0], z: $0[1]) }
        }
    }

    public let info: Info
    public let terrain: Terrain
    public let surfaces: SurfaceMap
    private let greens: [Int: SurfaceMap]
    private let fairways: [Int: SurfaceMap]
    private let slopes: [Int: Green]
    private let outlines: [Int: Outline]

    public init(directory: URL) throws {
        info = try JSONDecoder().decode(Info.self, from: Data(contentsOf: directory.appending(path: "course.json")))
        let grids = try JSONDecoder().decode([Green].self, from: Data(contentsOf: directory.appending(path: "greens.json")))
        slopes = Dictionary(uniqueKeysWithValues: grids.map { ($0.hole, $0) })
        let heights = try Data(contentsOf: directory.appending(path: "elevation.bin"))
        let mask = try Data(contentsOf: directory.appending(path: "valid-mask.bin"))
        let count = info.width * info.height
        guard heights.count == count * 4 else { throw Terrain.LoadError.sizeMismatch }
        // The package is little-endian float32, the same as every Apple device.
        let elevation = [Float](unsafeUninitializedCapacity: count) { buffer, used in
            _ = heights.copyBytes(to: buffer)
            used = count
        }
        terrain = try Terrain(
            width: info.width, height: info.height, spacing: info.spacing,
            originEasting: info.originEasting, originNorthing: info.originNorthing,
            baseElevation: info.baseElevation, elevation: elevation, valid: [UInt8](mask)
        )
        let areas = info.areas, holes = info.holes
        surfaces = SurfaceMap(areas)
        func byHole(_ surface: Surface) -> [Int: SurfaceMap] {
            Dictionary(uniqueKeysWithValues: holes.map { h in
                (h.hole, SurfaceMap(areas.filter { $0.surface == surface && $0.hole == h.hole }))
            })
        }
        greens = byHole(.green)
        outlines = Dictionary(uniqueKeysWithValues: info.fairways.map { (Int($0.key)!, Outline($0.value)) })
        fairways = byHole(.fairway)
    }

    public func green(_ hole: Int) -> SurfaceMap { greens[hole] ?? SurfaceMap([]) }

    func fairwayOutline(_ hole: Int) -> Outline? { outlines[hole] }

    public func putting(_ hole: Int) -> Putting? { slopes[hole].map { Putting(green: $0, outline: green(hole)) } }

    /// Nearest mapped playable ground, for a ball that finished on unmapped ground.
    func playableDrop(near p: Point) -> (Point, Surface)? {
        let playable: Set<Surface> = [.fairway, .green, .tee, .rough, .deepRough, .bunker]
        for polygons in [info.dropArea, info.dropInterior] {
            guard let q = Self.nearest(p, polygons) else { return nil }
            let surface = surfaces.surface(x: q.x, z: q.z)
            if playable.contains(surface) { return terrain.groundHeight(q.x, q.z) == nil ? nil : (q, surface) }
        }
        return nil
    }

    private static func nearest(_ p: Point, _ polygons: [[[Double]]]) -> Point? {
        var best = Double.infinity, answer: Point?
        for rings in polygons {
            var inside = false
            for ring in rings {
                ring.withUnsafeBufferPointer { r in
                    var ax = r[r.count - 2], az = r[r.count - 1], i = 0
                    while i < r.count {
                        let bx = r[i], bz = r[i + 1]
                        let dx = bx - ax, dz = bz - az
                        if (az > p.z) != (bz > p.z), p.x < dx * (p.z - az) / dz + ax { inside.toggle() }
                        let t = Ballistics.clamp(((p.x - ax) * dx + (p.z - az) * dz) / max(dx * dx + dz * dz, 1e-18), 0, 1)
                        let ex = ax + t * dx - p.x, ez = az + t * dz - p.z
                        let d = ex * ex + ez * ez
                        if d < best {
                            best = d
                            answer = Point(x: p.x + ex, z: p.z + ez)
                        }
                        (ax, az) = (bx, bz)
                        i += 2
                    }
                }
            }
            if inside { return p }
        }
        return answer
    }

    /// Puts a golfer at a yardage from the pin: mid-fairway when possible, otherwise on the tee line.
    func place(yards: Double, hole: Int, pin: Point, tee: Point?, lie: Surface) throws -> (Point, String) {
        let r = min(650, max(5, yards)) * yardM, shown = Int(pyRound(yards))
        var dir = Point(x: 0, z: -1)
        if let tee, tee.distance(to: pin) > 1 {
            let n = tee.distance(to: pin)
            dir = Point(x: (tee.x - pin.x) / n, z: (tee.z - pin.z) / n)
        }
        func usable(_ p: Point) -> Bool { terrain.groundHeight(p.x, p.z) != nil }

        if let middle = longestArcMiddle(radius: r, around: pin, in: fairways[hole]) {
            if lie == .fairway { return (middle, "Placed in Hole \(hole) fairway at \(shown) yd from the pin.") }
            let step = lie == .rough || lie == .deepRough ? 10.0 : 7.0
            for sign in [1.0, -1.0] {
                let p = Point(x: middle.x + sign * dir.z * step, z: middle.z - sign * dir.x * step)
                if usable(p) {
                    let name = lie.rawValue.replacingOccurrences(of: "_", with: " ")
                    return (p, "Estimated \(name) spot ~\(shown) yd from Hole \(hole) pin.")
                }
            }
            return (middle, "Estimated spot ~\(shown) yd from Hole \(hole) pin.")
        }
        for degrees in [0.0, 10, -10, 20, -20, 35, -35] {
            let a = -degrees * .pi / 180
            let p = Point(x: pin.x + (dir.x * cos(a) - dir.z * sin(a)) * r, z: pin.z + (dir.x * sin(a) + dir.z * cos(a)) * r)
            if usable(p) { return (p, "Estimated from distance to pin along the hole line.") }
        }
        throw CaddieError("Could not find mapped terrain at that yardage. Tap the map instead.")
    }

    /// Middle of the longest stretch of a circle that lies on the given surface.
    private func longestArcMiddle(radius: Double, around c: Point, in map: SurfaceMap?) -> Point? {
        guard let map, !map.isEmpty else { return nil }
        let n = max(360, Int(2 * .pi * radius / 0.25))
        func at(_ i: Double) -> Point {
            let a = 2 * .pi * i / Double(n)
            return Point(x: c.x + radius * cos(a), z: c.z + radius * sin(a))
        }
        let on = (0..<n).map { i -> Bool in
            let p = at(Double(i))
            return map.surface(x: p.x, z: p.z) != .unknown
        }
        // Start from a gap so an arc never splits at the seam.
        guard let gap = on.firstIndex(of: false) else { return at(0) }
        var best = (length: 0, middle: 0.0), run = 0
        for k in 1...n {
            if on[(gap + k) % n] {
                run += 1
            } else {
                if run > best.length { best = (run, Double(gap + k - 1) - Double(run - 1) / 2) }
                run = 0
            }
        }
        return best.length > 0 ? at(best.middle) : nil
    }
}
