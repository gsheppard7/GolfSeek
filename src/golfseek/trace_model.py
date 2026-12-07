"""Fit a surface-color model on manual polygons and draft the rest of a course.

Training polygons come from ``courses/<id>/features-manual.gpkg`` (QGIS). The
draft is written beside that file and is not copied into ``features.geojson``.
Each hole is filled from the tee outward: tee, bunkers, green, fairway, then
rough as the remainder, so the parts share edges and do not overlap. Holes
present in the manual layer use that outline. Other numbered holes use the
playing-surface outline in ``features.geojson``. ``verified`` is not changed.

    python -m golfseek.trace_model --course sand-ridge
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from rasterio.features import rasterize, shapes
from rasterio.transform import Affine
from shapely import from_wkb, segmentize, transform, unary_union
from shapely.geometry import LineString, mapping, shape

from golfseek.config import find_root, load_course
from golfseek.crsutil import transformer
from golfseek.draft_surfaces import _smooth, _to_wgs84

# Placed from the small end of the hole outward. Rough is whatever remains.
BUILD_ORDER = ("tee", "bunker", "green", "fairway")
# Classes cut out of the hole before the remainder is stored as rough.
CUT_ORDER = ("tee", "bunker", "water", "green", "fairway", "deep_rough", "tree_canopy", "cart_path")
PLAYING_CLASSES = frozenset({"tee", "green", "fairway", "rough", "deep_rough", "bunker", "water"})
# Extra rough outside the fairway. Kept off a neighboring hole.
ROUGH_MARGIN_M = 8.0
# Vertices along a boundary. Short spacing follows a curve; long gaps read as straight cuts.
VERTEX_SPACING_M = 2.0

# Last polygon painted wins, so more specific surfaces overwrite rough.
PAINT_ORDER = (
    "rough",
    "deep_rough",
    "tree_canopy",
    "cart_path",
    "fairway",
    "tee",
    "green",
    "water",
    "bunker",
)
MIN_AREA_M2 = {
    "tee": 40.0,
    "green": 50.0,
    "fairway": 80.0,
    "rough": 200.0,
    "deep_rough": 80.0,
    "bunker": 20.0,
    "water": 80.0,
    "tree_canopy": 200.0,
    "cart_path": 30.0,
}
PREVIEW_COLORS = {
    0: (30, 30, 30),
    "tee": (91, 208, 167),
    "green": (60, 203, 111),
    "fairway": (57, 255, 20),
    "rough": (22, 138, 50),
    "deep_rough": (74, 66, 36),
    "bunker": (255, 225, 74),
    "water": (58, 160, 255),
    "tree_canopy": (13, 92, 40),
    "cart_path": (154, 154, 154),
}
FEATURE_NAMES = ("red", "green", "blue", "excess_green", "lightness", "saturation")
_VAR_FLOOR = 9.0


@dataclass(frozen=True)
class TraceModel:
    """Diagonal Gaussian color model. One mean and variance per surface class."""

    classes: tuple[str, ...]
    mean: dict[str, list[float]]
    var: dict[str, list[float]]
    distance_max: float
    trained_holes: tuple[int, ...]
    feature_names: tuple[str, ...] = FEATURE_NAMES

    def to_json(self) -> dict[str, Any]:
        return {
            "classes": list(self.classes),
            "mean": self.mean,
            "var": self.var,
            "distance_max": self.distance_max,
            "trained_holes": list(self.trained_holes),
            "feature_names": list(self.feature_names),
            "model": "diagonal_gaussian_color",
            "note": (
                "Fit on manual trace pixels. A pixel farther than distance_max from every "
                "class is left unlabeled. This is not a survey and does not set hole numbers."
            ),
        }

    @classmethod
    def from_json(cls, payload: dict[str, Any]) -> TraceModel:
        return cls(
            classes=tuple(payload["classes"]),
            mean={key: list(value) for key, value in payload["mean"].items()},
            var={key: list(value) for key, value in payload["var"].items()},
            distance_max=float(payload["distance_max"]),
            trained_holes=tuple(int(hole) for hole in payload.get("trained_holes") or []),
            feature_names=tuple(payload.get("feature_names") or FEATURE_NAMES),
        )


def gpkg_wkb(blob: bytes) -> bytes:
    """Strip a GeoPackage geometry header and return the WKB payload."""
    if len(blob) < 8 or blob[:2] != b"GP":
        return blob
    envelope = (blob[3] >> 1) & 0b111
    envelope_bytes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[envelope]
    return blob[8 + envelope_bytes :]


def color_features(rgb: np.ndarray) -> np.ndarray:
    """rgb is float H,W,3 in 0..255. Returns H,W,6."""
    red = rgb[:, :, 0]
    green = rgb[:, :, 1]
    blue = rgb[:, :, 2]
    light = rgb.mean(axis=2)
    peak = rgb.max(axis=2)
    saturation = np.where(peak > 1.0, (peak - rgb.min(axis=2)) / np.maximum(peak, 1.0), 0.0)
    excess = 2.0 * green - red - blue
    stacked = np.stack([red, green, blue, excess, light, saturation * 100.0], axis=-1)
    return stacked.astype(np.float32)


def _class_code_map(classes: tuple[str, ...]) -> dict[str, int]:
    return {name: index + 1 for index, name in enumerate(classes)}


def fit_diag_gaussian(
    samples: dict[str, np.ndarray],
    *,
    trained_holes: tuple[int, ...] = (),
    distance_percentile: float = 99.0,
) -> TraceModel:
    """Fit one diagonal Gaussian per class. ``samples`` values are (N, F)."""
    classes = tuple(name for name in PAINT_ORDER if name in samples and len(samples[name]) >= 8)
    extras = tuple(sorted(name for name in samples if name not in classes and len(samples[name]) >= 8))
    classes = classes + extras
    if not classes:
        raise ValueError("no surface class has enough traced pixels to fit")
    mean: dict[str, list[float]] = {}
    var: dict[str, list[float]] = {}
    own_distance: list[np.ndarray] = []
    for name in classes:
        values = np.asarray(samples[name], dtype=np.float64)
        class_mean = values.mean(axis=0)
        class_var = np.maximum(values.var(axis=0), _VAR_FLOOR)
        mean[name] = class_mean.tolist()
        var[name] = class_var.tolist()
        own_distance.append(_mahalanobis2(values, class_mean, class_var))
    stacked = np.concatenate(own_distance)
    distance_max = float(np.percentile(stacked, distance_percentile))
    return TraceModel(
        classes=classes,
        mean=mean,
        var=var,
        distance_max=distance_max,
        trained_holes=trained_holes,
    )


def _mahalanobis2(values: np.ndarray, mean: np.ndarray, var: np.ndarray) -> np.ndarray:
    return ((values - mean) ** 2 / var).sum(axis=-1)


def predict_labels(features: np.ndarray, model: TraceModel) -> np.ndarray:
    """Return uint8 labels, 0 where the pixel is farther than every training class."""
    flat = features.reshape(-1, features.shape[-1]).astype(np.float64)
    distances = np.empty((flat.shape[0], len(model.classes)), dtype=np.float64)
    for index, name in enumerate(model.classes):
        distances[:, index] = _mahalanobis2(
            flat, np.asarray(model.mean[name]), np.asarray(model.var[name])
        )
    best = distances.argmin(axis=1)
    best_distance = distances.min(axis=1)
    labels = (best + 1).astype(np.uint8)
    labels[best_distance > model.distance_max] = 0
    return labels.reshape(features.shape[:2])


def load_manual_polygons(path: Path) -> list[dict[str, Any]]:
    """Read class, hole, and polygon geometry from the QGIS GeoPackage."""
    connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        contents = connection.execute(
            "SELECT table_name, srs_id FROM gpkg_contents WHERE data_type = 'features'"
        ).fetchall()
        if not contents:
            raise ValueError(f"{path} has no feature table")
        table, srs_id = contents[0]
        rows = connection.execute(
            f'SELECT class, hole, geometry FROM "{table}" WHERE geometry IS NOT NULL'
        ).fetchall()
    finally:
        connection.close()
    polygons = []
    for class_name, hole, blob in rows:
        if not class_name or blob is None:
            continue
        geom = from_wkb(gpkg_wkb(blob))
        if geom.is_empty:
            continue
        hole_number = int(hole) if hole is not None else None
        polygons.append(
            {
                "class": str(class_name).strip().lower().replace(" ", "_"),
                "hole": hole_number,
                "geometry": geom,
                "crs": f"EPSG:{int(srs_id)}",
            }
        )
    if not polygons:
        raise ValueError(f"{path} has no polygons")
    return polygons


def _project_geometry(geom, src_crs: str, dst_crs: str):
    if src_crs == dst_crs:
        return geom
    convert = transformer(src_crs, dst_crs)

    def apply(coords: np.ndarray) -> np.ndarray:
        x, y = convert.transform(coords[:, 0], coords[:, 1])
        out = np.array(coords, copy=True)
        out[:, 0] = x
        out[:, 1] = y
        return out

    return transform(geom, apply)


def rasterize_polygons(
    polygons: list[dict[str, Any]],
    *,
    transform_affine: Affine,
    width: int,
    height: int,
    dst_crs: str,
    classes: tuple[str, ...] | None = None,
) -> tuple[np.ndarray, tuple[str, ...]]:
    """Paint polygons onto the texture grid. Later, more specific classes overwrite."""
    present = {item["class"] for item in polygons}
    ordered = tuple(name for name in PAINT_ORDER if name in present)
    ordered += tuple(sorted(present - set(ordered)))
    if classes is not None:
        ordered = tuple(name for name in classes if name in present)
    codes = _class_code_map(ordered)
    shapes_to_burn: list[tuple[Any, int]] = []
    for name in ordered:
        for item in polygons:
            if item["class"] != name:
                continue
            projected = _project_geometry(item["geometry"], item["crs"], dst_crs)
            shapes_to_burn.append((projected, codes[name]))
    if not shapes_to_burn:
        return np.zeros((height, width), dtype=np.uint8), ordered
    burned = rasterize(
        shapes_to_burn,
        out_shape=(height, width),
        transform=transform_affine,
        fill=0,
        dtype=np.uint8,
        all_touched=False,
    )
    return burned, ordered


def sample_features(
    features: np.ndarray,
    labels: np.ndarray,
    classes: tuple[str, ...],
    *,
    holes_mask: np.ndarray | None = None,
) -> dict[str, np.ndarray]:
    codes = _class_code_map(classes)
    samples: dict[str, np.ndarray] = {}
    keep = np.ones(labels.shape, dtype=bool) if holes_mask is None else holes_mask
    for name, code in codes.items():
        picked = features[(labels == code) & keep]
        if len(picked):
            samples[name] = picked
    return samples


def pixel_scores(
    truth: np.ndarray,
    predicted: np.ndarray,
    classes: tuple[str, ...],
) -> dict[str, Any]:
    """Accuracy on pixels the manual layer labeled. Predicted 0 counts as wrong."""
    codes = _class_code_map(classes)
    labeled = truth > 0
    total = int(labeled.sum())
    if total == 0:
        return {"pixel_count": 0, "accuracy": None, "recall": {}}
    correct = int(((predicted == truth) & labeled).sum())
    recall = {}
    for name, code in codes.items():
        mask = truth == code
        count = int(mask.sum())
        if count == 0:
            continue
        recall[name] = {
            "pixels": count,
            "recall": float(((predicted == code) & mask).sum() / count),
        }
    return {"pixel_count": total, "accuracy": correct / total, "recall": recall}


def _texture_grid(manifest: dict[str, Any]) -> tuple[Affine, int, int, str]:
    corner = manifest["affine_pixel_corner"]
    affine = Affine(corner[0], corner[1], corner[2], corner[3], corner[4], corner[5])
    return affine, int(manifest["width"]), int(manifest["height"]), manifest["crs_horizontal"]


def _holdout_report(
    features: np.ndarray,
    labels: np.ndarray,
    hole_labels: np.ndarray,
    classes: tuple[str, ...],
) -> dict[str, Any] | None:
    holes = sorted(int(value) for value in np.unique(hole_labels) if int(value) > 0)
    if len(holes) < 2:
        return None
    held = holes[-1]
    train_mask = (hole_labels > 0) & (hole_labels != held)
    test_mask = hole_labels == held
    samples = sample_features(features, labels, classes, holes_mask=train_mask)
    model = fit_diag_gaussian(samples, trained_holes=tuple(hole for hole in holes if hole != held))
    predicted = predict_labels(features, model)
    scores = pixel_scores(np.where(test_mask, labels, 0), predicted, model.classes)
    scores["held_out_hole"] = held
    scores["trained_holes"] = [hole for hole in holes if hole != held]
    return scores


def draft_from_manual(root: Path, course_id: str, step: int = 1) -> Path:
    """Fit on features-manual.gpkg and write one gap-free partition per traced hole."""
    config = load_course(root, course_id)
    course_dir = root / "courses" / course_id
    manual_path = course_dir / "features-manual.gpkg"
    processed = root / "data" / "processed" / course_id
    texture_path = processed / "texture.png"
    if not manual_path.is_file():
        raise FileNotFoundError(f"No manual layer at {manual_path}")
    if not texture_path.is_file():
        raise FileNotFoundError(f"No texture at {texture_path}. Run prepare first.")
    manifest = json.loads((processed / "manifest.json").read_text())
    affine, width, height, crs = _texture_grid(manifest)
    image = np.asarray(Image.open(texture_path))
    if image.shape[0] != height or image.shape[1] != width:
        raise ValueError(
            f"texture.png is {image.shape[1]}x{image.shape[0]} and the manifest grid is {width}x{height}"
        )
    rgb = image[:, :, :3].astype(np.float32)
    features = color_features(rgb)
    polygons = load_manual_polygons(manual_path)
    labels, classes = rasterize_polygons(
        polygons, transform_affine=affine, width=width, height=height, dst_crs=crs
    )
    hole_labels = _rasterize_holes(polygons, affine, width, height, crs)
    holdout = _holdout_report(features, labels, hole_labels, classes)
    samples = sample_features(features, labels, classes)
    trained_holes = tuple(sorted({int(item["hole"]) for item in polygons if item["hole"]}))
    model = fit_diag_gaussian(samples, trained_holes=trained_holes)
    spacing = float(manifest["spacing_m"]["x_east"]) * step
    stepped_affine = Affine(affine.a * step, affine.b, affine.c, affine.d, affine.e * step, affine.f)
    predicted = _smooth(predict_labels(features[::step, ::step], model))
    partitions = _partition_holes(
        polygons,
        course_dir / "features.geojson",
        predicted,
        model.classes,
        stepped_affine,
        (predicted.shape[1], predicted.shape[0]),
        crs,
        spacing,
    )
    geojson_features = [
        _feature_from_part(name, hole, geom, crs, outline) for hole, name, geom, outline in partitions
    ]
    collection = {
        "type": "FeatureCollection",
        "name": f"{course_id}-trace-model-draft",
        "properties": {
            "course_id": course_id,
            "draft": True,
            "verified_extent": False,
            "course_config_verified": bool(config["verified"]),
            "trained_on": f"courses/{course_id}/features-manual.gpkg",
            "trained_holes": list(trained_holes),
            "classes": list(model.classes),
            "holdout": holdout,
            "build_order": list(BUILD_ORDER) + ["rough"],
            "note": (
                "Color model fit on the manual layer. Each hole is built tee, bunker, green, "
                "fairway, then rough. Rough is the outline minus those parts, so edges meet "
                "and do not overlap. Holes 1-3 use the manual outline. Other holes use the "
                "numbered playing surfaces in features.geojson as the outline. Not a survey."
            ),
        },
        "features": geojson_features,
    }
    out = course_dir / "trace-model-draft.geojson"
    out.write_text(json.dumps(collection))
    model_path = course_dir / "trace-model.json"
    payload = model.to_json()
    payload["course_id"] = course_id
    payload["trained_on"] = collection["properties"]["trained_on"]
    payload["holdout"] = holdout
    model_path.write_text(json.dumps(payload, indent=2))
    _write_partition_preview(
        partitions, model.classes, affine, width, height, processed / "trace-model-preview.png"
    )
    counts: dict[str, int] = {}
    for feature in geojson_features:
        name = feature["properties"]["class"]
        counts[name] = counts.get(name, 0) + 1
    print(f"Wrote {out} ({len(geojson_features)} polygons)")
    print("Counts:", ", ".join(f"{name} {count}" for name, count in sorted(counts.items())))
    if holdout and holdout.get("accuracy") is not None:
        print(
            f"Hold out hole {holdout['held_out_hole']}: "
            f"pixel accuracy {holdout['accuracy']:.3f} on {holdout['pixel_count']} traced pixels"
        )
        for name, row in sorted(holdout["recall"].items()):
            print(f"  {name}: recall {row['recall']:.3f} ({row['pixels']} pixels)")
    print(f"Model {model_path}")
    print(f"Preview {processed / 'trace-model-preview.png'}")
    return out


def _rasterize_holes(
    polygons: list[dict[str, Any]],
    affine: Affine,
    width: int,
    height: int,
    dst_crs: str,
) -> np.ndarray:
    shapes_to_burn = []
    for item in polygons:
        if not item["hole"]:
            continue
        projected = _project_geometry(item["geometry"], item["crs"], dst_crs)
        shapes_to_burn.append((projected, int(item["hole"])))
    if not shapes_to_burn:
        return np.zeros((height, width), dtype=np.uint8)
    return rasterize(
        shapes_to_burn,
        out_shape=(height, width),
        transform=affine,
        fill=0,
        dtype=np.uint8,
        all_touched=False,
    )


def _polygonal(geom):
    """Drop non-polygon pieces left behind by a difference."""
    if geom is None or geom.is_empty:
        return None
    if geom.geom_type == "GeometryCollection":
        parts = [part for part in geom.geoms if part.geom_type in ("Polygon", "MultiPolygon")]
        if not parts:
            return None
        geom = unary_union(parts)
    if geom.is_empty:
        return None
    return geom


def _drop_small(geom, minimum: float):
    geom = _polygonal(geom)
    if geom is None:
        return None
    parts = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
    kept = [part for part in parts if part.area >= minimum]
    if not kept:
        return None
    return unary_union(kept)


def cover_hole(footprint, parts: list[tuple[str, Any]], *, min_area: dict[str, float]) -> list[tuple[str, Any]]:
    """Cut ``parts`` out of ``footprint`` in order. Whatever remains is rough.

    The pieces share edges with the hole outline and with each other. Area that
    is not claimed by an earlier class stays in the remainder, so the hole has
    no gaps.
    """
    remaining = _polygonal(footprint.buffer(0))
    if remaining is None:
        return []
    output: list[tuple[str, Any]] = []
    for name, geom in parts:
        if name == "rough" or geom is None or geom.is_empty:
            continue
        piece = _drop_small(geom.intersection(remaining), min_area.get(name, 20.0))
        if piece is None:
            continue
        output.append((name, piece))
        remaining = _polygonal(remaining.difference(piece))
        if remaining is None:
            break
    if remaining is not None:
        # Densify only. An extra buffer here would pull the shared edges apart.
        output.append(("rough", segmentize(remaining.buffer(0), VERTEX_SPACING_M)))
    return output


def _mask_to_polygon(mask: np.ndarray, affine: Affine):
    if not mask.any():
        return None
    parts = []
    for geom, value in shapes(mask.astype(np.uint8), mask=mask, transform=affine):
        if int(value) != 1:
            continue
        polygon = shape(geom)
        if not polygon.is_empty:
            parts.append(polygon)
    if not parts:
        return None
    return unary_union(parts)


def _manual_groups(
    polygons: list[dict[str, Any]], dst_crs: str
) -> tuple[dict[int, Any], dict[int, Any]]:
    """Hole outline, and the manual tee polygon used as the place to start."""
    outlines: dict[int, list[Any]] = {}
    tees: dict[int, list[Any]] = {}
    for item in polygons:
        if not item["hole"]:
            continue
        projected = _project_geometry(item["geometry"], item["crs"], dst_crs)
        outlines.setdefault(int(item["hole"]), []).append(projected)
        if item["class"] == "tee":
            tees.setdefault(int(item["hole"]), []).append(projected)
    footprints = {hole: unary_union(geoms).buffer(0) for hole, geoms in outlines.items()}
    hints = {hole: unary_union(geoms).buffer(0) for hole, geoms in tees.items()}
    return footprints, hints


def load_playing_footprints(path: Path, dst_crs: str) -> dict[int, Any]:
    """Union of numbered tee, green, fairway, rough, bunker, and water polygons."""
    from golfseek.features_holes import parse_hole_number

    if not path.is_file():
        return {}
    doc = json.loads(path.read_text())
    grouped: dict[int, list[Any]] = {}
    for feature in doc.get("features") or []:
        props = feature.get("properties") or {}
        hole = parse_hole_number(props.get("hole"))
        name = str(props.get("class") or "").strip().lower().replace(" ", "_")
        geometry = feature.get("geometry")
        if hole is None or name not in PLAYING_CLASSES or not geometry:
            continue
        grouped.setdefault(hole, []).append(
            _project_geometry(shape(geometry), "EPSG:4326", dst_crs)
        )
    footprints = {}
    for hole, geoms in grouped.items():
        body = _one_hole_body(unary_union(geoms).buffer(0))
        if body is not None:
            footprints[hole] = body
    return footprints


def _partition_holes(
    polygons: list[dict[str, Any]],
    computer_features: Path,
    predicted: np.ndarray,
    classes: tuple[str, ...],
    affine: Affine,
    size: tuple[int, int],
    dst_crs: str,
    spacing: float,
) -> list[tuple[int, str, Any, str]]:
    """Fill every numbered hole from the tee outward. Return hole, class, geom, outline."""
    manual, tee_hints = _manual_groups(polygons, dst_crs)
    footprints = load_playing_footprints(computer_features, dst_crs)
    footprints.update(manual)
    codes = _class_code_map(classes)
    width, height = size
    covered: list[tuple[int, str, Any, str]] = []
    for hole, footprint in sorted(footprints.items()):
        outline = "manual" if hole in manual else "computer"
        mask = rasterize(
            [(footprint, 1)],
            out_shape=(height, width),
            transform=affine,
            fill=0,
            dtype=np.uint8,
        )
        if not mask.any():
            print(f"Hole {hole}: outline missed the texture grid")
            continue
        local = _majority(np.where(mask == 1, predicted, 0), radius=2)
        local[mask == 0] = 0
        crop, crop_affine = _crop_to_mask(local, affine)
        parts = _shapes_outward(crop, crop_affine, codes, footprint, tee_hints.get(hole), spacing)
        others = [footprints[other] for other in footprints if other != hole]
        collar = _rough_collar(footprint, others, ROUGH_MARGIN_M)
        clipped = []
        for name, geom in parts:
            piece = _polygonal(geom.intersection(footprint))
            if piece is not None:
                clipped.append((name, piece))
        hole_parts = list(cover_hole(collar, clipped, min_area=MIN_AREA_M2))
        for name, geom in hole_parts:
            for item_hole, item_name, item_geom in _explode(hole, name, geom):
                covered.append((item_hole, item_name, item_geom, outline))
        footprint_area = float(collar.area)
        covered_area = sum(geom.area for item_hole, _, geom, _ in covered if item_hole == hole)
        names = sorted({name for item_hole, name, _, _ in covered if item_hole == hole})
        ratio = covered_area / footprint_area if footprint_area else 0.0
        print(
            f"Hole {hole} ({outline}): covers {ratio:.3f} of {footprint_area:.0f} m² "
            f"[{', '.join(names)}]"
        )
    return covered


def _one_hole_body(geom):
    """Join nearby computer polygons into one outline and drop distant islands."""
    if geom is None or geom.is_empty:
        return None
    closed = _polygonal(geom.buffer(18).buffer(-14))
    if closed is None:
        return None
    return _largest_part(closed).buffer(0)


def _crop_to_mask(labels: np.ndarray, affine: Affine) -> tuple[np.ndarray, Affine]:
    rows, cols = np.where(labels > 0)
    row0, row1 = int(rows.min()), int(rows.max()) + 1
    col0, col1 = int(cols.min()), int(cols.max()) + 1
    cropped = labels[row0:row1, col0:col1]
    shifted = Affine(
        affine.a,
        affine.b,
        affine.c + col0 * affine.a + row0 * affine.b,
        affine.d,
        affine.e,
        affine.f + col0 * affine.d + row0 * affine.e,
    )
    return cropped, shifted


def _components(mask: np.ndarray, affine: Affine, minimum: float) -> list[Any]:
    geom = _drop_small(_mask_to_polygon(mask, affine), minimum)
    if geom is None:
        return []
    if geom.geom_type == "MultiPolygon":
        return [part for part in geom.geoms if part.area >= minimum]
    return [geom]


def _compactness(geom) -> float:
    length = float(geom.length)
    if length <= 0:
        return 0.0
    return float(4.0 * np.pi * geom.area / (length * length))


def _rough_collar(footprint, others: list[Any], margin: float):
    """Grow the hole outline so rough sits wider than the fairway, without covering a neighbor."""
    grown = footprint.buffer(margin, quad_segs=16)
    if others:
        blockers = unary_union([other.buffer(margin * 0.4) for other in others])
        grown = _polygonal(grown.difference(blockers))
    if grown is None or grown.is_empty:
        return footprint
    if grown.geom_type == "MultiPolygon":
        kept = [part for part in grown.geoms if part.intersects(footprint)]
        grown = unary_union(kept) if kept else _largest_part(grown)
    return grown.buffer(0)


def _clean_corridor(geom):
    """Close gaps, drop spikes, and keep one smoothed fairway."""
    if geom is None or geom.is_empty:
        return None
    closed = _polygonal(geom.buffer(5).buffer(-3.5))
    body = geom if closed is None else _largest_part(closed)
    opened = _open_shape(body, 2.0)
    if opened is not None and opened.area >= body.area * 0.45:
        body = opened
    smoothed = _round_shape(body, 4.0)
    if smoothed is not None:
        body = smoothed
    if body.geom_type == "MultiPolygon":
        body = _largest_part(body)
    return _follow(body)


def _round_bunker(geom):
    """Replace raster stair-steps with a round edge."""
    if geom is None or geom.is_empty:
        return None
    rounded = _polygonal(geom.buffer(3.5, quad_segs=12).buffer(-3.5, quad_segs=12))
    if rounded is None or rounded.area < max(12.0, geom.area * 0.35):
        rounded = _polygonal(geom.buffer(2.0, quad_segs=8).buffer(-2.0, quad_segs=8))
    if rounded is None or rounded.area < 12:
        return None
    if rounded.geom_type == "MultiPolygon":
        rounded = unary_union([part for part in rounded.geoms if part.area >= 12])
    return _follow(rounded)


def _follow(geom, spacing: float = VERTEX_SPACING_M):
    """Store the boundary as a stream of close vertices instead of a few long cuts.

    A small round-join buffer turns raster corners into arcs. ``segmentize`` then
    puts a vertex every ``spacing`` meters along those arcs, which is the same
    idea as a freehand line that records the pointer as it moves.
    """
    if geom is None or geom.is_empty:
        return None
    geom = _polygonal(geom)
    if geom is None:
        return None
    curved = _polygonal(geom.buffer(1.25, quad_segs=16).buffer(-1.25, quad_segs=16))
    if curved is not None and not curved.is_empty:
        geom = curved
    return segmentize(geom, spacing)


def _round_shape(geom, radius: float):
    if geom is None or radius <= 0:
        return geom
    rounded = _polygonal(geom.buffer(radius).buffer(-radius))
    return geom if rounded is None else rounded


def _open_shape(geom, radius: float):
    """Drop thin spikes so a corridor does not slice the rough into slivers."""
    if geom is None or radius <= 0:
        return geom
    opened = _polygonal(geom.buffer(-radius).buffer(radius))
    return geom if opened is None else opened


def _pick_tee(components: list[Any], hint) -> Any | None:
    if hint is not None and not hint.is_empty:
        near = [geom for geom in components if geom.distance(hint) < 25 or geom.intersects(hint)]
        pool = near or components
        return min(pool, key=lambda geom: geom.centroid.distance(hint.centroid))
    compact = [geom for geom in components if 40 <= geom.area <= 1500 and _compactness(geom) >= 0.15]
    pool = compact or components
    if not pool:
        return None
    return max(pool, key=lambda geom: (_compactness(geom), -abs(geom.area - 300)))


def _pick_green(components: list[Any], tee) -> Any | None:
    compact = [
        geom
        for geom in components
        if 50 <= geom.area <= 2500 and (_compactness(geom) >= 0.12 or geom.area <= 900)
    ]
    pool = compact or [geom for geom in components if geom.area <= 2500]
    if not pool:
        return None
    if tee is None:
        return max(pool, key=lambda geom: (_compactness(geom), -geom.area))
    origin = tee.representative_point()
    return max(pool, key=lambda geom: geom.centroid.distance(origin))


def _fairway_between(labels: np.ndarray, affine: Affine, fairway_code: int, tee, green, spacing: float):
    """Grow fairway-colored cells from the tee and from the green, then join them."""
    if fairway_code <= 0:
        return None
    grass = labels == fairway_code
    if tee is None and green is None:
        return _drop_small(_mask_to_polygon(grass, affine), MIN_AREA_M2["fairway"])
    height, width = labels.shape
    tee_mask = np.zeros((height, width), dtype=bool)
    green_mask = np.zeros((height, width), dtype=bool)
    if tee is not None:
        tee_mask = (
            rasterize([(tee, 1)], out_shape=(height, width), transform=affine, fill=0, dtype=np.uint8) == 1
        )
    if green is not None:
        green_mask = (
            rasterize([(green, 1)], out_shape=(height, width), transform=affine, fill=0, dtype=np.uint8)
            == 1
        )
    steps = int(max(height, width) * 1.5) + 1
    from_tee = _grow(grass | tee_mask, tee_mask, steps) if tee_mask.any() else np.zeros_like(grass)
    from_green = _grow(grass | green_mask, green_mask, steps) if green_mask.any() else np.zeros_like(grass)
    reached = (from_tee & from_green & grass).any() or (from_tee & green_mask).any() or (from_green & tee_mask).any()
    corridor = (from_tee | from_green) & grass
    geom = _mask_to_polygon(corridor, affine)
    if not reached and tee is not None and green is not None:
        bridge = LineString([tee.representative_point(), green.representative_point()]).buffer(max(spacing * 6, 12))
        geom = bridge if geom is None else unary_union([geom, bridge])
    return _drop_small(geom, MIN_AREA_M2["fairway"])


def _grow(passable: np.ndarray, seed: np.ndarray, steps: int) -> np.ndarray:
    current = seed.copy()
    for _ in range(steps):
        nxt = _dilate(current) & (passable | seed)
        if np.array_equal(nxt, current):
            break
        current = nxt
    return current


def _dilate(mask: np.ndarray) -> np.ndarray:
    padded = np.pad(mask, 1)
    height, width = mask.shape
    acc = np.zeros((height, width), dtype=bool)
    for row in range(3):
        for col in range(3):
            acc |= padded[row : row + height, col : col + width]
    return acc


def _shapes_outward(labels, affine, codes, footprint, tee_hint, spacing: float) -> list[tuple[str, Any]]:
    """Tee, then bunkers, then the green farthest from the tee, then the fairway between them."""
    tee_code = codes.get("tee", 0)
    bunker_code = codes.get("bunker", 0)
    green_code = codes.get("green", 0)
    fairway_code = codes.get("fairway", 0)
    tee_parts = _components(labels == tee_code, affine, MIN_AREA_M2["tee"]) if tee_code else []
    if not tee_parts and fairway_code:
        tee_parts = [
            geom
            for geom in _components(labels == fairway_code, affine, MIN_AREA_M2["tee"])
            if geom.area <= 800
        ]
    tee = _round_shape(_pick_tee(tee_parts, tee_hint), 3.5)
    bunkers = []
    if bunker_code:
        for geom in _components(labels == bunker_code, affine, MIN_AREA_M2["bunker"]):
            if tee is not None and geom.representative_point().within(tee):
                continue
            rounded = _round_bunker(geom)
            if rounded is not None:
                bunkers.append(rounded)
    green_parts = _components(labels == green_code, affine, MIN_AREA_M2["green"]) if green_code else []
    green = _round_shape(_pick_green(green_parts, tee), 4.0)
    fairway = _clean_corridor(_fairway_between(labels, affine, fairway_code, tee, green, spacing))
    parts: list[tuple[str, Any]] = []
    if tee is not None:
        parts.append(("tee", _follow(tee)))
    for geom in bunkers:
        parts.append(("bunker", geom))
    if green is not None:
        parts.append(("green", _follow(green)))
    if fairway is not None:
        parts.append(("fairway", fairway))
    return parts


def _window_sum(mask: np.ndarray, radius: int) -> np.ndarray:
    values = mask.astype(np.int32)
    integral = np.zeros((values.shape[0] + 1, values.shape[1] + 1), dtype=np.int32)
    integral[1:, 1:] = values
    integral = integral.cumsum(0).cumsum(1)
    height, width = values.shape
    y = np.arange(height)
    x = np.arange(width)
    y0 = np.clip(y - radius, 0, height)[:, None]
    y1 = np.clip(y + radius + 1, 0, height)[:, None]
    x0 = np.clip(x - radius, 0, width)[None, :]
    x1 = np.clip(x + radius + 1, 0, width)[None, :]
    return integral[y1, x1] - integral[y0, x1] - integral[y1, x0] + integral[y0, x0]


def _majority(labels: np.ndarray, radius: int) -> np.ndarray:
    """Replace each pixel with the most common class in a square neighborhood."""
    codes = [int(code) for code in np.unique(labels) if int(code) != 0]
    if not codes:
        return labels
    scores = np.stack([_window_sum(labels == code, radius) for code in codes], axis=0)
    chosen = np.array(codes, dtype=labels.dtype)[scores.argmax(axis=0)]
    chosen[scores.sum(axis=0) == 0] = 0
    return chosen


def _largest_part(geom):
    parts = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
    return max(parts, key=lambda part: part.area)


def _explode(hole: int, name: str, geom) -> list[tuple[int, str, Any]]:
    geom = _polygonal(geom)
    if geom is None:
        return []
    parts = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
    return [(hole, name, part) for part in parts if not part.is_empty]


def _feature_from_part(name: str, hole: int, geom, crs: str, outline: str) -> dict[str, Any]:
    return {
        "type": "Feature",
        "properties": {
            "class": name,
            "hole": hole,
            "outline": outline,
            "source": "trace model fit on features-manual.gpkg",
            "note": (
                "Built outward: tee, bunker, green, fairway, then rough. "
                "Rough includes an extra collar wider than the fairway. "
                "Bunker edges are rounded. Edges meet and do not overlap. Not a survey."
            ),
        },
        "geometry": _to_wgs84(mapping(geom), crs),
    }


def _write_partition_preview(parts, classes, affine, width, height, path: Path) -> None:
    codes = _class_code_map(tuple(dict.fromkeys((*classes, "rough"))))
    ordered = sorted(parts, key=lambda item: 0 if item[1] == "rough" else 1)
    shapes_to_burn = [(geom, codes[name]) for _, name, geom, _outline in ordered if name in codes]
    if not shapes_to_burn:
        labels = np.zeros((height, width), dtype=np.uint8)
    else:
        labels = rasterize(
            shapes_to_burn,
            out_shape=(height, width),
            transform=affine,
            fill=0,
            dtype=np.uint8,
        )
    _write_preview(labels, tuple(codes), path)


def _write_preview(labels: np.ndarray, classes: tuple[str, ...], path: Path) -> None:
    codes = _class_code_map(classes)
    preview = np.zeros((*labels.shape, 3), dtype=np.uint8)
    preview[labels == 0] = PREVIEW_COLORS[0]
    for name, code in codes.items():
        preview[labels == code] = PREVIEW_COLORS.get(name, (180, 180, 180))
    Image.fromarray(preview).save(path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fit a trace color model on features-manual.gpkg.")
    parser.add_argument("--course", required=True)
    parser.add_argument("--step", type=int, default=1, help="pixel stride; 1 follows the 1 m grid")
    args = parser.parse_args(argv)
    draft_from_manual(find_root(), args.course, step=max(1, args.step))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
