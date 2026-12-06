"""Download a course-sized OSIP orthophoto export.

Ohio's open-data policy states that public download datasets have no use
restrictions, and OSIP orthophoto metadata calls the imagery public domain.
This requests one export of the working AOI. It does not download a county.

The ImageServer caps an export around 4100 pixels on a side, so the file is
coarser than the native 0.5 ft frame. The sidecar records the requested pixel
size, the service, and the footprint names returned at the AOI center.
Vintage is whatever the service says. Do not treat the filename as a year
until the footprint query says so.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode

import rasterio
from rasterio.transform import from_bounds

from golfseek.config import ConfigError, find_root, load_course
from golfseek.crsutil import aoi_bounds, bounds_to_crs
from golfseek.discover import http_get

OSIP_EXPORT = "https://maps.ohio.gov/image/rest/services/osip_most_current/ImageServer/exportImage"
OSIP_QUERY = "https://maps.ohio.gov/image/rest/services/osip_most_current/ImageServer/query"
TARGET_FOR_EXPORT = "EPSG:3753"
MAX_EDGE = 4000


def footprints_at(lon: float, lat: float) -> list[dict]:
    geometry = json.dumps({"x": lon, "y": lat, "spatialReference": {"wkid": 4326}})
    url = OSIP_QUERY + "?" + urlencode(
        {
            "geometry": geometry,
            "geometryType": "esriGeometryPoint",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "Name,Category,LowPS,HighPS,ZOrder,Tag",
            "returnGeometry": "false",
            "f": "pjson",
        }
    )
    status, body, err = http_get(url, timeout=45)
    if status == 0 or not body:
        return [{"error": err or "footprint query failed"}]
    payload = json.loads(body)
    if payload.get("error"):
        return [{"error": payload["error"]}]
    return [feature.get("attributes") or {} for feature in payload.get("features") or []]


def fetch_imagery(root: Path, course_id: str) -> Path:
    config = load_course(root, course_id)
    crs, bounds = aoi_bounds(config["aoi"])
    west, south, east, north = bounds_to_crs(bounds, crs, TARGET_FOR_EXPORT)
    width_ft = east - west
    height_ft = north - south
    if width_ft <= 0 or height_ft <= 0:
        raise ConfigError("AOI has no area in EPSG:3753")
    if width_ft >= height_ft:
        pixels_x = MAX_EDGE
        pixels_y = max(2, int(round(MAX_EDGE * height_ft / width_ft)))
    else:
        pixels_y = MAX_EDGE
        pixels_x = max(2, int(round(MAX_EDGE * width_ft / height_ft)))
    if pixels_x > 4100 or pixels_y > 4100:
        raise ConfigError("Export would exceed the image service edge limit. Shrink the AOI.")
    params = {
        "bbox": f"{west},{south},{east},{north}",
        "bboxSR": "3753",
        "imageSR": "3753",
        "size": f"{pixels_x},{pixels_y}",
        "format": "tiff",
        "pixelType": "U8",
        "interpolation": "RSP_BilinearInterpolation",
        "f": "json",
    }
    url = OSIP_EXPORT + "?" + urlencode(params)
    status, body, err = http_get(url, timeout=180)
    if status == 0 or not body:
        raise RuntimeError(f"OSIP export failed: {err or 'empty response'}")
    payload = json.loads(body)
    if payload.get("error"):
        raise RuntimeError(f"OSIP export error: {payload['error']}")
    href = payload.get("href")
    extent = payload.get("extent") or {}
    if not href or "xmin" not in extent:
        raise RuntimeError(f"OSIP export did not return a georeferenced image: {payload}")
    status, tiff_bytes, err = http_get(href, timeout=180)
    if status == 0 or not tiff_bytes:
        raise RuntimeError(f"OSIP image download failed: {err or 'empty image'}")
    imagery_dir = root / config["inputs"]["imagery"]
    imagery_dir.mkdir(parents=True, exist_ok=True)
    raw_path = imagery_dir / "osip-export-raw.tif"
    raw_path.write_bytes(tiff_bytes)
    out_path = imagery_dir / "osip-export.tif"
    with rasterio.open(raw_path) as src:
        image = src.read()
        embedded = src.crs.to_string() if src.crs else None
    if image.shape[0] >= 4:
        image = image[:3]
    if embedded == TARGET_FOR_EXPORT:
        raw_path.replace(out_path)
    else:
        height, width = image.shape[1], image.shape[2]
        transform = from_bounds(extent["xmin"], extent["ymin"], extent["xmax"], extent["ymax"], width, height)
        profile = {
            "driver": "GTiff",
            "height": height,
            "width": width,
            "count": image.shape[0],
            "dtype": image.dtype,
            "crs": TARGET_FOR_EXPORT,
            "transform": transform,
            "compress": "deflate",
            "photometric": "RGB" if image.shape[0] == 3 else "MINISBLACK",
            "tiled": True,
        }
        with rasterio.open(out_path, "w", **profile) as dst:
            dst.write(image)
        raw_path.unlink(missing_ok=True)
    wgs = bounds_to_crs(bounds, crs, "EPSG:4326")
    center_lon = (wgs[0] + wgs[2]) / 2
    center_lat = (wgs[1] + wgs[3]) / 2
    sidecar = {
        "retrieved_utc": datetime.now(timezone.utc).isoformat(),
        "service": OSIP_EXPORT,
        "request_url": url,
        "href": href,
        "crs": TARGET_FOR_EXPORT,
        "crs_note": "NAD83(HARN) / Ohio North (ftUS). Export extent as returned by the service.",
        "extent": extent,
        "width": int(payload.get("width") or image.shape[2]),
        "height": int(payload.get("height") or image.shape[1]),
        "pixel_size_ft": [
            (extent["xmax"] - extent["xmin"]) / float(payload.get("width") or image.shape[2]),
            (extent["ymax"] - extent["ymin"]) / float(payload.get("height") or image.shape[1]),
        ],
        "footprints_at_aoi_center": footprints_at(center_lon, center_lat),
        "license_note": (
            "Ohio Geospatial Open Data: public download datasets have no use restrictions. "
            "OSIP orthophoto product metadata describes the imagery as public domain. "
            "The image service copyrightText field was empty when this pipeline was written. "
            "Attribute Ohio Statewide Imagery Program."
        ),
        "resolution_note": (
            "The service limit is about 4100 pixels on the long edge, so this export is "
            "coarser than the native frame named by the footprint. It is a display texture, "
            "not a 0.5-foot measurement grid."
        ),
    }
    (imagery_dir / "osip-export.json").write_text(json.dumps(sidecar, indent=2))
    return out_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export one OSIP orthophoto for a course AOI.")
    parser.add_argument("--course", required=True)
    args = parser.parse_args(argv)
    try:
        path = fetch_imagery(find_root(), args.course)
    except (ConfigError, RuntimeError, json.JSONDecodeError) as exc:
        print(exc, file=sys.stderr)
        return 1
    print(f"Wrote {path}")
    print(f"Sidecar {path.with_suffix('.json')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
