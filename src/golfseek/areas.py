"""Empirical search areas in course-local metres. No field calibration."""

from collections import Counter
import math

import numpy as np
from shapely import MultiPoint, Polygon, covers, points


def _groups(offsets, aim):
    """Split clear gaps in range or cross-track position with support on both sides."""
    cross = np.array([-math.sin(aim), math.cos(aim)])
    distance = np.linalg.norm(offsets, axis=1)
    lateral = offsets @ cross
    groups = [np.arange(len(offsets))]
    min_size = max(3, math.ceil(len(offsets) * 0.12))
    for dimension in (distance, lateral):
        parts = []
        for group in groups:
            order = group[np.argsort(dimension[group], kind="stable")]
            if len(order) >= 2 * min_size:
                gaps = np.diff(dimension[order])
                cut = min_size + int(
                    np.argmax(gaps[min_size - 1 : len(order) - min_size])
                )
                if gaps[cut - 1] >= 18.0:
                    parts.extend((order[:cut], order[cut:]))
                    continue
            parts.append(group)
        groups = parts
    return sorted(
        groups,
        key=lambda g: (-len(g), float(distance[g].mean()), float(lateral[g].mean())),
    )


def search_areas(rows, x, z, aim_deg, *, padding_m=0.5):
    if not rows:
        return []
    xy = np.round([(row["rest_x"], row["rest_z"]) for row in rows], 3)
    offsets = np.round(xy - [x, z], 6)
    areas = []
    for group in _groups(offsets, math.radians(aim_deg)):
        # Rank by robust, axis-scaled distance. Include tied boundary points.
        rel = offsets[group]
        deviation = rel - np.median(rel, axis=0)
        scale = np.maximum(1, np.median(np.abs(deviation), axis=0))
        radius = np.round(np.linalg.norm(deviation / scale, axis=1), 8)
        ranked = np.argsort(radius, kind="stable")
        positions = xy[group]
        bands = []
        for fraction in (0.5, 0.9):
            threshold = radius[ranked[math.ceil(len(group) * fraction) - 1]]
            # The small pad makes one-point and collinear groups visible and
            # avoids losing boundary points when serializing to millimetres.
            hull = MultiPoint(positions[radius <= threshold]).convex_hull.buffer(
                padding_m, quad_segs=4
            )
            ring = np.round(hull.exterior.coords, 3)
            inside = int(covers(Polygon(ring), points(positions)).sum())
            bands.append(
                dict(
                    target=fraction,
                    inside=inside,
                    coverage=inside / len(group),
                    points=[dict(x=float(px), z=float(pz)) for px, pz in ring[:-1]],
                )
            )
        distances = np.linalg.norm(rel, axis=1)
        center = positions[ranked[0]]
        areas.append(
            dict(
                count=len(group),
                share=len(group) / len(rows),
                center=dict(x=float(center[0]), z=float(center[1])),
                near_m=float(distances.min()),
                far_m=float(distances.max()),
                surfaces=dict(Counter(rows[i]["surface"] for i in group)),
                bands=bands,
                sparse=len(np.unique(positions, axis=0)) < 12,
            )
        )
    return areas
