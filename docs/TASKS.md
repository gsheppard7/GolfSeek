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
