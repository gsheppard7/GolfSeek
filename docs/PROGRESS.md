# Progress

Updated 2026-12-07 after the full hand trace, pin placement, lie-scaled dispersion, and the fairway-first heuristic.

## Current milestone

Sand Ridge holes 1–18 are on `features-manual.geojson`, exported from `features-manual.gpkg`. `verified` stays false. The computer map and trace draft were not overwritten. Shot Lab simulates a new dispersion draw each time, aims at a pin on the green, and scales the launch for the lie under the ball. Strategy prefers green, then a closer fairway, then rough, and treats water as a penalty that can still happen.

## Verified this session

- `python -m golfseek.playing export-manual --course sand-ridge` wrote 157 features, with tee, fairway, green, and rough on every hole.
- `python -m golfseek.holes_index --course sand-ridge` reported 18 numbered fairways.
- `python -m golfseek.tee_shot_carry --course sand-ridge` wrote 22 stored shots and no missing holes. `python -m golfseek.assumed_shot --course sand-ridge --shots` wrote 18 shots and no missing holes.
- `python -m golfseek.publish --course sand-ridge` updated the viewer course files. The shot server must be restarted to load the new polygons and routes.

## Files

`courses/sand-ridge/features-manual.geojson`, `courses/sand-ridge/holes.json`, `data/processed/sand-ridge/tee-shots.json`, `data/processed/sand-ridge/shots.json`, `viewer/public/courses/sand-ridge/features.geojson`, `src/golfseek/lie.py`, `pins.py`, `strategy.py`, `shot_api.py`, `monte_carlo.py`, `play_server.py`, `viewer/src/App.tsx`, `viewer/src/modes/ShotLabPanel.tsx`, `viewer/src/round.ts`, `viewer/src/shot.ts`, `viewer/src/Terrain.tsx`, `viewer/src/roundMapMarkersLayer.tsx`, `viewer/src/shell/ResultsDrawer.tsx`, `docs/DECISIONS.md`, `docs/HOLE_COVERAGE.md`.

## Checks

`python3 -m pytest -q` passed. `cd viewer && npx tsc --noEmit` passed. `npm run test` passed (144). The shot server was restarted and `GET /api/pins` returned 18 green-interior pins with `verified` false.

## Not started

Phone, video, and drone work stay blocked (T20, T61–T64). Extent confirmation stays blocked (T14). Round simulation stays unavailable until short game and putting exist. The ballistic coefficients and lie scales are not calibrated to a launch monitor. Pins are placed markers, not the club's pin sheet.

## Next task

Restart the shot server, open a hole, click a lie, and Simulate. Move a pin on the green if you want the target off center. Create `STOP` in the repo root to halt overnight runs. Do not create the initial git commit from an agent session.

## Handoff

Start both processes with `python -m golfseek.dev --course sand-ridge`. Diagnostics stay behind Settings. Simulate draws a dispersion cloud with a new seed. The highlighted path is the sample nearest the median carry.
