"""Official scorecard totals and a map-versus-scorecard distance report.

The report flags differences. It does not edit polygons or tee coordinates.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from shapely.geometry import Point

from golfseek.features_holes import numbered_green_union, tee_first_shot_start

YARD_M = 0.9144
TEE_ORDER = ("double_diamond", "diamond", "fazio", "square", "circle")


def _green_parts(green: Any) -> int:
    if green is None or green.is_empty:
        return 0
    if green.geom_type == "MultiPolygon":
        return len(green.geoms)
    return 1


def load_scorecard(path: Path) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    problems = validate_scorecard(payload)
    if problems:
        raise ValueError("; ".join(problems))
    return payload


def validate_scorecard(payload: dict[str, Any]) -> list[str]:
    """Return human-readable problems. An empty list means the published checks passed."""
    problems: list[str] = []
    holes = payload.get("holes") or []
    if len(holes) != 18:
        problems.append(f"expected 18 holes, found {len(holes)}")
    numbers = [hole.get("hole") for hole in holes]
    if numbers != list(range(1, 19)):
        problems.append("holes must be numbered 1 through 18 in order")
    tee_sets = {item.get("id"): item for item in payload.get("tee_sets") or []}
    if set(tee_sets) != set(TEE_ORDER):
        problems.append("tee sets must be double_diamond, diamond, fazio, square, and circle")
    if any(hole.get("par") not in (3, 4, 5) for hole in holes):
        problems.append("every par must be 3, 4, or 5")
    if sum(int(hole.get("par") or 0) for hole in holes) != 72:
        problems.append("par must total 72")
    discrepancies = {item.get("tee_id"): item for item in payload.get("source_discrepancies") or []}
    for tee_id in TEE_ORDER:
        tee = tee_sets.get(tee_id) or {}
        total = sum(int((hole.get("yards") or {}).get(tee_id) or 0) for hole in holes)
        published = tee.get("total_yards")
        noted = discrepancies.get(tee_id)
        if noted:
            if int(noted.get("hole_cell_sum_yards")) != total:
                problems.append(f"{tee_id} cells sum to {total}, noted sum is {noted.get('hole_cell_sum_yards')}")
            if published is None or int(published) != int(noted.get("published_total_yards")):
                problems.append(f"{tee_id} published total does not match the noted discrepancy")
            continue
        if published is None or int(published) != total:
            problems.append(f"{tee_id} yards sum to {total}, published total is {published}")
    return problems


def yardage_report(
    features: dict[str, Any],
    scorecard: dict[str, Any],
    *,
    tee_id: str = "double_diamond",
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
) -> dict[str, Any]:
    """Compare one official tee yardage with the mapped tee-to-green-centroid distance."""
    rows = []
    for hole in scorecard["holes"]:
        number = int(hole["hole"])
        official_yd = (hole.get("yards") or {}).get(tee_id)
        start = tee_first_shot_start(
            features,
            number,
            horizontal_crs=horizontal_crs,
            geometry_crs=geometry_crs,
        )
        green = numbered_green_union(
            features,
            number,
            horizontal_crs=horizontal_crs,
            geometry_crs=geometry_crs,
        )
        mapped_m = None
        if start is not None and green is not None and not green.is_empty:
            mapped_m = float(Point(start).distance(green.centroid))
        official_m = None if official_yd is None else float(official_yd) * YARD_M
        delta_m = None if mapped_m is None or official_m is None else mapped_m - official_m
        if start is None or green is None or green.is_empty:
            status = "unmapped"
        else:
            status = "mapped"
        rows.append(
            {
                "hole": number,
                "name": hole.get("name"),
                "par": hole.get("par"),
                "tee_id": tee_id,
                "official_yards": official_yd,
                "mapped_tee_to_green_centroid_m": None if mapped_m is None else round(mapped_m, 2),
                "delta_m": None if delta_m is None else round(delta_m, 2),
                "delta_yards": None if delta_m is None else round(delta_m / YARD_M, 1),
                "multiple_greens_on_scorecard": bool(hole.get("multiple_greens")),
                "green_parts": _green_parts(green),
                "status": status,
            }
        )
    return {
        "verified": False,
        "tee_id": tee_id,
        "note": (
            "Official yardage and the mapped tee-to-green centroid are different measurements. "
            "A delta is flagged for inspection. Coordinates were not changed."
        ),
        "holes": rows,
    }
