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

- status: done
- priority: 80
- depends_on: T09
- milestone: A
- acceptance: A person has checked all 18 holes against imagery and only then may set `verified` to true, with a note of the date and the imagery used.
- test: Human confirmation received 2026-12-17 for all 18 holes and plausible misses on the viewer's OSIP aerial. See B1. Only a person may change the config flag.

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

- status: done
- priority: 150
- depends_on: T19
- milestone: C
- acceptance: The color draft labeled the playing corridors as `rough`, not `fairway`. Read `courses/sand-ridge/features.geojson`. A numbered corridor is a polygon whose `class` is `rough` or `fairway` and whose `hole` is 1 through 18 (a number or a numeric string). Each of those 18 values must appear at least once. If any number is missing, set this task to `blocked`, say which numbers are missing in `docs/BLOCKERS.md`, and stop. When all 18 are present, change `class` from `rough` to `fairway` only on polygons that already have one of those hole numbers. Leave unnumbered `rough` polygons as rough. Do not invent hole numbers. Do not set `verified` to true. Record this relabel in `docs/DECISIONS.md`. Keep a backup of the GeoJSON before rewriting it, then prepare and publish sand-ridge.
- test: A small pytest uses a fixture GeoJSON. Numbered rough polygons become fairway. Unnumbered rough stays rough. A case missing a hole number fails the check. Run that test.

## T22 — Attach nearby surfaces to the numbered fairway

- status: done
- priority: 160
- depends_on: T21
- milestone: C
- acceptance: After T21, the numbered playing corridors have `class` `fairway`. For Sand Ridge polygons whose `hole` is empty and whose class is `rough`, `bunker`, `water`, `tree_canopy`, `tee`, or `green`, set `hole` to the nearest numbered fairway when the distance from the polygon to that fairway is within 40 meters. Leave `hole` empty when nothing is that close. Do not change a polygon that already has a hole number. Do not change `class` on the unnumbered rough. Record the 40 meter rule in `docs/DECISIONS.md`. Keep a backup of the GeoJSON before rewriting it. Re-run prepare and publish for sand-ridge.
- test: Pytest on a synthetic fairway plus a near bunker and a far bunker. Only the near bunker receives the fairway's hole number. `pytest` passes.

## T23 — Write a hole index from the numbered fairways

- status: done
- priority: 170
- depends_on: T22
- milestone: C
- acceptance: Write `courses/sand-ridge/holes.json` with one record per hole 1 through 18. Each record has the fairway centroid in EPSG:26917 meters and in WGS84, the fairway area, and counts of attached polygons by class. Centroids must fall inside the prepared grid. The file states that the centroid is not a tee and not a green. Do not set `verified` to true.
- test: Pytest builds the index from a tiny fixture. For Sand Ridge, a script or test skips cleanly if the 18 fairways are absent, and otherwise checks that 18 records exist and the centroids lie in the grid bounds.

## T24 — Look up a surface class on the real polygons

- status: done
- priority: 180
- depends_on: T23
- milestone: D
- acceptance: Given an easting and northing, return the `class` of the polygon that contains the point. If several overlap, prefer bunker, then water, then green, then tee, then fairway, then rough, then tree canopy. If none contain the point, return `unknown`. This lookup is separate from elevation sampling.
- test: Pytest with a synthetic bunker inside a fairway. A point in the bunker returns bunker. A point in the fairway only returns fairway. A point outside both returns unknown.

## T25 — One assumed shot on Sand Ridge hole 1

- status: done
- priority: 190
- depends_on: T24
- milestone: D
- acceptance: Run one deterministic shot with the existing projectile code on the Sand Ridge analysis grid. Start inside the hole 1 fairway polygon, not at a guessed tee. Launch speed, angle, and aim are named assumptions in the result file, not calibrated values. Use the analysis-grid elevation and the surface-class lookup for bounce and roll. Write rest position, carry, and surface class to `data/processed/sand-ridge/shot-hole-01.json`. Do not set `verified` to true.
- test: Pytest covers the same call on a synthetic grid. If the Sand Ridge fairways are present, the hole 1 run completes and the rest position is inside the grid.

## T26 — Show that hole 1 shot in the viewer

- status: done
- priority: 200
- depends_on: T25
- milestone: E
- acceptance: The Sand Ridge viewer draws the hole 1 shot path and a seeded Monte Carlo cloud of a few hundred rests, using the same assumed launch. The 50% and 90% regions stay separate if the cloud is multimodal. The panel says the launch numbers are assumptions. Exaggeration does not move the reported rest coordinates. Republish after any asset change.
- test: `pytest` still passes. `cd viewer && npm run build` succeeds. The page text includes the assumption warning.

## T27 — Run the same assumed shot on fairways 2 through 18

- status: done
- priority: 210
- depends_on: T26
- milestone: E
- acceptance: Using the same launch assumptions as hole 1, and an aim along the fairway from its centroid toward the point on the fairway farthest from the centroid, write one rest result per hole to `data/processed/sand-ridge/shots.json`. The aim rule is documented as a stand-in because the tee and green ends are not known. Skip a hole that has no numbered fairway and list it as missing. Do not set `verified` to true. Do not start phone, field, or drone work.
- test: Pytest checks the aim helper on a synthetic elongated fairway. Sand Ridge `shots.json` has one record per numbered fairway that exists.

## T28 — Show all 18 assumed shots in the viewer

- status: done
- priority: 220
- depends_on: T27
- milestone: E
- acceptance: The Sand Ridge viewer can show the shot path and rest point from `shots.json` for each hole that has a result. A control chooses the hole number. Hole 1 still shows the Monte Carlo cloud from T26. Every panel that shows a shot says the launch numbers are assumptions. Missing holes are listed instead of drawing a fake path. Republish if the viewer reads a copied asset.
- test: `cd viewer && npm run build` succeeds. The hole control and the assumption warning are present in the page source.

## T29 — Write a hole coverage note, without calling the course verified

- status: done
- priority: 230
- depends_on: T28
- milestone: C
- acceptance: Write `docs/HOLE_COVERAGE.md` from `holes.json` and `shots.json`. For each hole 1 through 18, list whether a numbered fairway exists, its area in square meters, how many bunker and water polygons were attached, and whether a shot result exists. Call out holes with no fairway, a very small fairway, or no attached bunker. State that tee and green ends were not identified and that `verified` stays false. Do not edit `courses/sand-ridge/config.json`.
- test: The note contains 18 hole headings. `courses/sand-ridge/config.json` still has `"verified": false`.

## T30 — Click a surface polygon and read its hole number

- status: done
- priority: 240
- depends_on: T29
- milestone: C
- acceptance: Clicking a drawn surface polygon in the Sand Ridge viewer shows its `class` and `hole` in the side panel. An empty hole is shown as unlabeled, not as hole 0 and not as a guessed number. The elevation readout still comes from the analysis grid. A click on bare terrain still shows coordinates and elevation with no surface class.
- test: `cd viewer && npm run build` succeeds. A unit or component check covers a polygon hit versus a miss. `pytest` still passes.

## T31 — Show only one hole's polygons at a time

- status: done
- priority: 250
- depends_on: T30
- milestone: C
- acceptance: The hole control from T28 also filters the surface overlay to polygons with that hole number. An "all holes" choice shows every polygon. Polygons with an empty hole stay hidden in the single-hole view and remain visible in the all-holes view. The shot for the selected hole stays aligned with that filter.
- test: `cd viewer && npm run build` succeeds. The all-holes choice and the single-hole filter are both present in the page source.

## T32 — Publish Mayfield terrain with no invented holes

- status: done
- priority: 260
- depends_on: T31
- milestone: B
- acceptance: If `data/processed/mayfield/manifest.json` exists, run publish for mayfield. The viewer loads `?course=mayfield` and shows that course name. Do not copy Sand Ridge features onto Mayfield. Do not create Mayfield hole numbers. If Mayfield has not been prepared, set this task to `blocked` and record the missing prepare command in `docs/BLOCKERS.md`. Do not set either course `verified` flag to true.
- test: `cd viewer && npm run build` succeeds. Mayfield `config.json` still has `"verified": false`. Sand Ridge features were not written into the Mayfield course folder.

## T33 — Record what the assumed shots cannot claim

- status: done
- priority: 270
- depends_on: T32
- milestone: E
- acceptance: Add a short section to `docs/HOLE_COVERAGE.md` stating that the shots start inside the fairway, use one shared assumed launch, and aim from the centroid toward the far side of the fairway. State that this is not a tee location, not a measured ball flight, and not a search-time result. Do not add phone, field, or drone tasks. Do not set `verified` to true.
- test: The new section is present. `courses/sand-ridge/config.json` and `courses/mayfield/config.json` still have `"verified": false`. `pytest` passes.

## T34 — Point the viewer at the trace-model draft

- status: done
- priority: 280
- depends_on: T33
- milestone: C
- acceptance: `courses/sand-ridge/config.json` sets `playing_features` to `trace-model-draft.geojson`. Publish places that file in the viewer as `features.geojson` and writes `features-source.json` naming the source. `courses/sand-ridge/features.geojson` is not overwritten. `verified` stays false. The panel names the source file.
- test: A unit test publishes a fixture course whose `playing_features` replaces the viewer features file. Sand Ridge `verified` stays false.

## T35 — Lie readout at a click

- status: done
- priority: 290
- depends_on: T34
- milestone: B
- acceptance: A click shows slope (degrees and percent), downhill azimuth clockwise from north, and the manifest vertical datum. Numbers use the 1 m analysis grid Horn gradient and do not change with the exaggeration slider.
- test: `tests/fixtures/slope_parity.json` matches `golfseek.lie.slope_at_cell` and `viewer/src/lie.ts`.

## T36 — Rebuild hole index and assumed shots from the playing map

- status: done
- priority: 300
- depends_on: T35
- milestone: E
- acceptance: `holes.json` and shot generation read `playing_features` when set. Missing holes stay missing. Shots remain labeled assumptions. The computer `features.geojson` stays on disk.
- test: `pytest` for the path helper. Regenerated Sand Ridge `holes.json` records the playing features path.

## T37 — Document the playing-map swap

- status: done
- priority: 310
- depends_on: T36
- milestone: C
- acceptance: `docs/DECISIONS.md` says the draft is the playing surface until a manual export replaces `playing_features`. `docs/HOLE_COVERAGE.md` states the shots are still not tees, not measured flight, and not search results.
- test: Both documents contain the new section. `verified` stays false.

## T38 — Shot request on the analysis grid

- status: done
- priority: 320
- depends_on: T37
- milestone: D
- acceptance: A request with start easting/northing, aim azimuth, launch speed, and launch angle writes carry, rest, surface class, elevation, and slope. Uphill shortens carry relative to downhill on a synthetic slope. Water is flagged. The render mesh is not read.
- test: `tests/test_round_shot.py`.

## T39 — Shared shot fixture

- status: done
- priority: 330
- depends_on: T38
- milestone: D
- acceptance: `tests/fixtures/shot_parity.json` records a few starts, aims, and rests from the Python step so a later viewer step can be checked against the same numbers.
- test: `pytest` reloads the fixture and matches `fire_shot` on the synthetic grid.

## T40 — Aim in the viewer

- status: done
- priority: 340
- depends_on: T39
- milestone: E
- acceptance: Two clicks set a start and an aim. The panel shows horizontal distance and aim azimuth in the local east–south frame, plus the start lie. No shot is fired by those clicks.
- test: `viewer` unit check for azimuth from two local points. `npm run build` succeeds.

## T41 — Fire one shot from the viewer

- status: done
- priority: 350
- depends_on: T40
- milestone: E
- acceptance: A control asks `python -m golfseek.play_server` for one deterministic shot. The tracer, carry point, and rest point draw on the analysis-grid drape. The panel lists carry, rest coordinates, class, elevation, and slope. The launch is labeled an assumption unless a bag supplied it. Exaggeration does not change the reported rest.
- test: The play server returns the same rest as `fire_shot` on the synthetic fixture. `npm run build` succeeds.

## T42 — Next shot starts at the rest

- status: done
- priority: 360
- depends_on: T41
- milestone: E
- acceptance: "Play from here" copies the rest into the next start. "Drop" records a clicked start as a drop, not a physics result.
- test: Viewer source contains both controls. A round record distinguishes `play_from_rest` from `drop`.

## T43 — Round log

- status: done
- priority: 370
- depends_on: T42
- milestone: E
- acceptance: Shots append to `data/processed/<course>/round.json` with `assumptions: true` and `verified: false`. A hole can be cleared.
- test: `pytest` appends and clears a shot on a temporary course.

## T44 — Hole advance

- status: done
- priority: 380
- depends_on: T43
- milestone: E
- acceptance: After a rest on that hole's green, the UI offers the next hole's tee. It does not advance from fairway or bunker. A hole with no tee asks for a click.
- test: Python helper returns the next tee only when the rest class is green. Viewer source offers the next tee.

## T45 — Round overview

- status: done
- priority: 390
- depends_on: T44
- milestone: E
- acceptance: Top-down mode can draw every stored rest and a faint tracer. Selecting a shot isolates its tracer.
- test: `npm run build` succeeds. The shot list is in the page source.

## T46 — Per-shot tracer camera

- status: done
- priority: 400
- depends_on: T45
- milestone: E
- acceptance: Replay places the camera behind the start looking along the shot, a few meters up in true vertical meters. Eye mode stands 1.7 m above the analysis-grid height at the start and looks down the aim. Both return to orbit. The camera is not raised by the exaggeration slider.
- test: `npm run build` succeeds. The camera modes are in the page source.

## T47 — Bag schema

- status: done
- priority: 410
- depends_on: T46
- milestone: E
- acceptance: `courses/<id>/bag.json` lists club id, name, carry meters, launch speed, launch angle, and 1σ dispersion. Missing bag falls back to the shared assumed launch and says so. Yards are not stored.
- test: `pytest` loads the Sand Ridge bag and rejects a yard field.

## T48 — Club picker on the shot

- status: done
- priority: 420
- depends_on: T47
- milestone: E
- acceptance: Choosing a club fills speed, angle, and dispersion. Overrides are kept on that shot. The round record stores the club id and the numbers used.
- test: Viewer source contains the club select. A round record can store `club_id`.

## T49 — Carry check on flat ground

- status: done
- priority: 430
- depends_on: T48
- milestone: D
- acceptance: On a synthetic flat grid, a club's nominal launch is compared with its stated carry. A mismatch is reported and the carry number is not rewritten.
- test: `pytest` on a flat grid. The bag file's carry values are unchanged.

## T50 — Lie adjustments stay off

- status: done
- priority: 440
- depends_on: T49
- milestone: D
- acceptance: No rough or bunker penalty is applied unless `lie_adjustments` is present and enabled. Default is off. Any enabled adjustment is labeled an assumption.
- test: `pytest` shows the same launch speed from fairway and rough when adjustments are absent.

## T51 — Cloud for the aimed shot

- status: done
- priority: 450
- depends_on: T50
- milestone: E
- acceptance: The same start, club, and aim can draw a resting cloud with per-mode 50% and 90% disks. Count stays in the hundreds to a few thousand. The panel says the draws are not a measured pattern. Clusters are not merged.
- test: `pytest` on a synthetic grid returns disks. Viewer can request `/api/cloud`.

## T52 — Surface mix

- status: done
- priority: 460
- depends_on: T51
- milestone: E
- acceptance: A cloud reports counts by surface class. Water and bunker are called out as higher search uncertainty.
- test: `pytest` counts classes on a fixture cloud.

## T53 — Aim guidance

- status: done
- priority: 470
- depends_on: T52
- milestone: E
- acceptance: A small aim sweep ranks azimuths by fraction on green or fairway minus a water penalty. The score definition is in the response. It does not claim a real-course recommendation.
- test: `pytest` on a synthetic grid returns ranked aims and the score definition.

## T54 — Batch scale

- status: done
- priority: 480
- depends_on: T53
- milestone: E
- acceptance: A batch runner writes a summary file (counts, disks, thinned rests) using processes. It does not draw every point in the browser. Timing for the synthetic batch is printed, not claimed as a full-course 100k benchmark.
- test: `pytest` runs a tiny batch and writes the summary.

## T55 — Miss search

- status: done
- priority: 490
- depends_on: T54
- milestone: E
- acceptance: The search view shows 50% and 90% regions and the surface class under the disk center. Copy says "search region".
- test: Viewer source contains "search region". The cloud payload includes disk centers.

## T56 — Stand at the ball

- status: done
- priority: 500
- depends_on: T55
- milestone: E
- acceptance: Eye mode uses the same lie readout as T35 under the camera. Orthophoto and playing polygons stay visible.
- test: `npm run build` succeeds.

## T57 — Green read

- status: done
- priority: 510
- depends_on: T56
- milestone: E
- acceptance: On a green polygon, report downhill azimuth and meters of drop from the point to the polygon edge along that azimuth. It is a grid measurement, not a Stimpmeter.
- test: `pytest` on a tilted synthetic green.

## T58 — Hole book

- status: done
- priority: 520
- depends_on: T57
- milestone: C
- acceptance: Per hole, tee-to-green distance, elevation change, bunker count, and water yes/no come from the playing polygons and the grid. No invented yardage.
- test: `pytest` builds a hole book from a tiny GeoJSON.

## T59 — Export the manual layer

- status: done
- priority: 530
- depends_on: T58
- milestone: C
- acceptance: `python -m golfseek.playing export-manual --course <id>` writes GeoJSON with `class` and `hole` from `features-manual.gpkg`. It does not change `playing_features` and does not set `verified`. Switching the config remains a person step after the hand map covers the holes they care about.
- test: `pytest` exports a tiny GeoPackage. Sand Ridge `playing_features` stays `trace-model-draft.geojson`.

## T60 — Diff the manual export against the draft

- status: done
- priority: 540
- depends_on: T59
- milestone: C
- acceptance: A report lists area by class per hole and holes present on only one side. It does not pick a winner or set `verified`.
- test: `pytest` on two tiny FeatureCollections.

## T61 — Local video plus a start click

- status: blocked
- priority: 550
- depends_on: T20
- milestone: F
- acceptance: A local video file and a clicked start store the start lie. No network upload. Do not implement until a recording is in the repo.
- test: Blocked. See `docs/BLOCKERS.md`.

## T62 — Manual aim if tracking fails

- status: blocked
- priority: 560
- depends_on: T61
- milestone: F
- acceptance: If video cannot be solved, aim and club still use the T41 shot. No confident prediction is invented.
- test: Blocked on T61.

## T63 — Launch estimate from a fixed camera

- status: blocked
- priority: 570
- depends_on: T62
- milestone: F
- acceptance: Only with known camera height, a behind-ball setup, and a north reference. Spin stays unknown unless the recording supports it.
- test: Blocked on T62.

## T64 — Compare predicted rest with a found ball

- status: blocked
- priority: 580
- depends_on: T63
- milestone: F
- acceptance: Store predicted rest versus a stated find. Do not state a yardage error until those rows exist.
- test: Blocked on T63.

## T65 — Use the hand map for the front nine

- status: done
- priority: 590
- depends_on: T60
- milestone: C
- acceptance: Re-export `courses/sand-ridge/features-manual.geojson` from `features-manual.gpkg`. The GeoPackage has tee, fairway, and green for holes 1–9 and no holes after 9. Set `playing_features` to `features-manual.geojson`. Do not overwrite `courses/sand-ridge/features.geojson`. Do not copy holes 10–18 from the draft or the computer map. Do not set `verified` to true. Do not rewrite `holes.json` in this task. Update the test that still requires `playing_features` to be `trace-model-draft.geojson`.
- test: `pytest tests/test_round_shot.py::test_sand_ridge_playing_features_stay_on_the_draft tests/test_overnight_status.py`. The exported GeoJSON contains holes 1–9 and not hole 10. `verified` stays false.

## T66 — List holes that have a tee, a fairway, and a green

- status: done
- priority: 600
- depends_on: T65
- milestone: C
- acceptance: Add a helper that returns hole numbers whose playing polygons include `tee`, `fairway`, and `green`. Sand Ridge returns 1 through 9. Holes 10–18 are absent. Do not invent polygons for them.
- test: `pytest` on a tiny FeatureCollection and on `courses/sand-ridge/features-manual.geojson` when that file is present.

## T67 — Start the first shot inside the tee

- status: done
- priority: 610
- depends_on: T66
- milestone: E
- acceptance: The first shot on a hole starts at a point the tee polygon covers, in the course CRS. The surface class at that point is `tee`. A centroid that falls outside the tee is replaced with a point inside it. A hole with no tee stays missing. Do not start in the fairway interior.
- test: `pytest` on a synthetic tee polygon, including a concave tee whose centroid is outside the polygon.

## T68 — Aim the tee shot at that hole's green

- status: done
- priority: 620
- depends_on: T67
- milestone: E
- acceptance: Aim azimuth is from the tee point toward the green centroid. 0 degrees is east and positive aim turns toward south, the same convention as `aim_azimuth_rad_from_projected_delta`. This replaces the far-edge-of-the-fairway aim for the first shot. A hole with no green stays missing.
- test: `pytest` on a synthetic tee west of a green. The aim is toward the green, not toward a far fairway corner.

## T69 — Prefer a rest in the fairway, close to the green

- status: done
- priority: 630
- depends_on: T68
- milestone: E
- acceptance: Along the green aim, try a handful of launch speeds with the existing `simulate_shot_to_rest` step and `flight_dt_s` of about 0.02. Prefer a rest whose class is fairway or green. Among those, pick the rest closest to the green polygon. If every candidate leaves the fairway, keep the closest rest and set `left_fairway` true. Do not change `bag.json` carry targets. Label the result an assumption. Do not set `verified` true.
- test: `pytest` on a flat synthetic hole: tee, a fairway, a green, and rough beyond the green. The chosen rest is on the fairway or the green and closer to the green than the tee.

## T70 — Write the nine tee shots

- status: done
- priority: 640
- depends_on: T69
- milestone: E
- acceptance: Write `data/processed/sand-ridge/tee-shots.json` for holes 1–9 from the hand map. Each record has the tee start, aim, speed, angle, carry, rest, rest class, distance to the green, and `left_fairway`. `assumptions` is true and `verified` is false. Holes 10–18 are listed as missing and are not simulated. Keep the candidate count small so the run finishes.
- test: The file exists, has nine shots, and `pytest` checks the record shape on one synthetic hole plus the Sand Ridge missing-hole list.

## T71 — Course shots use the tee start and the green aim

- status: done
- priority: 650
- depends_on: T70
- milestone: E
- acceptance: `write_course_shots_json` for a course with `playing_features` uses the tee start, the green aim, and the fairway-constrained carry. It does not use the fairway-interior start or the far-fairway aim. Sand Ridge `shots.json` has holes 1–9 only. The note says the start is the tee polygon and the aim is the green, and that this is not a measured flight.
- test: `pytest tests/test_assumed_shot.py`. Missing holes include 10–18. Each written Sand Ridge shot starts on a tee.

## T72 — Rebuild the hole index from the hand map

- status: done
- priority: 660
- depends_on: T71
- milestone: C
- acceptance: Regenerate `courses/sand-ridge/holes.json` from `features-manual.geojson`. `features_path` names that file. Holes 1–9 have a fairway. Holes 10–18 stay in the index with no fairway and no invented centroid. Update the test that still expects `trace-model-draft.geojson`. Do not set `verified` true.
- test: `pytest tests/test_hole_index.py`.

## T73 — Publish the hand map without touching the computer map

- status: done
- priority: 670
- depends_on: T72
- milestone: C
- acceptance: `python -m golfseek.publish --course sand-ridge` copies `features-manual.geojson` into the viewer as `features.geojson` and writes `features-source.json`. If the viewer file is a symlink into `data/processed`, replace the link so the processed computer map is not overwritten. `courses/sand-ridge/features.geojson` and `data/processed/sand-ridge/features.geojson` stay the computer map. Mayfield still has no viewer features. `verified` stays false.
- test: `pytest tests/test_publish.py tests/test_mayfield_discovery.py`. A byte compare shows the viewer features match the hand export and the processed features match the computer map.

## T74 — Say which holes are not on the hand map

- status: done
- priority: 680
- depends_on: T73
- milestone: C
- acceptance: The hole picker labels holes 10–18 as not on the hand map. Holes 1–9 stay selectable. The panel keeps naming the file from `features-source.json`. Do not draw invented holes.
- test: `npm test` in `viewer/` covers the label helper.

## T75 — Do not invent a tenth tee

- status: done
- priority: 690
- depends_on: T74
- milestone: E
- acceptance: After a rest on the green of hole 9, the next-tee offer says to click a start because hole 10 has no tee polygon. It does not invent coordinates. Holes 1–8 still offer the next hand-traced tee.
- test: `pytest` for `next_tee_after_green` with tees present for 1–9 and absent for 10.

## T76 — Water and bunker are not a good tee shot

- status: done
- priority: 700
- depends_on: T75
- milestone: E
- acceptance: The carry search ranks a water or bunker rest worse than a fairway or green rest, even when the hazard is closer to the green. If the chosen rest is still water, the record says so. Holes 8 and 9 on the hand map have water; do not hide that.
- test: `pytest` on a synthetic corridor where a long shot reaches water short of the green and a shorter shot stays on the fairway. The shorter shot wins.

## T77 — Try a few aim offsets before leaving the fairway

- status: done
- priority: 710
- depends_on: T76
- milestone: E
- acceptance: When the direct aim at the green centroid cannot finish on the fairway or green, also try small aim offsets such as 0, plus or minus 3 degrees, and plus or minus 6 degrees. Use the same score: fairway or green first, then closer to the green, and water last. Store the aim that was used and the offsets that were tried. This is a comparison under the assumed launch, not a claim about the right line.
- test: `pytest` on a synthetic hole where the direct line ends in rough and a few degrees of offset ends in the fairway nearer the green.

## T78 — Pick a bag club near that carry

- status: done
- priority: 720
- depends_on: T77
- milestone: E
- acceptance: After the carry is chosen, select the club in `courses/sand-ridge/bag.json` whose `carry_m` is closest to it. Store the club id and the speed and angle actually used. Do not rewrite the club's `carry_m` to force a match. Yards stay out of the file. If the bag is missing, keep the computed launch and say so.
- test: `pytest` with the three current clubs and a 100 m target selects the wedge. A target far past every club still does not edit `bag.json`.

## T79 — Plan the second shot from the rest

- status: done
- priority: 730
- depends_on: T78
- milestone: E
- acceptance: If the tee shot did not finish on the green, compute one more deterministic shot from that rest, aimed at the same green, with the same fairway preference. Store it as shot 2. If the rest is already on the green, store no second shot. Both shots stay assumptions. Do not set `verified` true.
- test: `pytest` on a synthetic hole: a tee shot that stops on the fairway produces a second shot; a rest on the green does not.

## T80 — Store second shots for holes 1–9

- status: done
- priority: 740
- depends_on: T79
- milestone: E
- acceptance: Call the second-shot function for Sand Ridge holes 1–9 and write the results into `tee-shots.json`. Holes that already rest on the green have no second shot. Holes 10–18 are untouched. Keep the physics step coarse enough to finish. `verified` stays false.
- test: `tee-shots.json` has a second shot only where the first rest is not green. `pytest` still passes.

## T81 — Measure the rest's distance to the green

- status: done
- priority: 750
- depends_on: T80
- milestone: E
- acceptance: Each tee shot records the horizontal meters from the rest point to the green polygon, in the course CRS. A rest on the green records 0. Do not invent a yardage-book number from a scorecard.
- test: `pytest` on a synthetic green: a point outside is the boundary distance, and a point inside is 0.

## T82 — Share one tee-aim fixture

- status: done
- priority: 760
- depends_on: T81
- milestone: E
- acceptance: Add `tests/fixtures/tee_aim_parity.json` with one synthetic tee point, green centroid, and aim in degrees from east. A Python test recomputes the aim and matches the fixture.
- test: `pytest` on that fixture.

## T83 — Record the slope under the tee

- status: done
- priority: 770
- depends_on: T82
- milestone: B
- acceptance: Each Sand Ridge tee shot includes elevation and the Horn slope at the tee point from the 1 m analysis grid, plus the vertical datum. Nodata skips that hole instead of inventing a height. The render mesh and the exaggeration slider are not used.
- test: `pytest` on a sloped synthetic grid. The Sand Ridge file's slope fields are present for every hole that has a valid tee sample.

## T84 — Summarize where the nine tee shots stopped

- status: done
- priority: 780
- depends_on: T83
- milestone: E
- acceptance: `tee-shots.json` includes a count of rests by surface class for holes 1–9. The note says these are assumed shots, not a measured pattern and not a search result. Water and bunker counts stay visible.
- test: `pytest` checks the summary against the nine rest classes in the file.

## T85 — Document the front nine as the playing map

- status: done
- priority: 790
- depends_on: T84
- milestone: C
- acceptance: `docs/DECISIONS.md` says holes 1–9 of `features-manual.geojson` are the playing surface, the draft stays on disk, and holes 10–18 are not traced. `docs/HOLE_COVERAGE.md` says the first shot starts on the tee, aims at the green, and prefers a fairway rest close to the green. It still says this is not a measured flight and not a search result. Update the coverage test so it accepts that section. Both course configs keep `verified` false.
- test: `pytest tests/test_hole_coverage.py`.

## T86 — Draw the stored tee shot for the selected hole

- status: done
- priority: 800
- depends_on: T85
- milestone: E
- acceptance: Selecting a hole from 1–9 draws that hole's stored tee shot: tee start, aim, carry, and rest. The panel says the launch is an assumption. Rest coordinates come from the JSON and do not change when the exaggeration slider moves. Holes 10–18 draw no invented shot.
- test: `npm test` in `viewer/` for the loader. `npx tsc --noEmit` passes.

## T87 — Load a hole's tee shot into the round

- status: done
- priority: 810
- depends_on: T86
- milestone: E
- acceptance: A control named for the tee shot copies that hole's stored start and aim into the round panel for holes 1–9. A later click on the terrain replaces it and is labeled an override. Hole 10 or later tells the player to click a start because the hand map has no tee. Do not auto-fire the shot.
- test: `npm test` covers the override label. `npx tsc --noEmit` passes.

## T88 — Keep the computer map beside the hand map

- status: done
- priority: 820
- depends_on: T87
- milestone: C
- acceptance: A test asserts `playing_features` is `features-manual.geojson`, `courses/sand-ridge/features.geojson` still exists, and that computer file is not the same bytes as the hand export. `trace-model-draft.geojson` still exists and is not deleted. `verified` is false. Mayfield has no features file in the viewer.
- test: `pytest` for that comparison and `tests/test_mayfield_discovery.py`.

## T89 — Show why a round button does nothing

- status: done
- priority: 545
- depends_on: T60
- milestone: C
- acceptance: Disabled round buttons are visibly disabled. A line under them says what is missing: a start, an aim, a fired shot, or the local shot server. Fire, Play from here, Drop, Dispersion cloud, Compare aims, Green read, Hole book, Orbit camera, Eye height, and Replay tracer each use that hint. Do not set `verified` true.
- test: `npm test` in `viewer/` for the hint helper. `npx tsc --noEmit` passes.

## T90 — Say when the shot server is down

- status: done
- priority: 546
- depends_on: T89
- milestone: C
- acceptance: Loading the viewer checks the local play server. If it is not answering, the round panel keeps a visible error that names `python -m golfseek.play_server --course sand-ridge`. Fire, Drop, Green read, and Hole book show that error instead of failing silently. A stopped server is not treated as an empty hole book.
- test: `npm test` for the offline message. The unit test does not need a live server.

## T91 — First click starts, second click aims

- status: done
- priority: 547
- depends_on: T90
- milestone: C
- acceptance: The first terrain click inside the analysis grid becomes the start. The next click becomes the aim. Another click replaces the aim. The round panel updates without scrolling to a second pair of buttons. A click outside the grid is rejected and does not store an aim off the course. The existing start and aim buttons still override the last click.
- test: `npm test` for the click reducer, including a point outside the grid.

## T92 — Fire shot shows the result or the error

- status: done
- priority: 548
- depends_on: T91
- milestone: C
- acceptance: With a start, an aim, and a live server, Fire shot stays enabled and the panel shows carry, rest coordinates, surface, elevation, and slope. A failed request stays on screen. The button shows a busy state and ignores a second click until the request finishes. The launch remains labeled an assumption.
- test: `npm test` for the busy and error states. `npx tsc --noEmit` passes.

## T93 — Play from here and Drop do what they say

- status: done
- priority: 549
- depends_on: T92
- milestone: C
- acceptance: Play from here copies the last rest into the next start and says so. It does nothing, with a hint, when no shot has been fired. Drop records a hand move at the current click and says the ball was moved. If the server rejects the drop, the error stays visible and the start is not pretended to have changed on the server.
- test: `npm test` for both state changes.

## T94 — Dispersion cloud and Compare aims return a result

- status: done
- priority: 550
- depends_on: T93
- milestone: C
- acceptance: Dispersion cloud draws the returned rests and says they are draws, not a measured pattern. Compare aims lists the ranked aims and the score definition. Either button, without a start and aim, explains that. A server error stays on screen. Do not merge two clusters into one circle.
- test: `npm test` for the cloud and guide text formatters.

## T95 — Green read and Hole book answer or explain

- status: done
- priority: 551
- depends_on: T94
- milestone: C
- acceptance: Green read shows the downhill drop when the point is on a green, and says when it is not. Hole book lists holes that have a tee-to-green distance and does not invent holes. If the server is down, both controls show the server error from T90.
- test: `npm test` for the green and hole-book formatters.

## T96 — Orbit, eye height, and replay move the camera

- status: done
- priority: 552
- depends_on: T95
- milestone: C
- acceptance: Orbit camera returns to a view of the whole course from eye height or replay, and it is obvious that it did. Eye height looks along the aim from about 1.7 m above the analysis grid, not above the exaggerated mesh. Replay walks the stored tracer. Each mode that cannot run yet shows the T89 hint. A control returns to orbit from either special view.
- test: `npm test` for the camera-mode reducer. `npx tsc --noEmit` passes.

## T97 — Keep the canvas off the buttons

- status: done
- priority: 553
- depends_on: T96
- milestone: C
- acceptance: The control panel is never covered by the terrain canvas. Clicks on Fire shot and the other round buttons reach the buttons. The canvas keeps `pointer-events` only inside the map pane. Narrow and wide layouts both hold the panel above the canvas in stacking order.
- test: `npm test` or a small layout assertion if one already exists, plus `npx tsc --noEmit`. The panel CSS sets a stacking context above the map.

## T98 — Give the map the main area

- status: done
- priority: 554
- depends_on: T97
- milestone: C
- acceptance: On a wide window the map is the large pane and the controls are a scrollable column. The column can collapse to a slim bar. Collapsing it does not unload the course or change elevation samples. The map remains visible while the column scrolls.
- test: `npx tsc --noEmit`. A viewer test covers the collapsed flag.

## T99 — Reset the camera to the whole course

- status: done
- priority: 555
- depends_on: T98
- milestone: C
- acceptance: A Reset view control frames the course bounds, restores orbit, and clears eye and replay mode. It does not change reported elevation, slope, or shot coordinates. The camera cannot be left under the mesh.
- test: `npm test` for the framing helper from course bounds.

## T100 — Frame the selected hole

- status: done
- priority: 556
- depends_on: T99
- milestone: C
- acceptance: Choosing a hole with polygons moves the orbit camera to those polygons with a margin. A hole with no polygons does not fly to the origin; the panel says the hole is not on the map. Exaggeration stays a display scale.
- test: `npm test` for polygon bounds and the empty-hole case.

## T101 — Keep zoom and pan on the course

- status: done
- priority: 557
- depends_on: T100
- milestone: C
- acceptance: Scroll zoom stops at a near limit outside the mesh and a far limit that still shows the course. Panning cannot leave the target off the course bounds. The limits use the analysis-grid extent, not a hardcoded Sand Ridge box in a shared helper; the caller passes the manifest bounds.
- test: `npm test` for the clamp helper.

## T102 — North-up and a top-down view that fits

- status: done
- priority: 558
- depends_on: T101
- milestone: C
- acceptance: Top down looks down with north at the top of the screen and frames the selected hole, or the whole course when no hole is selected. A compass control resets the heading to north without changing the target point. The compass shows the current heading.
- test: `npm test` for the heading helper.

## T103 — Pan and zoom from the keyboard

- status: done
- priority: 559
- depends_on: T102
- milestone: C
- acceptance: Arrow keys pan, minus and equals zoom, R resets the view, and Escape returns to orbit. These keys do nothing while an input or select is focused. The shortcuts are named in the panel.
- test: `npm test` for the key handler, including a focused input.

## T104 — Show start and aim on the map

- status: done
- priority: 560
- depends_on: T103
- milestone: C
- acceptance: The map draws the start, the aim, and the distance in meters. The markers use the analysis-grid coordinates. Exaggeration moves only the drawn height. Clearing the start removes the marker.
- test: `npm test` for the marker positions. `npx tsc --noEmit` passes.

## T105 — Put the hole switcher where it can be reached

- status: done
- priority: 561
- depends_on: T104
- milestone: C
- acceptance: A short hole control for 1–18 sits with the map, not only at the bottom of the scrolling panel. Holes without polygons are marked unavailable and can still be selected so the empty state from T100 shows. Selecting a hole does not fire a shot.
- test: `npm test` for the unavailable label.

## T106 — Keep the last action on screen

- status: done
- priority: 562
- depends_on: T105
- milestone: C
- acceptance: One status line under the round buttons shows the last action: fired, dropped, server unavailable, click missed the course, or camera changed. It stays until the next action. It does not claim a measured result.
- test: `npm test` for the status line text.

## T107 — On a narrow window, put the map first

- status: done
- priority: 563
- depends_on: T106
- milestone: C
- acceptance: Below 800 px the map is the top pane and gets at least half the screen. The controls scroll underneath it. The canvas does not overlap the buttons. Hole framing and reset still work.
- test: `npx tsc --noEmit`. The stylesheet orders the map before the panel at that width.

## T108 — Stop the orbit camera from snapping back

- status: done
- priority: 564
- depends_on: T107
- milestone: C
- acceptance: Dragging and zooming the orbit camera are not reset by unrelated panel updates. Entering eye height, replay, reset, or a hole frame still moves the camera on purpose. Leaving those modes returns to orbit once, not on every render.
- test: `npm test` for the camera-command reducer. `npx tsc --noEmit` passes.

## Next course of action · December 2026

The first priority is a usable Ball Finder from a fresh viewer load. Then make the displayed uncertainty auditable, measure and reduce latency, and make shot review match what the golfer played. T109–T123 use the existing local packages. T14, T20 and T61–T64 retain their human gates. No task here establishes field accuracy.

## T109 — Draw Ball Finder regions from the actual ball

- status: done
- priority: 830
- depends_on: T55, T108
- milestone: E
- acceptance: Preserve the launch in local meters through observation weighting. Build landing and rest bands once from the weighted sample. Ball Finder shows its own rest dots and bands even with Stored selected or no prior simulated shot, without another mode's tracer, markers or results. Keep empty and stale searches distinct from real results.
- test: Run pytest including a translated launch and a split cloud, viewer tests and build. Check a seeded Sand Ridge search against distances from its tee.

## T110 — Make the search inputs and confirmation point explicit

- status: done
- priority: 840
- depends_on: T109
- milestone: E
- acceptance: Show the selected club, lie and aim in Finder with controls to change club and aim. Explain missing inputs and offline state. Reject invalid or reversed carry ranges in both clients and API. Give confirmation a separate map pick that leaves the launch and observation intact. Save only after an explicit confirmation, with the original inputs, seed, course and picked point in local storage.
- test: Exercise a changed club, invalid ranges, no pick, a successful pick and a rejected save in viewer tests and pytest using a temporary finds file. Run the viewer build.

## T111 — Check that viewer and server are on the same course

- status: done
- priority: 850
- depends_on: T109
- milestone: B
- acceptance: Compare health course ID and grid with the loaded manifest before enabling simulation, pin edits or find saves. Show the mismatch and a way to retry. Keep terrain browsing available offline and on terrain-only Mayfield. Discard responses from a previous course.
- test: Mock matching, offline, delayed and mismatched health replies in viewer tests. Build and check Mayfield against a Sand Ridge server without writing data.

## T112 — Report observed sample coverage and split search areas

- status: done
- priority: 860
- depends_on: T109
- milestone: E
- acceptance: Distinguish completed trajectories from weighted resamples. Give each area its share, sample count and actual fraction inside the two-dimensional outline. Handle bearings across ±180°, lateral separation and the existing distance split. Provide nested 50% and 90% sample regions for Finder, retain existing simulation bands, and flag sparse samples. Keep coverage explicitly model-based.
- test: Pytest counts contained points on test-only skewed, tied, westbound, bimodal, sparse and empty clouds. Check invariance under translation and deterministic seeds.

## T113 — Show where to search first on the terrain

- status: done
- priority: 870
- depends_on: T112
- milestone: E
- acceptance: Pair each search area on the map with a ranked panel row showing share, distance range, likely surfaces and uncertainty. Highlight the selected area and fit the camera without moving the ball. Keep labels legible on narrow screens. Avoid a single midpoint between disjoint groups.
- test: Test ranking, ties, empty results and units. Build and inspect a single-area and split-area example at desktop and narrow widths, at 1× and exaggerated height.

## T114 — Measure the local simulation and viewer workload

- status: done
- priority: 880
- depends_on: T109
- milestone: E
- acceptance: Add a read-only benchmark using configured tee and pin positions. Record machine, versions, seed, completed counts, cold and warm timings, payload bytes and top profile costs for Finder at 200 draws, strategy at 16 per candidate and a winning cloud. Record /api/pins time, initial script bytes, viewer load, frame time and draw calls with and without dots. Report repeat counts and median. Skip missing packages clearly.
- test: Run on Sand Ridge twice, compare seeded outputs excluding timing fields and verify no round, pin or finds files changed. Unit-test the summary without wall-clock thresholds.

## T115 — Remove redundant work from caddie scoring

- status: done
- priority: 890
- depends_on: T122
- milestone: E
- acceptance: Resolve the pin once per recommendation and avoid computing unused display paths and percentile polygons for candidates. Respect moved pins on the next request. Preserve sampled rests, scores, exclusions, order, partial wedges and the full winning visualization.
- test: Compare fixed-seed rankings and cost components before and after on a tee and a short approach. Test pin changes, run pytest and repeat T114 with identical counts.

## T116 — Batch cloud dots and avoid reprojecting unchanged polygons

- status: done
- priority: 900
- depends_on: T114
- milestone: C
- acceptance: Use one instanced draw for visible rests and preserve the original sample index when picking a subsampled dot. Reuse parsed geometry across unrelated panel changes. Keep grid heights and click coordinates independent of exaggeration.
- test: Test index mapping above and below the display cap, changing holes and clearing the cloud. Run viewer tests, build and compare draw calls and frame times with T114.

## T117 — Replay the selected rest in caddie and round history

- status: done
- priority: 910
- depends_on: T109
- milestone: E
- acceptance: Keep the chosen sample identity, carry, surface and endpoint in each history row. When the chosen rest differs from the median, show its own trajectory if available or an explicitly labeled endpoint only. Keep the next start, penalties, review drawer and selected hole consistent. Reviewing an old cloud must never play an index from a different cloud.
- test: Force a non-highlight pick, a water replay, an unavailable trajectory and an unfinished hole. Check labels, coordinates and scoring in viewer tests, then build.

## T118 — Compare landing and rollout on a terrain profile

- status: done
- priority: 920
- depends_on: T117
- milestone: E
- acceptance: Add an optional along-shot elevation profile for a selected path, marking first contact, bounce and rest when supplied. Link profile hover to the map. Show nodata breaks, units and the assumed model. Hide unsupported points for endpoint-only history.
- test: Verify a test-only incline, nodata gap, missing path and unchanged distances at different exaggerations. Run viewer tests and build.

## T119 — Keep full-course regression checks repeatable

- status: done
- priority: 930
- depends_on: T114
- milestone: B
- acceptance: Use pytest durations to isolate slow course generation. Keep real 18-hole checks while avoiding duplicate generation and writes to the live processed shots during tests. Document the fast fixture command and full local verification command with required assets.
- test: Run the full suite twice with durations and compare hashes of local course and shot files before and after. Keep existing assertions for both courses.

## T120 — Bring setup and architecture in line with the current package

- status: done
- priority: 940
- depends_on: T111
- milestone: B
- acceptance: Update README and architecture for publish from existing processed data, the current manifest, the 18-hole hand export, terrain-only Mayfield, the local API, mode controls, and which outputs are assumed. Separate historical grid measurements from current values. Document how to diagnose missing public assets.
- test: Follow the local setup with no downloads. Check both manifests, hand-map byte equality, health, course switching and the viewer build. Both course configs stay unverified.

## T121 — Add a reproducible browser smoke check

- status: done
- priority: 950
- depends_on: T110, T111, T113, T117
- milestone: E
- acceptance: Exercise a published course from a fresh load, start and aim, standalone Finder, failed search, mode change, shot review and server mismatch. Include a narrow viewport, assert visible controls and overlay changes, and keep test data out of real course and find files.
- test: Document and run the smoke command on a local browser. Record browser, viewport sizes and results. Run viewer tests and build.

## T122 — Reuse projected greens for pin requests

- status: done
- priority: 885
- depends_on: T114
- milestone: C
- acceptance: Measure the cold and warm /api/pins path. Project each configured green once per course load and share that geometry for defaults and override validation. Avoid reprojecting other holes on every lookup. Replace the deprecated Shapely transform call with a supported equivalent, preserving axis order, holes and bounds. Keep pin edits visible immediately.
- test: Compare all available Sand Ridge pins and the T114 timings before and after. Test multipart geometry, a moved pin, reset and a missing green. Run pytest with deprecation warnings visible.

## T123 — Measure and reduce viewer startup cost

- status: done
- priority: 905
- depends_on: T114
- milestone: B
- acceptance: Record startup bytes and time until terrain interaction, including texture and mesh costs. Defer optional diagnostics, secondary modes or unused assets where profiling shows a gain. Keep missing-course errors visible. Do not hide Vite's chunk warning by raising its threshold.
- test: Compare cold load and first use of deferred controls against T114 on the same browser and courses. Run viewer tests and production build. Report initial and deferred bytes separately.

## T124 — Compare two tee strategies through the hole

- status: done
- priority: 960
- depends_on: T115, T122
- milestone: E
- acceptance: Play paired seeded trials from the mapped tee to the current green. Expose club and shot assumptions. Report completed means, relative gain with its reference, penalties, unfinished holes, score distributions and tail risk.
- test: Run identical plans, forced water, unfinished trials and a real Sand Ridge comparison. Run pytest.

## T125 — Make decisions and replay accessible on the map

- status: done
- priority: 970
- depends_on: T113, T116, T117, T118, T124
- milestone: E
- acceptance: Show both colored routes together. Select any trial and each shot from a list or map. Animate its path and display simulated chances, counts and terrain context from that lie. Keep recovery and planning readily accessible.
- test: Build and run viewer tests and browser checks on both viewport sizes. Compare hole 10 and replay an approach.

## T126 — Offer experimental practice putts

- status: done
- priority: 980
- depends_on: T125
- milestone: E
- acceptance: Preserve default assumed scoring. Optionally simulate and replay individual putts with the analysis terrain and explicit pace assumptions. Report holed shares and count each stroke once. Avoid field claims.
- test: Test deterministic rolls, missing terrain, replay continuity and scores. Run the Python and viewer suites and replay a practice putt in Chrome.

## T127 — Choose tee lines by club and penalize unmapped rests

- status: done
- priority: 990
- depends_on: T126
- milestone: E
- acceptance: Evaluate mapped fairway width and hazards around each club's projected landing and rest locations, give driver more weight on progress, and distinguish the chosen target from an individual trial. Charge one stroke for a final rest on unknown ground and continue at the nearest mapped playable position. Preserve water replay and actual shot history.
- test: Compare pin and automatic lines for driver, 3-wood and 2-iron on holes 1 and 10. Test nearest playable drops, penalties, next starts and replay. Run pytest, viewer tests, build and Chrome checks.

## T128 — Simulate a hole with club and aim decisions from each lie

- status: done
- priority: 1000
- depends_on: T127
- milestone: E
- acceptance: Select a hole, evaluate clubs and aim points using player dispersion, hazards and follow-up shots, then replay a simulated route. Replan from each resulting position. Show intended aim, alternative costs, water risk, penalties and scoring separately from the realized shots.
- test: Check club and direction choices, golfer settings, hazard costs, replay continuity and real Sand Ridge holes. Run pytest, viewer tests, production build and desktop and narrow browser checks.

## T129 — Plan one numbered shot from a picked position

- status: in_progress
- priority: 1010
- depends_on: T128
- milestone: E
- acceptance: Pick a hole, ball position and stroke number in Auto shot. Use the same club and aim strategy as Auto plan, replay just that shot, account for strokes already taken and clear stale results on edits.
- test: Check selected starts, shot numbering, penalties and invalid locations. Run pytest, viewer tests, build and desktop and narrow Chrome checks.

The active Hole Planner now exposes Auto shot and Auto plan alongside comparison and round planning. Test-only API parity and viewer logic checks passed. T129 remains in progress pending the full prepared-course suite, viewer tests and build, and desktop and 390 px Chrome checks. See [T129 verification and outstanding checks](CADDIE_GREEN_QA.md).

## T130 — Estimate strokes remaining from a position

- status: todo
- priority: 1020
- depends_on: T129
- milestone: E
- acceptance: Estimate expected strokes to hole out for a playable lie, pin and golfer using existing dispersion, surface, hazard and approach geometry. Explain contributions and flag missing inputs per D98.
- test: Check equal-distance lies with different hazards and miss room, unknown tree heights, invalid cells and repeatability.

## T131 — Identify favorable and unfavorable landing zones

- status: todo
- priority: 1030
- depends_on: T130
- milestone: E
- acceptance: Group nearby analysis samples by estimated strokes remaining. Report representative positions, reasons and separate reachability from the selected start for each golfer. Allow multiple targets and either side of a green.
- test: Compare short and long hitters, disconnected targets, par 3 misses and par 5 layups. Verify render resolution cannot change rankings.

## T132 — Expose course strategy through the local API

- status: todo
- priority: 1040
- depends_on: T131
- milestone: E
- acceptance: Return zone geometry, values, reachability, units and limitations for a validated course, hole, start, pin and golfer. Keep coordinates and distances in meters.
- test: Test valid responses, invalid positions, missing data and isolation between golfers and holes.

## T133 — Use position values in shot planning

- status: todo
- priority: 1050
- depends_on: T132
- milestone: E
- acceptance: Evaluate dispersion outcomes with remaining strokes in Auto plan and Auto shot. Count immediate strokes and penalties once and retain the existing fallback when values are unavailable.
- test: Test reachable alternatives, risky misses, penalty accounting, fallback and agreement between both modes with fixed seeds.

## T134 — Show strategy zones in the viewer

- status: todo
- priority: 1060
- depends_on: T133
- milestone: E
- acceptance: Display favorable and unfavorable zones with reasons, strokes remaining and separate reachability. Refresh on golfer, hole, pin or start changes and label estimates as modeled.
- test: Run viewer tests, build and desktop and narrow Chrome checks covering multiple targets, stale results and missing data.

## T135 — Evaluate strategy against the existing planner

- status: todo
- priority: 1070
- depends_on: T134
- milestone: E
- acceptance: Compare both planners on matched starts, golfers and seeds. Report simulated strokes, penalties and limitations separately from any independent observations.
- test: Reproduce paired comparisons across tee shots, layups and approaches. Check missing observations and exclude modeled labels from validation of real accuracy.

## T136 — Review course strategy end to end

- status: todo
- priority: 1080
- depends_on: T135
- milestone: E
- acceptance: Trace representative recommendations from position estimates to viewer and replay. Document limitations, unresolved gates and evaluation results against D98.
- test: Run pytest, viewer tests, build and desktop and narrow Chrome checks. Review units, reachability, unknown canopy heights and data provenance.
