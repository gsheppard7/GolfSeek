# Progress

Updated 2026-12-07 after partial wedges, picking a rest, and the round simulator.

## Current milestone

Sand Ridge holes 1–18 are on `features-manual.geojson`. `verified` stays false. A wedge inside its max carry is flown at the yards that remain, not at a full swing. AI Caddie shows that landing and lets you click a rest to play it. The round walks holes 1–18 with the same recommendation and an assumed putt once the ball is on the green.

## Verified this session

- `python -m golfseek.playing export-manual --course sand-ridge` wrote 157 features, with tee, fairway, green, and rough on every hole.
- `python -m golfseek.holes_index --course sand-ridge` reported 18 numbered fairways.
- `python -m golfseek.tee_shot_carry --course sand-ridge` wrote 22 stored shots and no missing holes. `python -m golfseek.assumed_shot --course sand-ridge --shots` wrote 18 shots and no missing holes.
- `python -m golfseek.publish --course sand-ridge` updated the viewer course files. The shot server must be restarted to load the new polygons and routes.

## Files

`src/golfseek/strategy.py`, `src/golfseek/player.py`, `src/golfseek/shot_api.py`, `src/golfseek/monte_carlo.py`, `viewer/src/App.tsx`, `viewer/src/shotOverlay.tsx`, `viewer/src/modes/CaddiePanel.tsx`, `viewer/src/modes/GolferFields.tsx`, `viewer/src/modes/RoundPanel.tsx`, `tests/test_strategy.py`, `tests/test_player_limits.py`, `tests/test_dispersion.py`, `docs/DECISIONS.md`.

## Checks

`python3 -m pytest tests/test_strategy.py tests/test_player_limits.py tests/test_dispersion.py -q` passed. `cd viewer && npx tsc --noEmit` passed. From 19 yards short of the hole 8 pin, with 5-iron yards also in the request, the recommendation was a sand wedge aimed at 19 yards. A short cloud from that request had a median carry of about 15 yards. Each caddie and round shot keeps its path, so the hole can be clicked through afterwards.

## Not started

Phone, video, and drone work stay blocked (T20, T61–T64). Extent confirmation stays blocked (T14). Putting is still an assumed 1 or 2 putts, not a green read. The ballistic coefficients, lie scales, and miss tendencies are not calibrated to a launch monitor. Pins are placed markers, not the club's pin sheet.

## Next task

Restart the shot server, open a hole, click a lie, and Simulate. Move a pin on the green if you want the target off center. Create `STOP` in the repo root to halt overnight runs. Do not create the initial git commit from an agent session.

## Handoff

Start both processes with `python -m golfseek.dev --course sand-ridge`. Diagnostics stay behind Settings. Simulate draws a dispersion cloud with a new seed. The highlighted path is the sample nearest the median carry.
