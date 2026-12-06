# GolfSeek project requirements

Extracted from `GolfSeek_Project_Blueprint.pdf` (December 2026, v0.1) and `GolfSeek_Cursor_Starter.md`. This file is the requirements source for agents. It is not a claim that the product is finished. Implementation status lives in `docs/PROGRESS.md`.

The product helps a golfer find a ball faster. The measure that matters is time saved searching, not graphics quality. The system combines a physically meaningful course model with an uncertain estimate of where the ball stopped.

## Sites

- Primary course: Sand Ridge Golf Club, 12150 Mayfield Road, Chardon, Ohio 44024.
- Second course: Mayfield Country Club, 1545 Sheridan Road, South Euclid, Ohio 44121.
- A published Sand Ridge reference point is about 41.535 N, 81.207 W. That point is not a surveyed boundary.
- Candidate discovery window, WGS84, west/south/east/north: −81.225, 41.520, −81.185, 41.550. It is deliberately wide. It is not a course boundary. All 18 holes must be confirmed in imagery before the working extent is treated as verified.
- Mayfield's published neighborhood is about 41.515 N, 81.509 W. Its config window is also provisional.

## Product principle and milestones

| Gate | What it proves | Exit criterion |
| --- | --- | --- |
| A. Data discovery | Real source tiles, not a guessed surface | Local DEM and imagery, metadata, dates, and an AOI that is not silently claimed as verified |
| B. Terrain MVP | A browsable, queryable 3D course | Real textured Sand Ridge, click coordinates and elevation, QA tests, repeatable ingest for another course config |
| C. Semantic terrain | Surface class separate from elevation | One annotated hole first; unknown land stays unknown; hole numbers only from a scorecard or equivalent check |
| D. Deterministic physics | Flight, bounce, and roll on that terrain | Synthetic analytical checks, then comparison with measured shots. Physics uses the analysis raster at 1× vertical scale |
| E. Probabilistic search | A region, not a false pin | Monte Carlo resting positions, 50% and 90% regions, multimodal results kept multimodal |
| F. Phone capture | Camera observations with uncertainty | Controlled video, known geometry, graceful fallback when the ball is not tracked |
| G. Field pilot | Golfers find balls faster | Consented shots, search time with and without the aid |
| H. Robotics | Later coverage planning | Virtual planning first. A physical drone only with permission and regulatory compliance |

The current coding milestone is Gate B, then the smallest Gate C slice. Do not build Gates D–H while Gate B gaps in `docs/TASKS.md` are still runnable. The blueprint's first coding session stops at real textured terrain before ball flight or machine learning.

## Data sources and constraints

- Bare-earth DEM: USGS 3DEP, prefer project-based 1 m GeoTIFF tiles. Discover the current dataset name from the National Map API (`https://apps.nationalmap.gov/tnmaccess/`). Downloader: `https://apps.nationalmap.gov/downloader/`. Inspect coverage, vintage, resolution, horizontal and vertical CRS, and nodata. If the API fails, document a manual download and ingest local files. Do not invent products.
- Orthophoto: Ohio OSIP / Ohio GeoData (`https://gis1.oit.ohio.gov/geodatadownload/`). Imagery service: `https://maps.ohio.gov/image/rest/services/osip_most_current/ImageServer`. Prefer a downloadable georeferenced tile. A service export is allowed only when the terms permit it, and the returned georeferencing must be kept. Do not claim a vintage or native resolution the footprint metadata does not support.
- Optional later: classified LiDAR (LAS/LAZ) for canopy and buildings. A bare-earth DEM omits above-ground objects.
- Features: manual tracing in QGIS, or OpenStreetMap with attribution and ODbL. Verify hole numbers against the club scorecard. Do not assume every feature exists or is current.
- Do not use screenshots or Google Earth geometry as elevation. An aerial photo is a texture, not a heightmap. Resolution is not positional accuracy.
- Do not download an entire county for a course AOI.
- No proprietary course imagery without permission.
- Keep provenance, checksums, license, and acquisition notes. Large raw and generated assets stay gitignored.

## Geospatial pipeline

1. Course config leads to a source catalog, then a local file. A manual GeoTIFF path must work with the API down.
2. Mosaic, clip, and reproject to a metric grid. The proposed horizontal CRS is EPSG:26917 (NAD83 / UTM zone 17N). Check the tile's actual datum. Preserve the real vertical reference and convert units to meters explicitly.
3. Clip to the working AOI plus the buffer needed for off-fairway landings. Preserve nodata. Align imagery to the same extent. Do not fill missing playable terrain silently.
4. Keep a native-resolution analysis raster, a float32 elevation grid, a validity mask, and the affine. Record slope or an equivalent diagnostic, hillshade, and the elevation range. Do not turn a coarse source into claimed 1 m measurements by resampling onto a finer grid.
5. Build a display texture and a downsampled mesh. Start near 3 m visual spacing. Physics and click elevation use the analysis grid. No vertical exaggeration in the physical model. A visual-only exaggeration control is allowed in the viewer.
6. Annotate features after real terrain loads. Start with one hole.

### Coordinate contract

- WGS84 longitude/latitude for the UI and GPS.
- Projected easting/northing in meters for computation.
- Course-local rendering frame, origin at the center of the northwest pixel: X = easting − E0, Y = elevation − base elevation, Z = −(northing − N0). Z increases south.
- Inverse mapping is required and tested.
- Pixel-center convention. Raster rows run north to south. Texture UVs address the same ground point as the elevation sample. The GeoTIFF affine locates the pixel corner, half a cell from that center.
- Phone altitude may use a different vertical datum than the raster. Sample tee height from terrain rather than mixing raw phone altitude with orthometric height.
- Display yards use the international yard, exactly 0.9144 m. Ohio State Plane imagery in US survey feet stays inside its CRS.

### Terrain files

| File | Role |
| --- | --- |
| `manifest.json` | CRS, vertical datum, affine, pixel-center origin, spacing, dimensions, nodata policy, WGS84 and projected bounds, base elevation, source metadata, texture UV convention |
| `terrain.tif` | Analysis DEM for QGIS |
| `elevation.bin` | Little-endian float32, row-major, north to south |
| `valid-mask.bin` | Valid pixels, same shape and order |
| `texture.png` or `.jpg` | Imagery aligned to the grid |
| `features.geojson` | Semantic surfaces and landmarks, optional |
| QA report | Bounds, valid fraction, min/max elevation, native and output resolution, timing |

## Viewer (Gate B)

Local-first. Python prepares assets. A static React/TypeScript viewer browses them. No account system, database, cloud deployment, native app, or ball-flight code is required for this gate.

The viewer needs orbit, pan, and zoom; a top-down view with north up; a north indicator; orthophoto and hillshade; loading and error states; a clear missing-data message when a course has not been prepared; click-to-inspect longitude, latitude, and elevation from the analysis grid; optional cross-section. Known landmarks are a visual registration check, not a survey. Record machine performance.

Done for the terrain milestone:

- Real textured Sand Ridge loads locally and hills keep true relative height.
- All 18 holes lie in the confirmed extent. Only one hole needs semantic annotation at first. `verified` stays false until that extent check is real.
- A click returns consistent WGS84 coordinates and elevation, with the horizontal CRS and vertical datum documented.
- The same commands ingest Mayfield once its rasters are present, without Sand Ridge geometry baked into the code.
- Raw analysis terrain is kept apart from render level of detail.
- README has setup, where to put tiles, test commands, and limitations.

## Simulation (Gate D, later)

Represent the ball by position, velocity, and spin. Integrate gravity, drag from air-relative velocity, and spin-dependent lift in meters and seconds. Find the first terrain intersection, then bounce and roll.

- Flight coefficients come from measured shots, not arbitrary constants presented as truth.
- Contact uses height sampling and a surface normal from local gradients. Ball radius may matter.
- Bounce splits normal and tangential velocity. Restitution and friction depend on surface. Multiple bounces and a stop condition are required.
- Roll uses slope-parallel gravity and resistance. Stop at low speed or a hazard. Substeps must avoid tunneling.
- Trees, water, and bunkers start as flags and high-uncertainty results. Canopy geometry is later. Unpredictable deflections are not precise forecasts.
- Carry is the first ground contact. The product needs the resting position. DEM resolution will not see every rut. Wetness, mowing, firmness, and wind near trees stay uncertain.
- Tests: flat terrain with no aerodynamics matches the analytical range; headwind and tailwind; sidespin; uphill and downhill; collision on synthetic surfaces; timestep convergence; 1× vertical scale; analysis raster rather than the render mesh.

## Probability and phone (Gates E and F, later)

- Sample uncertainty in speed, launch angles, spin, start location, camera heading, wind, and surface. An initial 1,000–5,000 trajectories is the suggested band; benchmark before locking a production count.
- Show a maximum-density region and calibrated 50% and 90% regions. Do not force a multimodal cloud into one circle.
- A drawn flight line is illustrative past the tracked segment.
- A single camera does not recover depth or spin by itself. Start from a fixed behind-ball setup, high frame rate, known intrinsics, measured camera-to-ball geometry, and a north reference. Track the ball, not the swing pose alone.
- If tracking fails, use a labeled manual direction and club-distance prior, or return no confident prediction.
- Field work needs on the order of 30–50 consented shots before any larger evaluation. GPS error is recorded. A research target of median error under 10–15 yards on ordinary unobstructed shots is a target, not a demonstrated result.
- Ablations: human estimate versus a club/direction prior; camera plus flat ground versus camera plus terrain.

## Stack

- Python 3.11+, rasterio, NumPy, pyproj, Shapely, Pillow, pytest. QGIS is optional for inspection and tracing.
- Viewer: Vite, React, TypeScript, Three.js, React Three Fiber, drei.
- Later simulation may use NumPy or SciPy. FastAPI only if a service boundary becomes useful.
- Later phone work is native Swift, not part of the web viewer.
- The blueprint suggested `terrain/golfseek` and `web/`. The repository actually uses `src/golfseek` and `viewer/`. Keep the actual layout.

## Risks that constrain implementation

- Terrain and imagery can be older than the course. Compare dates and do not treat bunkers in a photo as today's bunkers.
- Do not polish a renderer for weeks before checking whether phone video can constrain a shot. That experiment waits on recordings.
- Recording every shot can slow play. A manual mode may matter later.
- Private-course permission, privacy, and competition rules apply. Do not claim tournament legality.
- Ask the club before treating any survey or course GIS file as available. None is in this repository.

## References

Official club pages, Golf Info Guide coordinates, USGS National Map and 3DEP docs, Ohio GeoData, OSIP, Ohio 3DEP, OpenStreetMap copyright, TNM Access API, the OSIP ImageServer, NOAA northern Ohio LiDAR metadata, and the club scorecard are listed on page 8 of the blueprint PDF. Confirm tile vintage and accuracy at acquisition time rather than copying a planning-time assumption.
