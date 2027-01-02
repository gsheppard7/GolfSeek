import Foundation

public enum Surface: String, Codable, CaseIterable, Sendable {
    case bunker, water, green, tee, fairway
    case deepRough = "deep_rough"
    case rough
    case treeCanopy = "tree_canopy"
    case cartPath = "cart_path"
    case unknown

    /// Lower wins where polygons overlap. Same order as `SURFACE_OVERLAP_ORDER`.
    var rank: Int {
        switch self {
        case .bunker: 0
        case .water: 1
        case .green: 2
        case .tee: 3
        case .fairway: 4
        case .deepRough: 5
        case .rough: 6
        case .treeCanopy: 7
        case .cartPath, .unknown: 8
        }
    }
}

/// One mapped area in local meters. `rings` holds flat [x0, z0, x1, z1, ...] loops; holes use the even-odd rule.
public struct SurfaceArea: Codable, Sendable {
    public let surface: Surface
    public let hole: Int?
    public let rings: [[Double]]
}

/// Point-in-polygon lookup. Each area buckets its edges by z so a query only visits nearby edges.
public final class SurfaceMap: @unchecked Sendable {
    private struct Edge { let x0, z0, x1, z1: Double }

    private struct Area {
        let surface: Surface
        let minX, maxX, minZ, maxZ: Double
        let buckets: [[Edge]]

        init?(_ area: SurfaceArea) {
            var edges: [Edge] = []
            var loX = Double.infinity, hiX = -Double.infinity, loZ = Double.infinity, hiZ = -Double.infinity
            for ring in area.rings where ring.count >= 6 {
                let n = ring.count / 2
                for i in 0..<n {
                    let j = (i + 1) % n
                    let e = Edge(x0: ring[2 * i], z0: ring[2 * i + 1], x1: ring[2 * j], z1: ring[2 * j + 1])
                    loX = min(loX, e.x0)
                    hiX = max(hiX, e.x0)
                    loZ = min(loZ, e.z0)
                    hiZ = max(hiZ, e.z0)
                    if e.z0 != e.z1 { edges.append(e) }
                }
            }
            guard !edges.isEmpty else { return nil }
            var grouped = [[Edge]](repeating: [], count: Int((hiZ - loZ) / SurfaceMap.bucketM) + 1)
            for e in edges {
                let a = Int((min(e.z0, e.z1) - loZ) / SurfaceMap.bucketM)
                let b = Int((max(e.z0, e.z1) - loZ) / SurfaceMap.bucketM)
                for k in a...min(b, grouped.count - 1) { grouped[k].append(e) }
            }
            surface = area.surface
            minX = loX
            maxX = hiX
            minZ = loZ
            maxZ = hiZ
            buckets = grouped
        }

        func contains(_ x: Double, _ z: Double) -> Bool {
            guard x >= minX, x <= maxX, z >= minZ, z <= maxZ else { return false }
            var inside = false
            for e in buckets[Int((z - minZ) / SurfaceMap.bucketM)] where (e.z0 > z) != (e.z1 > z) {
                if x < (e.x1 - e.x0) * (z - e.z0) / (e.z1 - e.z0) + e.x0 { inside.toggle() }
            }
            return inside
        }
    }

    private static let bucketM = 4.0
    private let areas: [Area]
    private let unmapped: Surface
    var isEmpty: Bool { areas.isEmpty }

    public init(_ source: [SurfaceArea], unmapped: Surface = .unknown) {
        self.unmapped = unmapped
        // Highest precedence first, so the first hit is the answer.
        areas = source.compactMap(Area.init).sorted { $0.surface.rank < $1.surface.rank }
    }

    public func surface(x: Double, z: Double) -> Surface {
        for area in areas where area.contains(x, z) { return area.surface }
        return unmapped
    }
}
