# Architecture

## What exists today

GolfSeek is a local monorepo. Python builds a georeferenced terrain package. A Vite app displays it. The local Python HTTP server handles shots, comparisons, pins and observations. It stores small JSON files locally.

```
courses/<id>/config.json          AOI, CRS, input paths
data/raw/<id>/{dem,imagery}/      local GeoTIFFs (gitignored when large)
        imagery-2006/             reference only; prepare does not drape it
data/processed/<id>/              analysis package (gitignored)
viewer/public/courses/<id>/       copy the viewer actually fetches
src/golfseek/                     preparation library
viewer/src/                       React Three Fiber viewer
tests/                            pytest, including synthetic fixtures
```

The blueprint sketched `terrain/golfseek` and `web/`. The code lives in `src/golfseek` and `viewer/`. Leave it there.

### Preparation

`python -m golfseek.discover --course <id>` queries the National Map products API and inventories local rasters. It writes `data/processed/<id>/discovery.json`. It does not download and it does not invent an empty result.

`python -m golfseek.fetch_imagery --course <id>` requests one OSIP `exportImage` of the working AOI in EPSG:3753, then writes a georeferenced GeoTIFF and a JSON sidecar. The service edge cap is handled by asking for at most 4000 pixels on the long side.

`python -m golfseek.prepare --course <id>` reads the config, clips DEM tiles onto an EPSG:26917 meter grid, and writes the analysis package. When the source is already on that grid it copies a window instead of resampling. A requested spacing finer than the coarsest DEM is an error. Imagery may be bilinearly resampled onto the same grid and is labeled as display-only. Nodata stays nodata. Exit code 2 means the package was written but coverage is incomplete.

Shared geometry is `GridSpec` in `src/golfseek/grid.py`. Sampling is `sample_height` in `src/golfseek/sample.py`. The viewer repeats that bilinear rule in `viewer/src/geo.ts` and projects with proj4. Those two implementations must keep agreeing. The checked-in contract test is `tests/fixtures/sampling_parity.json`, exercised by `pytest tests/test_sampling_parity.py` and `cd viewer && npm run test:parity`.

### Rendering

Vite serves `viewer/public`. The app loads `/courses/<id>/manifest.json`, `elevation.bin`, `valid-mask.bin`, `texture.png`, and available overlays. Relief loads `hillshade.png` on demand. The default course is `sand-ridge`. `?course=` selects another id.

The mesh stride comes from `render_spacing_m` (3 m). Vertex height is elevation minus `base_elevation_m`. A slider scales Y for display only. Clicks sample the full analysis grid. OrbitControls supplies orbit, wheel zoom, and right-drag pan. Top-down sets camera up so north is screen-up. A cone at the north side of the mesh points north, and the panel shows N.

### Course-local frame

Origin is the center of the northwest pixel.

- X east = easting − origin easting
- Y up = elevation − base elevation (lowest valid cell on the last Sand Ridge run)
- Z south = origin northing − northing

Rows increase south. `spacing_y` in the manifest is negative.

## Simulation and review

`golfseek.dev` starts Vite and `play_server`. The published manifest and `GET /api/health` must agree on ID, dimensions and spacing before enabling server actions. The viewer aborts pending checks on cleanup. Course changes reload the document. Static terrain still works offline. Sand Ridge uses the 1742 × 1620 package, Mayfield the 3357 × 3349 package. The earlier 3100 × 2838 Sand Ridge grid is obsolete.

- `publish` and `CourseRuntime` resolve the same configured playing map via `playing.py`. Sand Ridge uses the 18-hole hand export. The runtime caches projected greens and the surface lookup. Pin overrides are read afresh. Mayfield lacks playing features.
- `shot_api.py` maps course coordinates to local meters, resolves the player and lie and calls `monte_carlo.py`. `ballistics.py` integrates flight with drag, lift and wind. Contact, bounce and roll use the analysis grid and assumed surface coefficients. The legacy vacuum model remains separate. Aim is clockwise in degrees from east. Display bearings use north.
- `POST /api/strategy` ranks candidates with a heuristic. Full swings from a tee use `tee_aim.py` to compare rotated landing and rest samples against the hole's fairway and course surfaces, then simulate promising directions again. Candidate scoring skips paths and display polygons. `POST /api/cloud` returns rests, surface counts, indexed drops, saved path indexes and a highlight. Caddie and round histories keep the chosen sample and show only its endpoint when the path is unavailable.
- `POST /api/find` weights raw draws in `localize.py`. `areas.py` splits supported gaps in range or cross-track position. Disjoint sample groups can have overlapping outlines. Counts describe group membership and observed containment within each group. A separate `POST /api/find/confirm` stores the picked position, request and seed. No upload occurs.
- `POST /api/compare` runs paired hole trials in `planner.py`. Each plan returns a tee direction and median target from a separate planning sample. Both plans continue from the previous rest, nearest playable drop for unmapped ground, or previous lie for water. `surface_lookup.py` measures drops in projected meters and `shot_api.py` checks terrain height. Standard scoring uses assumed putts on the selected green. Optional `putting.py` rolls practice putts and supplies conditional putt samples through `/api/cloud`. See D92–D95 for scoring and limitations.
- `App.tsx` owns the course and selected scene. The lazy-loaded `PlanPanel` requests a fresh conditional cloud for each selected shot. `DecisionMap` draws instanced dots, nested regions, colored routes, replay and the terrain cursor. `OutcomePanel` displays sample counts, surfaces and the profile. Height scaling applies to the rendered scene only.
- `POST /api/simulate-hole` runs one adaptive trial in `planner.py`. At each lie `hole_strategy.py` screens the bag, integrates finalist dispersions and prices a different projected follow-up for each playable outcome. The winner and the separately drawn execution each retain their own request. `SimulatePanel` sends the winner's request to `/api/cloud` for the selected step and shares the comparison map and replay controls. See D96.

## Data flow

```
config.json
    -> discover (catalog only)
    -> fetch_imagery or a manual GeoTIFF
    -> prepare
         -> data/processed/<id>/{manifest,elevation.bin,valid-mask.bin,terrain.tif,texture.png,hillshade.png,qa.json}
         -> python -m golfseek.publish --course <id>
         -> viewer/public/courses/<id>
    -> Vite viewer
         -> mesh at render spacing
         -> click -> proj4 + bilinear sample of the full grid
```

Mayfield uses the same commands and a different config. Local DEM and OSIP imagery live under `data/raw/mayfield/`; the prepared package is under `data/processed/mayfield/` after `prepare`.

## Boundaries

- `find_root` walks upward for `pyproject.toml` and `courses/`.
- Network I/O uses `curl` so binary downloads are not corrupted by text handling. Failures stay failures.
- Checksums of source GeoTIFFs are stored on the manifest source records.
- `viewer/dist` is a production build artifact and is gitignored.

## Local strategy zones

`POST /api/strategy-zones` reads the active course, current pin and default golfer.
It leaves `/api/strategy` unchanged and saves no edits. Example request for one
comparison profile and the golfer's own bag at the mapped tee

```json
{
  "hole": 4,
  "driver_totals_m": [251.46],
  "step_m": 6,
  "club_ranges": {"driver": {"typical_carry_m": 220}},
  "miss": {"lateral_bias_m": 2},
  "wind_speed_m_s": 3,
  "wind_from_deg": 270
}
```

Only integer `hole` (1–18) is required. Supply both `easting` and `northing`
in projected course meters to override the tee. The opening lie remains a tee.
Wind defaults to calm and accepts 0–40 m/s and a finite direction in degrees.
Club and miss settings follow simulate-hole, with metric `_m` fields converted
to the planner's internal `_yd` edit format. Existing viewer `_yd` inputs also
work. Use one unit per setting. Metric edits must be finite JSON numbers, and
booleans are rejected in either unit. Driver totals default to 228.6, 251.46 and
274.32 m. An empty array selects only the saved bag. To bound computation,
supply at most eight positive totals up to 500 m and a lattice step of 1–30 m
(default 6 m, independent of the render mesh). Missing required mapping,
invalid terrain at start or pin, and invalid inputs return HTTP 400 with
`code`, `message` and `error`.

The response includes course ID, hole, par, CRS, wind, profiles, `step_m`,
`assumptions`, `confidence`, `verified: false` and ordered `stages`.
`start_m`, `pin_m`, `point_m` and Polygon `polygon.coordinates` use projected
[easting, northing] meters. Corresponding `start_xz`, `pin_xz`, `point_xz`
and `polygon_xz` rings use viewer [x east, z south] meters from the grid origin.
Each stage identifies its profile and origin and lists ranked `best` and
`avoid` zones or a reason for missing targets. A stage lists up to three
separate avoid zones of each kind, so water on both sides of a fairway can
appear. Greenside lists one per side of the pin. Zones include distances,
club, aim, expected strokes, difference from the stage median, reasons,
confidence and factors such as room, canopy and next-shot surface shares.
Unknown stroke values are null. Finish probabilities estimate a particular
club and aim using flat samples. Terrain gates coverage. Later stages follow
the golfer's leading target. Incomplete mapping limits confidence.

In the viewer, **Plan hole → Course strategy** is `StrategyMapPanel`. It requests
zones after inputs settle and shows a reply only while its hole, pin, bag, miss and
wind still match. `strategyZones.ts` parses, triangulates and hatches zones in
analysis meters and `StrategyZonesLayer` drapes them inside the scaled scene.
The 250, 275 and 300 yard golfers each send a bag scaled by driver total as
`club_ranges` with empty `driver_totals_m`, so later stages follow that golfer.
Terrain clicks select zones by local coordinates.

Each server keeps 16 recent responses in memory, keyed by course, hole,
par, pin, start, saved golfer contents, transient edits, wind, ordered
driver totals and lattice step. Mutable inputs are resolved before lookup.

## Caddie and green selection · 2026-12-31

App owns the course URL, selected hole, profile, scorecard tee, pins, wind, spread and risk. Course changes reload the shell. The top bar selects profile and tee. The briefing and tools share controlled playing conditions. A scorecard tee selects display yardage. Hole plans use mapped starts. The shot simulator and strategy requests can use a placed ball. Local geometry stays in metres with x east and z south.

The briefing keys loads by selection and saved strategy. Its opening feeds Spot View and the terrain aim. The planner compares explicit club sequences, while round projection supplies a separate opening per unsaved hole. Strategy play requests a recommendation followed by a cloud for its club and bearing. Each simulated shot retains its own card and cloud. These are separate samples. The decision overlay follows terrain for display only. See CADDIE_API.md.

GreenExplorer receives detached local points. Coverage and reads use green.v1 and projected metres on the analysis grid. Unsupported areas have no advice. Practice replay cannot write pins or strokes. Only the explicit simulated putt form replaces assumed putts in memory. See GREEN_READER_API.md and CADDIE_GREEN_QA.md.
