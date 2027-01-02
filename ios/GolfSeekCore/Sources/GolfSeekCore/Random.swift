import Foundation

/// NumPy's `default_rng` (SeedSequence, PCG64, ziggurat normals), so a seed gives the same swings as in Python.
struct NumpyRandom {
    private var hi: UInt64 = 0, lo: UInt64 = 0
    private let incHi, incLo: UInt64

    init(_ seed: Int, stream: Int? = nil) {
        func words(_ v: Int) -> [UInt32] {
            let u = UInt64(v)
            return u >> 32 == 0 ? [UInt32(u)] : [UInt32(truncatingIfNeeded: u), UInt32(u >> 32)]
        }
        let entropy = words(seed) + (stream.map(words) ?? [])
        var h: UInt32 = 0x43b0_d7e5
        func hash(_ value: UInt32) -> UInt32 {
            var v = value ^ h
            h = h &* 0x931e_8875
            v = v &* h
            return v ^ (v >> 16)
        }
        func mix(_ x: UInt32, _ y: UInt32) -> UInt32 {
            let r = 0xca01_f9dd &* x &- 0x4973_f715 &* y
            return r ^ (r >> 16)
        }
        var pool = (0..<4).map { hash($0 < entropy.count ? entropy[$0] : 0) }
        for s in 0..<4 { for d in 0..<4 where d != s { pool[d] = mix(pool[d], hash(pool[s])) } }
        for extra in entropy.dropFirst(4) { for d in 0..<4 { pool[d] = mix(pool[d], hash(extra)) } }
        var g: UInt32 = 0x8b51_f9dd
        let out = (0..<8).map { i -> UInt64 in
            var v = pool[i % 4] ^ g
            g = g &* 0x58f3_8ded
            v = v &* g
            return UInt64(v ^ (v >> 16))
        }
        let s = (0..<4).map { out[2 * $0] | out[2 * $0 + 1] << 32 }
        incHi = s[2] << 1 | s[3] >> 63
        incLo = s[3] << 1 | 1
        step()
        let (sum, carry) = lo.addingReportingOverflow(s[1])
        lo = sum
        hi = hi &+ s[0] &+ (carry ? 1 : 0)
        step()
    }

    private mutating func step() {
        let mHi: UInt64 = 0x2360_ed05_1fc6_5da4, mLo: UInt64 = 0x4385_df64_9fcc_f645
        let p = lo.multipliedFullWidth(by: mLo)
        let high = p.high &+ hi &* mLo &+ lo &* mHi
        let (sum, carry) = p.low.addingReportingOverflow(incLo)
        lo = sum
        hi = high &+ incHi &+ (carry ? 1 : 0)
    }

    private mutating func next() -> UInt64 {
        step()
        let x = hi ^ lo, r = hi >> 58
        return x >> r | x << ((64 - r) & 63)
    }

    mutating func uniform() -> Double { Double(next() >> 11) * 0x1p-53 }
    mutating func uniform(_ a: Double, _ b: Double) -> Double { a + (b - a) * uniform() }

    mutating func normal(_ mean: Double = 0, _ deviation: Double = 1) -> Double { mean + deviation * gauss() }

    private mutating func gauss() -> Double {
        let z = Ziggurat.shared, tail = 3.6541528853610088, inverse = 0.27366123732975828
        while true {
            let r = next(), i = Int(r & 0xff), bits = r >> 8
            let size = (bits >> 1) & 0x000f_ffff_ffff_ffff
            let x = Double(size) * z.wi[i] * (bits & 1 == 1 ? -1 : 1)
            if size < z.ki[i] { return x }
            if i == 0 {
                while true {
                    let a = -inverse * log1p(-uniform()), b = -log1p(-uniform())
                    if b + b > a * a { return (size >> 8) & 1 == 1 ? -(tail + a) : tail + a }
                }
            }
            if (z.fi[i - 1] - z.fi[i]) * uniform() + z.fi[i] < exp(-0.5 * x * x) { return x }
        }
    }
}

/// NumPy's own tables, copied out by the exporter.
private struct Ziggurat: Decodable {
    let ki: [UInt64]
    let wi, fi: [Double]

    static let shared = try! JSONDecoder().decode(
        Ziggurat.self, from: Data(contentsOf: Bundle.module.url(forResource: "ziggurat", withExtension: "json")!))
}

/// Python's `random.Random(seed).random()`.
struct PythonRandom {
    private var mt = [UInt32](repeating: 0, count: 624)
    private var index = 624

    init(_ seed: Int) {
        let u = UInt64(seed)
        let key = u >> 32 == 0 ? [UInt32(u)] : [UInt32(truncatingIfNeeded: u), UInt32(u >> 32)]
        mt[0] = 19_650_218
        for i in 1..<624 { mt[i] = 1_812_433_253 &* (mt[i - 1] ^ (mt[i - 1] >> 30)) &+ UInt32(i) }
        var i = 1, j = 0
        func advance(_ mt: inout [UInt32]) {
            i += 1
            if i == 624 {
                mt[0] = mt[623]
                i = 1
            }
        }
        for _ in 0..<624 {
            mt[i] = (mt[i] ^ ((mt[i - 1] ^ (mt[i - 1] >> 30)) &* 1_664_525)) &+ key[j] &+ UInt32(j)
            advance(&mt)
            j = (j + 1) % key.count
        }
        for _ in 0..<623 {
            mt[i] = (mt[i] ^ ((mt[i - 1] ^ (mt[i - 1] >> 30)) &* 1_566_083_941)) &- UInt32(i)
            advance(&mt)
        }
        mt[0] = 0x8000_0000
    }

    private mutating func word() -> UInt32 {
        if index == 624 {
            for k in 0..<624 {
                let y = (mt[k] & 0x8000_0000) | (mt[(k + 1) % 624] & 0x7fff_ffff)
                mt[k] = mt[(k + 397) % 624] ^ (y >> 1) ^ (y & 1 == 1 ? 0x9908_b0df : 0)
            }
            index = 0
        }
        var y = mt[index]
        index += 1
        y ^= y >> 11
        y ^= (y << 7) & 0x9d2c_5680
        y ^= (y << 15) & 0xefc6_0000
        return y ^ (y >> 18)
    }

    mutating func uniform() -> Double {
        let a = word() >> 5, b = word() >> 6
        return (Double(a) * 67_108_864 + Double(b)) / 9_007_199_254_740_992
    }
}

/// Strike, length, side, gust and launch noise for one seed. A shorter request is a prefix of a longer one.
struct SwingDraws: Sendable {
    let strike, along, side, gust, launch: [Double]

    static let screening = SwingDraws(seed: 271_828, count: 64)
    static let browser = SwingDraws(seed: 42_000_007, count: 64)
    static let aim = SwingDraws(seed: 314_159, count: 64)

    init(seed: Int, count: Int) {
        var u = NumpyRandom(seed)
        strike = (0..<count).map { _ in u.uniform() }
        func stream(_ id: Int, _ n: Int) -> [Double] {
            var r = NumpyRandom(seed, stream: id)
            return (0..<n).map { _ in r.normal() }
        }
        along = stream(1, count)
        side = stream(2, count)
        gust = stream(3, count)
        launch = stream(71, 2 * count)
    }

    func across(_ i: Int, rho: Double) -> Double { rho * along[i] + (1 - rho * rho).squareRoot() * side[i] }
    func gustScale(_ i: Int) -> Double { Ballistics.clamp(1 + 0.12 * gust[i], 0.5, 1.5) }
}
