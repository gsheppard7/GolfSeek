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

`playing_features` in `courses/sand-ridge/config.json` was `trace-model-draft.geojson` until T65. Publish copies that file into the viewer as `features.geojson` and writes `features-source.json`. It does not overwrite `courses/sand-ridge/features.geojson` and does not set `verified`. A later manual GeoJSON replaces the config path in one line after `python -m golfseek.playing export-manual`. Until that change, shots and the hole index follow the draft. Launch numbers in `bag.json` are named assumptions in meters. Lie adjustments stay off unless that block is enabled. Dispersion clouds and aim scores are draws under the stated noise, not a measured pattern and not a claim about the right club.

## D64 — First shot start on the tee polygon (T67)

`tee_first_shot_start` in `golfseek.features_holes` returns a course-CRS easting/northing for the first shot on a hole, or `None` when that hole has no numbered `tee` polygon. The point lies inside the tee union (`representative_point`, then centroid when the centroid falls outside a concave tee). `SurfacePolygonLookup` must report class `tee` at the point; a short grid scan inside the tee bounds handles overlap with higher-priority classes. When a course sets `playing_features`, `write_course_shots_json` uses this tee start (see D68). Courses without that config still use the fairway-interior start. Holes 10–18 on the manual map stay without a tee start. Course `verified` flags stay false.

## D65 — First-shot aim at green centroid (T68)

`tee_first_shot_aim_azimuth_rad` returns aim from `tee_first_shot_start` toward the numbered `green` union centroid using `aim_azimuth_rad_from_projected_delta` (0° east, positive toward south). For courses with `playing_features`, `run_tee_assumed_shot_on_prepared` / `write_course_shots_json` use this aim plus the T69 carry search instead of `centroid_to_far_fairway_aim_azimuth_rad`. Courses without `playing_features` keep the far-fairway aim. Missing tee or green returns `None`. Course `verified` flags stay false.

## D67 — Front-nine tee shots in `tee-shots.json` (T70)

`write_tee_shots_json` in `golfseek.tee_shot_carry` writes `data/processed/<course>/tee-shots.json` using the configured `playing_features` map. Holes with tee, fairway, and green get one record from `choose_tee_shot_rest_along_green_aim`; others are listed in `missing_holes` without simulation. Sand Ridge has nine shots (holes 1–9) and holes 10–18 missing. Top-level and per-shot `assumptions` stay true and `verified` stays false. Generate with `python -m golfseek.tee_shot_carry --course sand-ridge`. The viewer-facing aggregate `shots.json` uses the same tee pipeline when `playing_features` is set (D68).

## D68 — `shots.json` follows the tee pipeline when `playing_features` is set (T71)

`write_course_shots_json` in `golfseek.assumed_shot` calls `run_tee_assumed_shot_on_prepared` when the course config names `playing_features`. Only holes with tee, fairway, and green on that map are simulated; others go in `missing_holes`. Sand Ridge `shots.json` holds nine front-nine records with tee starts and green aim plus the fairway-constrained carry from `choose_tee_shot_rest_along_green_aim`. The file note states tee polygon start, green centroid aim, and that the result is not a measured flight. Courses without `playing_features` keep the fairway-interior start and far-fairway aim (D33). Regenerate with `python -m golfseek.assumed_shot --course sand-ridge --shots`. `verified` stays false.

## D67 — Hole index follows the hand map (T72)

`python -m golfseek.holes_index --course sand-ridge` uses `course_features_path` (D36), so Sand Ridge `holes.json` is built from `features-manual.geojson` when `playing_features` names that file. Holes 1–9 get fairway union area, centroid, and attached polygon counts from the hand trace only. Holes 10–18 still have one index row each but no fairway geometry and no invented centroid—only empty attached counts. The computer map `features.geojson` and `trace-model-draft.geojson` are not inputs to this write. `verified` stays false.

## D69 — Viewer features are a materialized hand map (T73)

`python -m golfseek.publish --course sand-ridge` links terrain artifacts from `data/processed/sand-ridge`, then `install_playing_features` replaces `viewer/public/courses/sand-ridge/features.geojson` with a byte copy of `features-manual.geojson` and writes `features-source.json` pointing at that course file. When publish would symlink `features.geojson` to the processed computer map, the symlink is unlinked first so `data/processed/sand-ridge/features.geojson` and `courses/sand-ridge/features.geojson` are never overwritten by the hand export. Mayfield still has no viewer `features.geojson` (D38). `verified` stays false.

## D70 — Next-tee offer uses hand-map tee starts only (T75)

`CourseRuntime.tee_points` in `golfseek.play_server` fills the next-tee lookup from `tee_first_shot_start` on the configured `playing_features` GeoJSON (D64), not from tee-polygon centroids and not from the computer map. Holes without a numbered tee polygon are omitted, so finishing hole 9 on the green offers hole 10 with `tee: null` and the note `Hole 10 has no tee polygon. Click a start.` Holes 1–8 still offer the next hand-traced tee coordinates. Course `verified` flags stay false.

## D66 — Tee-shot carry search along green aim (T69)

`choose_tee_shot_rest_along_green_aim` in `golfseek.tee_shot_carry` tries a handful of launch speeds derived from flat vacuum carry at fractions (0.45–1.2) of the horizontal tee-to-green distance, using the shared `ASSUMED_LAUNCH_ANGLE_DEG` (12°) and `simulate_shot_to_rest` with `flight_dt_s` ≈ 0.02. Among rests on `fairway` or `green`, it picks the point closest to the green polygon; if every candidate misses those classes, it deprioritizes `water` and `bunker` before other lies, then tie-breaks by distance to the green (D71). Results are labeled assumptions; `bag.json` carry targets are not edited. Club selection stays in T78.

## D71 — Tee-shot carry search deprioritizes hazards (T76)

The carry picker ranks candidate rests in three tiers: `fairway` or `green` first, then any other class except `water` and `bunker`, then `water` or `bunker` last. Within a tier it still prefers the rest closest to the green polygon, so a nearer hazard does not beat a farther fairway. Each record includes `water: true` when the chosen rest class is `water`, and the per-shot note appends `Chosen rest is in water.` Holes 8 and 9 on the hand map still expose water through polygon geometry and through rests when no better tier exists; nothing hides hazard classes.

## D74 — One planned second shot from the tee-shot rest (T79)

When the first tee-shot rest is not on `green`, `choose_second_shot_from_first_tee_shot` in `golfseek.tee_shot_carry` runs the same carry search and D71/D72 ranking from that rest toward the hole's green centroid. The returned record has `shot: 2`, starts at the first rest, and keeps `assumptions: true` and `verified: false`. A first rest already on the green yields no second shot. Club labeling reuses D73; `tee_distance_to_green_m` is copied from the first shot when present.

## D76 — Rest distance to the green on tee shots (T81)

Each tee-shot record’s `distance_to_green_m` is the horizontal distance in the course CRS (`horizontal_crs`) from the rest easting/northing to the hole’s numbered green polygon (`numbered_green_union`), computed with Shapely `polygon.distance(point)`. A rest inside the green is 0; an outside rest uses boundary distance, not centroid span or scorecard yardage. `tee_distance_to_green_m` when present remains the tee-to-green measure for carry search; it is separate from the rest distance. Implementation: `horizontal_distance_to_green_m` in `golfseek.tee_shot_carry`.

## D77 — Shared tee-aim parity fixture (T82)

`tests/fixtures/tee_aim_parity.json` records one synthetic tee point, green centroid, and `aim_azimuth_deg_from_east` under `aim_azimuth_rad_from_projected_delta` (0° east, positive toward south). A minimal `features` FeatureCollection lets `tee_first_shot_aim_azimuth_rad` hit the same number. Check with `pytest tests/test_tee_aim_parity.py`. Test-only geometry; not Sand Ridge.

## D78 — Tee-start lie on tee shots (T83)

Each `shot: 1` record in `tee-shots.json` stores `start.elevation_m`, `start.vertical_datum` from the prepared `manifest.json`, and `start.slope` from `lie_at` / Horn gradients on the 1 m analysis grid at the traced tee point. Nodata elevation or an incomplete Horn neighborhood skips the hole (adds to `missing_holes`) instead of inventing height. Second-shot starts are unchanged. Regenerate with `python -m golfseek.tee_shot_carry --course sand-ridge`.

## D79 — Tee-shot rest surface summary (T84)

`write_tee_shots_json` adds top-level `tee_shot_rest_summary` from `summarize_tee_shot_rests`: counts of `shot: 1` rest `surface_class` values (one per simulated hole), plus explicit `water` and `bunker` tallies alongside the full `counts` map. The summary note states these are assumed tee-shot rests, not a measured pattern and not a search result. Second-shot rests are excluded. Regenerate with `python -m golfseek.tee_shot_carry --course sand-ridge`.

## D80 — Front nine documented as the playing map (T85)

Sand Ridge **`playing_features`** is `features-manual.geojson`. **Holes 1–9** of that GeoJSON are the **playing surface** for index, publish, `shots.json`, and `tee-shots.json`. **Holes 10–18 are not traced** on the hand export. `trace-model-draft.geojson` and `courses/sand-ridge/features.geojson` **stay on disk**; they are not the playing path and must not be deleted to “simplify” the tree. `docs/HOLE_COVERAGE.md` records that the first assumed shot starts on the tee, aims at the green, and prefers a fairway or green rest close to the green, and that the result is not a measured flight and not a search result. Course `verified` flags stay false (see D63, D69).

## D81 — Viewer draws published `tee-shots.json` for holes 1–9 (T86)

`python -m golfseek.publish` includes `tee-shots.json` when present under `data/processed/<course>/`. The viewer loads it via `viewer/src/teeShot.ts`, prefers each hole's **`shot: 1`** record over `shots.json` for holes 1–9, and draws tee markers, an aim line, carry path, and rest from stored easting/northing (panel rest coords do not follow the exaggeration slider). Holes 10–18 list `missing_holes` only; no path is invented. Regenerate tee shots with `python -m golfseek.tee_shot_carry --course sand-ridge` then republish.

## D82 — Round panel loads stored tee start and aim on demand (T87)

The Round panel **Use tee shot** button (`viewer/src/roundTeeShot.ts`) copies the selected hole's stored tee start and aim line point into round start/aim samples on the analysis grid. The shot is **not** auto-fired. Holes **10–18** show a message to click a start because the hand map has no tee. After a load, terrain clicks or **Use click as start/aim** that change those coordinates set last-action lines labeled **override** and clear the stored anchor. Hole or course changes clear the anchor.

## D83 — Regression test keeps computer and draft maps on disk (T88)

`tests/test_publish.py::test_sand_ridge_computer_map_beside_hand_map` guards the Sand Ridge layout after the hand-map switch: `playing_features` remains `features-manual.geojson`, `courses/sand-ridge/features.geojson` and `trace-model-draft.geojson` stay present, the computer GeoJSON is not byte-identical to `features-manual.geojson`, Sand Ridge `verified` stays false, and Mayfield’s viewer tree still has no `features.geojson`. This does not replace republish or `features_index` workflows; it only prevents accidental deletion or overwrite of the computer map while the hand export is the playing surface (D63, D69).

## D75 — Front-nine second shots in `tee-shots.json` (T80)

`write_tee_shots_json` appends one `shot: 2` record immediately after each successful `shot: 1` when `choose_second_shot_from_first_tee_shot` returns a plan (first rest not on `green`). The `shots` array stays flat and ordered by hole then shot number. Holes 10–18 remain only in `missing_holes`. Regenerate with `python -m golfseek.tee_shot_carry --course sand-ridge`.

## D73 — Tee-shot club labels nearest nominal carry (T78)

After the carry search picks `carry_m` and a rest, `attach_bag_club_to_tee_shot` selects the club in `courses/<id>/bag.json` whose `carry_m` minimizes absolute distance to that simulated carry. The record stores `club_id` and replaces `launch_assumptions.speed_m_s` and `launch_angle_deg` with that club's bag values. `carry_m`, rest coordinates, and rest class stay from the carry-search physics step; bag `carry_m` entries are never rewritten. When `bag.json` is missing, `club_id` is null, launch numbers stay from the carry search, and `launch_assumptions.bag_note` says so.

## D72 — Centroid aim offsets when no fairway or green along the direct line (T77)

When no launch speed along the tee-to-green centroid aim produces a rest on `fairway` or `green`, `choose_tee_shot_rest_along_green_aim` also simulates the same speed set at centroid aim plus or minus 3° and 6° (five offsets total, including 0°). Ranking stays D71/D66. The chosen record stores `aim_azimuth_deg_from_east` for the line actually used, `aim_offset_deg_from_green_centroid`, `centroid_aim_azimuth_deg_from_east`, and `aim_offsets_deg_tried` (`[0]` when the direct sweep already hit fairway or green). Trajectories that leave the prepared grid are skipped. This is a comparison under the assumed launch, not a recommended playing line.

## D63 — Front nine hand map is the playing surface (T65)

After `python -m golfseek.playing export-manual --course sand-ridge`, `playing_features` is `features-manual.geojson`. That export has tee, fairway, and green for holes 1–9 only; holes 10–18 are not copied from `trace-model-draft.geojson` or `features.geojson`. The computer map files stay on disk unchanged. `verified` stays false. Republish (T73) is required before the viewer overlay switches; regenerate `holes.json` with `holes_index` (T72).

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

`write_course_shots_json` in `golfseek.assumed_shot` loops holes 1–18 on the prepared analysis grid. When `playing_features` is unset, each hole with a numbered fairway union gets one deterministic shot with the shared **45 m/s** and **12°** launch and per-hole **aim** from `centroid_to_far_fairway_aim_azimuth_rad`. When `playing_features` is set (Sand Ridge manual map), only holes with tee, fairway, and green use the tee pipeline (D68). Holes without geometry are listed in `missing_holes` and omitted from `shots`. Output: `data/processed/<course>/shots.json` with top-level shared `launch_assumptions` plus a `shots` array in the same shape as `shot-hole-NN.json`. Generate with `python -m golfseek.assumed_shot --course sand-ridge --shots`. `verified` stays false.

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

## D43 — Round button hints share one helper (T89)

Disabled round actions use `viewer/src/roundHints.ts`. Server-needed controls treat `playServerOk === false` from the `/api/bag` probe as “local shot server missing.” Camera-only controls (orbit, eye, replay) never ask for the server; eye needs start and aim, replay needs a fired shot in the panel. A deduplicated summary line under the button row repeats the per-button hints.

## D44 — Play server offline banner (T90)

`playServerOfflineMessage(courseId)` in `viewer/src/roundHints.ts` is the single copy for button hints, the round-panel `#play-server-offline` error, and failed `/api/bag` or `/api/hole-book` requests. The viewer probes `/api/bag` on load; when it fails, `playServerOk` is false, green read and hole book notes are cleared, and hole book does not treat a failed fetch as an empty yardage list.

## D45 — Terrain clicks sequence start then aim (T91)

`viewer/src/roundClick.ts` reducers drive round start and aim from terrain clicks. The first in-grid click sets start and clears aim; the next sets or replaces aim. Out-of-grid samples (pixel indices outside the manifest or nodata elevation) leave round points unchanged. **Use click as start** and **Use click as aim** call the same grid check and override only that field. The round panel still shows coordinates from `startPoint` / `aimPoint` without extra controls.

## D46 — Fire shot busy, error, and result lines (T92)

`viewer/src/roundFire.ts` holds the fire-button label (`Fire shot` / `Firing…`), `shouldIgnoreFireShotClick` (busy plus existing T89 disables), and `playedShotResultLines` for carry, rest coordinates, surface class, elevation, and slope. A failed `/api/shot` stores copy in `fireShotError`, rendered as `#fire-shot-error` until the next fire attempt, separate from other round status messages. The assumption warning in the round panel is unchanged.

## D47 — Play from here and drop state (T93)

`viewer/src/roundPlayDrop.ts` copies the last fired rest into the round start via `applyPlayFromRest` / `startSampleFromPlayedRest` (WGS84 from the manifest CRS, grid row/col from rest local XZ). The status line uses `PLAY_FROM_REST_MESSAGE`; the button stays disabled with the T89 “Fire a shot first” hint until `playedShot` exists. **Drop** posts the clicked analysis-grid point only after the server accepts `/api/drop`; success moves start and sets `DROP_SUCCESS_MESSAGE`. Failures and an offline server keep copy in `dropError` (`#drop-ball-error`) and restore the prior start so the UI does not pretend the server recorded a move.

## D49 — Green read and hole book readouts (T95)

`viewer/src/roundGreenBook.ts` formats green-read notes (`formatGreenReadNote` shows grid drop along downhill azimuth or the server’s not-on-green message) and hole-book lines (`formatHoleBookPanel` / `formatHoleBookNote` list only holes with a non-null `tee_to_green_m`, sorted by hole number). Failures and an offline play server use `#green-read-error` and `#hole-book-error` with the same `playServerOfflineMessage` copy as T90; they stay until the next attempt on that control. Success clears the matching error; a failed hole-book fetch clears the note so an empty list is not shown.

## D50 — Round camera modes (T96)

`viewer/src/roundCamera.ts` owns `CameraView`, `reduceCameraView`, and the shared `EYE_HEIGHT_M` (1.7) plus `replayCameraPose` geometry. Eye height samples `localGroundYOffset` on the 1 m analysis grid at the round start; the render mesh exaggeration scaler does not move the camera. Replay builds ground-height samples along `buildShotPathPoints` for the last fired shot. `formatCameraModeNote` drives `#camera-mode-note` under the round buttons so Orbit camera returning to the whole-course view is explicit. Orbit camera is always enabled; eye and replay stay gated by the T89 hints.

## D51 — Map pane pointer events and panel stacking (T97)

The Three.js canvas lives only inside `main .map-pane` in `App.tsx`. `main` uses `pointer-events: none` and `z-index: 1`; `.map-pane` uses `position: absolute; inset: 0` and `pointer-events: auto` so terrain clicks stay in the map cell. On wide layouts the control `aside.panel` uses `z-index: 2`, `isolation: isolate`, and `pointer-events: auto` so round buttons stay above the map where the grid places them side by side. Canvas sizing rules target `.map-pane canvas`, not the whole document.

## D62 — Orbit framing vs mode commands (T108)

`reduceCameraCommand` in `viewer/src/roundCamera.ts` returns the same `CameraView` object when an orbit action arrives while already orbiting, so unrelated panel updates that only clear eye or replay do not force a React state identity change. Intentional reframes stay on `orbitFrameSeq` bumps (reset view, hole frame with polygons, top down) and on manifest or `topDown` changes that accompany those flows—not on every `cameraView` update. `CameraRig` enables OrbitControls from `cameraView.mode` separately from the frame effect. Returning from eye or replay to orbit runs once through the reducer without bumping `orbitFrameSeq`; the user’s last orbit pan and zoom persist until reset, hole frame, or top down.

## D61 — Narrow layout map first (T107)

Below 800 px width, `.app` is a single column with `grid-template-rows: minmax(50vh, 1fr) minmax(0, 1fr)`. `main` uses `order: 1` and `.panel` uses `order: 2` so the map pane is on top with at least half the viewport; `.panel-body` keeps `overflow: auto` so controls scroll in the lower row without the canvas overlapping buttons. Hole framing, reset, and other map-local controls stay on `.map-pane`; DOM order in `App.tsx` is unchanged.

## D58 — Round start and aim map markers (T104)

`viewer/src/roundMapMarkers.ts` places start and aim pins from each `Sample`’s `xEast` and `zSouth` on the 1 m analysis grid, with Y from `localGroundYOffset` inside the exaggerated terrain group (same rule as shot traces). A line and an `Html` distance label use the play-server `distance_m` when both points are set. Clearing `start` removes all markers. Green is start; blue is aim. `RoundMapMarkers` in `roundMapMarkersLayer.tsx` renders inside the existing `scale={[1, exaggeration, 1]}` group in `Terrain.tsx`.

## D59 — Map hole switcher (T105)

`viewer/src/holeMapSwitcher.ts` lists holes 1–18 for a compact control on `.map-pane` (`#map-hole-switcher`), separate from the panel’s assumed-shot `<select>` which still offers **All holes**. Availability comes from published polygon `hole` properties only; holes without polygons use `formatMapHoleSwitcherLabel` with **unavailable**, stay selectable, and reuse T100’s `#hole-not-on-map` empty state. `applyHoleOverlaySelection` handles clicks—no shot is fired. Unavailable holes show a small dash under the number; the full unavailable wording is in `aria-label` and `title`.

## D60 — Round last-action status (T106)

`viewer/src/roundLastAction.ts` formats a single `#round-last-action` line directly under `.round-controls`. `App.tsx` stores the latest `RoundLastAction` until the next qualifying event: simulated shot fired, drop recorded, play-server probe or blocked action when offline, ignored off-grid click, or an intentional camera change (orbit, eye, replay, reset, top down, north compass, keyboard pan/zoom, hole framing). Copy names assumptions where needed and does not claim measured flight. Fired-shot and drop error paragraphs stay separate; this line is summary only.

## D57 — Keyboard orbit shortcuts (T103)

`viewer/src/orbitKeyboard.ts` maps arrow keys to pan steps in the local east–south frame (north is −Z), `−` / `=` to dolly zoom within `orbitZoomLimits`, `R` to the same whole-course reset as **Reset view**, and `Escape` to orbit camera (clears eye and replay). Shortcuts are ignored when focus is in an `input`, `select`, `textarea`, or a `contentEditable` node. Pan and zoom nudges apply in `CameraRig` with the same `clampOrbitPanTarget` bounds as wheel pan. Copy lives in `#map-keyboard-shortcuts` on the round panel via `MAP_KEYBOARD_SHORTCUTS_NOTE`.

## D56 — Map compass and north-up heading (T102)

`viewer/src/orbitHeading.ts` defines clockwise heading from north in the local east–south frame (north is −Z). `orbitHeadingDegFromNorth` reports orbit rotation; `northUpOrbitPose` snaps the camera to the default north-up bearing while keeping the OrbitControls target fixed. `northUpObliqueOffset` is shared with `courseOrbitFrame` / `holeOrbitFrame` so oblique framing and heading zero match. Top down sets `camera.up` to `(0, 0, −1)`, locks polar angle near straight down, and reframes the selected hole polygons or the full grid when toggled (`orbitFrameSeq`). The `#map-compass` control on `.map-pane` rotates with the heading and resets north on click without panning the target.

## D55 — Orbit zoom and pan limits (T101)

`viewer/src/orbitClamp.ts` derives `analysisGridBoundsXZ` from the published manifest width, height, and spacing only. `clampOrbitPanTarget` pins the OrbitControls target inside that east–south box; `CameraRig` shifts the camera by the same delta when clamping so pan does not drift off the course. `orbitZoomLimits` sets `minDistance` from grid spacing and `render_spacing_m` (stay outside the mesh) and `maxDistance` from the same perspective `courseOrbitFrame` distance as reset view so wheel zoom cannot pull past a whole-course view. `Terrain.tsx` wires those limits on `OrbitControls`.

## D54 — Hole picker reframes orbit on polygons (T100)

`boundsFromSurfacePolygons` and `holeOrbitFrame` in `viewer/src/roundCamera.ts` build a local east–south bbox from the selected hole’s draped vertices, then apply the same FOV and minimum camera height rules as `courseOrbitFrame`. Choosing a numeric hole with polygons sets `orbitHoleBounds`, returns to orbit (clears eye and replay), and bumps `orbitFrameSeq` so the camera moves even when already orbiting. Holes with no matching polygons show `#hole-not-on-map` via `formatHoleNotOnMapNote` and do not bump the frame sequence, so the view does not snap to the mesh origin. **All holes** and **Reset view** clear `orbitHoleBounds` and frame the full manifest extent. Exaggeration still scales only the render group; reported coordinates are unchanged.

## D53 — Reset view and course orbit framing (T99)

`courseBoundsCenter` and `courseOrbitFrame` in `viewer/src/roundCamera.ts` derive the default orbit target and camera pose from the published manifest width, height, and spacing only—no Sand Ridge constants. The camera Y stays at least 400 m above the unexaggerated ground target so orbit cannot sit under the mesh. **Reset view** (`#camera-reset`) sets orbit mode (clearing eye and replay), increments `orbitFrameSeq`, and reapplies that frame even when the user was already orbiting after panning. Orbit camera alone returns to orbit mode without bumping the sequence. Reported elevation, slope, and round coordinates are untouched.

## D52 — Collapsible control column (T98)

On wide layouts `.app` is a two-column grid: a fixed-width control column (`minmax(280px, 340px)`) and `minmax(0, 1fr)` for the map. Scrollable controls live in `.panel-body` with `overflow: auto`; the map stays in `main` regardless of panel scroll. **Hide controls** sets `panelCollapsed` via `layoutPanel.ts`, adds `app--panel-collapsed` / `panel--collapsed`, and shrinks the column to 52 px while hiding `.panel-body`. `TerrainView` is not unmounted and course sampling is unchanged—only layout classes toggle.

## D48 — Dispersion cloud and compare aims (T94)

`viewer/src/roundCloudGuide.ts` formats the cloud summary (`formatCloudSummary` states separate 50% / 90% disks per mode and that draws are not a measured pattern), surface mix (`formatSurfaceMixNote`), and every ranked aim line (`formatGuidePanel`). `/api/cloud` and `/api/guide` failures stay in `cloudError` (`#shot-cloud-error`) and `guideError` (`#aim-guide-error`) until the next attempt on that control; they are not mixed into the general round status line. A shared `busyAction` keeps fire, cloud, and guide button labels accurate while requests run. Success on one clears the other overlay result so the map matches the latest action. Missing start or aim still use the T89 button hints.

## D15 — Default overnight model is composer-2.5

This Cursor CLI build rewrites the slug `composer-2` to `composer-2.5`. `cursor-agent --help` documents parameter overrides only inside that id: `context`, `effort`, and `fast`. There is no separate reasoning flag. `cursor-agent models` on this machine requires a login, so the account catalog could not be listed. The unattended default is therefore `composer-2.5` with no extra parameters. Pass `--model` to override. The script rejects parameter keys the help text does not document.

## D84 — Local shot API and one start command

`python -m golfseek.dev --course <id>` starts `golfseek.play_server` and the Vite dev server, and stops both together. `GET /api/health` returns course id, grid size, and model id. Errors are JSON with `code`, `message`, and `error`. The Vite proxy writes that same JSON when port 8765 is down. The golfer-facing copy is "Shot simulation is offline." Shell commands stay in `playServerDeveloperHint` and the diagnostics panel.

## D85 — Ballistic flight beside the vacuum solver

`golfseek.ballistics` integrates a point mass with semi-implicit Euler, quadratic drag (Cd 0.13), and Magnus lift (Cl = min(0.34, 0.40 × spin parameter)). Spin decays with a 20 s time constant. A displayed shot uses dt 0.004 s; dispersion uses 0.01 s. These coefficients are constant values in the published range for a dimpled ball, chosen so a calm driver near 80 m/s can approach a 310-yard carry. They are not a personal calibration. Vacuum functions in `golfseek.projectile` are unchanged. Water and wetland contacts stop the ball and record a penalty. A surface check factor reduces horizontal speed after impact because the point mass does not resolve backspin check-up. Nodata aborts the shot.

## D86 — Player caps and heuristic strategy

`players/default.json` stores the golfer's stated carry distances. See D97. Ball speed is solved on a calm flat reference and clamped in player mode before integration. If wind or slope still exceeds a maximum, the result sets `limit_exceeded` and keeps the full path. Strategy cost is `1 + expected penalty strokes + expected strokes remaining`, with conservative, balanced, and aggressive penalty weights. It is a heuristic, not strokes gained.

## D87 — Scorecard file and Square discrepancy

`courses/sand-ridge/scorecard.json` was transcribed on 2026-12-07 from the club scorecard page. Women's slope and rating cells were empty. Back-nine Square hole cells sum to 2956 while the page prints IN 2958 and a course total of 5890. No hole yardage was edited to close that 2-yard gap. Mapped tee-to-green distances are reported separately and do not move polygons.

## D88 — Full hand trace, pin, lie, and dispersion

The 2026-12-07 export of `features-manual.gpkg` includes tee, fairway, green, and rough for holes 1–18. That file is the playing surface. `verified` stays false. The computer map and trace draft stay on disk. D69 recorded an earlier export that stopped at hole 9.

Each hole's pin defaults to an interior point of its green union. A move is stored in `data/local/pins.json` only when it still lies on that green. These are placed markers, not a club pin sheet. Strategy distance and aim use the pin. Fairway targets are points along the start-to-pin line that land on the fairway.

Strategy cost stays `1 + penalty + strokes remaining`. Green is the best rest, then fairway, with closer better inside that band. Rough is about 150 m of fairway progress worse. Water adds a penalty and can still occur. It is a heuristic, not strokes gained.

Simulate draws a ballistic dispersion with a new seed each time and highlights the sample nearest the median carry. The lie under the ball scales speed and aim spread before integration: fairway and tee are full, rough is about 90 percent, and bunker is lower with a little extra launch angle. Those scales are assumptions, not a fitting. A water lie is a penalty and is not launched.

## D89 — Dispersion arcs and a shot-by-shot caddie

Rest regions are closed rings between the inner and outer distance of a percentile band, with left and right bearings measured from the ball. A gap of at least 18 m along distance splits a short shot from a full one, and each piece is labeled with its share of the draw and its yard band. The map draws the 50% and 80% rest arcs. The highlighted path stays the sample nearest the median carry.

AI Caddie still uses the same heuristic cost. It ranks clubs with a coarse sample, then draws one fuller cloud for the winner. Take this shot moves the ball to that highlighted rest and asks again. On the green it stops because putting is not modeled. In the water it stops and does not invent a drop.

## D90 — Partial wedges, a picked rest, and a round score

Each club's entered yards apply only to that club. A wedge can be aimed from about 5 yards to its max carry, and that request solves a slower ball speed instead of the full typical swing. The dispersion ceiling is the intended carry plus the club's carry spread. A full swing is not offered when the target is more than about 30 yards inside its typical carry. Aim offsets stay on full swings. The partial length is an assumption, not a measured gapping.

A click on a rest plays that sample. The highlighted rest stays the sample nearest the median carry. The hole summary lists the shots that were actually chosen. On the green, the score adds one putt within 6 yards and two otherwise. Those putts are an assumption, not a green read.

The round walks holes 1–18 with the same recommendation. An execution rate plays the highlighted rest; otherwise it draws a rest from the cloud. A miss tendency shifts the mean of that cloud. Water is a penalty replayed from the same lie. A hole without the green after 8 shots is unfinished and is not given a guessed score. `verified` stays false.

## D91 — Finder bands use the submitted launch and weighted sample (T109)

Pass the raw dispersion cloud, including local launch X and Z in meters, to observation weighting. Build landing and rest arcs once from the weighted draws. The public shot payload omits the origin needed for this calculation. A default origin at the northwest pixel made the bands depend on where the hole sat in the course grid.

Finder keeps its response separate from Shot Lab, caddie and round state. The key includes the course and submitted inputs. A delayed default pin cannot change the active search aim. The terrain draws rest dots and bands without requiring a representative shot. Finder uses a panel legend because labels anchored on nearby arcs obscured each other and the dots. The 50% and 80% values describe marginal distance and bearing bands. They do not establish joint containment or field accuracy.

## D92 — Group membership and map coverage (T110–T113)

Finder keeps the submitted launch, observation and seed separate from the found position. A found marker is a draft until the golfer saves it. The local server checks course and valid terrain. Search weights are conditional on the observed miss and the assumed player. The UI reports completed trajectories separately from the resampled draws. Repeated draws can coincide.

For the new map, split supported gaps of at least 18 m in range and then across the intended line, with at least three draws and 12% of all draws on each side. Rank groups by count, then mean distance and lateral position. Show an observed central rest from each group. Select nested sets by median-scaled distance from the group center, include ties, buffer their convex hulls by 0.5 m for flights or 0.025 m for putts and count points inside the serialized rings. Sparse means fewer than 12 distinct positions. Core, outer ring alone and outside sum to the group total before rounding. Older 50/80% arcs remain available for existing simulation views. All coverage is empirical model coverage.

## D93 — Compare completed pairs and keep actual trials (T117, T124–T125)

The mapped tee and current pin anchor both plans. The scorecard tee selector changes printed yards only. The 2-iron is in the default bag at the stated 230-yard carry. See D97. Plan hole can still edit that carry. Club, carry, lateral spread, mishit probability and aim offset apply to the opening shot. Swing seeds match across plans by trial and swing number. Later shots share a nearest-carry policy, adjusted for the new lie with partial wedges in 5 yd increments. Wind and the saved player influence both. Unknown surfaces retain their own classification. Water or wetland costs a stroke and a replay from the previous position. Stop after eight swings. Only a rest on the chosen green qualifies for putting.

The individual mean, nearest-rank 90th percentile, worst score and over-par fraction use finished trials. Penalty frequency uses all trials. Mean paired gain for A is the average of B minus A where both finished. The displayed standard error quantifies sampling variability in those differences. It omits model error. No professional reference player is implied. The default map selects a real trial closest to each plan's mean. Each selected step can request 64 conditional outcomes from its own start, club and seed. These draws answer a different question from the score distribution. Keep endpoint-only picks honest when no path was recorded.

## D94 — Putting and performance boundaries (T114–T123, T126)

The default putting assumption stays one putt within 6 yd and two beyond. A dashed line shows the direction. Individual putts are opt-in for comparisons. The experimental roll uses the 1 m analysis grid, surface friction, energy for the elevation difference, assumed normal variation of 10% in pace and 1.5° in aim, and a 5 cm capture radius below 1.1 m/s. A missed putt can leave the green. Stop after five putts or if terrain samples are missing. Keep incomplete trials unscored. These parameters are scenarios with no measured green speeds or surveyed cup-scale slopes.

The runtime owns projected greens and surface geometry. Read overrides on each request. Score candidates without retaining display paths and calculate the winner's cloud separately. Display dots share an instanced mesh with a mapping back to the original indexes. Viewer exaggeration never enters scoring, elevation sampling or profile distances. The viewer checks course and grid before enabling local actions. The browser check restricts POST routes and redirects finds into its temporary profile.

## D95 — Choose the tee line before scoring and retain unmapped misses (T127)

This updates D93. The default in Plan hole is Fairway first. Compare with Pin line using the same club and apply any manual adjustment to the selected direction. Each plan starts with 64 draws at seed 314159. Screen directions within 45° either side of the pin in 0.5° steps by rotating actual first-contact and rest locations around the tee. Resimulate a promising direction with the wind and terrain, allow one correction and compare the simulated candidates. Without a mapped fairway or usable starting sample, fall back to the pin line. Caddie uses its own smaller candidate budget for full swings on the tee.

The heuristic weights first contact 25% and rest 75%. The selected hole’s fairway costs zero, its green −0.3, ordinary misses 1, deep rough 1.5, sand 2 and water or unknown ground 4. Reward clearance inside that fairway at the median finish. Weight remaining distance more heavily for driver than for other clubs. These are preferences, not calibrated stroke values. A club can still fly beyond the playable area. The viewer flags a poor center and compares carry with mapped pin distance. The target ring is the component-wise median of the simulated finishes. Keep the planning sample stable across replays and use separate paired trials for the score table. Never move the shot dots to fit a chosen target.

An unknown final rest adds one penalty stroke in simulated play. Preserve the original endpoint for replay, surface counts and recovery. Start the next shot at the closest point in projected meters on the course-wide union of mapped fairways, rough, deep rough, bunkers, tees and greens. Respect water overlap precedence. Retry 1 mm inside the boundary if roundoff leaves the point unplayable. Without a valid drop and terrain height, leave the trial unfinished. Water and wetlands still cost one stroke and a replay from the prior position.

## D96 — Plan from every simulated lie (T128)

Auto plan minimizes estimated strokes to finish among a bounded set of finalists. The earlier paired comparison keeps its tee presets and nearest-carry follow-ups. Auto plan uses the golfer's current bag, including unsaved range, bias and dispersion edits. Driver is tee-only. Screen full swings, layups and wedge lengths at one-degree intervals within 45° of the bias correction, plus the direct pin line. Use 48 common projected outcomes per line. Recheck up to four clubs, alternative lines and a local ±3° adjustment using 32 ballistic draws per finalist at a fixed seed. Carry spread scales speed variation via an approximate square-law range relation. Other modes keep the earlier speed variation.

Score green finishes with standard assumed putts. Solve the expected cost of replaying water from the same lie, including the swing and penalty. Apply D95 drops and their penalty before evaluating the next shot. For each remaining lie, compare projected follow-ups with 16 draws per line. These cheaper projections estimate range from club distances, lie scales, bias and wind. They approximate later strokes using remaining distance and lie. Missing integrations incur eight additional strokes in ranking. Discard lines with no usable non-water outcomes. The search cannot guarantee a globally optimal strategy.

Use the full dispersion for planning. Execute separately at the round simulator's execution rate by playing the median carry of nine new draws, otherwise a single random shot. The golfer sees one possible route and can rerun it with a different seed. Replan from each changed position. The gold sight marker uses the intended bearing at the median finish distance capped at pin distance. Keep the median finish, selected shot path and simulated score separate from this aim and the estimated strokes.

## D97 — Stated bag carries

The default bag is the golfer's stated full-swing carry, in yards. Driver 280, up to 300. 3-wood 255, up to 265. 2-iron 230, up to 240. 4-iron 220. 5-iron 205. 6-iron 190. 7-iron 175–180. 8-iron 165–170. 9-iron 155–160. Pitching wedge 140–145. 50° 125–139. 54° 115. 58° 105. The low end of a range is the typical carry and the high end is the max. A single number is both. This replaces the earlier 310-yard driver cap and the provisional 210-yard 2-iron preset.

The 5-wood and 4-hybrid are not in this bag. The 2-iron is. Wedge ids stay `gap_wedge`, `sand_wedge`, and `lob_wedge`; the names are 50°, 54°, and 58°. Any shot from the 5-yard partial floor through the 58° carry uses only the 58°. Total yards add the calm-flat roll so the stated carry is reachable. That roll is not a measured total. `courses/sand-ridge/bag.json` stays the older three-club launch assumption in meters.

## D98 — Value landing positions by estimated strokes remaining

A zone's value estimates the strokes a golfer needs to hole out from a position in that zone. Lower is better. Report the chance of reaching the zone from the current lie separately. A longer hitter may have more options even when both golfers prefer the same approach angle.

Tree heights are unknown. A mapped tree crossing indicates possible obstruction and cannot establish whether a shot clears the canopy. Model-derived zones are planning estimates only. Do not use them as training data or evidence of real-world accuracy.

## D99 — Compare reachable landing cells within a shot stage

Use a pin-anchored lattice with a default 6 m step. Limit cells to a 50 m buffer around the tee-to-pin line, numbered fairway and green. Require valid analysis terrain across the cell and mapped playable ground throughout each best cell. Compare the representative point's estimated strokes remaining with the median across scored reachable cell centers. Water and unmapped rests have no continuation estimate.

For each zone report the highest simulated finish fraction among individual club and aim combinations, using 512 seeded flat projections per line. This is a planning estimate for that line. Driver scenarios scale carries, totals and spread across the bag in proportion to driver total, holding bias and mishit rates fixed. Later stages follow the own-bag leading target. Greenside reuses the final shot's samples within 40 m of the pin.

## D100 — Opt in to position scoring per planner request

Use `position_model: "position_value"` to score playable off-green finishes after resolving penalties. Keep `"preview"` as the default and fall back to preview for individual unavailable estimates. Both modes share the preview screen, clubs and 16 draws. Position scoring tests follow-up aims at 2.5° and 10° either side of the pin line as well as the preview's 0°, 5° and 15°. Its estimate for a position is therefore never above the preview's, and the modes differ only where an added aim finds a better line, such as one between hazards. Until this change the aims were identical and the modes always agreed. Projected hazard shares explain the decision and add no strokes.

Compare preserves each plan's opening club and manual offset. In position mode, automatic fairway aim competes with the pin bearing, while explicit pin aim stays fixed. Water replays reuse the opening plan. Subsequent lies use the position-aware planner, which can take longer across many trials.

## D101 — One entry view over the map, and Spot View stays manual

The viewer opens on a landing view with four choices. `viewer/src/entry/appView.ts` holds the current view (landing, briefing or tools) and decides which overlays may be drawn and whether map clicks edit anything. `App.tsx` applies the result. The terrain stays mounted behind every view. The URL does not record the view, so a reload returns to the landing view. `?course` and `?dev` still work.

Every hole control uses `applyHoleOverlaySelection`. An overlay is drawn only when its own hole matches the selected hole and the open view. The briefing takes the tool drawer's place, and map taps there can pick a zone but cannot place a ball or change a plan. Leaving the tools closes their panels, so an unsaved comparison is lost. Saved strategies are kept.

Top-down framing leaves room for open panels. It moves the camera only and does not change positions, distances or the analysis grid. In 3D a panel can still cover part of a hole.

Spot View shows a golfer's photo beside the briefing for the shot they choose. It does not work out where the photo was taken or line up targets with it. Its route drawing is a separate diagram. Photos stay in the browser. Placing targets on a photo would need a measured camera position and direction, which the viewer does not have.

## Green reader v1 — Separate exploratory reads from scored replays

Use the existing green-read POST with ball and cup objects for the inverse
solver. Keep the single-point walk and existing seeded planner roll intact.
Only an explicit Stimp setting on a practice cloud selects the inverse model.
Restrict the new solver to fully supported analysis cells, including every
cell crossed between samples. See GREEN_READER_API.md for bounds and units.

## Practice green isolation · 2026-12-30

Use the green.v1 inverse read for the explorer. Keep its Stimp, ball and cup local
even when launched alongside a comparison. A practice cup may differ from the saved
pin, so only detached preview coordinates leave the editor. Existing practice
clouds and scoring continue to use their own inputs.

## Shared conditions and simulated score edits · 2026-12-31

Keep one profile and tee picker in the top bar and one conditions editor per active planning surface. Duplicate wind and preference inputs made it easy to carry an invisible setting into a second tool. Show detailed candidate rates from the validated card once. Keep legacy summaries for responses without cards. Close rankings can change across samples, so label estimates and preserve the separate replay distribution.

Bulk projection saves fill unsaved holes only. Explicit single-plan saves remain available. Historical plans cannot inherit a new recommendation. Practice ball and cup edits are disposable. Entered putts replace the assumed count for a finished simulated hole and never append to the recorded round. Changing simulation settings or starting another simulation clears that in-memory run.

## Green layers and 3D replay · 2026-12-31

Use one terrain canvas for the map, shot replay and putting. The active hole's green.v1 coverage supplies the supported cells, downhill directions and contours. A close view uses the analysis heights at 1× and the course aerial for context. Colour and surface grain are display effects. The map, green book and 3D practice view share an assumed Stimp setting by course and hole for this session. Saved pins, shot physics and scores stay independent of practice edits.

Replay the selected simulation trial in order, preserving individual paths across drops and re-hits. Use simulation times when available. Untimed legacy paths have display timing only. A plan's sampled putt count has no corresponding coordinates. For a supported green finish, append one explicitly labeled practice read to the current pin. Single-shot replay stops at the shot finish. Neither path uses a temporary practice cup to complete a plan. Leave unsupported positions unset and let the golfer choose practice coordinates.

## iPhone app · 2027-01-01

Run everything on the phone in compiled Swift, with no server. A golfer can lose signal on a course, and the caddie has to answer within a couple of seconds. The Python stays the reference. `GolfSeekCore` reproduces NumPy's random numbers, so the same seed gives the same swings and answers can be compared exactly. After changing physics, strategy, putting, planner or finder code in Python, rerun `ios/scripts/export_course.py` and `ios/run-tests.sh`, then port the change.

The course pack is generated from `courses/<id>` and the prepared package, and stays out of git. Physics uses the 1 m grid and the 3D view draws a 3 m mesh.

Each golfer keeps their own shots, scorecard and plans on the phone. Water adds a penalty stroke to the count. Any score can be edited.
