# Progress

Updated 2026-12-06 after **T19** (Monte Carlo resting cloud on a synthetic hole).

## Current milestone

Gate B (terrain MVP) is running on Sand Ridge and Mayfield has a prepared analysis package. Gate C has the optional surface overlay and a single traced hole on Sand Ridge. Neither course extent is verified. Gate D is complete through bounce and roll on the analysis grid. Gate E adds a Monte Carlo resting cloud with per-mode 50% and 90% disks on a synthetic bimodal fixture; phone and field work remain blocked on `T20`.

## Verified this session (T19)

- `golfseek.monte_carlo` adds `LaunchNoiseSpec`, `simulate_monte_carlo_resting_cloud`, `assign_resting_modes`, and per-mode `ContainmentDisk` regions at 50% and 90% point coverage. k=2 splitting keeps two modes when both clusters are large enough and separated; a single global disk is not used for multimodal output.
- Synthetic test hole: flat fairway with a narrow bunker strip in the landing zone; declared speed and angle noise produces two resting modes. Same seed reproduces identical resting coordinates.
- Timing note on this machine (synthetic bimodal fixture): ~24.5 s per 1000 trajectories; `DEFAULT_TRAJECTORY_COUNT=2000` would be ~49 s (benchmark before locking a production count in the 1_000–5_000 band).
- Checks: `.venv/bin/pytest` (63 passed), including `tests/test_monte_carlo.py`.

## Prior session (T18)

- `golfseek.projectile` bounce and roll through `simulate_shot_to_rest` with `ASSUMED_SURFACE_COEFFS`.
- Checks: `.venv/bin/pytest` (59 passed), including `tests/test_bounce_roll.py`.

## Prior session (T17)

- Terrain intersection via `sample_height` in `simulate_terrain_projectile`.
- Checks: `.venv/bin/pytest` (55 passed), including `tests/test_terrain_projectile.py`.

## What already works

- Discover, OSIP export, prepare, and publish for a course id.
- Sand Ridge and Mayfield analysis packages at 1 m; optional `features.geojson` on Sand Ridge.
- Viewer: orbit/pan/zoom, inspect, profile, surface overlay when published.
- Python and viewer height sampling stay aligned via the shared parity fixture.
- Deterministic shot chain: vacuum flight, one assumed bounce, roll to stop, then Monte Carlo clouds on synthetic grids.

## What is partial

Extent not verified on either course; only hole 1 traced on Sand Ridge; Mayfield not published to the viewer; `verified` false on both courses.

## Not started

Viewer integration for resting clouds, phone tracking, field validation, drone behavior (`T20` blocked).

## Next task

`T21` checks that holes 1 through 18 are numbered on the playing corridors. Those corridors are currently `class` `rough` because the color draft mislabeled them. T21 retags only the numbered ones to `fairway`. If a number is missing, that task blocks itself and the overnight run stops. `T14` and `T20` stay blocked.

## Handoff

Run `python overnight.py --dry-run` to confirm the orchestrator reports blocked. Create `STOP` in the repo root to halt overnight runs. Do not create the initial git commit from an agent session.