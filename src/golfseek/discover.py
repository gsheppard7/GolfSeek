"""Dry-run discovery of elevation products and local files.

Prints what the National Map API returns and what is already on disk.
It does not download and it does not invent products when a query is empty
or fails.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import rasterio

from golfseek.config import ConfigError, find_root, load_course, search_aoi
from golfseek.crsutil import aoi_bounds, bounds_to_crs, to_pyproj

TNM_PRODUCTS = "https://tnmaccess.nationalmap.gov/api/v1/products"
# The dataset *titles* endpoint lists "1-meter DEM". The products query that
# actually returns 3DEP tiles, confirmed against this AOI, is the longer name.
# The short title is tried second so a rename is visible instead of silent.
DATASET_CANDIDATES = (
    "Digital Elevation Model (DEM) 1 meter",
    "1-meter DEM",
)
RASTER_SUFFIXES = {".tif", ".tiff"}


def http_get(url: str, timeout: int = 60) -> tuple[int, bytes, str]:
    """GET a URL via curl.

    The body is written to a file so a binary GeoTIFF is not split on a
    newline the way a mixed stdout status code would split it.
    """
    with tempfile.NamedTemporaryFile(delete=False) as handle:
        dest = Path(handle.name)
    try:
        proc = subprocess.run(
            ["curl", "-fS", "--max-time", str(timeout), "-o", str(dest), "-w", "%{http_code}", url],
            check=False,
            capture_output=True,
        )
        code_text = proc.stdout.decode("ascii", "replace").strip()
        status = int(code_text) if code_text.isdigit() else 0
        data = dest.read_bytes() if dest.exists() else b""
        err = proc.stderr.decode("utf-8", "replace")[-800:]
        if proc.returncode != 0 and not data:
            return 0, b"", err or f"curl exit {proc.returncode}"
        return status, data, err
    finally:
        dest.unlink(missing_ok=True)


def query_tnm(bounds: tuple[float, float, float, float], crs: str) -> dict[str, Any]:
    west, south, east, north = bounds_to_crs(bounds, crs, "EPSG:4326")
    bbox = f"{west:.6f},{south:.6f},{east:.6f},{north:.6f}"
    attempts = []
    chosen = None
    for dataset in DATASET_CANDIDATES:
        from urllib.parse import urlencode

        url = TNM_PRODUCTS + "?" + urlencode(
            {
                "datasets": dataset,
                "bbox": bbox,
                "max": "20",
                "outputFormat": "JSON",
            }
        )
        status, body, err = http_get(url, timeout=45)
        attempt: dict[str, Any] = {"dataset": dataset, "url": url, "http_status": status}
        if status == 0 or not body:
            attempt["error"] = err or "request failed"
            attempts.append(attempt)
            continue
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            attempt["error"] = "response was not JSON"
            attempt["body_prefix"] = body[:200].decode("utf-8", "replace")
            attempts.append(attempt)
            continue
        items = []
        for item in payload.get("items") or []:
            items.append(
                {
                    "title": item.get("title"),
                    "format": item.get("format"),
                    "publication_date": item.get("publicationDate"),
                    "size_bytes": item.get("sizeInBytes"),
                    "bounding_box_wgs84": item.get("boundingBox"),
                    "download_url": item.get("downloadURL"),
                    "extent": item.get("extent"),
                    "more_info": (item.get("moreInfo") or "")[:500],
                }
            )
        attempt["total"] = payload.get("total")
        attempt["messages"] = payload.get("messages")
        attempt["errors"] = payload.get("errors")
        attempt["items"] = items
        attempts.append(attempt)
        if items and chosen is None:
            chosen = attempt
            break
    return {
        "bbox_wgs84": {"west": west, "south": south, "east": east, "north": north},
        "attempts": attempts,
        "products": (chosen or {}).get("items", []),
        "dataset_used": (chosen or {}).get("dataset"),
        "api_ok": chosen is not None or any("total" in a for a in attempts),
    }


def describe_raster(path: Path) -> dict[str, Any]:
    with rasterio.open(path) as src:
        bounds = src.bounds
        return {
            "path": str(path),
            "name": path.name,
            "width": src.width,
            "height": src.height,
            "crs": src.crs.to_string() if src.crs else None,
            "transform": [src.transform.a, src.transform.b, src.transform.c, src.transform.d, src.transform.e, src.transform.f],
            "bounds": {"left": bounds.left, "bottom": bounds.bottom, "right": bounds.right, "top": bounds.top},
            "resolution": [src.res[0], src.res[1]],
            "nodata": src.nodata,
            "dtype": src.dtypes[0],
            "count": src.count,
                "units_xy": to_pyproj(src.crs).axis_info[0].unit_name if src.crs else None,
        }


def inventory(directory: Path) -> list[dict[str, Any]]:
    if not directory.is_dir():
        return []
    found = []
    for path in sorted(directory.iterdir()):
        if path.suffix.lower() not in RASTER_SUFFIXES or path.name.startswith("."):
            continue
        try:
            found.append(describe_raster(path))
        except Exception as exc:  # noqa: BLE001 — report the file instead of hiding it
            found.append({"path": str(path), "name": path.name, "error": str(exc)})
    return found


def discover(root: Path, course_id: str) -> dict[str, Any]:
    config = load_course(root, course_id)
    aoi = search_aoi(config)
    crs, bounds = aoi_bounds(aoi)
    report: dict[str, Any] = {
        "course_id": course_id,
        "verified": bool(config["verified"]),
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "search_aoi": {"crs": crs, "west": bounds[0], "south": bounds[1], "east": bounds[2], "north": bounds[3]},
        "working_aoi": config["aoi"],
        "tnm": None,
        "local_dem": [],
        "local_imagery": [],
        "reference": [],
        "notes": [],
    }
    try:
        report["tnm"] = query_tnm(bounds, crs)
    except Exception as exc:  # noqa: BLE001
        report["tnm"] = {"api_ok": False, "error": str(exc), "products": []}
        report["notes"].append("TNM API query failed. Use a manual GeoTIFF download; discovery did not invent products.")
    if report["tnm"] and not report["tnm"].get("products"):
        report["notes"].append("TNM returned no 1-meter DEM products for this query. See tnm.attempts for the raw responses.")
    inputs = config["inputs"]
    report["local_dem"] = inventory(root / inputs["dem"])
    report["local_imagery"] = inventory(root / inputs["imagery"])
    for rel in inputs.get("reference") or []:
        report["reference"].append({"directory": rel, "rasters": inventory(root / rel)})
    out_dir = root / "data" / "processed" / course_id
    out_dir.mkdir(parents=True, exist_ok=True)
    dest = out_dir / "discovery.json"
    dest.write_text(json.dumps(report, indent=2))
    report["wrote"] = str(dest)
    return report


def format_report(report: dict[str, Any]) -> str:
    lines = [
        f"Course: {report['course_id']}  verified={report['verified']}",
        f"Search AOI: {report['search_aoi']}",
    ]
    tnm = report.get("tnm") or {}
    if tnm.get("error"):
        lines.append(f"TNM API failed: {tnm['error']}")
    else:
        lines.append(f"TNM dataset used: {tnm.get('dataset_used') or '(none matched)'}")
        products = tnm.get("products") or []
        lines.append(f"Matching 1-meter DEM products: {len(products)}")
        for item in products:
            lines.append(f"  - {item.get('title')}")
            lines.append(f"    date {item.get('publication_date')}  format {item.get('format')}  bytes {item.get('size_bytes')}")
            lines.append(f"    bbox {item.get('bounding_box_wgs84')}")
            lines.append(f"    url  {item.get('download_url')}")
        if not products:
            for attempt in tnm.get("attempts") or []:
                lines.append(
                    f"  query {attempt.get('dataset')!r}: total={attempt.get('total')} "
                    f"error={attempt.get('error') or attempt.get('messages')}"
                )
    lines.append(f"Local DEMs: {len(report['local_dem'])}")
    for item in report["local_dem"]:
        lines.append(f"  - {item.get('name')} crs={item.get('crs')} bounds={item.get('bounds')} res={item.get('resolution')} nodata={item.get('nodata')}")
    lines.append(f"Local imagery: {len(report['local_imagery'])}")
    for item in report["local_imagery"]:
        lines.append(f"  - {item.get('name')} crs={item.get('crs')} size={item.get('width')}x{item.get('height')} bounds={item.get('bounds')}")
    for ref in report["reference"]:
        lines.append(f"Reference {ref['directory']}: {len(ref['rasters'])} raster(s), not used as the analysis DEM")
        for item in ref["rasters"]:
            lines.append(f"  - {item.get('name')} crs={item.get('crs')} bounds={item.get('bounds')}")
    for note in report["notes"]:
        lines.append(f"Note: {note}")
    lines.append(f"Wrote {report.get('wrote')}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Discover DEM products and local rasters. Does not download.")
    parser.add_argument("--course", required=True)
    args = parser.parse_args(argv)
    try:
        report = discover(find_root(), args.course)
    except (ConfigError, ValueError) as exc:
        print(exc, file=sys.stderr)
        return 1
    print(format_report(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
