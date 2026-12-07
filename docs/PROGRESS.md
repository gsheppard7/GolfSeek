# Progress

Updated 2026-12-07 after **T34–T60** (round play on the trace-model draft).

## Current milestone

The Sand Ridge viewer plays on `trace-model-draft.geojson`. A click sets a start and an aim. One shot, a dispersion cloud, a round log, a club bag, and eye-height / replay cameras live in the existing viewer. `verified` stays false. T61–T64 stay blocked until a recording exists.

## Verified this session (T34–T60)

- `playing_features` is `trace-model-draft.geojson`. Publish copies it into the viewer and writes `features-source.json`. `courses/sand-ridge/features.geojson` and the processed copy stay the computer map.
- Lie readout uses the analysis-grid Horn slope (`src/golfseek/lie.py`, `viewer/src/lie.ts`, `tests/fixtures/slope_parity.json`).
- `holes.json` and `shots.json` were regenerated from the draft. Missing fairways: holes 4 and 8. Shots remain assumptions.
- One aimed shot, the shared fixture `tests/fixtures/shot_parity.json`, round log, bag, clouds, aim ranking, batch summary, green fall line, and hole book are in `src/golfseek/round_shot.py`. The viewer talks to `python -m golfseek.play_server`.
- `features-manual.geojson` and `features-diff.json` were written. `playing_features` was not switched.
- T61–T64 stay blocked in `docs/BLOCKERS.md` (B6).

## Files

`src/golfseek/playing.py`, `lie.py`, `round_shot.py`, `play_server.py`, `publish.py`, `holes_index.py`, `assumed_shot.py`, `viewer/src/App.tsx`, `Terrain.tsx`, `RoundPanel.tsx`, `round.ts`, `lie.ts`, `courses/sand-ridge/bag.json`, `config.json`, `holes.json`, `docs/TASKS.md`, `docs/DECISIONS.md`, `docs/HOLE_COVERAGE.md`, `docs/BLOCKERS.md`.

## Checks

`.venv/bin/pytest`. `npm test` and `tsc --noEmit` in `viewer/`. `python -m golfseek.holes_index --course sand-ridge`. `python -m golfseek.assumed_shot --course sand-ridge --shots`. `python -m golfseek.publish --course sand-ridge`. `python -m golfseek.playing export-manual` and `diff`.

## What already works

Discover, prepare, and publish for Sand Ridge and Mayfield. The playing overlay is the draft. Assumed shots skip holes 4 and 8. The round panel can fire one shot when the local play server is running.

## Not started

Phone, field, and video work stay blocked (T20, T61–T64). Extent confirmation stays blocked (T14).

## Next task

**T89.** The round buttons currently do nothing until a start is set and the shot server is running, and the narrow layout lets the map sit on the controls. Fix the buttons and the camera first. **T65** (hand-map tee shots for holes 1–9) follows that. T61–T64, T14, and T20 stay blocked.

## Handoff

Start the viewer with `python -m golfseek.play_server --course sand-ridge` and `npm run dev` in `viewer/`. Create `STOP` in the repo root to halt overnight runs. Do not create the initial git commit from an agent session.
