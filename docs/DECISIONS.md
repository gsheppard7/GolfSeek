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

## D32 — Viewer hole 1 shot overlay and Monte Carlo publish (T26)

The browser viewer loads optional `shot-hole-01.json` and `shot-hole-01-cloud.json` from `viewer/public/courses/<id>/` after publish. The path polyline densifies start → first contact → rest in local XZ and drapes Y from the 1 m analysis grid (same bilinear rule as clicks), inside the exaggeration group for display only; the panel rest easting/northing come from the JSON and do not change with the slider. Monte Carlo for the viewer uses **300** draws, **seed 26**, and `LaunchNoiseSpec` (2 m/s speed, 1.5° launch angle, 2.5 m horizontal start noise) on the same assumed launch, aim, and `SurfacePolygonLookup` resolver as T25. Per-mode 50% and 90% disks are drawn separately (not merged). Generate with `python -m golfseek.assumed_shot --course sand-ridge --hole 1 --cloud` then republish. `publish_names` also picks up `shot-hole-NN.json` and `shot-hole-NN-cloud.json` when present.

## D42 — The trace-model draft is the playing surface for now

`playing_features` in `courses/sand-ridge/config.json` is `trace-model-draft.geojson`. Publish copies that file into the viewer as `features.geojson` and writes `features-source.json`. It does not overwrite `courses/sand-ridge/features.geojson` and does not set `verified`. A later manual GeoJSON replaces the config path in one line after `python -m golfseek.playing export-manual`. Until that change, shots and the hole index follow the draft. Launch numbers in `bag.json` are named assumptions in meters. Lie adjustments stay off unless that block is enabled. Dispersion clouds and aim scores are draws under the stated noise, not a measured pattern and not a claim about the right club.

## D41 — Manual-trace color model stays out of `features.geojson`

`python -m golfseek.trace_model --course <id>` fits a diagonal Gaussian on pixel colors inside `courses/<id>/features-manual.gpkg` and writes `courses/<id>/trace-model-draft.geojson` plus `trace-model.json`. It does not edit `features.geojson` and does not set `verified`. The draft is drawn inside a hole outline and built outward in the order tee, bunker, green, fairway, then rough as the remainder, so the parts share edges and do not overlap. The outline is then grown by 8 m, stopping short of a neighboring hole, so the rough is wider than the fairway. Fairways are smoothed to one corridor. Bunkers are buffered round so the 2 m raster steps do not stay square. Boundaries keep a vertex about every 2 m instead of being simplified to long straight cuts. Holes with manual polygons use that outline. Other numbered holes use the union of playing surfaces already numbered in `features.geojson`. A hold-out score trains on every traced hole except the highest number and scores pixels inside that hole. The draft is not a replacement for tracing.

## D40 — `deep_rough` is playable long grass, not a penalty area

`deep_rough` is a surface class beside `rough`. It means longer grass you can still hit from. It is not a lateral hazard and does not encode a drop. The viewer color is `#4a4224`, darker and browner than `rough` (`#168a32`). Aliases are `deep rough` and `deeprough`. On overlap it ranks ahead of `rough` and behind `fairway`, so a point inside both reports `deep_rough`. Unnumbered `deep_rough` polygons attach to a nearby numbered fairway under the same 40 m rule as `rough` (D28). Bounce and roll use an assumed row between `rough` and `bunker` in `ASSUMED_SURFACE_COEFFS`; those numbers are not fitted. Existing Sand Ridge polygons are unchanged.

## D39 — Assumed-shot limits documented in HOLE_COVERAGE (T33)

`docs/HOLE_COVERAGE.md` section **What assumed shots do not claim** states the Sand Ridge demo shots: fairway interior start, shared 45 m/s / 12° launch, centroid-to-far-fairway aim, and explicit denial of tee geometry, measured flight, and search-time or field-capture claims. Phone, field, and drone work remain task T20 (blocked). Course `verified` flags stay false.

## D38 — Mayfield viewer publish omits hole overlays (T32)

Mayfield uses the same `publish` command as Sand Ridge. The processed package has terrain and imagery only—no `features.geojson`, `holes.json`, or shot artifacts—so the viewer shows orthophoto/hillshade and grid inspection without invented hole numbers or Sand Ridge polygons. Course selection is `?course=mayfield` (or the panel course field). `courses/mayfield/config.json` `verified` and manifest `verified_extent` stay false.

## D37 — Surface overlay follows the hole picker (T31)

The existing `<select id="hole-shot-select">` (D34) also drives which draped polygons are drawn. **All holes (surface overlay)** shows every parsed polygon, including unlabeled ones. A numeric hole shows only polygons whose `hole` property matches; empty or invalid hole properties stay hidden in that mode. `filterSurfacePolygonsForHoleView` applies the same list to `pickSurfacePolygon` so clicks do not report surfaces that are not drawn. Assumed shot path and Monte Carlo cloud draw only when a single hole is selected, not in the all-holes mode.

## D36 — Viewer surface click uses grid elevation and polygon pick (T30)

Clicks on the terrain mesh or the draped feature overlay both call `sampleGrid` at the intersection’s local east and south for the **Clicked point** elevation and coordinates. Surface **class** and **hole** come from `pickSurfacePolygon` on the parsed feature polygons at that same horizontal point, using the same overlap priority as `golfseek.surface_lookup` (D30). Empty or missing `hole` properties display as **unlabeled** in the panel, not as hole 0. Bare terrain outside every polygon omits the surface rows. Feature meshes handle clicks but do not replace elevation sampling.

## D35 — Hole coverage note thresholds (T29)

`docs/HOLE_COVERAGE.md` is derived from `courses/sand-ridge/holes.json` and `data/processed/sand-ridge/shots.json`, not from imagery interpretation. A **very small fairway** callout uses union area **below 1 500 m²** on the numbered corridor polygons. **No attached bunker** means zero polygons labeled `bunker` with that hole number after tracing and T22 attachment. The note repeats that tee and green ends were not identified and that `verified` stays false; it does not edit `config.json`.

## D34 — Viewer hole picker reads published `shots.json` (T28)

The Sand Ridge viewer loads `shots.json` when publish copies or symlinks it into `viewer/public/courses/<id>/`. A **Hole** `<select id="hole-shot-select">` switches among holes 1–18; the overlay and panel use `shotForHole` on the `shots` array. Hole **1** still loads `shot-hole-01-cloud.json` for the Monte Carlo overlay (T26); other holes show path and rest only. Holes listed in `missing_holes` are labeled in the control and summarized in the panel; no path is drawn without a record. Without `shots.json`, hole 1 can still fall back to `shot-hole-01.json`. Rest easting/northing in the panel stay from the JSON regardless of visual exaggeration.

## D33 — All-hole assumed shots aggregate in `shots.json` (T27)

`write_course_shots_json` in `golfseek.assumed_shot` loops holes 1–18 on the prepared analysis grid. Each hole with a numbered fairway union gets one deterministic shot with the shared **45 m/s** and **12°** launch and per-hole **aim** from `centroid_to_far_fairway_aim_azimuth_rad`. Holes without a fairway polygon are listed in `missing_holes` and omitted from `shots`. Output: `data/processed/<course>/shots.json` with top-level shared `launch_assumptions` plus a `shots` array of the same per-hole records as `shot-hole-NN.json`. Generate with `python -m golfseek.assumed_shot --course sand-ridge --shots`. Tee and green ends remain unverified; `verified` stays false.

## D31 — Assumed shot launch and start (T25)

Hole 1 (and later holes) use a **shared assumed launch** of `45 m/s` speed and `12°` launch angle—labeled test assumptions, not launch-monitor data. The ball **starts** at `representative_point()` inside the numbered fairway union (`interior_point_in_numbered_fairway`), not at a traced or guessed tee. **Aim** uses azimuth in the local east–south plane from the fairway centroid toward the boundary point farthest from that centroid (`centroid_to_far_fairway_aim_azimuth_rad`); the result JSON documents this as a stand-in. Bounce coefficients at first contact come from `SurfacePolygonLookup` via `surface_class_resolver` on `simulate_shot_to_rest`, not from rasterizing polygons onto the elevation grid. Output path: `data/processed/<course>/shot-hole-NN.json` via `python -m golfseek.assumed_shot --course <id> --hole N`.

## D30 — Surface class lookup prefers smaller hazards on overlap (T24)

`golfseek.surface_lookup` answers easting/northing in the course horizontal CRS (EPSG:26917 for Sand Ridge) from `features.geojson` polygons only. It does not read `elevation.bin`. Property `class` accepts the same aliases as the viewer (`surface_class`, `surface`) and normalizes through `normalize_surface_class`. When several polygons contain a point, priority is bunker, then water, green, tee, fairway, rough, then tree canopy; other canonical classes rank below those. No match returns `unknown`. Sand Ridge geometries stay WGS84 in the file and are projected at index build time.

## D29 — Hole index centroids union numbered fairway corridors (T23)

`courses/<id>/holes.json` is built by `python -m golfseek.holes_index --course <id>` from `features.geojson`, using the prepared `manifest.json` bounds when present. Each hole 1–18 gets one record. Fairway **area** and **centroid** come from the Shapely union of all numbered `fairway` polygons for that hole (hole 1 has two corridor polygons on Sand Ridge). **Attached polygon counts** count non-fairway features that already carry that hole number (from tracing or T22 attachment), grouped by `class`. The file `note` states the centroid is not a tee and not a green and that the extent is not verified. Centroids are checked against `bounds_projected` from the analysis package, not the config AOI alone.

## D28 — Nearby surfaces inherit hole from numbered fairway within 40 m (T22)

Unnumbered polygons with `class` `rough`, `bunker`, `water`, `tree_canopy`, `tee`, or `green` receive the `hole` of the nearest numbered `fairway` polygon when Shapely boundary distance in `horizontal_crs` (EPSG:26917 for Sand Ridge) is at most **40 m**. Polygons that already have a hole number are unchanged; `class` is not relabeled on attached rough. GeoJSON coordinates are transformed from WGS84 lon/lat when `geometry_crs` is EPSG:4326. Sand Ridge backup: `courses/sand-ridge/features.geojson.bak-before-t22-hole-attach`. Implementation: `attach_nearby_surfaces_to_numbered_fairways` in `golfseek.features_holes`.

## D27 — Numbered playing corridors relabeled rough to fairway (T21)

The color draft stored hole numbers on `rough` polygons because short-grass corridors were grouped as rough. Before later hole-attachment or shot work, each polygon with `hole` 1–18 must exist on a `rough` or `fairway` corridor and all eighteen values must be present; missing numbers block the pipeline. After that check, only numbered `rough` polygons become `class` `fairway`. Unnumbered `rough`, bunkers, water, canopy, and other classes are unchanged. Hole numbers are not invented and `courses/sand-ridge/config.json` `verified` stays false. Sand Ridge backup: `courses/sand-ridge/features.geojson.bak-before-t21-fairway-relabel`. Logic lives in `golfseek.features_holes`.

## D26 — Monte Carlo uses per-mode containment disks

``golfseek.monte_carlo`` draws noisy launches through ``simulate_shot_to_rest`` and builds resting clouds on the analysis grid only. ``LaunchNoiseSpec`` states 1σ Gaussian noise on speed, launch angle, and horizontal tee position; values are assumptions for Gate E tests, not phone or launch-monitor calibration. ``assign_resting_modes`` runs simple k=2 clustering when two clusters each hold at least 12% of points and centroids separate by at least 15 m; otherwise one mode is returned. Each mode gets disks sized to contain 50% and 90% of that cluster’s points about the cluster centroid. Multimodal clouds are not merged into a single search circle. ``DEFAULT_TRAJECTORY_COUNT`` is 2000 (the 1_000–5_000 band from the spec); a 2026-12-06 benchmark on the synthetic bimodal fixture was ~24.5 s per 1000 trajectories on this machine (~49 s for 2000).

## D15 — Default overnight model is composer-2.5

This Cursor CLI build rewrites the slug `composer-2` to `composer-2.5`. `cursor-agent --help` documents parameter overrides only inside that id: `context`, `effort`, and `fast`. There is no separate reasoning flag. `cursor-agent models` on this machine requires a login, so the account catalog could not be listed. The unattended default is therefore `composer-2.5` with no extra parameters. Pass `--model` to override. The script rejects parameter keys the help text does not document.
