# Progress

Updated 2026-12-06 while adding the overnight workflow. No application source was rewritten in that session.

## Current milestone

Gate B (terrain MVP) is running on Sand Ridge and is not finished. The course extent is not verified. Mayfield has a config and no rasters. Gates D–H are specified and not started.

## Verified this session

- Read `GolfSeek_Project_Blueprint.pdf` (8 pages) and `GolfSeek_Cursor_Starter.md`.
- Read the Python package, both course configs, the viewer sources, Vite config, tests, Sand Ridge `qa.json`, and `discovery.json`.
- `pytest` from the repo root: 13 passed.
- `cd viewer && npm run build`: TypeScript check and Vite build succeeded. The bundle is about 1.1 MB minified. That is a size warning, not a failed build.
- A browser click-through was not repeated. The README checklist is the previous manual record.
- `cursor-agent` on PATH is the Cursor Agent CLI (version `2026.12.04-3564be9`) and its help text includes `--print`, `--force`, `--trust`, `--workspace`, and `--output-format`.

## What already works

- Discover, OSIP export, and prepare for a course id.
- Sand Ridge package: 3100×2838 at 1 m, every cell valid, elevation 346.43–393.62 m, texture coverage 1, DEM copied by a direct window (source tiepoint within 0.049 mm). Prepare time on this Mac was 8.36 s (Apple M4 Pro, 24 GB, Python 3.12.0).
- Working AOI in EPSG:26917, pixel edges west 480433, south 4597148, east 483533, north 4599986. `verified` is false.
- Viewer source implements orbit/pan/zoom, top-down, hillshade toggle, north indicator, analysis-grid inspect, profile, and a missing-manifest error.
- Those viewer files exist as a hand copy in `viewer/public/courses/sand-ridge/`. Prepare itself only writes `data/processed/sand-ridge/`.

## What is partial

- Extent confirmation: the DEM covers the search window and the working rectangle is full of valid elevations. Holes were not traced. `verified_extent` in the manifest is false.
- Imagery is an OSIP export capped near 4000 pixels (about 2.58 US survey feet per pixel), bilinearly draped onto the 1 m grid. Footprints at the AOI center include `gea_2025` (LowPS 0.5) and an inactive `gea_2017_6in`. Do not call the texture a 6-inch 2025 survey.
- Vertical datum is NAVD88 because that is the 3DEP 1 m product definition. The GeoTIFF has no vertical CRS key.
- EPSG:26917 to EPSG:4326 is PROJ's null NAD83-to-WGS84 step. That is about a meter away from a true WGS84 tie in northern Ohio.
- Feature copy is implemented. No `features.geojson` exists. The viewer does not draw features.
- Slope is used inside the hillshade. It is not a QA statistic.
- Mayfield config is a discovery window only.
- The DEM path is a symlink to `data/USGS_1M_17_x48y460_OH_Statewide_Phase1_2019_B19.tif`. Both the tif and the processed package are gitignored.
- Git has no commits. `origin/main` is recorded as gone. Do not make the initial commit from an agent session.

## Not started

Deterministic flight, bounce and roll, Monte Carlo search regions, phone tracking, field validation, and any drone behavior.

## Next task

`T07` — publish `data/processed/<course>` into `viewer/public/courses/<course>` and ignore those generated files.

## Handoff

Run `python overnight.py --dry-run` to confirm the CLI, the model, and the chosen task. Run `python overnight.py` for a four-hour session. The default model is `composer-2.5`. Create a `STOP` file in the repo root to halt it. Logs go to `logs/overnight/`. The exit summary is `docs/OVERNIGHT_REPORT.md`.
