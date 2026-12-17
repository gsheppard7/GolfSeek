# GolfSeek

GolfSeek is a local terrain viewer, practice simulator and ball search tool. Sand Ridge has a hand map covering 18 holes. Its working extent passed human review on the viewer's OSIP aerial on 2026-12-17. The config flag remains false. Mayfield has terrain and imagery only and awaits review. All probabilities and scoring comparisons are simulations. There is no swing-video input or measured search accuracy yet.

## Setup

Python 3.11 or newer, Node 20 or newer.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
cd viewer && npm install && cd ..
```

## Start with prepared data

From the repository root with the virtual environment active, publish the existing local packages. This needs no new imagery or elevation downloads. Skip the Mayfield command if you only have Sand Ridge.

```bash
python -m golfseek.publish --course sand-ridge
python -m golfseek.publish --course mayfield
python -m golfseek.dev --course sand-ridge
```

Open [the viewer](http://localhost:5173/). Vite proxies `/api` to the local shot server on port 8765. With only `cd viewer && npm run dev`, terrain is available independently of simulation. [Mayfield](http://localhost:5173/?course=mayfield) against a Sand Ridge server should show a course mismatch. Use **Load** to switch courses. Switching clears transient results.

- **Find ball** opens first. Pick the hole, use its tee or pick a start and aim, select the actual club, then enter what you saw. **Search region** shows weighted simulated rests. Select a ranked area to zoom. Start at the white circle. Core, ring and outside shares are exclusive within the selected group. The solid and dashed outlines target 50% and 90% cumulatively. Check the panel for actual counts, distances from launch and surface mix. **Pick found ball** changes only the pink marker. **Save find** records a local observation in `data/local/finds.json`.
- **Plan hole → Auto plan** opens the shot planner. Choose a hole, review **Golfer & wind**, then press **Simulate hole**. It tests clubs and aim lines, plays one shot and repeats from the resulting lie until the selected green or the eight-swing limit. Select a numbered shot to see the gold aim ring, white median finish diamond and simulated dispersion from that lie. **Why this shot?** shows estimated strokes to finish and water and unmapped counts for the finalists. **Simulate again** draws a new execution. The estimates use a limited search with approximate follow-ups and assumed putts. Small differences can be noise.
- **Plan hole → Compare two plans** compares two plans from the same mapped tee. Card tees change displayed scorecard yards only. Adjust carry, spread, mishits and aim, then compare 12–100 trials. The 2-iron preset is provisional. **Fairway first** checks landing and roll against the mapped hazards for each club. Driver gives more weight to progress. To isolate the effect of aim, select the same club twice and switch one plan to **Pin line**. Manual adjustments apply to the selected line.
- **Read the map** with a tee shot selected. The target ring marks the median finish of the 64 planning draws. A1 and B1 show individual simulated finishes. The table counts tee outcomes across the separately scored hole trials. Strokes gained is the mean score difference on completed pairs relative to the other plan. Check the 90th percentile, worst observed score, penalties and unfinished count alongside the mean. Select a trial, a numbered tracer or a shot row. **Replay** animates its path. **Zoom rests** shows conditional outcomes from that lie. Hover over the terrain profile to locate each point.
- A finish on unmapped ground costs one stroke in simulated play. The pink **+1 drop** shows the nearest mapped playable point for the next shot. A water or wetland finish costs one stroke and a replay from the previous lie. Find ball keeps the actual simulated rests for search.
- Standard scoring assumes one putt within 6 yd and two farther away. Enable **Simulate individual putts** before comparing to see experimental terrain rolls and holed shares. The 1 m DEM and assumed pace cannot establish putting accuracy. Settings for these scenarios do not edit the saved golfer.
- **Shot Lab** includes wind, pins, club controls and stored shots. **All tools** also offers Explore, AI Caddie and Round Simulator. Settings opens diagnostics. Height exaggeration affects display only. Use **Fit hole** to return from a search or replay.

If terrain is missing, check `data/processed/<id>/manifest.json`, elevation, mask and texture first. Republish from the root and look for broken links in `viewer/public/courses/<id>`. Use `--copy` for filesystems without symlinks. Rebuild a production viewer after publishing. If terrain loads but simulation is unavailable, compare [health](http://localhost:8765/api/health) with the published manifest's course ID, dimensions and spacing. Restart the matching server and choose **Retry**. Mayfield has no playing map.

## Where files go

| Path | What it is |
| --- | --- |
| `data/raw/<course>/dem/*.tif` | Projected elevation GeoTIFFs. These are the only elevation source. |
| `data/raw/<course>/imagery/*.tif` | Orthophotos draped on that grid. |
| `data/raw/<course>/imagery-2006/` | Older imagery kept for reference. Prepare does not drape it. |
| `data/processed/<course>/` | Analysis grid, texture, manifest, QA. Gitignored. |
| `viewer/public/courses/<course>/` | Symlinks or copies of the viewer files from processed. Gitignored. |
| `courses/<course>/config.json` | AOI, CRS, and those paths. |

Sand Ridge's DEM is already linked:

`data/raw/sand-ridge/dem/USGS_1M_17_x48y460_OH_Statewide_Phase1_2019_B19.tif`

That file is the USGS 3DEP tile `USGS 1 Meter 17 x48y460 OH_Statewide_Phase1_2019_B19`, publication date 2023-07-04, 10012×10012, 1 m, EPSG:26917, nodata −999999. The GeoTIFF has no vertical CRS key. Elevations are treated as NAVD88 meters because that is the 3DEP 1-meter product definition, not because a benchmark was occupied here.

The 2006 OSIP tile `N2320680` (1 US-survey-foot, EPSG:3753, public-domain natural color, March–April 2006) shows the clubhouse and part of the course. Fairways continue past its north and west edges, so it is reference only.

## Rebuild from source when needed

Discovery and imagery retrieval use the network. With the required local rasters already available, start at prepare.

```bash
python -m golfseek.discover --course sand-ridge
python -m golfseek.fetch_imagery --course sand-ridge
python -m golfseek.prepare --course sand-ridge
python -m golfseek.publish --course sand-ridge
```

`discover` only prints what the National Map API returns and what is already on disk. The products query that returns 3DEP tiles is the dataset name `Digital Elevation Model (DEM) 1 meter`. The title list calls the same collection `1-meter DEM` and that shorter name currently returns nothing; discover tries the longer name first and records the response instead of inventing tiles.

`fetch_imagery` asks the Ohio OSIP "most current" image service for one export of the working AOI. It does not download a county. The service caps an export near 4100 pixels, so the file is coarser than the native frame.

`prepare` writes:

- `manifest.json` — grid contract
- `elevation.bin` — little-endian float32, row-major, north to south, NaN where invalid
- `valid-mask.bin` — uint8, 1 = valid
- `terrain.tif` — same grid, nodata −999999, for QGIS
- `texture.png` and `hillshade.png` — display only
- `qa.json` — bounds, relief, slope rise-over-run summary, timing

Exit code 2 means the package was written but the AOI is not fully covered or the grid contains nodata.

`publish` writes `manifest.json`, `elevation.bin`, `valid-mask.bin`, `texture.png`, `hillshade.png`, `qa.json`, and `discovery.json` from `data/processed/<course>/` into `viewer/public/courses/<course>/`, plus available stored shots and the configured playing features. For Sand Ridge, `courses/sand-ridge/features-manual.geojson` is the authoritative export. The viewer receives its 157 features as `features.geojson`. On macOS and Linux the default is symlinks so the large binaries are not duplicated; pass `--copy` to materialize files (default on Windows). Re-run publish after prepare whenever the grid or textures change.

## Course extent

`courses/sand-ridge/config.json` keeps the original search window and a tighter working rectangle.

- Search window, WGS84, not a boundary: west −81.225, south 41.520, east −81.185, north 41.550. The USGS tile covers it.
- Current Sand Ridge pixel edges in EPSG:26917 meters are west 481771, south 4597414, east 483513, north 4599034. The 1742 × 1620 grid covers the traced surfaces plus a buffer of about 180 m clipped to the previous window. Heights range from 350.50 to 385.90 m. A person still needs to check the boundary and likely misses.
- Mayfield currently has a 3357 × 3349 grid. Both packages have 1 m analysis spacing and 3 m display spacing.

Mayfield's config is a provisional window around published coordinates near 41.515 N, 81.509 W. The USGS tile is `USGS 1 Meter 17 x45y460 OH_Statewide_Phase1_2019_B19` in `data/raw/mayfield/dem/`. Run discover (refresh inventory), `fetch_imagery`, `prepare`, and `publish` with `--course mayfield` the same way as Sand Ridge. `verified` stays false until a person checks every hole.

## Coordinates

Output cells are 1 m because the USGS tile is 1 m. Prepare copies those samples when the source grid already lines up. It will not write a finer grid than the coarsest source: that would look like a measurement the DEM did not make. The OSIP photo is resampled bilinearly onto this grid for display only.

Two origins are easy to mix up:

- The GeoTIFF affine locates the **corner** of the northwest pixel. For Sand Ridge that corner is easting 481771, northing 4599034.
- `origin_pixel_center_m` is the **center** of that pixel: easting 481771.5, northing 4599033.5. Elevation sample `(column, row)` is that ground point. Texture pixel `(column, row)` is the same point.

Rows increase south. The viewer frame, in meters, is:

- X east = easting − 481771.5
- Y up = elevation − base elevation (350.50 m on the current grid; the lowest valid cell)
- Z south = 4599033.5 − northing

A click converts that X,Z back to easting/northing, samples the full 1 m grid (not the 3 m drawing), and projects to longitude/latitude with PROJ's NAD83 → WGS84 step. On this machine that step is a null transform: the viewer and `pyproj` agree, and neither is a surveyed control point. NAD83 and WGS84 differ by about a meter in northern Ohio. Yards and feet shown in the page are international (0.9144 m and 0.3048 m). The Ohio imagery CRS uses US survey feet; that conversion stays inside EPSG:3753.

The drawn mesh steps every 3 m. Hills are true relative height at exaggeration 1×. The slider only scales the picture.

## What was checked

Historical measurement from the previous, larger window only. On this Mac (Apple M4 Pro, 24 GB, Python 3.12.0) `prepare` for Sand Ridge took 8.4 s. The grid is 3100×2838, every cell valid, elevations 346.43–393.62 m, texture covering every cell. The DEM read was a direct window; the source tiepoint was 0.049 mm off the integer grid and was not resampled.

`pytest` covers pixel centers versus GeoTIFF corners, north-to-south rows, the south-positive Z axis, yard conversion, a NAD83/UTM round trip, flat and sloped sampling, refusal to interpolate across nodata, hillshade light direction, slope QA on a synthetic plane (±0.002 rise over run), binary shape, image-to-grid alignment on a synthetic fixture, a nodata gap exiting 2, and refusal to upsample. Synthetic fixtures are labeled test-only and are not served as Sand Ridge.

`tests/fixtures/sampling_parity.json` is the shared grid for Python `sample_height` and the viewer bilinear rule. Run `pytest tests/test_sampling_parity.py` and `cd viewer && npm run test:parity` together when you change `src/golfseek/sample.py` or `viewer/src/geo.ts`.

A published clubhouse coordinate (−81.205, 41.535) lands inside the grid at about 364.2 m. That checks the pipeline. It is not a benchmark.

Visual registration, not survey accuracy: the orthophoto's clubhouse, fairways, and Mayfield Road sit on the elevation model in the viewer. Bunkers in the photo are as of the imagery date below, not a claim about today's course.

## Imagery actually used

Retrieved 2026-12-06 from `osip_most_current/ImageServer/exportImage`, written to `data/raw/sand-ridge/imagery/osip-export.tif` with the service extent (EPSG:3753). At the center of the AOI the primary footprint is named `gea_2025`, LowPS 0.5 (half a US survey foot). An inactive `gea_2017_6in` footprint is also listed. The export itself is 4000×3673 at about 2.58 ft per pixel because of the service size cap, then bilinearly resampled to 1 m for display. Do not call the texture a 2025 6-inch survey. Attribute the Ohio Statewide Imagery Program. Ohio's open-data site says public download datasets have no use restrictions, and OSIP product metadata calls the orthophotos public domain.

## If the imagery or discovery service is down

Download the GeoTIFF yourself from The National Map:

https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/OH_Statewide_Phase1_2019_B19/TIFF/USGS_1M_17_x48y460_OH_Statewide_Phase1_2019_B19.tif

Put it in `data/raw/sand-ridge/dem/` and run `prepare`. For a different course, `discover` prints the URL it actually got back. If that request fails, the downloader is https://apps.nationalmap.gov/downloader/ and the API is https://apps.nationalmap.gov/tnmaccess/ . Use dataset `Digital Elevation Model (DEM) 1 meter` and the course search window. Do not download the county.

OSIP tiles can also be saved by hand from https://gis1.oit.ohio.gov/geodatadownload/ into `data/raw/<course>/imagery/`. A tile named `N2320680` is Ohio North state-plane feet, southwest corner easting 2,320,000 and northing 680,000, 5,000 ft on a side. One tile does not cover Sand Ridge.

## Verify locally

Use the parity and localization fixtures for a quick check. The full regression and browser checks need both prepared packages, the Sand Ridge hand map, stored shots and default player. Course generation tests write into a temporary package. The browser check serves the production build on loopback, uses a disposable Chrome profile and redirects find writes to a temporary directory. Set `CHROME` and `PYTHON` to override the macOS Chrome and repo virtual environment defaults. It prints the screenshot directory.

```bash
python -m pytest tests/test_sampling_parity.py tests/test_localize.py
(cd viewer && npm run test:parity)
python -m pytest --durations=10 -o addopts= -W default
python -m golfseek.benchmark --course sand-ridge --repeats 2
cmp courses/sand-ridge/features-manual.geojson viewer/public/courses/sand-ridge/features.geojson
(cd viewer && npm test && npm run build)
node scripts/viewer-smoke.mjs
```

See [progress](docs/PROGRESS.md) for measurements and [blockers](docs/BLOCKERS.md) for the extent, permission and recording requirements.
