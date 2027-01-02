import Foundation

/// A real shot the golfer recorded. Port of the entries in `golfseek.shot_log`.
public struct LoggedShot: Codable, Sendable, Identifiable {
    public var id = UUID()
    public var date = Date()
    public var hole, shotNumber: Int
    public var clubID, clubName, plannedClubID: String
    public var startLie, endLie: Surface
    public var start, target: Point
    public var end: Point?
    public var distanceYd: Double?
    public var lateralMissYd: Double?
    public var mishit, isPartial: Bool

    public init(
        hole: Int, shotNumber: Int, clubID: String, clubName: String, plannedClubID: String,
        startLie: Surface, endLie: Surface, start: Point, target: Point, end: Point?,
        enteredYd: Double?, mishit: Bool, isPartial: Bool
    ) {
        self.hole = hole
        self.shotNumber = shotNumber
        self.clubID = clubID
        self.clubName = clubName
        self.plannedClubID = plannedClubID
        self.startLie = startLie
        self.endLie = endLie
        self.start = start
        self.target = target
        self.end = end
        self.mishit = mishit
        self.isPartial = isPartial
        distanceYd = enteredYd
        if let end {
            distanceYd = pyRound(start.distance(to: end) / yardM, 1)
            let length = start.distance(to: target)
            if length >= 1 {
                let dx = target.x - start.x, dz = target.z - start.z
                // Positive is right of the target line.
                lateralMissYd = pyRound((dx * (end.z - start.z) - dz * (end.x - start.x)) / length / yardM, 1)
            }
        }
    }
}

/// Suggestions built only from logged shots. Nothing changes until the golfer applies them.
public struct Calibration: Sendable {
    public struct ClubRow: Sendable, Identifiable {
        public let id, name: String
        public let cleanShots: Int
        public let observedTotal, currentCarry, currentTotal, suggestedCarry, suggestedTotal: Double
        public let suggestedStd: Double?
        public let ready: Bool
        public var change: Double { ready ? pyRound(suggestedCarry - currentCarry, 1) : 0 }
    }

    public static let minimumClubShots = 3
    public static let minimumBiasShots = 5

    public let clubs: [ClubRow]
    public let currentBias, suggestedBias: Double
    public let biasReady, hasSuggestions: Bool

    public init(shots: [LoggedShot], player: Player) {
        clubs = player.clubs.sorted { $0.id < $1.id }.compactMap { club in
            guard club.flight != "not_modeled", let carry = club.typicalCarryYd else { return nil }
            let clean = shots.filter {
                $0.clubID == club.id && !$0.mishit && !$0.isPartial && $0.endLie != .water
            }.compactMap(\.distanceYd).filter { $0 >= 20 }
            guard !clean.isEmpty else { return nil }
            let n = Double(clean.count), observed = median(clean)
            let total = club.typicalTotalYd ?? carry * 1.04
            // Small samples only nudge the numbers.
            let weight = min(0.5, n / (n + 6))
            var spread: Double?
            if clean.count >= 4 {
                let mean = clean.reduce(0, +) / n
                let std = (clean.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / (n - 1)).squareRoot()
                let now = club.carryStdYd ?? 10
                spread = pyRound(min(40, max(2, now + weight * (std - now))), 1)
            }
            return ClubRow(
                id: club.id, name: club.name, cleanShots: clean.count, observedTotal: observed,
                currentCarry: carry, currentTotal: total,
                suggestedCarry: pyRound(carry + weight * (observed * carry / max(total, 1) - carry), 1),
                suggestedTotal: pyRound(total + weight * (observed - total), 1),
                suggestedStd: spread, ready: clean.count >= Self.minimumClubShots
            )
        }
        let misses = shots.filter { !$0.mishit }.compactMap(\.lateralMissYd).filter { abs($0) <= 100 }
        currentBias = player.miss?.lateralBiasYd ?? 0
        biasReady = misses.count >= Self.minimumBiasShots
        if biasReady {
            let weight = min(0.5, Double(misses.count) / Double(misses.count + 8))
            suggestedBias = pyRound(min(40, max(-40, currentBias + weight * (median(misses) - currentBias))), 1)
        } else {
            suggestedBias = currentBias
        }
        hasSuggestions = (biasReady && abs(suggestedBias - currentBias) >= 0.5)
            || clubs.contains { $0.ready && abs($0.change) >= 0.5 }
    }

    public func applied(to player: Player) -> Player {
        guard hasSuggestions else { return player }
        var out = player
        for row in clubs where row.ready {
            guard let i = out.clubs.firstIndex(where: { $0.id == row.id }) else { continue }
            let total = max(row.suggestedTotal, row.suggestedCarry)
            out.clubs[i].typicalCarryYd = row.suggestedCarry
            out.clubs[i].typicalTotalYd = total
            out.clubs[i].maxCarryYd = out.clubs[i].maxCarryYd.map { max($0, row.suggestedCarry) }
            out.clubs[i].maxTotalYd = out.clubs[i].maxTotalYd.map { max($0, total) }
            if let spread = row.suggestedStd { out.clubs[i].carryStdYd = spread }
        }
        if biasReady {
            var miss = out.miss ?? Miss()
            miss.lateralBiasYd = suggestedBias
            out.miss = miss
        }
        return out
    }
}
