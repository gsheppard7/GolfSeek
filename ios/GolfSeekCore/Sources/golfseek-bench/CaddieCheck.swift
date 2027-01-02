import Foundation
import GolfSeekCore

private struct Cases: Codable {
    struct Request: Codable {
        let hole: Int
        let location_mode: String
        let x, z, distance_yd: Double?
        let lie: String?
        let preference: String
        let wind_speed_m_s, wind_from_deg, green_stimp_ft: Double?
        let miss: Miss?
    }
    struct ClubRow: Codable {
        let club_id: String
        let carry_target_yd, expected_strokes, green_rate, water_rate: Double?
        let offset_deg, median_carry_m, median_remaining_m: Double
    }
    struct PlanB: Codable {
        let club_id, aim_text, best_case: String
        let why, avoid: [String]
        let next_shot_preview: String?
    }
    struct Case: Codable {
        let request: Request
        let error: String?
        let clubs: [ClubRow]?
        let headline, aim_text, best_case, elevation_note, lie, next_shot_preview: String?
        let why, avoid: [String]?
        let distance_yd: Int?
        let ideal_rest, start: [Double]?
        let plan_b: PlanB?
    }
    let pythonMedianSeconds: Double
    let cases: [Case]
}

/// Compares whole caddie answers, including the wording, then reports how long each took.
func checkCaddie(_ pack: CoursePack, cases url: URL, player playerURL: URL) throws -> Bool {
    let reference = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    let player = try JSONDecoder().decode(Player.self, from: Data(contentsOf: playerURL))
    let caddie = Caddie(course: pack, player: player)
    let clock = ContinuousClock()
    var times: [Double] = [], exact = 0, samePick = 0, worstStrokes = 0.0, placed = 0, shown = 0
    var moved: [String] = []

    for (i, c) in reference.cases.enumerated() {
        let r = c.request
        let location: CaddieRequest.Location = switch r.location_mode {
        case "tee": .tee
        // Placement is checked below. The answer itself starts from Python's exact spot.
        case "distance": .map(Point(x: c.start![0], z: c.start![1]))
        default: .map(Point(x: r.x!, z: r.z!))
        }
        var q = CaddieRequest(hole: r.hole, location: location, lie: r.lie.flatMap(Surface.init(rawValue:)))
        q.preference = Preference(rawValue: r.preference)!
        q.conditions.windSpeed = r.wind_speed_m_s ?? 0
        q.conditions.windFromDeg = r.wind_from_deg ?? 0
        q.conditions.stimpFt = r.green_stimp_ft ?? 10
        q.miss = r.miss
        var result: Result<Advice, Error>?
        let d = clock.measure { result = Result { try caddie.advise(q) } }.components
        times.append(Double(d.seconds) + Double(d.attoseconds) * 1e-18)

        var problems: [String] = []
        func same<T: Equatable>(_ label: String, _ swift: T, _ python: T) {
            if swift != python { problems.append("\(label): \(swift) | python \(python)") }
        }
        switch result! {
        case .failure(let error):
            same("error", error.localizedDescription, c.error ?? "none")
            if c.error != nil { samePick += 1 }
        case .success(let a):
            guard let clubs = c.clubs, c.error == nil else {
                problems.append("python refused: \(c.error ?? "")")
                break
            }
            if a.clubs[0].clubID == clubs[0].club_id, a.clubs[0].offsetDeg == clubs[0].offset_deg { samePick += 1 }
            if let yards = r.distance_yd, let p = c.start {
                var ask = q
                ask.location = .distance(yards: yards)
                let spot = try caddie.advise(ask).start, gap = hypot(spot.x - p[0], spot.z - p[1])
                // Python's distance circle has 192 sides and a seam due east, which splits hole 15's fairway.
                if gap > 0.25 { moved.append("hole \(r.hole) \(Int(yards)) yd by \(String(format: "%.1f", gap)) m") } else { placed += 1 }
            }
            same("order", a.clubs.map(\.clubID), clubs.map(\.club_id))
            same("offsets", a.clubs.map(\.offsetDeg), clubs.map(\.offset_deg))
            for (s, p) in zip(a.clubs, clubs) where s.clubID == p.club_id {
                worstStrokes = max(worstStrokes, abs(s.expectedStrokes - (p.expected_strokes ?? .infinity)))
            }
            same("headline", a.planA.headline, c.headline!)
            same("aim", a.planA.aimText, c.aim_text!)
            same("why", a.planA.why, c.why!)
            same("avoid", a.planA.avoid, c.avoid!)
            same("best case", a.planA.bestCase, c.best_case!)
            same("next", a.planA.nextShot, c.next_shot_preview)
            same("distance", a.distanceYd, c.distance_yd!)
            same("elevation", a.elevationNote, c.elevation_note!)
            same("lie", a.lie.rawValue, c.lie!)
            if let rest = a.planA.idealShot?.rest, let p = c.ideal_rest, hypot(rest.x - p[0], rest.z - p[1]) > 0.01 {
                problems.append("ideal shot rests \(hypot(rest.x - p[0], rest.z - p[1])) m away")
            }
            same("plan B", a.planB?.option.clubID, c.plan_b?.club_id)
            if let b = a.planB, let p = c.plan_b, b.option.clubID == p.club_id {
                same("B aim", b.aimText, p.aim_text)
                same("B why", b.why, p.why)
                same("B avoid", b.avoid, p.avoid)
                same("B best case", b.bestCase, p.best_case)
                same("B next", b.nextShot, p.next_shot_preview)
            }
        }
        if problems.isEmpty {
            exact += 1
        } else if shown < 10 {
            shown += 1
            print("  caddie case \(i), hole \(r.hole) \(r.location_mode):")
            problems.forEach { print("    \($0)") }
        }
    }
    let sorted = times.sorted()
    print("caddie: \(exact) of \(times.count) answers identical, \(samePick) same club and line, worst strokes difference \(worstStrokes)")
    print("yardage entry: \(placed) spots within 0.25 m; differs at \(moved.isEmpty ? "none" : moved.joined(separator: ", "))")
    print("caddie time: first \(times[0] * 1000) ms, median \(sorted[sorted.count / 2] * 1000) ms, slowest \(sorted.last! * 1000) ms; python median \(reference.pythonMedianSeconds * 1000) ms")
    return exact == times.count
}
