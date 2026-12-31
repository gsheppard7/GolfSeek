"""Run with PYTHONPATH=src python scripts/green_coverage.py from checkout."""

import json
from pathlib import Path
from types import SimpleNamespace

from golfseek.assumed_shot import load_prepared_package
from golfseek.features_holes import numbered_green_union
from golfseek.green_analysis import Green


def audit(root, course):
    config = json.loads((course / "config.json").read_text())
    path = course / (config.get("playing_features") or "features.geojson")
    features = json.loads(path.read_text()) if path.is_file() else None
    rt = SimpleNamespace(course_id=course.name, greens={})
    crs = config["horizontal_crs"]
    print(f"\n## {course.name}\n")
    print(
        f"Playing polygons from {path.name}."
        if features
        else "Playing polygons unavailable."
    )
    try:
        rt.grid, rt.elevation, rt.valid, _, _ = load_prepared_package(
            root / "data" / "processed" / course.name
        )
        crs = rt.grid.crs
        print(f"Analysis spacing {rt.grid.spacing_x:g} × {-rt.grid.spacing_y:g} m.")
    except FileNotFoundError:
        print("Prepared analysis package unavailable. Elevation validity unknown.")
    print(
        "\nHole | Polygon m² | Valid / inside nodes | Supported m² | Status\n---|---:|---:|---:|---"
    )
    for hole in range(1, 19):
        poly = (
            numbered_green_union(features, hole, horizontal_crs=crs)
            if features
            else None
        )
        rt.greens[hole] = poly
        area = "—" if poly is None else f"{poly.area:.1f}"
        counts = supported = "—"
        status = "missing_polygon" if poly is None else "missing_package"
        if hasattr(rt, "grid") and poly is not None:
            model = Green(rt, hole)
            info = model.info
            status = model.reason or "practice_estimate"
            if "valid_samples" in info:
                counts = f"{info['valid_samples']} / {info['inside_samples']}"
                supported = f"{info['valid_area_m2']:.1f}"
        print(f"{hole} | {area} | {counts} | {supported} | {status}")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    print(
        """# Green coverage

Regenerate with `PYTHONPATH=src python scripts/green_coverage.py > docs/GREEN_COVERAGE.md`.
A dash means unavailable. Areas use projected metres. Valid nodes are finite, mask-valid
sample centres in the numbered polygon. Supported area counts complete interpolation
cells after edge, gap and noise exclusions. Neither counts nor grid spacing establish
survey accuracy. Credible reads need current surveyed green boundaries and dense
bare putting-surface heights with independent vertical checks, measured green speeds,
cup locations and held-out roll observations. See GREEN_READER_API.md."""
    )
    for config in sorted((root / "courses").glob("*/config.json")):
        audit(root, config.parent)
