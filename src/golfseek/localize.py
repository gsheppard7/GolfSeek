"""Condition simulated shots on what a golfer saw. This is not a found-ball claim."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from golfseek.monte_carlo import dispersion_payload, percentile_regions


def _sign(name: str | None) -> int | None:
    if name == "left":
        return -1
    if name == "right":
        return 1
    if name == "straight":
        return 0
    return None


def sample_weight(sample: dict[str, Any], observation: dict[str, Any]) -> float:
    """Down-weight trajectories that contradict the observed start or curve."""
    weight = 1.0
    early = float(sample.get("early_lateral_m") or 0.0)
    curve = float(sample.get("curve_m") or 0.0)
    lateral = float(sample.get("lateral_m") or 0.0)
    start = _sign(observation.get("observed_start"))
    if start == 1 and early < -8.0:
        weight *= 0.05
    elif start == -1 and early > 8.0:
        weight *= 0.05
    elif start == 1 and early > 2.0:
        weight *= 2.2
    elif start == -1 and early < -2.0:
        weight *= 2.2
    elif start == 0 and abs(early) > 18.0:
        weight *= 0.35
    bend = _sign(observation.get("observed_curve"))
    if bend == 1 and curve < -6.0:
        weight *= 0.08
    elif bend == -1 and curve > 6.0:
        weight *= 0.08
    elif bend == 1 and curve > 2.0:
        weight *= 2.0
    elif bend == -1 and curve < -2.0:
        weight *= 2.0
    carry_min = observation.get("carry_min_yd")
    carry_max = observation.get("carry_max_yd")
    carry_yd = float(sample.get("carry_m") or 0.0) / 0.9144
    if carry_min is not None and carry_yd < float(carry_min) - 8.0:
        weight *= 0.15
    if carry_max is not None and carry_yd > float(carry_max) + 8.0:
        weight *= 0.15
    strike = observation.get("strike")
    if strike == "mishit" and not sample.get("mishit"):
        weight *= 0.45
    if strike == "good" and sample.get("mishit"):
        weight *= 0.3
    confidence = observation.get("confidence") or "medium"
    if confidence == "low":
        weight = 1.0 + 0.35 * (weight - 1.0)
    elif confidence == "high":
        weight = weight**1.15
    if observation.get("observed_start") is None and observation.get("observed_curve") is None and carry_min is None:
        weight = max(weight, 0.85)
    return max(weight, 1e-4)


def _normalize(weights: np.ndarray) -> np.ndarray:
    total = float(np.sum(weights))
    if total <= 0:
        return np.full(weights.shape, 1.0 / max(weights.size, 1))
    return weights / total


def condition_cloud(cloud: dict[str, Any], observation: dict[str, Any], aim_azimuth_deg: float) -> dict[str, Any]:
    rows = cloud["rows"]
    if not rows:
        payload = dispersion_payload(cloud, aim_azimuth_deg)
        payload["weights"] = []
        payload["uncertainty"] = "No completed trajectories. The search area is not useful yet."
        return payload
    raw = np.array([sample_weight(row, observation) for row in rows], dtype=np.float64)
    weights = _normalize(raw)
    # Resample so the existing percentile helper reflects the weighted distribution.
    rng = np.random.default_rng(int(observation.get("seed") or cloud.get("seed") or 0))
    draw = max(len(rows), 80)
    indexes = rng.choice(len(rows), size=draw, replace=True, p=weights)
    chosen = [rows[int(index)] for index in indexes]
    weighted_cloud = {**cloud, "rows": chosen, "trajectory_count_completed": len(chosen)}
    payload = dispersion_payload(weighted_cloud, aim_azimuth_deg)
    payload["weights"] = [round(float(value), 6) for value in weights]
    payload["weight_entropy"] = round(float(-np.sum(weights * np.log(weights + 1e-12))), 4)
    payload["observation"] = {key: observation.get(key) for key in ("observed_start", "observed_curve", "carry_min_yd", "carry_max_yd", "strike", "confidence")}
    missing = [name for name in ("observed_start", "observed_curve", "strike") if not observation.get(name)]
    if len(missing) >= 2 and observation.get("carry_min_yd") is None:
        payload["uncertainty"] = "Several observations are missing, so the search area stays broad and may be no sharper than your own estimate."
    else:
        payload["uncertainty"] = "This is a model-weighted search region, not a guaranteed ball location."
    rest_x = np.array([row["rest_x"] for row in chosen], dtype=np.float64)
    rest_z = np.array([row["rest_z"] for row in chosen], dtype=np.float64)
    launch_x = float(cloud.get("launch_x_m") or 0.0)
    launch_z = float(cloud.get("launch_z_m") or 0.0)
    payload["regions"] = {
        "landing": percentile_regions(
            np.array([row["landing_x"] for row in chosen]),
            np.array([row["landing_z"] for row in chosen]),
            aim_azimuth_deg,
            launch_x=launch_x,
            launch_z=launch_z,
        ),
        "rest": percentile_regions(
            rest_x,
            rest_z,
            aim_azimuth_deg,
            launch_x=launch_x,
            launch_z=launch_z,
            surfaces=[str(row.get("surface") or "unknown") for row in chosen],
        ),
    }
    if rest_x.size:
        payload["search_center_local"] = {"x": round(float(np.mean(rest_x)), 3), "z": round(float(np.mean(rest_z)), 3)}
    surfaces: dict[str, int] = {}
    for row in chosen:
        surfaces[row["surface"]] = surfaces.get(row["surface"], 0) + 1
    payload["most_likely_surface"] = max(surfaces, key=surfaces.get) if surfaces else None
    return payload


def finds_path(root: Path) -> Path:
    return root / "data" / "local" / "finds.json"


def confirm_find(root: Path, record: dict[str, Any]) -> dict[str, Any]:
    """Append a confirmed resting point. Does not edit course geometry."""
    path = finds_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    existing: list[Any] = []
    if path.is_file():
        existing = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(existing, list):
            existing = []
    stored = {
        "verified": False,
        "course_id": record.get("course_id"),
        "hole": record.get("hole"),
        "club_id": record.get("club_id"),
        "easting": record.get("easting"),
        "northing": record.get("northing"),
        "surface": record.get("surface"),
        "observation": record.get("observation"),
        "model": record.get("model") or "ballistic-1",
        "note": "Confirmed by the golfer. GPS accuracy was not surveyed.",
    }
    existing.append(stored)
    path.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    return {"saved": True, "count": len(existing), "path": str(path), "verified": False}
