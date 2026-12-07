"""Point-in-polygon surface class lookup from course features GeoJSON (Gate D).

This is independent of elevation sampling on the analysis grid.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import json

from shapely import Point
from shapely.geometry.base import BaseGeometry
from shapely.strtree import STRtree

from golfseek.features_holes import _geometry_in_crs
from golfseek.projectile import normalize_surface_class

# When several polygons contain the same point, pick the earlier class in this tuple.
SURFACE_OVERLAP_ORDER: tuple[str, ...] = (
    "bunker",
    "water",
    "green",
    "tee",
    "fairway",
    "deep_rough",
    "rough",
    "tree_canopy",
)

_OVERLAP_RANK: dict[str, int] = {name: rank for rank, name in enumerate(SURFACE_OVERLAP_ORDER)}


def _class_from_properties(props: dict[str, Any]) -> str | None:
    for key in ("class", "surface_class", "surface"):
        value = props.get(key)
        if value is None:
            continue
        text = str(value).strip()
        if text:
            return text
    return None


def _overlap_rank(canonical_class: str) -> int:
    return _OVERLAP_RANK.get(canonical_class, len(SURFACE_OVERLAP_ORDER))


class SurfacePolygonLookup:
    """Index of feature polygons in a horizontal CRS for class lookup."""

    def __init__(
        self,
        geometries: list[BaseGeometry],
        classes: list[str],
    ) -> None:
        if len(geometries) != len(classes):
            raise ValueError("geometries and classes must be the same length")
        self._geometries = geometries
        self._classes = classes
        self._tree = STRtree(geometries) if geometries else None

    @classmethod
    def from_features_doc(
        cls,
        doc: dict[str, Any],
        *,
        horizontal_crs: str = "EPSG:26917",
        geometry_crs: str = "EPSG:4326",
    ) -> SurfacePolygonLookup:
        geometries: list[BaseGeometry] = []
        classes: list[str] = []
        for feature in doc.get("features") or []:
            geometry = feature.get("geometry")
            if not geometry:
                continue
            props = feature.get("properties") or {}
            raw_class = _class_from_properties(props)
            if raw_class is None:
                continue
            canonical = normalize_surface_class(raw_class)
            geom = _geometry_in_crs(geometry, geometry_crs, horizontal_crs)
            if geom.is_empty:
                continue
            geometries.append(geom)
            classes.append(canonical)
        return cls(geometries, classes)

    @classmethod
    def from_geojson_path(
        cls,
        path: Path | str,
        *,
        horizontal_crs: str = "EPSG:26917",
        geometry_crs: str = "EPSG:4326",
    ) -> SurfacePolygonLookup:
        doc = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls.from_features_doc(
            doc,
            horizontal_crs=horizontal_crs,
            geometry_crs=geometry_crs,
        )

    def surface_class_at(self, easting: float, northing: float) -> str:
        """Return the class of the polygon containing the point, or ``unknown``."""
        if not self._geometries or self._tree is None:
            return "unknown"
        point = Point(float(easting), float(northing))
        best_class: str | None = None
        best_rank = len(SURFACE_OVERLAP_ORDER) + 1
        for idx in self._tree.query(point):
            geom = self._geometries[int(idx)]
            if not geom.covers(point):
                continue
            canonical = self._classes[int(idx)]
            rank = _overlap_rank(canonical)
            if rank < best_rank:
                best_rank = rank
                best_class = canonical
        return best_class if best_class is not None else "unknown"


def lookup_surface_class_at(
    doc: dict[str, Any],
    easting: float,
    northing: float,
    *,
    horizontal_crs: str = "EPSG:26917",
    geometry_crs: str = "EPSG:4326",
) -> str:
    """One-shot lookup; builds a polygon index from the feature collection."""
    lookup = SurfacePolygonLookup.from_features_doc(
        doc,
        horizontal_crs=horizontal_crs,
        geometry_crs=geometry_crs,
    )
    return lookup.surface_class_at(easting, northing)