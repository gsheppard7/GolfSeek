# GolfSeek terrain

Local terrain for Sand Ridge Golf Club, Chardon, Ohio. This milestone builds a georeferenced elevation grid and a browser viewer. It does not estimate ball flight.

The same commands work for another course. Mayfield Country Club has a config, local DEM and OSIP imagery under `data/raw/mayfield/`, and a prepared package under `data/processed/mayfield/` when you have run the commands below.

## Setup

Python 3.11 or newer, Node 20 or newer.

```bash
cd /Users/gsheppard/GolfSeek
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
cd viewer && npm install && cd ..
```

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

## Commands

```bash
source .venv/bin/activate
python -m golfseek.discover --course sand-ridge
python -m golfseek.fetch_imagery --course sand-ridge
python -m golfseek.prepare --course sand-ridge
python -m golfseek.publish --course sand-ridge
pytest
cd viewer && npm run test:parity
cd viewer && npm run dev
```

Or start both from the repo root:

```bash
python -m golfseek.dev --course sand-ridge
```

That runs the shot server on port 8765 and `npm run dev` in `viewer/`. Open http://localhost:5173 . Another course is `http://localhost:5173/?course=mayfield` once that course has been prepared. Until then the page says the terrain is missing.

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

`publish` writes `manifest.json`, `elevation.bin`, `valid-mask.bin`, `texture.png`, `hillshade.png`, `qa.json`, and `discovery.json` from `data/processed/<course>/` into `viewer/public/courses/<course>/`, plus `features.geojson` when prepare copied one. On macOS and Linux the default is symlinks so the large binaries are not duplicated; pass `--copy` to materialize files (default on Windows). Re-run publish after prepare whenever the grid or textures change.

## Course extent

`courses/sand-ridge/config.json` keeps the original search window and a tighter working rectangle.

- Search window, WGS84, not a boundary: west −81.225, south 41.520, east −81.185, north 41.550. The USGS tile covers it.
- Working extent, pixel edges in EPSG:26917 meters: west 480433, south 4597148, east 483533, north 4599986. `verified` is **false**.

The working rectangle is the 2006 tile plus about 1.5 km west and about 1.3 km north, stopped 20 m inside the DEM. It is stored in UTM so a longitude/latitude envelope cannot grow it. A look at the draped orthophoto shows maintained golf ground inside that rectangle, with woods and a lake beyond the holes. Holes were not numbered or traced, so this is not a claim that all 18 holes were checked one by one.

Mayfield's config is a provisional window around published coordinates near 41.515 N, 81.509 W. The USGS tile is `USGS 1 Meter 17 x45y460 OH_Statewide_Phase1_2019_B19` in `data/raw/mayfield/dem/`. Run discover (refresh inventory), `fetch_imagery`, `prepare`, and `publish` with `--course mayfield` the same way as Sand Ridge. `verified` stays false until a person checks every hole.

## Coordinates

Output cells are 1 m because the USGS tile is 1 m. Prepare copies those samples when the source grid already lines up. It will not write a finer grid than the coarsest source: that would look like a measurement the DEM did not make. The OSIP photo is resampled bilinearly onto this grid for display only.

Two origins are easy to mix up:

- The GeoTIFF affine locates the **corner** of the northwest pixel. For Sand Ridge that corner is easting 480433, northing 4599986.
- `origin_pixel_center_m` is the **center** of that pixel: easting 480433.5, northing 4599985.5. Elevation sample `(column, row)` is that ground point. Texture pixel `(column, row)` is the same point.

Rows increase south. The viewer frame, in meters, is:

- X east = easting − 480433.5
- Y up = elevation − base elevation (346.43 m on this run; the lowest valid cell)
- Z south = 4599985.5 − northing

A click converts that X,Z back to easting/northing, samples the full 1 m grid (not the 3 m drawing), and projects to longitude/latitude with PROJ's NAD83 → WGS84 step. On this machine that step is a null transform: the viewer and `pyproj` agree, and neither is a surveyed control point. NAD83 and WGS84 differ by about a meter in northern Ohio. Yards and feet shown in the page are international (0.9144 m and 0.3048 m). The Ohio imagery CRS uses US survey feet; that conversion stays inside EPSG:3753.

The drawn mesh steps every 3 m. Hills are true relative height at exaggeration 1×. The slider only scales the picture.

## What was checked

On this Mac (Apple M4 Pro, 24 GB, Python 3.12.0) `prepare` for Sand Ridge took 8.4 s. The grid is 3100×2838, every cell valid, elevations 346.43–393.62 m, texture covering every cell. The DEM read was a direct window; the source tiepoint was 0.049 mm off the integer grid and was not resampled.

`pytest` covers pixel centers versus GeoTIFF corners, north-to-south rows, the south-positive Z axis, yard conversion, a NAD83/UTM round trip, flat and sloped sampling, refusal to interpolate across nodata, hillshade light direction, slope QA on a synthetic plane (±0.002 rise over run), binary shape, image-to-grid alignment on a synthetic fixture, a nodata gap exiting 2, and refusal to upsample. Synthetic fixtures are labeled test-only and are not served as Sand Ridge.

`tests/fixtures/sampling_parity.json` is the shared grid for Python `sample_height` and the viewer bilinear rule. Run `pytest tests/test_sampling_parity.py` and `cd viewer && npm run test:parity` together when you change `src/golfseek/sample.py` or `viewer/src/geo.ts`.

A published clubhouse coordinate (−81.205, 41.535) lands inside the grid at about 364.2 m. That checks the pipeline. It is not a benchmark.

Visual registration, not survey accuracy: the orthophoto's clubhouse, fairways, and Mayfield Road sit on the elevation model in the viewer. Bunkers in the photo are as of the imagery date below, not a claim about today's course.

## Imagery actually used

Retrieved 2026-12-06 from `osip_most_current/ImageServer/exportImage`, written to `data/raw/sand-ridge/imagery/osip-export.tif` with the service extent (EPSG:3753). At the center of the AOI the primary footprint is named `gea_2025`, LowPS 0.5 (half a US survey foot). An inactive `gea_2017_6in` footprint is also listed. The export itself is 4000×3673 at about 2.58 ft per pixel because of the service size cap, then bilinearly resampled to 1 m for display. Do not call the texture a 2025 6-inch survey. Attribute the Ohio Statewide Imagery Program. Ohio's open-data site says public download datasets have no use restrictions, and OSIP product metadata calls the orthophotos public domain.

## If the API is down

Download the GeoTIFF yourself from The National Map:

https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/OH_Statewide_Phase1_2019_B19/TIFF/USGS_1M_17_x48y460_OH_Statewide_Phase1_2019_B19.tif

Put it in `data/raw/sand-ridge/dem/` and run `prepare`. For a different course, `discover` prints the URL it actually got back. If that request fails, the downloader is https://apps.nationalmap.gov/downloader/ and the API is https://apps.nationalmap.gov/tnmaccess/ . Use dataset `Digital Elevation Model (DEM) 1 meter` and the course search window. Do not download the county.

OSIP tiles can also be saved by hand from https://gis1.oit.ohio.gov/geodatadownload/ into `data/raw/<course>/imagery/`. A tile named `N2320680` is Ohio North state-plane feet, southwest corner easting 2,320,000 and northing 680,000, 5,000 ft on a side. One tile does not cover Sand Ridge.

## Viewer checklist

- Orbit, pan, and zoom.
- Top down, with north at the top of the screen. The gold cone points north. The page also shows an N.
- Hillshade (2 m contour ticks) versus orthophoto.
- Click: longitude, latitude, UTM, and 1 m elevation. Changing exaggeration does not change those numbers.
- East–west profile of the clicked row.
- Missing `manifest.json` shows the prepare and publish commands instead of a fake course.
- When `features.geojson` is published with the course, semi-transparent surface polygons drape on the terrain. They do not change click elevation. Unknown `class` values still draw with an unknown style.

## Not done, on purpose

- Hole polygons. A later GeoJSON file can use classes `tee`, `green`, `fairway`, `rough`, `deep_rough`, `bunker`, `water`, `tree_canopy`, `cart_path`, and `unknown`. `deep_rough` is long grass you can still play from; it is not a penalty area. Surface class is not elevation. Do not invent hole numbers. If you add `courses/<course>/features.geojson`, prepare copies it through.
- No ball flight, Monte Carlo, phone launch, or drone code.
- `verified` stays false until someone checks every hole against the imagery and only then edits the config.
