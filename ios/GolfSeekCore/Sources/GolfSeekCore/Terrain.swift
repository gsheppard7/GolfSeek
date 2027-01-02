import Foundation

/// Analysis-grid terrain in the course frame: x east, y up from the base elevation, z south, in meters.
/// Matches `golfseek.sample.bilinear`. A missing neighbor returns nil instead of an invented height.
public final class Terrain: @unchecked Sendable {
    public let width: Int
    public let height: Int
    public let spacing: Double
    public let originEasting: Double
    public let originNorthing: Double
    public let baseElevation: Double
    private let elevation: [Float]
    private let valid: [UInt8]

    public enum LoadError: Error { case sizeMismatch }

    public init(
        width: Int, height: Int, spacing: Double,
        originEasting: Double, originNorthing: Double, baseElevation: Double,
        elevation: [Float], valid: [UInt8]
    ) throws {
        guard elevation.count == width * height, valid.count == width * height else {
            throw LoadError.sizeMismatch
        }
        self.width = width
        self.height = height
        self.spacing = spacing
        self.originEasting = originEasting
        self.originNorthing = originNorthing
        self.baseElevation = baseElevation
        self.elevation = elevation
        self.valid = valid
    }

    public func local(easting: Double, northing: Double) -> (x: Double, z: Double) {
        (easting - originEasting, originNorthing - northing)
    }

    public func ground(x: Double, z: Double) -> (easting: Double, northing: Double) {
        (originEasting + x, originNorthing - z)
    }

    @inline(__always)
    public func groundHeight(_ x: Double, _ z: Double) -> Double? {
        var col = x / spacing
        var row = z / spacing
        let maxCol = Double(width - 1), maxRow = Double(height - 1)
        guard col >= -1e-8, row >= -1e-8, col <= maxCol + 1e-8, row <= maxRow + 1e-8 else { return nil }
        col = min(max(col, 0), maxCol)
        row = min(max(row, 0), maxRow)
        let c0 = Int(col), r0 = Int(row)
        var tc = col - Double(c0), tr = row - Double(r0)
        if tc < 1e-8 { tc = 0 }
        if tr < 1e-8 { tr = 0 }
        let c1 = tc > 0 ? c0 + 1 : c0
        let r1 = tr > 0 ? r0 + 1 : r0
        guard c1 < width, r1 < height else { return nil }
        let i00 = r0 * width + c0, i01 = r0 * width + c1
        let i10 = r1 * width + c0, i11 = r1 * width + c1
        guard valid[i00] != 0, valid[i01] != 0, valid[i10] != 0, valid[i11] != 0 else { return nil }
        let h = Double(elevation[i00]) * (1 - tc) * (1 - tr)
            + Double(elevation[i01]) * tc * (1 - tr)
            + Double(elevation[i10]) * (1 - tc) * tr
            + Double(elevation[i11]) * tc * tr
        return h.isFinite ? h - baseElevation : nil
    }

    /// Unit normal from centered differences. Nil when a needed sample is missing.
    @inline(__always)
    func normal(_ x: Double, _ z: Double) -> Vec3? {
        let col = x / spacing, row = z / spacing
        let ds = min(
            col * spacing, (Double(width - 1) - col) * spacing,
            row * spacing, (Double(height - 1) - row) * spacing, spacing
        )
        if ds < spacing * 0.25 { return Vec3(0, 1, 0) }
        guard let e = groundHeight(x + ds, z), let w = groundHeight(x - ds, z),
              let s = groundHeight(x, z + ds), let n = groundHeight(x, z - ds) else { return nil }
        let v = Vec3(-(e - w) / (2 * ds), 1, -(s - n) / (2 * ds))
        return v * (1 / v.length)
    }
}

public struct Vec3: Sendable {
    public var x, y, z: Double

    @inline(__always) public init(_ x: Double, _ y: Double, _ z: Double) {
        self.x = x
        self.y = y
        self.z = z
    }

    @inline(__always) var length: Double { (x * x + y * y + z * z).squareRoot() }
    @inline(__always) func dot(_ o: Vec3) -> Double { x * o.x + y * o.y + z * o.z }
    @inline(__always) static func + (a: Vec3, b: Vec3) -> Vec3 { Vec3(a.x + b.x, a.y + b.y, a.z + b.z) }
    @inline(__always) static func - (a: Vec3, b: Vec3) -> Vec3 { Vec3(a.x - b.x, a.y - b.y, a.z - b.z) }
    @inline(__always) static func * (a: Vec3, s: Double) -> Vec3 { Vec3(a.x * s, a.y * s, a.z * s) }
}
