"""Choose a club and line at one lie, before drawing the executed shot."""

import math
from dataclasses import dataclass

import numpy as np
from shapely import Point, intersects_xy

from golfseek.ballistics import YARD_M, wind_vector_m_s
from golfseek.candidate_evaluation import VERSION, disturbances, evaluate, with_history
from golfseek.lie import lie_spec
from golfseek.shot_api import (
    _ground,
    _local,
    _sample_cloud,
    apply_club_ranges,
    miss_settings,
    playable_drop,
)
from golfseek.strategy import WATER_SURFACES, WEDGE_IDS, assumed_putts, lob_for_distance

# Common random numbers within a stage. Neither stage uses the execution seed.
PLAN_SEED = 2_000_000_001
DRAWS = 32
# Follow-up aims in degrees from the pin line. Position scoring adds aims to the
# preview set on the same draws, so its estimate is never above the preview's.
PREVIEW_OFFSETS = (0, -5, 5, -15, 15)
POSITION_OFFSETS = (*PREVIEW_OFFSETS, -10, 10, -2.5, 2.5)


@dataclass
class Line:
    club: dict
    carry: float | None
    offset: float
    azimuth: float

    @property
    def length_m(self):
        return (self.carry or self.club["typical_carry_yd"]) * YARD_M


def stroke_cost(continuations, water, missing, unknown=0):
    """Water costs a swing plus a stroke and returns to this exact decision.

    Solve V = 1 + p(water) * (1 + V) + E[continuation on other draws].
    Charge failed integrations a conservative eight more strokes. Never let
    an entirely failed or all-water line win by dropping outcomes.
    """
    if not continuations:
        return math.inf
    n = len(continuations) + water + missing
    return (n + water + unknown + float(sum(continuations)) + 8 * missing) / (n - water)


def position_model(body):
    mode = body.get("position_model", "preview")
    if mode not in ("preview", "position_value"):
        raise ValueError("position_model must be preview or position_value.")
    return mode


class HoleStrategy:
    def __init__(self, runtime, player, hole, pin, env, body):
        self.runtime, self.player, self.hole = runtime, player, hole
        self.pin, self.green = pin, runtime.greens[hole]
        self.position_model = position_model(body)
        self.cache = {}
        self.preference = str(body.get("preference") or "expected")
        self.tee = body.get("tee_id")
        self.env = env
        self.wind = wind_vector_m_s(
            wind_speed_m_s=float(env.get("wind_speed_m_s") or 0.0),
            wind_from_deg=float(env.get("wind_from_deg") or 0.0),
        )
        self.miss = miss_settings(player, body)
        self.clubs = [
            apply_club_ranges(with_history(c), body)
            for c in player["clubs"]
            if c.get("typical_carry_yd") and c.get("flight") != "not_modeled"
        ]
        if not self.clubs:
            raise ValueError("Add a flight club to your bag.")

    def lines(self, start, lie, *, preview=False, offsets=PREVIEW_OFFSETS):
        """Include layups even where a longer club can reach the green.

        Offsets apply only to preview. A full decision sweeps every degree.
        """
        dx, dz = self.pin[0] - start[0], start[1] - self.pin[1]
        base = math.atan2(dz, dx)
        distance = math.hypot(dx, dz)
        scale = lie_spec(lie)["speed_scale"] ** 2
        target = distance / (scale * YARD_M) - self.miss["distance_bias_yd"]
        options = []
        covered = lob_for_distance(self.clubs, target) is not None
        for club in self.clubs:
            if covered and club["id"] != "lob_wedge":
                continue
            if club["id"] == "driver" and lie != "tee":
                continue
            typical = club["typical_carry_yd"]
            wedge_room = 0 if club["id"] == "lob_wedge" else 8
            if club["id"] in WEDGE_IDS and target <= club["max_carry_yd"] + wedge_room:
                # Offer some room to roll and a slightly shorter landing.
                lengths = [target - 2] if preview else [target, target - 3, target - 7]
                for length in dict.fromkeys(
                    min(club["max_carry_yd"], max(5, round(v))) for v in lengths
                ):
                    options.append((club, length))
            elif typical <= target + 30:
                options.append((club, None))
        if not options:
            return []
        if preview:
            options.sort(key=lambda v: (abs((v[1] or v[0]["typical_carry_yd"]) - target), v[0]["id"]))
            options = options[:3] + options[5:6]
        if not preview:
            offsets = range(-45, 46, 1)
        lines = []
        for club, length in options:
            # Center the sweep on the player's usual start-line correction.
            correction = math.degrees(
                math.atan2(
                    self.miss["lateral_bias_yd"], length or club["typical_carry_yd"]
                )
            )
            shifts = dict.fromkeys([0.0, *(round(v - correction, 1) for v in offsets)])
            lines.extend(Line(club, length, v, math.degrees(base) + v) for v in shifts)
        return lines

    def project(self, origins, lines, lies, draws, *, seed=271828):
        """Fast flat rest estimates in projected east/north meters."""
        rho = np.array([line.club.get("carry_lateral_correlation", 0.2) for line in lines])[:, None]
        strikes, length_noise, side_noise, gust = disturbances(seed, draws, rho)

        def column(key):
            return np.array([line.club[key] for line in lines])[:, None]

        specs = [lie_spec(lie) for lie in lies]
        scale = np.array([s["speed_scale"] ** 2 for s in specs])[:, None]
        lateral = np.array([s["lateral_scale"] for s in specs])[:, None]
        lengths = np.array([line.length_m for line in lines])[:, None]
        roll = np.maximum(0, column("typical_total_yd") - column("typical_carry_yd"))
        center = lengths + (roll + self.miss["distance_bias_yd"]) * YARD_M
        mishit = strikes < column("mishit_probability")
        along = center + column("carry_std_yd") * YARD_M * length_noise
        along = np.maximum(0, along) * scale * np.where(mishit, 0.73, 1)
        across = column("lateral_std_yd") * lateral * side_noise
        across = (
            across * np.where(mishit, 1.8, 1.2) + self.miss["lateral_bias_yd"]
        ) * YARD_M
        radians = np.radians([line.azimuth for line in lines])[:, None]
        c, s = np.cos(radians), np.sin(radians)
        east = origins[:, :1] + c * along - s * across + self.wind[0] * lengths * gust / 100
        north = origins[:, 1:] - s * along - c * across - self.wind[2] * lengths * gust / 100
        return east, north

    def screen(self, origins, lines, lies, draws, *, explain=False):
        """Vectorized flat projections for pruning and one-shot lookahead.

        Cheap approximations only. Wind drift scales with range. Terrain,
        actual impact and the nearest playable drop are resolved for finalists.
        """
        east, north = self.project(origins, lines, lies, draws)
        labels = self.runtime.lookup.classify_many(east, north)
        remaining = np.hypot(east - self.pin[0], north - self.pin[1])
        on_green = (labels == "green") & intersects_xy(self.green, east, north)
        # Off-green tail estimates include a future pitch and putts. Give
        # worse lies a modest cost, leaving room for progress to outweigh it.
        extra = np.select(
            [
                labels == "unknown",
                labels == "bunker",
                labels == "deep_rough",
                labels == "rough",
            ],
            [1.2, 0.45, 0.4, 0.18],
            default=0.0,
        )
        tail = np.where(
            on_green,
            np.where(remaining <= 6 * YARD_M, 1, 2),
            2.35 + remaining / 150 + extra,
        )
        wet = np.isin(labels, list(WATER_SURFACES))
        replay = 2.35 + np.linalg.norm(origins - self.pin, axis=1)[:, None] / 150
        costs = 1 + np.where(wet, 1 + replay, tail).mean(axis=1)
        if explain:
            return costs, dict(
                water=wet.mean(axis=1),
                bunker=(labels == "bunker").mean(axis=1),
                unmapped=(labels == "unknown").mean(axis=1),
                green=on_green.mean(axis=1),
            )
        return costs

    def continuation(self, rests, *, explain=False, offsets=PREVIEW_OFFSETS):
        """Each possible next lie chooses its own best projected follow-up."""
        if not rests:
            return []
        origins, options, lies, indexes = [], [], [], []
        values = np.full(len(rests), 8.0)
        for i, (point, lie) in enumerate(rests):
            lines = self.lines(point, lie, preview=True, offsets=offsets)
            origins.extend([point] * len(lines))
            options.extend(lines)
            lies.extend([lie] * len(lines))
            indexes.extend([i] * len(lines))
        if explain:
            # Use the same common draws as the preview. Keep the first
            # minimum on ties and distinguish missing clubs from a scored line.
            choices = [None] * len(rests)
            if options:
                costs, shares = self.screen(
                    np.array(origins), options, lies, 16, explain=True
                )
                for j, i in enumerate(indexes):
                    if choices[i] is None or costs[j] < choices[i][0]:
                        choices[i] = (
                            float(costs[j]),
                            options[j],
                            {k: float(v[j]) for k, v in shares.items()},
                        )
            return choices
        if options:
            costs = self.screen(np.array(origins), options, lies, 16)
            np.minimum.at(values, indexes, costs)
        return values

    def score_finishes(self, rows, count):
        """Resolve immediate penalties before valuing playable positions."""
        water = unknown = greens = 0
        future, rests = [], []
        for row in rows:
            surface = row["surface"]
            if surface in WATER_SURFACES:
                water += 1
                continue
            point = _ground(self.runtime, row["rest_x"], row["rest_z"])
            penalty = int(surface == "unknown")
            if penalty:
                unknown += 1
                drop = playable_drop(self.runtime, *point)
                if drop is None:
                    future.append(8)
                    continue
                point = (drop["easting"], drop["northing"])
                surface = drop["surface_class"]
            if surface == "green" and self.green.covers(Point(point)):
                greens += 1 - penalty
                future.append(assumed_putts(math.dist(point, self.pin) / YARD_M))
            else:
                rests.append((point, surface))
        explanation = (
            f"{greens}/{count} on green, {water} water replays, {unknown} unmapped."
        )
        if rests and self.position_model == "position_value":
            from golfseek.position_value import score_positions

            scores = score_positions(self, [point for point, _ in rests])
            fallback, shares = [], []
            for rest, score in zip(rests, scores, strict=True):
                value = score["expected_strokes"]
                if value is None or not math.isfinite(value):
                    fallback.append(rest)
                else:
                    future.append(value)
                    if score["factors"]["shares"] is not None:
                        shares.append(score["factors"]["shares"])
            future.extend(self.continuation(fallback))
            if shares:
                green = np.mean([s["green"] for s in shares])
                trouble = np.mean(
                    [s["water"] + s["bunker"] + s["unmapped"] for s in shares]
                )
                explanation += (
                    f" From {len(shares)} positions, projected next shots reach the green "
                    f"{green:.0%} of the time and water, bunkers or unmapped ground {trouble:.0%}."
                )
            if fallback:
                explanation += f" Used preview for {len(fallback)} unscored positions."
        else:
            future.extend(self.continuation(rests))
        return dict(
            downside_strokes=(2 * water + unknown + 8 * (count - len(rows))
                              + .5 * sum(r["surface"] == "bunker" for r in rows)) / count,
            expected_strokes=stroke_cost(future, water, count - len(rows), unknown),
            water=water,
            unknown=unknown,
            green=greens,
            completed=len(rows),
            count=count,
            position_model=self.position_model,
            position_explanation=explanation,
        )

    def evaluate(self, start, line):
        club = line.club
        request = dict(
            **self.env,
            hole=self.hole,
            model="ballistic",
            easting=start[0],
            northing=start[1],
            club_id=club["id"],
            player_id=self.player.get("id", "default"),
            club_ranges=club,
            miss=self.miss,
            profile_spread=True,
            aim_azimuth_deg=line.azimuth,
            carry_target_yd=line.carry,
            seed=PLAN_SEED,
            count=DRAWS,
        )
        request["candidate_model"] = VERSION
        summary = evaluate(self, request, _sample_cloud)
        if summary is None:
            return None
        # The sight line is the intended bearing, even for a biased golfer.
        # The median finish and this trial's actual endpoint may both differ.
        x, z = _local(self.runtime, *start)
        theta = math.radians(line.azimuth)
        cx, cz = summary["caddie"]["rest_xz"]
        # Put the sight marker at the likely finish distance, not the flat
        # carry (which can overshoot a short target from a difficult lie).
        aim_range = min(math.hypot(cx - x, cz - z), math.dist(start, self.pin))
        aim = dict(x=x + aim_range * math.cos(theta), z=z + aim_range * math.sin(theta))
        return dict(
            request=request,
            club=club["name"],
            offset_deg=line.offset,
            aim=aim,
            length_m=line.length_m,
            **summary,
            seed=PLAN_SEED,
            target=dict(x=float(cx), z=float(cz), surface=self.runtime.resolve(cx, cz)),
        )

    def choose(self, start, lie):
        lines = self.lines(start, lie)
        if not lines:
            return None
        costs = self.screen(
            np.tile(start, (len(lines), 1)), lines, [lie] * len(lines), 48
        )
        order = sorted(
            range(len(lines)), key=lambda i: (costs[i], abs(lines[i].offset), lines[i].club["id"], lines[i].offset, lines[i].length_m)
        )
        best = lines[order[0]]
        # Keep distinct clubs, the leading club's pin line, and a different
        # direction or wedge length. Compare all of them with full physics.
        finalists = [best]
        for i in order:
            line = lines[i]
            if all(line.club != other.club for other in finalists):
                finalists.append(line)
                if len(finalists) == 4:
                    break
        if best.offset:
            finalists.append(Line(best.club, best.carry, 0, best.azimuth - best.offset))
        for i in order:
            line = lines[i]
            if line.club == best.club and all(
                line.carry != other.carry or abs(line.offset - other.offset) >= 3
                for other in finalists
                if line.club == other.club
            ):
                finalists.append(line)
                break
        scored = [value for line in finalists if (value := self.evaluate(start, line))]
        if not scored:
            return None

        def rank(item):
            return item["decision_cost"], item["water"], abs(item["offset_deg"]), item["club"], item["offset_deg"]

        # Full physics can elevate a different club. Check both sides of
        # its line and a direct pin alternative with the same disturbances.
        leading = min(scored, key=rank)
        request = leading["request"]
        shift = leading["offset_deg"]
        base = request["aim_azimuth_deg"] - shift
        for offset in (0.0, round(shift - 3, 1), round(shift + 3, 1)):
            line = Line(
                request["club_ranges"],
                request["carry_target_yd"],
                offset,
                base + offset,
            )
            if any(
                f.club == line.club and f.carry == line.carry and f.offset == offset
                for f in finalists
            ):
                continue
            if result := self.evaluate(start, line):
                scored.append(result)
        scored.sort(key=rank)
        winner = scored[0]
        fields = (
            "club",
            "length_m",
            "offset_deg",
            "expected_strokes",
            "water",
            "unknown",
            "completed",
            "caddie",
            "decision_cost",
        )
        return dict(
            **winner,
            screened=len(lines),
            alternatives=[{k: item[k] for k in fields} for item in scored[1:]],
        )
