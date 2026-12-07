"""Draft surface polygons from the prepared orthophoto.

This is a color grouping, not a hole map. It writes a separate GeoJSON and
does not number holes or edit features.geojson. Greens and tees are short
grass, so they are labeled fairway here. Sand-colored roads and bare fields
can be included. Inspect the result before trusting any polygon.

    python -m golfseek.draft_surfaces --course sand-ridge
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from rasterio.features import shapes
from rasterio.transform import Affine
from shapely.geometry import mapping, shape

from golfseek.config import find_root, load_course
from golfseek.crsutil import transform_xy

# Codes written into the mask. 0 is ignored.
SAND = 1
WATER = 2
FAIRWAY = 3
ROUGH = 4
CANOPY = 5
NAMES = {SAND: "bunker", WATER: "water", FAIRWAY: "fairway", ROUGH: "rough", CANOPY: "tree_canopy"}
MIN_AREA_M2 = {SAND: 40.0, WATER: 80.0, FAIRWAY: 250.0, ROUGH: 400.0, CANOPY: 600.0}
PREVIEW_COLORS = {
    0: (30, 30, 30),
    SAND: (214, 196, 130),
    WATER: (40, 90, 150),
    FAIRWAY: (96, 176, 72),
    ROUGH: (46, 110, 48),
    CANOPY: (16, 70, 28),
}


def classify(rgb: np.ndarray) -> np.ndarray:
    """Group pixels by color. rgb is float32 H,W,3 in 0..255."""
    red, green, blue = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    light = rgb.mean(axis=2)
    peak = rgb.max(axis=2)
    saturation = np.where(peak > 1, (peak - rgb.min(axis=2)) / np.maximum(peak, 1), 0)
    excess_green = 2 * green - red - blue
    labels = np.zeros(light.shape, dtype=np.uint8)
    canopy = (excess_green > 6) & (light < 85)
    rough = (excess_green > 8) & (light >= 85) & (light < 118) & (saturation > 0.08)
    fairway = (excess_green > 10) & (light >= 112) & (light < 175) & (saturation > 0.1) & (saturation < 0.5)
    sand = (light > 178) & (saturation < 0.22) & (red > 155) & (red + 8 > green) & (green > blue)
    water = (light < 55) & (blue + 6 > red) & (excess_green < 12) & ~sand
    labels[canopy] = CANOPY
    labels[rough] = ROUGH
    labels[fairway] = FAIRWAY
    labels[sand] = SAND
    labels[water] = WATER
    return labels


def _smooth(labels: np.ndarray) -> np.ndarray:
    """Drop isolated pixels by requiring two of the four orthogonal neighbors to match."""
    out = labels.copy()
    same = (
        (labels[1:-1, 1:-1] == labels[:-2, 1:-1]).astype(np.uint8)
        + (labels[1:-1, 1:-1] == labels[2:, 1:-1]).astype(np.uint8)
        + (labels[1:-1, 1:-1] == labels[1:-1, :-2]).astype(np.uint8)
        + (labels[1:-1, 1:-1] == labels[1:-1, 2:]).astype(np.uint8)
    )
    isolated = same < 2
    out[1:-1, 1:-1][isolated] = 0
    return out


def _to_wgs84(geometry: dict, crs: str) -> dict:
    def convert(coords):
        if not coords:
            return coords
        if isinstance(coords[0], (int, float)):
            lon, lat = transform_xy(crs, "EPSG:4326", coords[0], coords[1])
            return [lon, lat]
        return [convert(part) for part in coords]

    return {"type": geometry["type"], "coordinates": convert(geometry["coordinates"])}


def draft(root: Path, course_id: str, step: int = 2) -> Path:
    config = load_course(root, course_id)
    processed = root / "data" / "processed" / course_id
    texture_path = processed / "texture.png"
    manifest = json.loads((processed / "manifest.json").read_text())
    if not texture_path.is_file():
        raise FileNotFoundError(f"No texture at {texture_path}. Run prepare first.")
    image = np.asarray(Image.open(texture_path))
    rgb = image[::step, ::step, :3].astype(np.float32)
    labels = _smooth(classify(rgb))
    corner = manifest["affine_pixel_corner"]
    spacing = float(manifest["spacing_m"]["x_east"]) * step
    transform = Affine(spacing, 0.0, corner[2], 0.0, -spacing, corner[5])
    crs = manifest["crs_horizontal"]
    features = []
    for code, name in NAMES.items():
        mask = (labels == code).astype(np.uint8)
        if not mask.any():
            continue
        for geom, value in shapes(mask, mask=mask.astype(bool), transform=transform):
            if int(value) != 1:
                continue
            polygon = shape(geom)
            if polygon.area < MIN_AREA_M2[code]:
                continue
            polygon = polygon.simplify(spacing * 1.5, preserve_topology=True)
            if polygon.is_empty or polygon.area < MIN_AREA_M2[code]:
                continue
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "class": name,
                        "hole": None,
                        "source": "color draft from texture.png",
                        "note": (
                            "Computer-grouped color region. Not a hole number and not a survey. "
                            "Fairway includes short grass that may be a tee or green. "
                            "Sand-colored pavement and bare ground may be labeled bunker."
                        ),
                    },
                    "geometry": _to_wgs84(mapping(polygon), crs),
                }
            )
    collection = {
        "type": "FeatureCollection",
        "name": f"{course_id}-surface-draft",
        "properties": {
            "course_id": course_id,
            "draft": True,
            "verified_extent": False,
            "course_config_verified": bool(config["verified"]),
            "note": "Separate from features.geojson. Hole numbers are intentionally empty.",
        },
        "features": features,
    }
    out = root / "courses" / course_id / "surface-draft.geojson"
    out.write_text(json.dumps(collection))
    preview = np.zeros((*labels.shape, 3), dtype=np.uint8)
    for code, color in PREVIEW_COLORS.items():
        preview[labels == code] = color
    Image.fromarray(preview).save(processed / "surface-draft-preview.png")
    counts: dict[str, int] = {}
    for feature in features:
        counts[feature["properties"]["class"]] = counts.get(feature["properties"]["class"], 0) + 1
    print(f"Wrote {out} ({len(features)} polygons)")
    print("Counts:", ", ".join(f"{name} {count}" for name, count in sorted(counts.items())))
    print(f"Preview {processed / 'surface-draft-preview.png'}")
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Draft surface polygons from a prepared course texture.")
    parser.add_argument("--course", required=True)
    parser.add_argument("--step", type=int, default=2, help="pixel stride; 2 means about 2 m cells")
    args = parser.parse_args(argv)
    draft(find_root(), args.course, step=max(1, args.step))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
