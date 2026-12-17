"""Player profiles and the speeds that reproduce stated club distances.

Speeds are solved on a calm, flat fairway so a normal shot is not pinned to the
maximum. They are derived from the distances in the profile, not from a launch
monitor. The default driver is a 280-yard carry with a 300-yard maximum.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np

from golfseek.ballistics import YARD_M, simulate_ballistic_shot
from golfseek.config import find_root
from golfseek.grid import grid_from_edges

REFERENCE_NOTE = (
    "Ball speed is solved so a calm, flat shot matches the provisional carry, "
    "then clamped so that same reference stays inside the stated maximums. "
    "It is not a measured ball speed."
)


def player_path(root: Path | None = None, player_id: str = "default") -> Path:
    return (root or find_root()) / "players" / f"{player_id}.json"


def load_player(path: Path | None = None, player_id: str = "default") -> dict[str, Any]:
    file_path = path or player_path(player_id=player_id)
    payload = json.loads(file_path.read_text(encoding="utf-8"))
    if payload.get("id") != player_id and path is None:
        raise ValueError(f"{file_path} id is {payload.get('id')!r}")
    return payload


def club_by_id(player: dict[str, Any], club_id: str | None) -> dict[str, Any] | None:
    if not club_id:
        return None
    for club in player.get("clubs") or []:
        if club.get("id") == club_id:
            return club
    return None


def _flat_package() -> tuple[Any, np.ndarray, np.ndarray, float]:
    grid = grid_from_edges(crs="EPSG:26917", left=0, bottom=0, right=800, top=40, spacing=2)
    elevation = np.full((grid.height, grid.width), 100.0, dtype=np.float64)
    valid = np.ones_like(elevation, dtype=bool)
    return grid, elevation, valid, 100.0


def _flat_shot(ball_speed_m_s: float, launch_angle_deg: float, spin_rpm: float) -> dict[str, Any]:
    grid, elevation, valid, base = _flat_package()
    return simulate_ballistic_shot(
        ball_speed_m_s=ball_speed_m_s,
        launch_angle_deg=launch_angle_deg,
        aim_azimuth_deg=0.0,
        spin_rpm=spin_rpm,
        elevation=elevation,
        valid=valid,
        grid=grid,
        base_elevation_m=base,
        launch_x_m=20.0,
        launch_z_m=20.0,
        dt_s=0.01,
        record_path=False,
        max_roll_distance_m=None,
        max_time_s=15.0,
    )


@lru_cache(maxsize=512)
def _speed_for_carry(
    target_m: float,
    launch_angle_deg: float,
    spin_rpm: float,
    *,
    floor_m_s: float = 12.0,
) -> float:
    lo, hi = float(floor_m_s), 90.0
    for _ in range(16):
        mid = (lo + hi) / 2.0
        carry = float(_flat_shot(mid, launch_angle_deg, spin_rpm)["carry_m"])
        if carry < target_m:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2.0


def _max_speed(max_carry_m: float, max_total_m: float, launch_angle_deg: float, spin_rpm: float) -> float:
    lo, hi = 12.0, 90.0
    best = lo
    for _ in range(14):
        mid = (lo + hi) / 2.0
        shot = _flat_shot(mid, launch_angle_deg, spin_rpm)
        if float(shot["carry_m"]) <= max_carry_m + 0.4 and float(shot["total_m"]) <= max_total_m + 0.4:
            best = mid
            lo = mid
        else:
            hi = mid
    return best


@lru_cache(maxsize=64)
def _cached_speeds(signature: tuple[Any, ...]) -> tuple[float, float]:
    _club_id, launch, spin, typical_carry_m, max_carry_m, max_total_m = signature
    # A few meters of slack so a finer timestep or a mild slope does not sit on the cap.
    typical = _speed_for_carry(float(typical_carry_m), float(launch), float(spin))
    # Three meters of slack keeps a stored maximum off the cap. Do not use that
    # slack to shorten a stated typical carry that still lands inside the caps.
    headroom = _max_speed(float(max_carry_m) - 3.0, float(max_total_m) - 3.0, float(launch), float(spin))
    fits = _max_speed(float(max_carry_m), float(max_total_m), float(launch), float(spin))
    if typical > fits:
        typical = fits
    maximum = max(headroom, typical)
    return typical, maximum


def reference_speeds(club: dict[str, Any]) -> dict[str, Any] | None:
    """Calm-flat ball speeds for a full-swing club. Putter returns None."""
    if club.get("flight") == "not_modeled":
        return None
    typical_yd = club.get("typical_carry_yd")
    max_carry = club.get("max_carry_yd")
    max_total = club.get("max_total_yd")
    if typical_yd is None or max_carry is None or max_total is None:
        return None
    launch = float(club["launch_angle_deg"])
    spin = float(club["spin_rpm"])
    signature = (club.get("id"), launch, spin, float(typical_yd) * YARD_M, float(max_carry) * YARD_M, float(max_total) * YARD_M)
    typical, maximum = _cached_speeds(signature)
    return {
        "typical_ball_speed_m_s": float(typical),
        "max_ball_speed_m_s": float(maximum),
        "source": "derived_from_provisional_carry",
        "note": REFERENCE_NOTE,
    }


PARTIAL_NOTE = "Partial wedge length is an assumed swing, not a measured gapping."


def partial_swing_speeds(club: dict[str, Any], carry_target_yd: float) -> dict[str, Any] | None:
    """Center a wedge on the yards still to the target. The ceiling is that carry plus the club's spread."""
    speeds = reference_speeds(club)
    if speeds is None:
        return None
    max_carry = float(club["max_carry_yd"])
    target_yd = min(max_carry, max(5.0, float(carry_target_yd)))
    spread_yd = max(1.0, float(club.get("carry_std_yd") or 6.0))
    ceiling_yd = min(max_carry, target_yd + spread_yd)
    launch = float(club["launch_angle_deg"])
    spin = float(club["spin_rpm"])
    intended = _speed_for_carry(target_yd * YARD_M, launch, spin, floor_m_s=4.0)
    ceiling = _speed_for_carry(ceiling_yd * YARD_M, launch, spin, floor_m_s=4.0)
    maximum = min(float(speeds["max_ball_speed_m_s"]), max(ceiling, intended))
    if intended > maximum:
        intended = maximum
    return {
        **speeds,
        "typical_ball_speed_m_s": float(intended),
        "max_ball_speed_m_s": float(maximum),
        "partial_swing": True,
        "carry_target_yd": round(target_yd, 1),
        "note": f"{REFERENCE_NOTE} {PARTIAL_NOTE}",
    }


def apply_distance_tendency(
    club: dict[str, Any],
    speeds: dict[str, Any],
    bias_yd: float,
    intended_yd: float,
    club_max_m_s: float,
) -> dict[str, Any]:
    """Shift the carry center by an entered long/short tendency. Does not exceed the club maximum."""
    bias = float(bias_yd)
    if abs(bias) < 0.05:
        return speeds
    launch = float(club["launch_angle_deg"])
    spin = float(club["spin_rpm"])
    intended = max(5.0, float(intended_yd))
    shifted_yd = max(5.0, intended + bias)
    center = _speed_for_carry(intended * YARD_M, launch, spin, floor_m_s=4.0)
    shifted = _speed_for_carry(shifted_yd * YARD_M, launch, spin, floor_m_s=4.0)
    delta = shifted - center
    typical = max(4.0, float(speeds["typical_ball_speed_m_s"]) + delta)
    maximum = min(float(club_max_m_s), max(typical, float(speeds["max_ball_speed_m_s"]) + delta))
    typical = min(typical, maximum)
    updated = dict(speeds)
    updated["typical_ball_speed_m_s"] = typical
    updated["max_ball_speed_m_s"] = maximum
    return updated


def resolve_ball_speed(
    club: dict[str, Any],
    *,
    mode: str,
    requested_m_s: float | None,
    advanced_launch: bool,
) -> tuple[float | None, list[str]]:
    """Return the speed to integrate and any warnings. None means the club is not a flight club."""
    warnings: list[str] = []
    speeds = reference_speeds(club)
    if speeds is None:
        return None, ["Putter strokes are not modeled as full-swing ball flights."]
    typical = float(speeds["typical_ball_speed_m_s"])
    maximum = float(speeds["max_ball_speed_m_s"])
    if mode == "unrestricted":
        if requested_m_s is not None and requested_m_s > 0:
            warnings.append("Unrestricted physics is on. The player maximum was not applied.")
            return float(requested_m_s), warnings
        return typical, warnings
    speed = typical
    if advanced_launch and requested_m_s is not None and requested_m_s > 0:
        speed = float(requested_m_s)
    if speed > maximum + 1e-6:
        warnings.append("Launch speed was limited to the player's maximum before integration.")
        speed = maximum
    return speed, warnings


def mark_distance_limit(result: dict[str, Any], club: dict[str, Any] | None, mode: str) -> dict[str, Any]:
    """Flag a player-mode shot that still exceeds the stated maximum. Does not edit the path."""
    result = dict(result)
    result.setdefault("warnings", [])
    if mode == "unrestricted" or club is None:
        result["limit_exceeded"] = False
        result["mode"] = mode
        return result
    carry_yd = float(result.get("carry_m") or 0.0) / YARD_M
    total_yd = float(result.get("total_m") or 0.0) / YARD_M
    over = False
    max_carry = club.get("max_carry_yd")
    max_total = club.get("max_total_yd")
    if max_carry is not None and carry_yd > float(max_carry) + 0.25:
        over = True
    if max_total is not None and total_yd > float(max_total) + 0.25:
        over = True
    result["limit_exceeded"] = over
    result["mode"] = "player"
    if over:
        warnings = list(result["warnings"])
        warnings.append(
            "This shot exceeds the player's stated maximum. The path is the full integration, not a cut-off. "
            "Use unrestricted physics to treat that distance as intentional."
        )
        result["warnings"] = warnings
    return result
