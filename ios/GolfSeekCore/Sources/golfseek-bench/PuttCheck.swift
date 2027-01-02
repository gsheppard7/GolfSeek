import Foundation
import GolfSeekCore

private struct PuttCases: Codable {
    struct Case: Codable {
        let hole: Int
        let ball, cup: [Double]
        let stimp: Double
        let reason: String?
        let aim_deg, offset_m, speed, flat_roll_m: Double?
        let breaks: String?
        let outcomes: [String]?
        let remaining: [Double?]?
    }
    let pythonMedianSeconds: Double
    let cases: [Case]
}

/// Compares putt reads with Python's, then reports how long they took.
func checkPutts(_ pack: CoursePack, cases url: URL) throws -> Bool {
    let reference = try JSONDecoder().decode(PuttCases.self, from: Data(contentsOf: url))
    let clock = ContinuousClock()
    var times: [Double] = [], good = 0, solved = 0, worstAim = 0.0, worstSpeed = 0.0, worstOffset = 0.0, shown = 0
    for (i, c) in reference.cases.enumerated() {
        guard let putting = pack.putting(c.hole) else {
            print("  putt case \(i): hole \(c.hole) has no green")
            continue
        }
        var result: Result<PuttRead, Error>?
        let d = clock.measure {
            result = Result {
                try putting.read(ball: Point(x: c.ball[0], z: c.ball[1]), cup: Point(x: c.cup[0], z: c.cup[1]), stimpFt: c.stimp)
            }
        }.components
        times.append(Double(d.seconds) * 1e3 + Double(d.attoseconds) * 1e-15)
        var problem: String?
        switch result! {
        case .failure(let error):
            let reason = (error as? PuttError)?.reason
            if reason != c.reason { problem = "\(reason ?? "?") | python \(c.reason ?? "solved")" }
        case .success(let r):
            guard let aim = c.aim_deg, let speed = c.speed, let offset = c.offset_m else {
                problem = "solved | python \(c.reason ?? "?")"
                break
            }
            solved += 1
            let aimGap = abs(remainder(r.aimDeg - aim, 360))
            worstAim = max(worstAim, aimGap)
            worstSpeed = max(worstSpeed, abs(r.speed - speed))
            worstOffset = max(worstOffset, abs(r.offsetM - offset))
            if aimGap > 0.02 || abs(r.speed - speed) > 0.002 || r.breaks.rawValue != c.breaks {
                problem = "aim \(r.aimDeg) speed \(r.speed) \(r.breaks.rawValue) | python \(aim) \(speed) \(c.breaks ?? "")"
            } else if r.trials.map(\.outcome.rawValue) != c.outcomes {
                problem = "what-ifs \(r.trials.map(\.outcome.rawValue)) | python \(c.outcomes ?? [])"
            } else if zip(r.trials, c.remaining ?? []).contains(where: { abs(($0.remainingM ?? 0) - ($1 ?? 0)) > 0.01 }) {
                problem = "what-if leaves differ by more than 1 cm"
            }
        }
        if let problem {
            if shown < 10 { print("  putt case \(i), hole \(c.hole): \(problem)") }
            shown += 1
        } else {
            good += 1
        }
    }
    let sorted = times.sorted()
    print("putts: \(good) of \(reference.cases.count) match (\(solved) solved), worst aim difference \(worstAim) deg, offset \(worstOffset) m, speed \(worstSpeed) m/s")
    print("putt time: median \(sorted[sorted.count / 2]) ms, slowest \(sorted.last!) ms; python median \(reference.pythonMedianSeconds * 1000) ms")
    return good == reference.cases.count
}
