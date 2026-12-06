# Tasks

The overnight orchestrator parses every `## T… — …` heading and the `- status:`, `- priority:`, and `- depends_on:` lines under it. Other headings are ignored. Status is `done`, `todo`, `in_progress`, or `blocked`. Lower priority numbers run first. An `in_progress` task runs before a `todo` task at the same priority.

`done` means the check listed on that task was actually run, or the artifact it names was inspected, as recorded in `docs/PROGRESS.md`. Do not mark a later task done from this file alone.

## T01 — Package, README, and course config shape

- status: done
- priority: 1
- depends_on: none
- milestone: B
- acceptance: Python package `golfseek` installs from `pyproject.toml`. README documents setup, raw paths, and commands. A course JSON requires an id and an explicit `verified` flag. Sand Ridge and Mayfield both load.
- test: `pytest` imports the package. Config files were read on 2026-12-06.

## T02 — National Map discovery without invented products

- status: done
- priority: 2
- depends_on: T01
- milestone: A
- acceptance: `python -m golfseek.discover --course sand-ridge` records the API response and local rasters. An empty or failed query stays empty.
- test: `data/processed/sand-ridge/discovery.json` from 2026-12-06 records HTTP 200, dataset `Digital Elevation Model (DEM) 1 meter`, and one 3DEP tile. The command was not re-run in the documentation session.

## T03 — Sand Ridge DEM and OSIP texture on disk

- status: done
- priority: 3
- depends_on: T02
- milestone: A
- acceptance: A 1 m 3DEP GeoTIFF is available to prepare. An OSIP export covers the working AOI and keeps a sidecar with the service extent and footprint names.
- test: The DEM symlink and `data/raw/sand-ridge/imagery/osip-export.tif` plus `osip-export.json` were listed on 2026-12-06. Footprint name `gea_2025` is recorded there. The export is about 2.58 ft per pixel, not a native 0.5 ft frame.

## T04 — Prepare the analysis grid

- status: done
- priority: 4
- depends_on: T03
- milestone: B
- acceptance: `prepare` mosaics and clips to the config AOI, refuses to upsample, writes float32 `elevation.bin`, `valid-mask.bin`, `terrain.tif`, `texture.png`, `hillshade.png`, `manifest.json`, and `qa.json`. Incomplete coverage exits 2. A `features.geojson` beside the config is copied when present.
- test: `pytest` (13 passed on 2026-12-06), including synthetic alignment, nodata exit 2, and upsample refusal. Sand Ridge `qa.json` shows 3100×2838, 1 m, valid fraction 1, elevations 346.43–393.62 m, direct DEM window read.

## T05 — Coordinate contract and height sampling

- status: done
- priority: 5
- depends_on: T04
- milestone: B
- acceptance: Pixel centers, north-to-south rows, south-positive Z, international yard and foot, NAD83/UTM round trip, flat and sloped samples, and nodata refusal are tested. The viewer uses the same bilinear rule and a documented NAD83-to-WGS84 step.
- test: `tests/test_grid_and_sample.py` passed inside the 13-test run. Viewer logic was read in `viewer/src/geo.ts`.

## T06 — Sand Ridge browser viewer

- status: done
- priority: 6
- depends_on: T05
- milestone: B
- acceptance: The viewer loads a prepared course, orbits, zooms, pans, toggles top-down and orthophoto/hillshade, shows north, click-inspects the analysis grid, draws an east-west profile, and shows a missing-course error instead of fake terrain. Exaggeration does not change the reported elevation.
- test: `cd viewer && npm run build` succeeded on 2026-12-06 (`tsc --noEmit` and Vite). Interactive clicking was checked in the earlier terrain session and is described in the README checklist; it was not repeated in a browser while writing these docs. The files the app loads are present under `viewer/public/courses/sand-ridge/`.

## T07 — Publish processed terrain into the viewer

- status: done
- priority: 10
- depends_on: T06
- milestone: B
- acceptance: One command copies or symlinks the viewer files from `data/processed/<course>` to `viewer/public/courses/<course>` (manifest, elevation.bin, valid-mask.bin, texture.png, hillshade.png, qa.json, discovery.json, and features.geojson when present). README states that command. Generated payloads under `viewer/public/courses/` are gitignored the same way other terrain binaries are. Existing Sand Ridge files keep loading.
- test: A unit or fixture test publishes a tiny prepared course into a temporary viewer directory and checks the filenames. Then run the real command for `sand-ridge` and `npm run build`. Do not commit the large PNGs or binaries.

## T08 — Shared sampling parity fixture

- status: done
- priority: 20
- depends_on: T05
- milestone: B
- acceptance: A small numeric grid is sampled by `golfseek.sample` and by the same cases expressed so the viewer formula can be checked without launching a browser (a checked-in expected table the TypeScript bilinear matches, or a tiny node assertion). Document the command.
- test: `pytest` plus the viewer check. Cases include a cell center, a bilinear midpoint, and a nodata neighbor.

## T09 — Unverified landmark notes for the working extent

- status: done
- priority: 30
- depends_on: T04
- milestone: A
- acceptance: A short note in `docs/PROGRESS.md` or a clearly labeled non-authoritative GeoJSON records the published clubhouse check (−81.205, 41.535) and what the current imagery metadata can support. It does not assign hole numbers and does not set `verified` to true.
- test: Config `verified` is still false after the edit. The note states that 18 holes were not individually confirmed.

## T10 — Optional features overlay

- status: done
- priority: 40
- depends_on: T07
- milestone: C
- acceptance: If `features.geojson` is in the published course folder, the viewer draws polygons for the allowed classes and leaves them out of elevation. A missing file changes nothing else. Unknown classes stay visible as unknown rather than being dropped silently.
- test: Fixture GeoJSON with one polygon renders in a component test or a documented manual check, and a course without the file still loads. `pytest` still passes for the prepare copy path if you add a fixture assertion.

## T11 — Mayfield discovery record

- status: done
- priority: 50
- depends_on: T02
- milestone: A
- acceptance: `python -m golfseek.discover --course mayfield` has been run and its `discovery.json` kept. The note says whether any 1 m DEM product was returned. No tile is invented if the API fails.
- test: `data/processed/mayfield/discovery.json` from 2026-12-06 records HTTP 200, dataset `Digital Elevation Model (DEM) 1 meter`, and one 3DEP tile (`USGS_1M_17_x45y460_…`). `pytest tests/test_mayfield_discovery.py` passes. Mayfield `verified` remains false.

## T12 — Mayfield rasters or a manual download blocker

- status: done
- priority: 60
- depends_on: T11
- milestone: B
- acceptance: Either Mayfield has a local DEM and imagery and `prepare` has written a QA report, or `docs/BLOCKERS.md` names the exact download URL from discovery and the directory to place it in, and this task is `blocked`. Do not download a county.
- test: `data/processed/mayfield/qa.json` from 2026-12-06 (3357×3349, 1 m, valid fraction 1, elevations 278.85–332.34 m). `pytest tests/test_mayfield_discovery.py`. Mayfield `verified` remains false.

## T13 — Trace one hole only if the imagery supports it

- status: done
- priority: 70
- depends_on: T10
- milestone: C
- acceptance: One hole has tee, green, and fairway polygons traced from permitted imagery, with the imagery date on the feature properties, or the task is `blocked` because the polygons would be a guess. Hole numbers come from the scorecard, not from counting fairways.
- test: GeoJSON validates, prepare copies it, and the viewer shows it. `verified` remains false.

## T14 — Person confirms the Sand Ridge extent

- status: blocked
- priority: 80
- depends_on: T09
- milestone: A
- acceptance: A person has checked all 18 holes against imagery and only then may set `verified` to true, with a note of the date and the imagery used.
- test: Do not do this in an agent session. Leave the task blocked.

## T15 — Slope diagnostic on the analysis grid

- status: done
- priority: 90
- depends_on: T04
- milestone: B
- acceptance: QA reports a slope summary (for example min, max, and a high percentile) computed from the analysis grid in meters. Nodata neighbors are excluded. This does not claim the DEM resolves ruts or bunkers.
- test: Synthetic plane with a known rise over run matches within a stated tolerance. Re-run prepare on the fixture, not necessarily a full Sand Ridge rewrite unless the summary is cheap.

## T16 — Flat projectile without aerodynamics

- status: done
- priority: 100
- depends_on: T07
- milestone: D
- acceptance: A deterministic step on flat ground with gravity only matches the analytical range and time of flight. Units are meters and seconds. No drag coefficients are presented as calibrated.
- test: New pytest cases for a known launch speed and angle, including a zero-angle refusal or a documented degenerate case.

## T17 — Terrain intersection on a synthetic slope

- status: done
- priority: 110
- depends_on: T16
- milestone: D
- acceptance: The first ground contact uses `sample_height` (or the same rule) on a synthetic grid, including an uphill and a downhill case. The render mesh is not the collider. Vertical scale stays 1.
- test: Pytest with expected contact locations on a plane the sampler already understands.

## T18 — Bounce and roll stop on a synthetic surface

- status: done
- priority: 120
- depends_on: T17
- milestone: D
- acceptance: One bounce splits normal and tangential speed with stated restitution and friction, then a roll stops. Coefficients are labeled assumptions. Surface class can change them when a class grid is present, and unknown stays distinct from fairway.
- test: Pytest for a flat bounce and a sloped roll that comes to rest. No claim these match a particular golf ball.

## T19 — Monte Carlo resting cloud on a synthetic hole

- status: done
- priority: 130
- depends_on: T18
- milestone: E
- acceptance: A few hundred trajectories with declared input noise produce resting points, plus a 50% and 90% region that is not forced to one circle when two modes are planted. Default count stays in the 1,000–5,000 band only after a timing note; a smaller count is fine for the test.
- test: A bimodal fixture does not collapse to a single disk. A deterministic seed repeats.

## T20 — Phone capture, field pilot, and drone

- status: blocked
- priority: 140
- depends_on: T19
- milestone: F
- acceptance: Controlled recordings, consented field shots, or written drone permission exist, and a task split narrower than this placeholder is written before any of that work starts.
- test: Do not implement these milestones from imagination. They stay blocked until the inputs in `docs/BLOCKERS.md` exist.

## T21 — Require 18 numbered playing corridors before guessing holes

- status: todo
- priority: 150
- depends_on: T19
- milestone: C
- acceptance: The color draft labeled the playing corridors as `rough`, not `fairway`. Read `courses/sand-ridge/features.geojson`. A numbered corridor is a polygon whose `class` is `rough` or `fairway` and whose `hole` is 1 through 18 (a number or a numeric string). Each of those 18 values must appear at least once. If any number is missing, set this task to `blocked`, say which numbers are missing in `docs/BLOCKERS.md`, and stop. When all 18 are present, change `class` from `rough` to `fairway` only on polygons that already have one of those hole numbers. Leave unnumbered `rough` polygons as rough. Do not invent hole numbers. Do not set `verified` to true. Record this relabel in `docs/DECISIONS.md`. Keep a backup of the GeoJSON before rewriting it, then prepare and publish sand-ridge.
- test: A small pytest uses a fixture GeoJSON. Numbered rough polygons become fairway. Unnumbered rough stays rough. A case missing a hole number fails the check. Run that test.

## T22 — Attach nearby surfaces to the numbered fairway

- status: todo
- priority: 160
- depends_on: T21
- milestone: C
- acceptance: After T21, the numbered playing corridors have `class` `fairway`. For Sand Ridge polygons whose `hole` is empty and whose class is `rough`, `bunker`, `water`, `tree_canopy`, `tee`, or `green`, set `hole` to the nearest numbered fairway when the distance from the polygon to that fairway is within 40 meters. Leave `hole` empty when nothing is that close. Do not change a polygon that already has a hole number. Do not change `class` on the unnumbered rough. Record the 40 meter rule in `docs/DECISIONS.md`. Keep a backup of the GeoJSON before rewriting it. Re-run prepare and publish for sand-ridge.
- test: Pytest on a synthetic fairway plus a near bunker and a far bunker. Only the near bunker receives the fairway's hole number. `pytest` passes.

## T23 — Write a hole index from the numbered fairways

- status: todo
- priority: 170
- depends_on: T22
- milestone: C
- acceptance: Write `courses/sand-ridge/holes.json` with one record per hole 1 through 18. Each record has the fairway centroid in EPSG:26917 meters and in WGS84, the fairway area, and counts of attached polygons by class. Centroids must fall inside the prepared grid. The file states that the centroid is not a tee and not a green. Do not set `verified` to true.
- test: Pytest builds the index from a tiny fixture. For Sand Ridge, a script or test skips cleanly if the 18 fairways are absent, and otherwise checks that 18 records exist and the centroids lie in the grid bounds.

## T24 — Look up a surface class on the real polygons

- status: todo
- priority: 180
- depends_on: T23
- milestone: D
- acceptance: Given an easting and northing, return the `class` of the polygon that contains the point. If several overlap, prefer bunker, then water, then green, then tee, then fairway, then rough, then tree canopy. If none contain the point, return `unknown`. This lookup is separate from elevation sampling.
- test: Pytest with a synthetic bunker inside a fairway. A point in the bunker returns bunker. A point in the fairway only returns fairway. A point outside both returns unknown.

## T25 — One assumed shot on Sand Ridge hole 1

- status: todo
- priority: 190
- depends_on: T24
- milestone: D
- acceptance: Run one deterministic shot with the existing projectile code on the Sand Ridge analysis grid. Start inside the hole 1 fairway polygon, not at a guessed tee. Launch speed, angle, and aim are named assumptions in the result file, not calibrated values. Use the analysis-grid elevation and the surface-class lookup for bounce and roll. Write rest position, carry, and surface class to `data/processed/sand-ridge/shot-hole-01.json`. Do not set `verified` to true.
- test: Pytest covers the same call on a synthetic grid. If the Sand Ridge fairways are present, the hole 1 run completes and the rest position is inside the grid.

## T26 — Show that hole 1 shot in the viewer

- status: todo
- priority: 200
- depends_on: T25
- milestone: E
- acceptance: The Sand Ridge viewer draws the hole 1 shot path and a seeded Monte Carlo cloud of a few hundred rests, using the same assumed launch. The 50% and 90% regions stay separate if the cloud is multimodal. The panel says the launch numbers are assumptions. Exaggeration does not move the reported rest coordinates. Republish after any asset change.
- test: `pytest` still passes. `cd viewer && npm run build` succeeds. The page text includes the assumption warning.

## T27 — Run the same assumed shot on fairways 2 through 18

- status: todo
- priority: 210
- depends_on: T26
- milestone: E
- acceptance: Using the same launch assumptions as hole 1, and an aim along the fairway from its centroid toward the point on the fairway farthest from the centroid, write one rest result per hole to `data/processed/sand-ridge/shots.json`. The aim rule is documented as a stand-in because the tee and green ends are not known. Skip a hole that has no numbered fairway and list it as missing. Do not set `verified` to true. Do not start phone, field, or drone work.
- test: Pytest checks the aim helper on a synthetic elongated fairway. Sand Ridge `shots.json` has one record per numbered fairway that exists.

## T28 — Show all 18 assumed shots in the viewer

- status: todo
- priority: 220
- depends_on: T27
- milestone: E
- acceptance: The Sand Ridge viewer can show the shot path and rest point from `shots.json` for each hole that has a result. A control chooses the hole number. Hole 1 still shows the Monte Carlo cloud from T26. Every panel that shows a shot says the launch numbers are assumptions. Missing holes are listed instead of drawing a fake path. Republish if the viewer reads a copied asset.
- test: `cd viewer && npm run build` succeeds. The hole control and the assumption warning are present in the page source.

## T29 — Write a hole coverage note, without calling the course verified

- status: todo
- priority: 230
- depends_on: T28
- milestone: C
- acceptance: Write `docs/HOLE_COVERAGE.md` from `holes.json` and `shots.json`. For each hole 1 through 18, list whether a numbered fairway exists, its area in square meters, how many bunker and water polygons were attached, and whether a shot result exists. Call out holes with no fairway, a very small fairway, or no attached bunker. State that tee and green ends were not identified and that `verified` stays false. Do not edit `courses/sand-ridge/config.json`.
- test: The note contains 18 hole headings. `courses/sand-ridge/config.json` still has `"verified": false`.

## T30 — Click a surface polygon and read its hole number

- status: todo
- priority: 240
- depends_on: T29
- milestone: C
- acceptance: Clicking a drawn surface polygon in the Sand Ridge viewer shows its `class` and `hole` in the side panel. An empty hole is shown as unlabeled, not as hole 0 and not as a guessed number. The elevation readout still comes from the analysis grid. A click on bare terrain still shows coordinates and elevation with no surface class.
- test: `cd viewer && npm run build` succeeds. A unit or component check covers a polygon hit versus a miss. `pytest` still passes.

## T31 — Show only one hole's polygons at a time

- status: todo
- priority: 250
- depends_on: T30
- milestone: C
- acceptance: The hole control from T28 also filters the surface overlay to polygons with that hole number. An "all holes" choice shows every polygon. Polygons with an empty hole stay hidden in the single-hole view and remain visible in the all-holes view. The shot for the selected hole stays aligned with that filter.
- test: `cd viewer && npm run build` succeeds. The all-holes choice and the single-hole filter are both present in the page source.

## T32 — Publish Mayfield terrain with no invented holes

- status: todo
- priority: 260
- depends_on: T31
- milestone: B
- acceptance: If `data/processed/mayfield/manifest.json` exists, run publish for mayfield. The viewer loads `?course=mayfield` and shows that course name. Do not copy Sand Ridge features onto Mayfield. Do not create Mayfield hole numbers. If Mayfield has not been prepared, set this task to `blocked` and record the missing prepare command in `docs/BLOCKERS.md`. Do not set either course `verified` flag to true.
- test: `cd viewer && npm run build` succeeds. Mayfield `config.json` still has `"verified": false`. Sand Ridge features were not written into the Mayfield course folder.

## T33 — Record what the assumed shots cannot claim

- status: todo
- priority: 270
- depends_on: T32
- milestone: E
- acceptance: Add a short section to `docs/HOLE_COVERAGE.md` stating that the shots start inside the fairway, use one shared assumed launch, and aim from the centroid toward the far side of the fairway. State that this is not a tee location, not a measured ball flight, and not a search-time result. Do not add phone, field, or drone tasks. Do not set `verified` to true.
- test: The new section is present. `courses/sand-ridge/config.json` and `courses/mayfield/config.json` still have `"verified": false`. `pytest` passes.
