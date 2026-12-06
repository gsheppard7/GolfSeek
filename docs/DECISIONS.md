# Decisions

## D1 — Keep `src/golfseek` and `viewer/`

The blueprint suggested `terrain/golfseek` and `web/`. The implementation uses a src-layout package and a Vite app named `viewer`. Moving them would break the README and the tests for no gain.

## D2 — Horizontal CRS EPSG:26917

NAD83 / UTM zone 17N matches the Sand Ridge 3DEP tile and keeps the course in meters. Mayfield's longitude is also in zone 17, so the same default is stored in its config until a tile says otherwise. Working bounds that must not grow are stored in the projected CRS. A longitude/latitude box is only a discovery window.

## D3 — Pixel centers, north-to-south rows, Z south

The stored origin is the center of the northwest pixel. The GeoTIFF affine stores that pixel's corner, half a cell northwest. Rows increase south. The render frame is X east, Y up from the base elevation, Z south. Texture UVs use the same column and row. This is the contract in `grid.py`, the manifest, and `viewer/src/geo.ts`.

## D4 — Do not upsample the DEM

Output spacing is the coarsest source spacing unless the config asks for something coarser. A finer request throws. Display imagery may be resampled onto the elevation grid and must be described as display-only. The Sand Ridge DEM was copied with a direct window because it was already on the 1 m grid.

## D5 — NAVD88 is a product definition, not a local benchmark

The GeoTIFF has no vertical CRS tag. Elevations are treated as NAVD88 meters because that is how USGS 1 m 3DEP products are defined. The manifest says so. Phone altitude must not be mixed with these heights.

## D6 — NAD83 displayed as WGS84 is a null transform here

proj4 and pyproj both apply a zero-parameter NAD83-to-WGS84 step. Click coordinates are that transform. They are not surveyed control. The difference is on the order of a meter in this part of Ohio.

## D7 — International yard and foot for display

0.9144 m and 0.3048 m. US survey feet stay inside EPSG:3753 when reading Ohio imagery. They are not used for the elevation readout.

## D8 — OSIP export instead of a county download

`fetch_imagery` asks the current ImageServer for one AOI export and stores the service extent. The long edge is capped at 4000 pixels because the service rejects a larger export. Native footprint resolution is recorded and is not the export resolution.

## D9 — Dataset name for 3DEP discovery

The products query that returned tiles is `Digital Elevation Model (DEM) 1 meter`. The shorter title `1-meter DEM` is tried second and was not the one that matched. Discovery records the attempt rather than substituting a guessed URL.

## D10 — `curl` for HTTP

Discovery and imagery download use curl so a binary body is not parsed as text. A failure is an error string, not a fabricated product.

## D11 — Render spacing is visual only

The mesh starts at 3 m. Clicks and future physics use the 1 m analysis grid. The exaggeration slider scales the mesh Y axis and must not change reported elevation.

## D12 — `verified` stays false until a person checks every hole

Agents must not flip it after a visual impression of "golf ground" in the texture. The working rectangle was expanded from the 2006 OSIP tile because fairways leave that tile, and it was stopped 20 m inside the DEM. That is a coverage choice, not an 18-hole survey.

## D13 — No git commit from the overnight agents yet

The repository has no commits and the remote tracking branch is gone. Large terrain files are gitignored, but a first commit is a human decision. Agents edit the worktree and update these docs instead.

## D14 — Cursor CLI for overnight sessions

`overnight.py` launches `cursor-agent` with `--print --force --trust --workspace` and `--model`. It does not use the Grok `agent` binary, which has a different flag set. Each session is a new process group so a timeout can signal the whole tree. A second orchestrator exits while the lock file under `logs/overnight/` is held.

## D18 — Unverified landmarks live beside config, not in `features.geojson`

`courses/<id>/landmarks-unverified.geojson` holds non-authoritative registration points and imagery-metadata notes. It is not copied by `prepare` or `publish` and must not flip `verified`. Sand Ridge records the published clubhouse (−81.205, 41.535) and states that eighteen holes were not individually confirmed. Authoritative tees, greens, and fairways belong in `features.geojson` after tracing (later tasks).

## D17 — Shared sampling parity fixture

`tests/fixtures/sampling_parity.json` is the single test-only grid for Python `sample_height` and the viewer `bilinear` / `sampleGrid` path. Cases cover a cell center, a bilinear midpoint, nodata at a cell and across a bilinear stencil, plus one local-frame `sampleGrid` point. Check with `pytest tests/test_sampling_parity.py` and `cd viewer && npm run test:parity`. Vitest runs only that file; `tsc` excludes `*.test.ts` from the production typecheck.

## D16 — Publish symlinks viewer payloads on Unix

`python -m golfseek.publish --course <id>` links `manifest.json`, the grid binaries, PNGs, `qa.json`, `discovery.json`, and optional `features.geojson` from `data/processed/<id>` into `viewer/public/courses/<id>`. Symlinks avoid duplicating multi-megabyte terrain files during local work. `--copy` materializes files (the default on Windows). `terrain.tif` stays in processed only; the viewer does not fetch it. Publish refuses when `viewer/public/courses` is itself a symlink into `data/processed`, because that layout makes source and destination the same directory and breaks Vite.

## D19 — Feature overlay property and draping

Prepared `features.geojson` uses GeoJSON polygons with a `class` property (also accepts `surface_class` or `surface`). Canonical ids match README (`tree_canopy`, `cart_path`, plus space-separated aliases). Values outside that set render as unknown but keep the raw label in the panel. Coordinates are read as WGS84 lon/lat when they lie inside `manifest.bounds_wgs84`; otherwise they are treated as easting and northing in `crs_horizontal`. The viewer triangulates polygons in the local east–south plane, samples the 1 m analysis grid for each vertex Y, and does not alter `elevation.bin` or click sampling. A missing `features.geojson` fetch is ignored.

## D20 — Mayfield DEM stored under `data/raw/mayfield/dem`

T12 downloaded the single 3DEP tile named in `discovery.json` (`USGS_1M_17_x45y460_…`, ~314 MB) into `data/raw/mayfield/dem/`, not a county mosaic. Sand Ridge keeps its tile as a symlink under `data/`; both layouts satisfy `prepare`. Imagery came from `fetch_imagery` (`osip-export.tif` plus sidecar). The Mayfield working AOI is still the provisional WGS84 window in config; `prepare` clipped to it at 1 m with full valid coverage per `qa.json`.

## D21 — Sand Ridge hole 1 (Overture) trace on OSIP-backed texture

`courses/sand-ridge/features.geojson` holds three polygons for hole 1 only: `tee`, `fairway`, and `green`. Hole number and name come from the club’s published scorecard (`https://www.mayfieldsandridge.com/Sand_Ridge_Golf_Club/The_Course`), not from counting fairway patches. Vertices were placed on `data/processed/sand-ridge/texture.png` (1 m analysis grid, OSIP `exportImage` draped in prepare). Each feature records `imagery_footprint_name` `gea_2025` and `imagery_export_retrieved_utc` from `osip-export.json`; that footprint name is not a native capture date and the export is coarser than the 0.5 ft frame. Straight tee-to-green separation is ~352 m (~385 yd); card yardage along the dogleg is 401 yd. Geometry is tracing for overlay QA, not a survey. `courses/sand-ridge/config.json` `verified` stays false.

## D24 — Terrain contact samples the analysis grid

`simulate_terrain_projectile` resolves first ground contact by comparing the ballistic point to `sample_height` on the 1 m elevation grid (local Y = absolute height minus `base_elevation_m`). The viewer’s 3 m render mesh and exaggeration slider are not used. Step crossing uses relative height `y − ground(x,z)` so contact is detected on steep uphill slopes even while the ball is still ascending. `simulate_flat_projectile` remains the flat-plane special case from T16.

## D25 — Bounce and roll coefficients are labeled assumptions

`ASSUMED_SURFACE_COEFFS` in `golfseek.projectile` holds restitution, impact Coulomb friction, and rolling friction per canonical surface id (`fairway`, `green`, `rough`, `unknown`, etc.). These are Gate D test assumptions, not fitted golf-ball data. When no `surface_class_grid` is supplied, contact uses the fairway row. An optional grid aligned with the analysis raster picks the cell under the landing point; labels normalize like the viewer (`tree canopy` → `tree_canopy`); values outside the table use the `unknown` row, which is intentionally different from `fairway`. `apply_impact_bounce` applies one impact split on the terrain normal from centered height samples (stencil shrunk near the grid edge). `simulate_roll_to_stop` projects motion on the tangent plane until speed falls below a threshold or the path leaves valid samples. `simulate_shot_to_rest` chains vacuum flight, one bounce, and roll.

## D23 — Vacuum flat projectile before aerodynamics

`golfseek.projectile` covers Gate D step one only: constant gravity on a flat horizontal plane with no drag or lift. Launch is in the east–up plane (velocity components on X and Y; Z stays zero). `GRAVITY_M_S2 = 9.80665` is standard gravity for analytical checks, not fitted to real shots. `launch_angle_rad` must be strictly above horizontal; a zero-angle launch is refused because there is no ballistic arc without loft or aerodynamics. Numerical landing uses symplectic Euler steps and linear interpolation on the step that crosses `ground_height_m`. Terrain sampling and bounce belong in later tasks.

## D22 — Slope QA uses Horn rise-over-run on the analysis grid

`prepare` writes `slope_rise_over_run` into `qa.json`: min, max, and `percentile_95` of gradient magnitude in vertical meters per horizontal meter. The stencil matches the GDAL/Horn hillshade formula at `output_resolution_m`, but padding outside the grid is NaN so the AOI rim and any cell with a nodata neighbor (including the cell itself) are omitted from the summary. Hillshade still pads with edge values so the diagnostic PNG keeps a full rim. The QA note states this does not claim the DEM resolves ruts or bunkers.

## D26 — Monte Carlo uses per-mode containment disks

``golfseek.monte_carlo`` draws noisy launches through ``simulate_shot_to_rest`` and builds resting clouds on the analysis grid only. ``LaunchNoiseSpec`` states 1σ Gaussian noise on speed, launch angle, and horizontal tee position; values are assumptions for Gate E tests, not phone or launch-monitor calibration. ``assign_resting_modes`` runs simple k=2 clustering when two clusters each hold at least 12% of points and centroids separate by at least 15 m; otherwise one mode is returned. Each mode gets disks sized to contain 50% and 90% of that cluster’s points about the cluster centroid. Multimodal clouds are not merged into a single search circle. ``DEFAULT_TRAJECTORY_COUNT`` is 2000 (the 1_000–5_000 band from the spec); a 2026-12-06 benchmark on the synthetic bimodal fixture was ~24.5 s per 1000 trajectories on this machine (~49 s for 2000).

## D15 — Default overnight model is composer-2.5

This Cursor CLI build rewrites the slug `composer-2` to `composer-2.5`. `cursor-agent --help` documents parameter overrides only inside that id: `context`, `effort`, and `fast`. There is no separate reasoning flag. `cursor-agent models` on this machine requires a login, so the account catalog could not be listed. The unattended default is therefore `composer-2.5` with no extra parameters. Pass `--model` to override. The script rejects parameter keys the help text does not document.
