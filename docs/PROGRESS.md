# Progress

## iPhone app · 2027-01-01

Direct user request. Next roadmap task remains T129 (in progress). No task status, blocker, saved pin, course package or `verified` flag changed.

- New standalone SwiftUI app in `ios/`. It needs no server. Tabs: Play (caddie, other clubs, own aim, 3D replay, green reader, ball finder, shot logging), Plan (two-plan comparison, 18-hole projection, 3D replay of a typical hole), Bag (clubs, misses, several golfers) and Round (scorecard, shots, bag calibration).
- `ios/GolfSeekCore` is a Swift port of the engine. `ios/scripts/export_course.py` builds the course pack and the Python reference answers. `ios/run-tests.sh <folder>` runs the comparison, the app walk-throughs and a picture export.
- Changed `src/golfseek/shot_browser.py`. The 58° is now the only club offered at or under its full carry, as the golfer asked on 2026-12-17. A lie the golfer picks now reaches the full simulation. Before, only the quick screening used it. Added a regression test in `tests/test_caddie_live.py`.

### Verification

- `.venv/bin/python -m pytest` passed in full. No viewer files changed and no viewer checks were run.
- `.venv/bin/python ios/scripts/export_course.py`, then the comparison on this Mac: 1,500 shots, 144 caddie answers, 216 putt reads, 12 plan comparisons, 18 projected holes and 20 finder searches all matched Python. Caddie median 1.4 ms, slowest about 9 ms.
- Yardage entry matched within 0.25 m in 52 of 54 cases. The other two are on hole 15, off by 4.5 m and 1.3 m. `caddie_live._resolve_distance_point` starts its circle due east, on that fairway, and picks the middle of one piece. The app uses the true middle. The Python is unchanged.
- `ios/run-tests.sh` passed 11 walk-throughs on the iPhone 16 Pro and iPhone SE (3rd generation) simulators, iOS 18.3. An unsigned Release build for iPhone succeeded at 24 MB.
- **Not done:** nothing has run or been timed on a real iPhone.
- **Not in the app:** optimal and strategy zones, hole briefing and Spot View, the Round Simulator, numbered Auto shot, and 3D putting. The caddie has one mapped tee per hole.
- **Before an App Store release, a person needs to settle:** use of the club's name, scorecard and traced course data (see B2), the imagery terms, an app icon, and an Apple developer team for signing. The app ships `players/default.json` as its starting bag.

## T129 numbered Auto shot and API corrections · 2026-12-31

Next task **T129** remains `in_progress` for verification. No later task started. See [QA and remaining Chrome steps](CADDIE_GREEN_QA.md) and the local package gap in B7.

- Hole Planner keeps Compare & round as its initial view. Auto plan and Auto shot share the current golfer, edited bag, spread, misses, wind and risk. Auto shot uses the picked position and stroke number, shows prior strokes, projection and penalty outcomes, and replays one numbered swing. Edits cancel both execution and cloud updates and clear the map and replay. A ball on the selected green uses assumed putts only.
- Null strategy preferences now follow the omitted-field path through ranking and response generation. Putting checks for a whole-number hole from 1 through 18 before using it. No changes to course packages, saved formats or verification flags.
- Changed `viewer/src/{App.tsx,DecisionMap.tsx,courseReplay.ts}`, `viewer/src/modes/{HolePlannerPanel.tsx,PlanPanel.tsx,SimulatePanel.tsx,autoShot.ts,autoShot.test.ts,panels.css,panels.test.ts}`, `src/golfseek/{shot_api,putting}.py`, `tests/test_{auto_shot,caddie_contract,putting_api}.py` and `docs/{TASKS,PROGRESS,CADDIE_GREEN_QA}.md`.

### Verification

- `.venv/bin/python -m pytest`, `npm --prefix viewer test` and `npm --prefix viewer run build` each exited 127. The worktree lacks the virtual environment and viewer dependencies. No installs were made.
- `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest tests/test_auto_shot.py tests/test_caddie_contract.py tests/test_putting_api.py tests/test_position_planning.py --tb=short --disable-warnings` passed 41 and skipped five prepared-course checks. The test-only handler comparison matched the full decision and sampled swing at an identical start. The new API cases failed before the fixes and passed afterward.
- `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest --tb=short --disable-warnings` with loopback exited 1 with 307 passed, 27 skipped and four missing-package failures in test_mayfield_discovery and test_publish. `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest tests/test_overnight_status.py --disable-warnings` passed four after the roadmap edit.
- `node --input-type=module` with the in-memory test hook in CADDIE_GREEN_QA.md passed all six autoShot.test.ts checks. `node --check` passed for viewer/src/modes/{panels.test,autoShot}.ts and viewer/src/courseReplay.ts. These checks exclude React rendering, type checking and browser behavior.
- Outstanding checks include the configured suites, build and desktop and 390 × 844 Chrome against the local prepared course and matching API. Confirm target sizes and layout, map placement, single-swing replay and clearing after edits with delayed responses.

## Sand Ridge green layers and 3D replay · 2026-12-31

Direct viewer request. Next roadmap task remains T129 (in progress). No task status, saved pin, score, verification flag or course package changed.

Changed viewer/src/{App.tsx,Terrain.tsx,DecisionMap.tsx,GreenExplorer.tsx,greenReaderApi.ts,CourseScene.tsx,CourseStudio.tsx,useCourseStudio.ts,courseReplay.ts,courseReplay.test.ts,courseStudio.css}, viewer/src/modes/{HolePlannerPanel,ShotSimulatorPanel}.tsx and docs/{PROGRESS,DECISIONS}.md.

- The map's Green control offers per-hole slope and assumed speed layers, zoom and 3D practice. The 2D book and 3D view share practice inputs. Use Behind ball to compare straight aim with the predicted roll. Aim and speed estimates depend on the existing green.v1 solver and the supported part of the 1 m terrain grid.
- Replay the recommended trial or any selected trial in Hole Planner. Select a single swing there or replay the ideal or sample shot in Shot Simulator. Flight and roll follow returned path samples. A separate practice roll can follow a full trial's supported finish. Changing Stimp does not rescore trials.
- `npm --prefix viewer test` passed 292 tests. `npm --prefix viewer run build` passed with Vite's chunk-size warning. `git diff --check` passed.
- `.venv/bin/python -m pytest` passed all 317 tests with loopback access, with 128 Shapely deprecation warnings. The sandboxed run passed 315 and denied two server binds. Both HTTP tests also passed in isolation with loopback access.
- `.venv/bin/python` with inline CourseRuntime and green_request checks found supported cells on all 18 greens. From the supported cell centre nearest 3 m distance to each pin, 17 reads succeeded at Stimp 10. Green.sample rejected the current hole 12 pin. No position was moved to compensate. These checks establish coverage and numerical behavior only.
- Temporary local checks `node /private/tmp/gs-studio.mjs` and `node /private/tmp/gs-studio-12.mjs` used Chrome 159 and a loopback Sand Ridge server with read and simulation routes. Checked desktop and 390 × 844 layouts, zoom, layer independence on holes 1 and 2, 2D book edits, valid and invalid placement, hole 1 recommended trial through practice, pause, orbit, 2× playback and single-shot replay. Hole 12 warned about the unsupported pin, rejected a path across the gap, played a supported practice line and discarded the temporary cup on exit.

## Shot Simulator repair · 2026-12-31

Next T129 remains in progress. The orchestrator reported 315 Python tests and 287 viewer tests passed with viewer build exit 0 before this repair. Earlier worktree failures below are local snapshots.

Changed src/golfseek/{shot_browser,candidate_evaluation}.py, tests/test_candidate_evaluation.py and docs/{PROGRESS,CADDIE_API,CADDIE_GREEN_QA,BLOCKERS}.md. Browser finalists now use the shared evaluator, risk ranking and requested-draw rates. Null wind fields inherit numeric strategy values. The regression switches winners on identical test draws and checks 19/20 greens with one unfinished draw.

- `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest tests/test_candidate_evaluation.py -q --tb=short` exited 0 (8 passed, 1 skipped).
- `.venv/bin/python -m pytest`, `npm --prefix viewer test` and `npm --prefix viewer run build` each exited 127 here (missing virtual environment, Vitest and tsc).
- `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest --tb=no --disable-warnings -o addopts='' -q` exited 1 (285 passed, 26 skipped, 6 failed). Three Mayfield and one Sand Ridge publication or package checks still require B7 files. Both denied loopback tests passed separately with local bind access using `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest tests/test_play_api.py::test_http_health_and_malformed_shot tests/test_profiles_and_planner.py::test_profiles_and_saved_strategies_http -q --tb=short` (exit 0).
- Prepared-course replay and desktop and 390×844 browser QA remain unrun here. In Shot Simulator, switch risk with the same target and confirm the refreshed optimal club minimizes the selected cost among physics-scored clubs. Different preferences can agree.

## App integration · 2026-12-31

Next T129 (in progress). T130–T136 remain todo. See [QA, evidence and unrun checks](CADDIE_GREEN_QA.md). This worktree has the B7 package gap. No verification flags or saved course files changed.

- Connected controlled conditions, corrected the misplaced opening field in the picker, kept saved plans scoped by course and profile, preserved existing plans during bulk saves, and added retry. Fixed default-player range writes, stale clouds and projections, next-tee placement and replay selection. Integrated practice and explicit simulated putt counts.
- Viewer files under viewer/src include App.tsx, DecisionMap.tsx, RoundPanel.tsx, CaddieMap.tsx, caddieMap.ts, api.ts, round.ts, entry/{appView.ts,briefing.ts,HoleBriefing.tsx}, modes/{HolePlannerPanel,ShotSimulatorPanel,CaddiePanel,RoundPanel}.tsx, caddieMap.test.ts, caddieIntegration.test.ts, greenIntegration.test.ts, entry/briefing.test.ts and modes/panels.test.ts. Also tests/test_play_api.py and docs/{ARCHITECTURE,DECISIONS,PROGRESS,TASKS,BLOCKERS,CADDIE_GREEN_QA}.md.
- `.venv/bin/python -m pytest`, `npm --prefix viewer test`, `npm --prefix viewer run build` each exited 127. `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest --tb=short --disable-warnings` with loopback exited 1 (285 passed, 26 skipped, 4 missing-artifact failures). Focused Node fallback 17 passed. `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest tests/test_overnight_status.py --disable-warnings` passed 4 after the roadmap edits. Seeded benchmark and candidate tests with GOLFSEEK_FAST=8192 passed 9 and skipped 1. Commands, performance limits and prior workstream evidence are in the QA report, CADDIE_BENCHMARK.md and GREEN_COVERAGE.md.

## Paired caddie benchmark, 2026-12-30

Changed src/golfseek/{benchmark,evaluate_positions,candidate_evaluation,hole_strategy}.py, scripts/benchmark_caddie.py, tests/test_{caddie_benchmark,evaluate_positions}.py, docs/CADDIE_BENCHMARK.md and this log. See the benchmark report for exact experiment commands and test-only results. Next related task T135 needs B7 packages, absent here. No status change.

Full /opt/homebrew/bin/python3.11 -m pytest --tb=short --disable-warnings with loopback access gave 274 passed, 24 skipped and four B7 failures (three Mayfield discovery checks and Sand Ridge publication). npm --prefix viewer test and npm --prefix viewer run build lacked vitest and tsc.

## Entry flow repair 3, 2026-12-29

Fixed one review finding in mobile map framing. No Python, course data, task statuses, blockers or `verified` flags changed.

**No commands were run in this session.** Still to run: `npm --prefix viewer test`, `npm --prefix viewer run build` and `.venv/bin/python -m pytest`.

- **Mobile framing:** at 800 px and narrower, top-down framing now keeps the hole below the map toolbar. The reserved top space is 240 px: the toolbar's 180 px offset, its 52 px height and an 8 px gap.
- **Test:** `appView.test.ts` reads the toolbar's position and height from `styles.css` and checks that the hole clears it at 390 × 844.
- **Files:** `viewer/src/entry/appView.ts` and `viewer/src/entry/appView.test.ts`.

## Entry flow repair 2, 2026-12-29

Fixed three review findings in the hole briefing and Spot View. No Python, course data, task statuses, blockers or `verified` flags changed.

**No commands were run in this session.** Still to run: `npm --prefix viewer test`, `npm --prefix viewer run build` and `.venv/bin/python -m pytest`.

- **Pin aim:** saved pin-aim shots at the green now end at the pin itself, not the center of the clipped green zone. If the pin position is missing, the target shows as unavailable.
- **Map overlay:** with a saved strategy, the map draws only the target zones, aim markers and routes that the briefing steps use. With nothing saved it still draws the whole zone model.
- **Spot View:** the diagram description says "tee at the bottom" only when the tee line is drawn.
- **Files, all in `viewer/src`:** `App.tsx`, and in `entry/`: `briefing.ts`, `useHoleBriefing.ts`, `SpotView.tsx`, `briefing.test.ts`, `spotView.test.ts` and the new `briefingOverlay.test.ts`.

## Entry flow repair 1, 2026-12-29

Fixed two review findings in the hole briefing. No Python, course data, task statuses, blockers or `verified` flags changed.

**No commands were run in this session.** Still to run: `npm --prefix viewer test`, `npm --prefix viewer run build` and `.venv/bin/python -m pytest`.

- **Saved shot targets:** each saved club now takes a target only from its own place in the shot order, so a repeated club no longer reuses one. A strategy saved with pin aim takes only targets at the pin. Anything else shows "Target line unavailable".
- **Spot View:** it reads the live briefing, so opening it while the hole is loading no longer freezes it on incomplete data.
- **Files, all in `viewer/src`:** `App.tsx`, and in `entry/`: `briefing.ts`, `HoleBriefing.tsx`, `SpotView.tsx`, `appView.ts`, `index.ts`, and the briefing, Spot View and view tests.

## Entry flow integration, 2026-12-29

Connected the landing view, hole briefing and Spot View to the redesigned viewer. See D101. No task statuses, blockers, Python, course data or `verified` flags changed.

**No commands were run in this session.** The code was checked by reading only. Still to run: `npm --prefix viewer test`, `npm --prefix viewer run build`, `.venv/bin/python -m pytest`, and a browser check on desktop and at 390 px.

- **Flow:** the viewer opens on the landing view, and the brand button returns to it. The four cards open the hole picker and briefing, Hole Planner, Shot Simulator and golfer profiles. Jumps from a briefing keep the hole and golfer. The simulator starts from the stored tee when there is one.
- **Map:** overlays clear when the hole, mode or view changes. Map clicks edit only while a tool is open. Changing hole now also clears the simulator's ball, target and results, which belonged to the previous hole.
- **Keyboard:** the profile dialog traps focus, closes on Escape and returns focus. Map shortcuts are off behind the landing view and dialogs.
- **Styles:** planner, simulator and profile layout moved from `styles.css` to `panels.css`, and unused rules were removed. The briefing sits where the tool drawer does.
- **Files, all under `viewer/src`:** `App.tsx`, `styles.css`, `modes/panels.css`, `shell/TopBar.tsx`, `shell/ProfilesModal.tsx`, and in `entry/`: `appView.ts`, `appView.test.ts`, `index.ts`, `entry.css`, `LandingView.tsx`, `HoleBriefing.tsx` and `SpotView.tsx`. Docs: this file and `docs/DECISIONS.md`.

Known gap: `scripts/viewer-smoke.mjs` predates the redesign and does not go through the landing view, so it needs updating before it is used as a check.

## Unified Hole Planner, Shot Simulator & Golfer Profiles, 2026-12-27

Direct user request to consolidate the viewer's multiple overlapping tabs into two primary tools plus saved golfer profiles and per-hole saved strategies. No task statuses were changed (`T129` stays `in_progress`, `T130–T136` stay `todo`). No git commits were made, and `verified` stays `false`.

- **Backend:**
  - `src/golfseek/profiles.py` — local golfer profile CRUD in `players/<id>.json` with distance scaling, skill presets (`scratch`, `mid`, `high`), miss tendencies, and safe ID handling (`default` protected from deletion).
  - `src/golfseek/saved_strategies.py` — per-course, per-golfer saved hole strategies in `data/local/saved-strategies/<course>__<player>.json`.
  - `src/golfseek/hole_planner.py` — `plan_hole` (Plan A, Plan B with customizable per-shot club sequences, plus Optimal/Ideal 3rd option with well-struck centered execution path; Optimal never scores worse than Plan A/B on paired trials) and `round_projection` (18-hole score projection with optimal, ideal, and saved totals).
  - `src/golfseek/shot_browser.py` — `browse_clubs` evaluates all eligible clubs from any valid course point, lie, slope, and wind to a pin or custom target, identifying the optimal club and ideal shot preview.
  - `src/golfseek/play_server.py` — added `/api/profiles`, `/api/profiles/<id>`, `/api/saved-strategies`, `/api/saved-strategies/<hole>`, `/api/plan-hole`, `/api/round-projection`, `/api/browse-clubs`, `DELETE` support, and `player_id` on `GET /api/player`.
  - `src/golfseek/planner.py` — `_conditions` now passes `body` to `_player` so `player_id` works across existing endpoints.
- **Viewer:**
  - Simplified `viewer/src/shell/TopBar.tsx` and `StatusDot.tsx` to two primary tabs (**Hole Planner** and **Shot Simulator**) plus a **Golfer** profile button. Legacy modes remain available under Settings.
  - Added `viewer/src/plannerApi.ts`, `viewer/src/shell/ProfilesModal.tsx`, `viewer/src/modes/HolePlannerPanel.tsx`, and `viewer/src/modes/ShotSimulatorPanel.tsx`.
  - Updated `viewer/src/App.tsx`, `viewer/src/DecisionMap.tsx`, `viewer/src/outcomes.ts` (added 3rd Optimal plan color `#a7f760`), and `viewer/src/styles.css`.
- **Tests & verification:**
  - Added `tests/test_profiles_and_planner.py`.
  - `.venv/bin/python -m pytest tests/test_profiles_and_planner.py tests/test_play_api.py tests/test_planning.py tests/test_hole_strategy.py -q` — 29 passed in 20 s.
  - `cd viewer && npm test` — 25 files, 175 tests passed.
  - `cd viewer && npm run build` — passed cleanly in 1.88 s.
  - Restarted `.venv/bin/python -m golfseek.dev --course sand-ridge` (`http://localhost:5173/`).

## T129–T136 repair 5, 2026-12-27

The project owner reports that project checks now run with the prepared Mayfield and Sand Ridge files and that all pytest tests pass (exit 0, 2026-12-27). B7 is resolved for project checks, and the four failures in the repair 2 entry are historical. That run predates the edits below. The first writer ran no commands. The second writer ran focused checks below. A full post-edit pytest run remains pending.

- `src/golfseek/strategy_zones.py` keeps up to three separate avoid zones of each kind per stage, so water on both sides of a fairway is no longer cut to one. Greenside still lists one per side.
- The same file rejects booleans, strings and non-finite values in metric golfer edits, and booleans in yard edits.
- `evaluate()` in `src/golfseek/evaluate_positions.py` rejects `samples` below 1.
- Added tests for each in `tests/test_strategy_zones.py`, `tests/test_strategy_zones_api.py` and `tests/test_evaluate_positions.py`. Updated `docs/ARCHITECTURE.md` and `docs/BLOCKERS.md`.
- Updated only `docs/PROGRESS.md` in the second turn. The default Python lacked pytest. With framework Python 3.12, `PYTHONPATH=.:src python3 -B -m pytest -p no:cacheprovider tests/test_position_planning.py tests/test_evaluate_positions.py tests/test_strategy_zones*.py -s --tb=short -q` exited 0 with one skip. Reran T135 via `PYTHONPATH=.:src python3 -B -` calling `evaluate(rt, 50000000, 2, 1)`. The T133 and T135 entries below record the nine-aim results. This worktree lacks the processed packages and viewer dependencies.

No run is recorded for `npm test`, `npm run build`, `node scripts/viewer-smoke.mjs` or the Sand Ridge `evaluate_positions` command with the packages. T129 stays in_progress and T130–T136 stay todo. Next rerun pytest, then the three viewer checks for T129.

## T129–T136 repair 2, 2026-12-26

The verification runner ran `.venv/bin/python -m pytest` after repair 1: 244 passed, 21 skipped, 4 failed in 37.59 s. The repair 1 import fix works, and its new position planning test passed. The HTTP socket failure listed in earlier entries did not recur.

The four failures are the three checks in `tests/test_mayfield_discovery.py` and `test_sand_ridge_viewer_features_match_hand_map` in `tests/test_publish.py`. Each stops at a missing gitignored course file, before reaching any course strategy code. The raw terrain is absent too, so the packages cannot be rebuilt here. The tests are unchanged. Added B7 to `docs/BLOCKERS.md` with the setup needed. This session changed only these two docs and ran no commands.

T129 stays in_progress and T130–T136 stay todo. Next provide the packages as described in B7, rerun pytest, then run `npm test`, `npm run build` and the smoke script for T129.

## T129–T136 repair 1, 2026-12-26

No commands were run in that session. The later pytest result is in the repair 2 entry above. Viewer changes remain unverified and no task status changed.

- Verification stopped at collection because `.venv` has the main checkout installed editable, so tests in a worktree imported that older source. `pyproject.toml` now puts this checkout's `src` first for pytest.
- Review found that position_value always made the same choices as preview. It now also scores follow-up aims at 2.5° and 10° either side of the pin line on the same draws. Preview is unchanged. See D100. Changed `src/golfseek/hole_strategy.py` and `src/golfseek/position_value.py`. `tests/test_position_planning.py` adds a synthetic hole where the modes should choose differently.
- The configured Sand Ridge playing map has no tree areas. `src/golfseek/strategy_zones.py` and `viewer/src/modes/StrategyMapPanel.tsx` now say that trees are not considered or add no strokes.
- The T133 timing and T135 synthetic ties below predate the added aims. Rerun both. Position scoring screens nine aims per club instead of five.

Three checks in `tests/test_mayfield_discovery.py` and one in `tests/test_publish.py` need prepared course files that are absent here. They were left failing rather than changed to skips. Next rerun pytest where those files exist, then the viewer checks, starting with T129.

## T135 — Paired planner evaluation, 2026-12-26

**Keep position_value opt-in.** This compares models inside the simulator and cannot establish real scoring accuracy. No processed Sand Ridge manifest exists in this worktree. Zero course trials ran, so course means, paired uncertainty, worse holes, penalties, timing and position agreement are unknown. T135 stays todo. Next resume T135 after T134 and the prepared package are available.

Added `src/golfseek/evaluate_positions.py` and `tests/test_evaluate_positions.py`. With framework Python 3.12 and `PYTHONPATH=.:src`, ran `python3 -B -m golfseek.evaluate_positions`. The missing-package error identified `data/processed/sand-ridge/manifest.json`. SHA-256 across courses, players, local data, processed data including rounds, and any rounds/finds directories was identical before and after that failure (`76b5c36a6c745ae8b80fd269f324cfade43693157b33f1b33a25d2fef2e3532f`). A completed course run must still verify both hashes.

Reproduce with `python3 -B -m golfseek.evaluate_positions --seed 50000000 --trials 10 --samples 3`. At 18 mapped holes this requests 720 pairs across the saved bag and three scaled driver-total profiles. Calm conditions, ordinary assumed putting and the existing swing cap apply. Ten seed slots per trial separate swings from other trials and planning. Wall times vary. Means use each mode's finishes. Positive paired differences flag worse holes. The SE uses the sample SD of complete-pair differences divided by the square root of their count. Penalties include unfinished attempts. Check asymmetric failures before interpreting a gain.

**Nine-aim rerun, 2026-12-27.** Used the test-only flat runtime from `test_seeded_synthetic_hole` adapted to a calm par 4. Kept the tee at (200, 400) m, moved the green to (510, 385)–(545, 415) m and the pin to (527, 400) m, and added driver to the 8-iron and lob wedge. All eight pairs finished without penalties. No profile scored worse on this hole. Two pairs per profile cannot establish a benefit.

| Profile | Preview strokes | Position strokes | Paired difference | SE | Preview s/hole | Position s/hole |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Own test bag | 4 | 4 | 0 | 0 | 1.411 | 1.262 |
| 250 yd | 5 | 5 | 0 | 0 | 1.497 | 1.266 |
| 275 yd | 5 | 4.5 | −0.5 | 0.5 | 1.395 | 1.287 |
| 300 yd | 4 | 4 | 0 | 0 | 1.131 | 1.066 |

The separate check snaps the first distinct eligible own-profile preview follow-up starts to pin-centered 6 m and 9 m lattices. It replays preview to completion or cap with fresh seeds shared across steps. The lattice affects sampled positions only. Bias is estimated minus mean completed strokes, grouped by surface and pin distance. Spearman uses average tied ranks. With one synthetic position per step and two completed replays each, rank was undefined and bias was +0.251 and +0.154 strokes respectively. Canopy cost is already off. A hypothetical 0.25 stroke surcharge on flagged sight lines had no effect here. Neither sensitivity test tunes the planner.

For real calibration retain T20 consent and controlled capture requirements. T61 needs local video, timestamps and a located start click. T62 needs intended aim and a manual fallback. T63 needs fixed camera geometry, scale, frame rate and independently measured launch speed and angles. T64 needs predictions saved before search, matched observed rests with location uncertainty, and explicit lost or unfound outcomes. Record golfer, club, intended distance, hole, pin, lie, weather, ground conditions, observed carry and roll where available, penalties, drops, subsequent strokes and putts through hole-out. Hold out independent rounds and exclude simulated labels.

Ran `python3 -B -m pytest -p no:cacheprovider tests/test_evaluate_positions.py --tb=short` (4 passed) and `python3 -B -m pytest -p no:cacheprovider --tb=line` (237 passed, 21 skipped, 5 existing failures covering three Mayfield asset checks, HTTP socket permissions and Sand Ridge viewer publication). Ran Ruff format and `ruff check --no-cache --ignore C408 --fix` on both Python files.

## T134 — Course strategy view, 2026-12-26

Added a Course strategy mode to Plan hole. New files are
`viewer/src/strategyZones.ts`, its test, `viewer/src/StrategyZonesLayer.tsx` and
`viewer/src/modes/StrategyMapPanel.tsx`. Changed `PlanPanel.tsx`, `DecisionMap.tsx`,
`App.tsx`, `styles.css`, `scripts/viewer-smoke.mjs` and `docs/ARCHITECTURE.md`.

No commands were run in this session. T134 stays todo until `npm test`,
`npm run build`, `node scripts/viewer-smoke.mjs` and pytest pass with the Sand
Ridge and Mayfield packages. The smoke script covers a wind change, not a pin
move, because it blocks pin writes. T129–T133 also still need verification.

## T133 — Position-aware shot planning, 2026-12-26

Updated `src/golfseek/hole_strategy.py` and `src/golfseek/planner.py`, added `tests/test_position_planning.py`, and recorded D100 in `docs/DECISIONS.md`. The synthetic shorter line leaves less next-shot water exposure. Tests also cover ranking sensitivity, fallback, penalties, validation, Auto shot and Auto plan agreement, comparison and seed separation.

**Nine-aim rerun, 2026-12-27.** In the focused repair 5 run, three paired runs of the synthetic par 3 at seed 27 gave median times of 0.7094 s for preview and 0.7216 s for position_value, about 12.2 ms more per hole. This small difference may be timing noise and does not measure Sand Ridge or multi-trial Compare.

Original five-aim checks on 2026-12-26 included `python3 -B -m pytest -p no:cacheprovider tests/test_position_planning.py -s --tb=short` (15 passed). Ran `python3 -B -m pytest -p no:cacheprovider --tb=line` (233 passed, 21 skipped, 5 failed). The three Mayfield asset checks, Sand Ridge viewer publication check and HTTP socket permission failure remain. Ruff format, `ruff check --no-cache --ignore C408` on the changed Python files and `git diff --check` passed. Unfiltered Ruff flags dict() style.

T133 remains todo pending full verification. Next rerun T129, then complete T130–T132 before signing off T133.

## T132 — Local strategy zones, 2026-12-26

Added POST /api/strategy-zones in `src/golfseek/play_server.py` and
`src/golfseek/strategy_zones.py`, with metric edits, viewer geometry, factors
and a per-server 16-entry cache. Added `tests/test_strategy_zones_api.py`
and documented the contract and limits in `docs/ARCHITECTURE.md`.

Framework Python 3.12 with PYTHONPATH=.:src ran
`python3 -B -m pytest -p no:cacheprovider --tb=line` (223 passed, 21 skipped,
5 prior failures). With the same flags, `tests/test_strategy_zones_api.py
tests/test_strategy_zones.py` had 10 passes and one skip. All four
`tests/test_play_api.py` checks passed with loopback permission. Ran
`ruff format --no-cache` and `ruff check --no-cache` on the zone module and
new test, plus `git diff --check`.

T132 stays todo pending full verification. Rerun with the three Mayfield
asset checks and Sand Ridge viewer publication assets available and loopback
allowed. Next after T129–T132 verification is T133.

## T131 — Landing zones, 2026-12-26

Added `src/golfseek/strategy_zones.py` and `tests/test_strategy_zones.py`. Recorded the lattice, profile and conditional finish assumptions in D99 in `docs/DECISIONS.md`. Synthetic checks cover par 3–5, directional misses, separated targets, different driver totals, roll, mask and elevation gaps, unmapped cells and resolution stability.

Using framework Python 3.12 with `PYTHONPATH=.:src`, ran `python3 -B -m pytest -p no:cacheprovider tests/test_strategy_zones.py` (5 passed, 1 skipped) and `python3 -B -m pytest -p no:cacheprovider --tb=line` (218 passed, 21 skipped, 5 failed). The three Mayfield asset checks, Sand Ridge viewer publication check and HTTP socket permission failure remain. No prepared Sand Ridge manifest here, so 18-hole timings are pending. Ruff format and `ruff check --no-cache src/golfseek/strategy_zones.py tests/test_strategy_zones.py` passed.

T131 remains todo. Next rerun T129, then verify T130 and T131 before T132.

## T130 — Position estimates, 2026-12-26

Added `src/golfseek/position_value.py`, optional line explanations in `src/golfseek/hole_strategy.py` and synthetic checks in `tests/test_position_value.py`. Planner defaults are unchanged. Miss room stops at water, sand or unmapped ground within 50 m by default. Canopy height is unknown and its optional cost defaults to zero.

With framework Python 3.12 and `PYTHONPATH=.:src`, ran `python3 -B -m pytest -p no:cacheprovider tests/test_position_value.py tests/test_hole_strategy.py` (8 passed, Sand Ridge integration skipped) and `python3 -B -m pytest -p no:cacheprovider` (213 passed, 20 skipped, 5 failed). The same four missing Mayfield and Sand Ridge asset checks and HTTP permission failure as T129 remain. Ruff format ran on the three Python files and Ruff check passed on the two new files.

T130 stays todo pending full verification. Next rerun T129, then verify T130 before T131.

## T129 — Auto shot verification, 2026-12-26

T129 remains in_progress and is next to rerun. No T129 defect was identified. Only docs changed. Registered T130–T136 in `docs/TASKS.md`, added D98 in `docs/DECISIONS.md` and recorded checks here in `docs/PROGRESS.md`.

- Default Python and Homebrew Python lacked pytest. With `PYTHONPATH=.:src` and framework Python 3.12, `python3 -m pytest -p no:cacheprovider -q` reported five failures. Three Mayfield discovery, QA and publication checks and the Sand Ridge publication check lacked local files. The HTTP health and malformed shot test hit a PermissionError.
- With the same Python 3.12 environment, `python3 -B -m pytest -p no:cacheprovider tests/test_auto_shot.py tests/test_overnight_status.py` had 9 passes and 5 skips.
- In `viewer`, `npm test` could not find vitest and `npm run build` could not find tsc. Desktop and narrow Chrome smoke checks were not run. Chrome is installed but both `data/processed/sand-ridge` and `viewer/public/courses/sand-ridge` are absent.
- A `python3 -B` check using `overnight.parse_tasks` and `assess` confirmed unique IDs, a linear dependency chain from T129 through T136, unchanged blocked gates T20 and T61–T64, and T129 selected next. T130 waits for T129 to pass.

## Previous update, 2026-12-17

The default bag now uses the golfer's stated carry yards. See D97. The selected-hole simulator is under **Plan hole → Auto plan → Simulate hole**. See [blockers](BLOCKERS.md) for field inputs.

## Stated bag carries

The user replaced the provisional yardages. Driver 280 up to 300, 3-wood 255 up to 265, 2-iron 230 up to 240, then 4-iron 220, 5-iron 205, 6-iron 190, 7-iron 175–180, 8-iron 165–170, 9-iron 155–160, pitching wedge 140–145, 50° 125–139, 54° 115, and 58° 105. Shots through that 58° carry use the 58°. The 5-wood and 4-hybrid are out of the bag. Totals still include calm-flat roll, which was not measured. `courses/sand-ridge/bag.json` was left as the three-club meter assumption.

## T14 — Sand Ridge extent review

The user confirmed on 2026-12-17 that the working extent includes all 18 holes and room for plausible misses on the current viewer's OSIP imagery. The published manifest identifies `osip-export.tif` as the texture source. A local Python check compared the viewer's GeoJSON with the hand export byte for byte and verified that the manifest bounds contain tee, fairway and green polygons for each number 1–18. The human confirmation closes B1. No course config, verification flag, player or map changes were made. Updated `docs/BLOCKERS.md`, `docs/TASKS.md`, `tests/test_overnight_status.py` and README.

## T128 — Automatic hole simulation

- Added `src/golfseek/hole_strategy.py` and changed `planner.py`, `play_server.py`, `shot_api.py` and `monte_carlo.py`. Each new lie gets its own club and aim decision, followed by a separate execution. See D96 in `docs/DECISIONS.md` and the endpoint in `docs/ARCHITECTURE.md`.
- Added `viewer/src/modes/SimulatePanel.tsx` and changed `modes/PlanPanel.tsx`, `App.tsx`, `DecisionMap.tsx`, `shell/StatusDot.tsx` and `styles.css`. The gold ring shows aim, the white diamond marks the median finish and the shot numbers select the executed paths. Compare two plans remains available.
- Added `tests/test_hole_strategy.py` and extended `scripts/viewer-smoke.mjs`. Ran `.venv/bin/python -m pytest tests/test_hole_strategy.py -q` (4 passed). The first full run found the old T14 blocked assertion. Updated that roadmap check to expect the completed human review.
- Ran `simulate_hole` from Python for holes 1–18 with the default golfer, calm wind and execution seed 7 per hole. All 18 finished. Checked every subsequent launch against the previous rest, drop or replay and serialized with strict JSON. This is one scenario per hole. It does not measure scoring improvement.
- In `viewer`, `npm test` passed 159 tests and `npm run build` passed with the existing main chunk warning (1.27 MB). Ran `node scripts/viewer-smoke.mjs` on desktop and at 390 × 844. Checked aim and finish markers, selecting the approach, alternatives, a new draw, clearing stale results after wind edits, the previous comparison flow and Mayfield diagnostics.
- Restarted the existing local services with `.venv/bin/python -m golfseek.dev --course sand-ridge`. Checked `curl -fsS http://localhost:5173/api/health` and posted hole 16, seed 7 to `/api/simulate-hole`. In calm conditions the chosen driver line 14° right of the pin had 1/32 wet finishes versus 25/32 for driver at the pin. The 3-wood at 15° right had 0/32, with an estimated cost about 0.08 strokes higher. These sample differences have model and sampling uncertainty.

- Final `.venv/bin/python -m pytest --durations=10 -o addopts= -W default` passed 222 tests in 77.05 s. `git diff --check` passed. The roadmap parser and `overnight.assess` report 123 done, five blocked and no runnable task. Next human gate is T20. T61–T64 still require field inputs.

## T127 — Fairway aim and unmapped drops

Plan hole previously aimed straight at the pin by default. Choose Fairway first or Pin line per club. Compare the target ring with the simulated tee outcomes and select a numbered marker to replay a specific trial. Unknown finishes keep their actual position and incur one penalty stroke. The next shot uses the closest mapped playable point, including sand. Finder still displays the original rests. See D95.

- Changed `src/golfseek/tee_aim.py`, `planner.py`, `surface_lookup.py`, `shot_api.py`, `strategy.py` and `play_server.py` for aim selection, vectorized surface checks, drops and scoring.
- Changed `viewer/src/App.tsx`, `DecisionMap.tsx`, `modes/{PlanPanel,CaddiePanel,RoundPanel}.tsx`, `shell/ResultsDrawer.tsx`, `shot.ts`, `roundPlayDrop.ts`, `outcomes.ts` and `styles.css` for targets, shot selection, penalty feedback and continuation. Updated README, architecture, decisions, progress and tasks.
- Added or updated `tests/test_tee_aim.py`, `tests/test_planning.py`, `viewer/src/outcomes.test.ts` and `scripts/viewer-smoke.mjs`. Checks covered the planning median, course surfaces, drop location, one-stroke accounting, next launch, missing drop and replay.

### Sand Ridge tee comparison

Ran `planner.compare` for each club against itself, with Pin line first and Fairway first second. The default player, zero wind, seed 7, standard putting and the new penalty rule applied to both sides. Counts below use 64 paired hole trials per row. The map uses a separate planning sample. These simulations cannot establish real scoring gains.

| Hole | Club | Aim from pin | Fairways | Bunkers | Unmapped | Mean strokes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 3-wood | 8.5° left | 14 → 39 | 8 → 3 | 6 → 2 | 4.30 → 3.86 |
| 1 | 2-iron | 9.5° left | 12 → 43 | 5 → 5 | 9 → 1 | 4.41 → 3.91 |
| 1 | Driver | 4.5° left | 13 → 14 | 0 → 2 | 5 → 4 | 3.84 → 3.89 |
| 10 | 3-wood | 9° right | 10 → 40 | 4 → 1 | 18 → 2 | 4.79 → 4.28 |
| 10 | 2-iron | 7° right | 14 → 47 | 13 → 1 | 6 → 1 | 4.81 → 4.48 |
| 10 | Driver | 6° right | 4 → 19 | 2 → 0 | 29 → 8 | 4.94 → 4.25 |

All trials finished except one pin-line 3-wood on 10. Means use finished trials. On 1, the 3-wood gained 0.44 strokes with a paired standard error of 0.11. The driver lost 0.05 with a standard error of 0.11. The model prioritizes landing conditions and does not guarantee a better score.

A separate driver versus 2-iron run of two pairs per hole completed 36/36 pairs across all 18 holes. Only the four par 3s had a center outside fairway or green for either plan. In particular the full 2-iron on 12 and driver on 17 centered on unmapped ground. The viewer warns when a club's carry exceeds mapped pin distance and the median misses fairway and green.

### Checks and next task

- `.venv/bin/python -m pytest --durations=10 -o addopts= -W default` passed 218 tests in 70.13 seconds.
- In `viewer/`, `npm test` passed 159 tests and `npm run build` passed with the existing main bundle warning (1.27 MB minified).
- `node scripts/viewer-smoke.mjs` passed desktop and narrow Chrome checks, including the hole 1 3-wood comparison, a marked +1 drop, the short-club warning on 12, hole 10 replay and Mayfield diagnostics. `curl -fsS http://localhost:5173/api/health` returned the unverified Sand Ridge runtime.
- `git diff --check` passed. Course, player and local data hashes matched the pre-check snapshot. `overnight.parse_tasks` and `assess` found 121 done and six blocked. There is no next runnable ID. The next human step is T14, then the independent field input gate T20 and its dependents T61–T64.

## Earlier snapshot before T127 — Recovery, decisions and replay

This direct user request covered the runnable queue and new comparison work. The overnight orchestrator was not started. No commits, pushes, manual map edits, new rasters or real find records were made.

- T110–T113 made Finder the initial view, separated launch from find confirmation, validated observations, checked server identity and replaced the search display with ranked, clickable groups. The white ring marks a first search position. The percentages show actual simulated containment including ties. See D92.
- T114–T116, T119, T122 and T123 measured the old paths, reused projected greens and reference speeds, skipped unnecessary candidate geometry, instanced dots and deferred relief and the planner. Real course regression writers share a temporary tee package. Existing coverage for the mapped course and terrain-only Mayfield stays in the suite.
- T117–T118 retained selected samples and linked flight, terrain, contact and rest profiles to the viewer. Missing sample trajectories stay endpoint-only. T120–T121 updated setup and made browser verification repeatable.
- T124–T126 compare two strategies from the same mapped tee to the current pin. Every simulated swing can be selected and replayed with its own 64-draw conditional distribution. The scorecard tee selector changes printed yards only. The provisional 2-iron and optional experimental putting model are scenario assumptions. See D93 and D94.

### Field interpretation

On Sand Ridge 10, seed 7, zero wind, 24 trials per plan and standard putting, the driver averaged 4.125 strokes and the 2-iron 4.708. The paired estimate favored driver by 0.583 strokes with a 0.434 standard error. All pairs finished. The 90th percentiles were 6 and 7, worst scores 10 and 8, and penalty counts 3 and 5. The driver finished on unclassified ground on 14 tee shots. These figures do not establish which club is better in the field. Check those surfaces against authorized imagery and collect actual shot and find observations before calibrating.

A direct two-pair smoke run of `planner.compare` across all 18 holes finished 36/36 pairs with standard putting and 34/36 with individual putting. On hole 12 some practice rolls repeatedly went past the pin. A 12-trial follow-up finished just 5/12 trials for each plan. The coarse DEM and unmeasured green speed make this mode exploratory. Unfinished trials are excluded from means and can bias comparisons. The UI flags incomplete pairs and unclassified tee outcomes.

### Measurements

Local macOS 27.0.1 arm64, Python 3.12.0, NumPy 2.5.5, Shapely 2.2.0, pyproj 3.8.0. Run `python -m golfseek.benchmark --course sand-ridge --repeats 2`. Hole 1, seed 7. Times below are seconds in process, excluding server startup, HTTP and the separate profiling iteration. Cold is the first call to each workload in a shared runtime. The baseline had one warm repetition. Each of two final runs had two warm repetitions. Payloads use the JSON encoding of the first final run and can vary slightly with elapsed time.

| Workload | Baseline cold / warm | Final cold / warm median | Second warm median | Final bytes |
| --- | ---: | ---: | ---: | ---: |
| Pins | 5.117 / 5.405 | 0.00018 / 0.00019 | 0.00019 | 2,910 |
| Finder, 200 completed | 3.509 / 2.942 | 1.168 / 0.948 | 0.937 | 22,242 |
| Tee, 8 candidates × 16 | 43.904 / 41.884 | 1.317 / 0.640 | 0.634 | 2,137 |
| Winning cloud, 200 completed | 3.046 / 3.012 | 1.129 / 1.136 | 1.124 | 176,085 |
| 19 yd approach, 2 candidates × 16 | 11.735 / 10.683 | 0.473 / 0.061 | 0.061 | 1,442 |

The initial profile spent 84.8 cumulative seconds projecting geometry. The final profile spent 3.13 s in ground-height queries, 3.09 s integrating flight and 2.24 s rolling. These categories overlap. All five timing-independent signatures matched before and after the performance-only changes. The final runs also matched each other. Added search areas and replay data changed the Finder and winner payloads. Pin and both ranking signatures remained identical. `python -m golfseek.benchmark --course mayfield` reported the missing playing map and skipped.

Chrome 158.0.8127.108 on localhost, 1440 × 960 window and 390 × 844 emulation. One cold-profile Sand Ridge run went from 1,490 ms to 608 ms to first WebGL draw, a proxy for map availability. The initial JS grew from 1,252,431 to 1,271,640 bytes. The planner loads separately at about 9 kB. Deferred hillshade saves 2,096,148 initial bytes on Sand Ridge and 7,895,560 on Mayfield. Sand Ridge still loads 4,833,059 texture bytes, 11,288,160 elevation bytes and 2,822,040 mask bytes for a 1 m grid and 3 m render stride. Mayfield first draw was 806 ms on the subsequent course switch. Vite still warns about the main chunk. These local timings are indicative. Median frame intervals across the last 12 frames were 16.7 ms in both versions. Baseline draws went from 21 to 222 with search. The new scene used 16 before search and 22/23 with search dots off/on. This reduces draw calls without establishing a frame-rate gain.

### Files and checks

- Python changes span `pyproject.toml`, `src/golfseek/{areas,ballistics,benchmark,features_holes,lie,localize,monte_carlo,pins,planner,play_server,player,putting,shot_api}.py`, `tests/conftest.py`, `tests/test_{assumed_shot,planning,play_api,tee_shots}.py` and `tests/fixtures/browser-split.py`. The viewer changes cover App, Terrain, DecisionMap, OutcomePanel, courseHealth, outcomes and tests, roundCamera, shot, shotOverlay, styles, FinderPanel, PlanPanel, ShotLabPanel, ResultsDrawer, StatusDot and TopBar. Added `scripts/viewer-smoke.mjs`. Updated README, ARCHITECTURE, DECISIONS, TASKS and this file.
- `python -m golfseek.publish --course sand-ridge` and `python -m golfseek.publish --course mayfield` linked 12 and 7 files. Verified both manifests against binary lengths and checked both configs. `cmp courses/sand-ridge/features-manual.geojson viewer/public/courses/sand-ridge/features.geojson` passed. `python -m golfseek.dev --course sand-ridge` started the two local services. `curl -fsS http://localhost:5173/api/health` returned Sand Ridge 1742 × 1620, spacing 1 m, verified false.
- `python -m pytest tests/test_sampling_parity.py tests/test_localize.py` passed 7 tests. `python -m pytest --durations=10 -o addopts= -W default` passed 209 tests twice in 52.41 s and 51.24 s after closing the HTTP fixture socket. The slowest remaining checks exercise deterministic and bimodal legacy Monte Carlo. Compared SHA-256 lists for 27 JSON, GeoJSON and GeoPackage files under courses, players, data/local and data/processed before and after. No changes.
- In viewer, `npm run test:parity` passed 3 tests, `npm test` passed 157 tests and `npm run build` passed. From the root, `node scripts/viewer-smoke.mjs` exercised real aiming, club selection, Finder, a failed search, isolated save and rejection, split test-only areas, height controls, deferred terrain, comparisons, replay, history and course mismatch. Checked desktop and narrow screenshots. `git diff --check` and the roadmap parser were run before handoff.

## Earlier handoff

## T109 · Ball Finder from the selected launch

The queue had 102 completed tasks and six human gates. No separate next steps folder was present in the checkout or local Git history. The roadmap in `docs/TASKS.md` now includes T109–T123. The working branch has existing commits despite the historical B5 note. No commits, pushes or blocker changes were made.

The viewer had an empty public course directory. Republished the two existing processed packages locally. Sand Ridge has a 1742 × 1620 grid at 1 m, 157 manual features, 18 course shots and 22 tee/second-shot records with no missing holes. Viewer features match the hand export byte for byte. Mayfield has terrain only. Both configs and both published manifests remain unverified.

Finder now weights the raw cloud before building display bands. The map can draw a search without a prior shot, including when Shot Lab is set to Stored. Finder has its own drawer and color legend. Changing inputs hides stale results. A late pin response no longer replaces an active search aim. See D91.

### Files changed

- `src/golfseek/shot_api.py`, `src/golfseek/localize.py`, `tests/test_localize.py`
- `viewer/src/App.tsx`, `viewer/src/Terrain.tsx`, `viewer/src/finder.ts`, `viewer/src/finder.test.ts`, `viewer/src/modes/FinderPanel.tsx`, `viewer/src/shot.ts`, `viewer/src/shotOverlay.tsx`, `viewer/src/styles.css`
- `docs/TASKS.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`

### Checks and measurements

Commands below used the repository virtual environment. The baseline sandbox run could not bind the localhost HTTP test. The API tests and full rerun with loopback access passed.

- `python -m golfseek.publish --course sand-ridge` and `python -m golfseek.publish --course mayfield` linked 12 and 7 files respectively.
- `python -m pytest tests/test_play_api.py -q` passed 4 tests. `python -m pytest tests/test_localize.py tests/test_dispersion.py -q` passed 12, including translation, split and empty searches.
- `python -m pytest --durations=10 -o addopts=` passed 193 tests in 254.63 s. Course and tee shot generation took 81.62 s and 67.63 s. These tests write processed shot files. There were 33,261 Shapely deprecation warnings from `features_holes.py:132`.
- `cd viewer && npm test && npm run build` passed 149 tests and the TypeScript/Vite build. Vite warned about the 1,252 kB minified JS chunk (359 kB gzip).
- Called `find_response` with Sand Ridge hole 1, first stored tee and aim, driver, seed 1 and 200 requested draws. The 50% band changed from 1,579–1,609 yd to 265–286 yd. The center stayed 247.51 m from the tee. Every landing and rest vertex matched its launch-relative radius within 0.002 m after rounding. This checks geometry only.
- Ran `node /private/tmp/golfseek-finder-check.mjs` as a temporary headless Chrome check of the production build on localhost. From a fresh page, use Shot Lab → Use tee → Ball Finder → Search region before pins arrive. Confirm both bands persist, change Started to Left to clear stale results, then return to Shot Lab and check the stored path. Inspected the screenshot. Pin loading finished around 10 s after navigation on this run. T121 tracks a repeatable browser test.
- `git diff --check` and the `overnight.parse_tasks` / `assess` check passed. The next task is T110. No overnight agent was launched.

## Previous session · 2026-12-07

### Playing surface and simulator

Sand Ridge holes 1–18 are on `features-manual.geojson`. `verified` stays false. A wedge inside its max carry is flown at the yards that remain, not at a full swing. AI Caddie shows that landing and lets you click a rest to play it. The round walks holes 1–18 with the same recommendation and an assumed putt once the ball is on the green.

### Previous verification

- `python -m golfseek.playing export-manual --course sand-ridge` wrote 157 features, with tee, fairway, green, and rough on every hole.
- `python -m golfseek.holes_index --course sand-ridge` reported 18 numbered fairways.
- `python -m golfseek.tee_shot_carry --course sand-ridge` wrote 22 stored shots and no missing holes. `python -m golfseek.assumed_shot --course sand-ridge --shots` wrote 18 shots and no missing holes.
- `python -m golfseek.publish --course sand-ridge` updated the viewer course files. The shot server must be restarted to load the new polygons and routes.

### Previous files

`src/golfseek/strategy.py`, `src/golfseek/player.py`, `src/golfseek/shot_api.py`, `src/golfseek/monte_carlo.py`, `viewer/src/App.tsx`, `viewer/src/shotOverlay.tsx`, `viewer/src/modes/CaddiePanel.tsx`, `viewer/src/modes/GolferFields.tsx`, `viewer/src/modes/RoundPanel.tsx`, `tests/test_strategy.py`, `tests/test_player_limits.py`, `tests/test_dispersion.py`, `docs/DECISIONS.md`.

### Previous checks

`python3 -m pytest tests/test_strategy.py tests/test_player_limits.py tests/test_dispersion.py -q` passed. `cd viewer && npx tsc --noEmit` passed. From 19 yards short of the hole 8 pin, with 5-iron yards also in the request, the recommendation was a sand wedge aimed at 19 yards. A short cloud from that request had a median carry of about 15 yards. Each caddie and round shot keeps its path, so the hole can be clicked through afterwards.

## Not started

Phone, video, and drone work stay blocked (T20, T61–T64). Extent confirmation stays blocked (T14). Putting is still an assumed 1 or 2 putts, not a green read. The ballistic coefficients, lie scales, and miss tendencies are not calibrated to a launch monitor. Pins are placed markers, not the club's pin sheet.

## Handoff

Start both processes with `python -m golfseek.dev --course sand-ridge`. Diagnostics stay behind Settings. Simulate draws a dispersion cloud with a new seed. The highlighted path is the sample nearest the median carry.

Create `STOP` in the repo root to halt overnight runs. Keep the human gates in `docs/BLOCKERS.md` intact.

## Mobile caddie briefing, 2026-12-30

The assigned viewer work adds v1 opening estimates, risk polygons, alternative comparison, controlled settings and Spot View advice. Standalone optimal zones assume the stored player in calm conditions. Run the paired plan for bag edits and wind. Saved lines do not inherit a fresh winner. Tee choice changes scorecard yardage. The server uses the mapped tee and fixed 12% gust SD. The spread control scales available club deviations.

Changed under viewer/src — CaddieMap.tsx, caddieMap.ts, caddieMap.css, caddieMap.test.ts, plannerApi.ts, strategyZones.ts, strategyZones.test.ts, entry/HoleBriefing.tsx, entry/useHoleBriefing.ts, entry/briefing.ts, entry/briefing.test.ts, entry/spotView.ts and entry/index.ts.

In viewer, npm test and npm run build both exited 127, missing vitest and tsc respectively. No installs. Node 24 syntax checks passed on changed .ts files. From viewer/src the following fallback passed five tests including 360 portrait projections, CSS target size and color ratios. This does not check TSX or browser layout.

```sh
sed -e 's/from "vitest"/from "node:test"/' -e 's|"./caddieMap"|"./caddieMap.ts"|' caddieMap.test.ts | node --input-type=module-typescript
```

An isolated Node check of startLoad using stripTypeScriptTypes passed abort, late response, offline, wrong hole and recovery. React assertions await Vitest. No Python changes or pytest run. No roadmap status changes. Next is the mission integration owner, with T129 still in progress independently.

Pass courseId and controls to HoleBriefing using App's current profile, clubs, tee, weather and change handlers. Mount CaddieMap with roundOpening(row) only for the current request and clear it while refreshing. Reuse the existing controls once. At 390 × 844 check both courses with GPS disabled, switch player, tee, pin, bag and weather mid-request, cancel and retry offline, compare the card and Spot View, expand alternatives, verify framing and touch scrolling, then reopen a saved plan and check navigation. Real packages and browser behavior remain unverified.

## 2026-12-30 — Assigned green analysis and putting backend

Added analysis coverage in `src/golfseek/green_analysis.py`, inverse roll and
optional speed-aware practice clouds in `src/golfseek/putting.py`, and dispatch in
`src/golfseek/play_server.py`. Added `scripts/green_coverage.py`,
`docs/GREEN_COVERAGE.md`, `docs/GREEN_READER_API.md`, tests below and a decision
in `docs/DECISIONS.md`. Existing planner and saved scoring behavior retained.

Used installed Python 3.12. Commands and final results follow.

- `PYTHONPATH=src python scripts/green_coverage.py > docs/GREEN_COVERAGE.md` exited 0.
  Regeneration matched byte for byte. Sand Ridge has all 18 numbered polygons.
  Neither prepared grid nor Mayfield playing polygons were present.
- `python -m pytest tests/test_green_analysis.py tests/test_putting*.py tests/test_planning.py::test_practice_putt_uses_terrain_and_tracks_holed_shares --tb=short -s`
  exited 0 with 12 passed and 2 package skips. Test-only inverse sweep solved 133/135.
- `python -m pytest --tb=line` with local loopback exited 1 with 271 passed, 25 skipped,
  4 failed. Missing Mayfield discovery, preparation and publication outputs and
  Sand Ridge viewer feature export prevent a clean run. No external retrieval.
- Real-course elevation and replay checks await prepared packages. Viewer tests,
  build and phone QA were outside this backend run. Steps in GREEN_READER_API.md.

Next integration check is repeating the audit and pytest with local course
packages. No roadmap status change for this assigned backend task. T129 remains
the in-progress roadmap entry.

## Practice green explorer · 2026-12-30

Owner assignment, pending viewer verification. No overnight task status changed.
Changed viewer/src/{GreenExplorer.tsx,greenExplorer.ts,greenExplorer.css,
greenExplorer.test.ts,greenReaderApi.ts,greenReaderApi.test.ts,roundGreenBook.ts,
modes/PlanPanel.tsx} and docs/{PROGRESS,DECISIONS}.md.

Compare plans opens a separate practice session when online. For round integration
import { GreenExplorer } from "./GreenExplorer.jsx" in viewer/src (explicit JSX
specifier distinguishes the TSX component from greenExplorer.ts on case-insensitive
filesystems). Supply courseId, hole, optional initialBall and initialCup via
greenBookPoint(sample), and onClose. Optional onPreview receives a detached
{positions:{ball,cup},stimpFt} with nullable local [east,south] metre pairs.
Use only for ephemeral previews. Reset restores opening positions and Stimp 10.
The comparison simulation, saved pin and round score have no write connection.

In viewer, npm test and npm run build both exited 127 (missing vitest and tsc,
no node_modules). No installs allowed. Six pure logic/client tests passed with
Node 24's built-in runner, substituting node:test for Vitest's it export.
Reproduce from viewer/src with

```sh
node --input-type=module <<'JS'
import {registerHooks} from 'node:module';
registerHooks({resolve(name,ctx,next){return next(name==='vitest'?'node:test':name.startsWith('./')&&!name.endsWith('.ts')?name+'.ts':name,ctx)}});
await import('./greenExplorer.test.ts');
await import('./greenReaderApi.test.ts');
JS
```

Next is owner integration and verification (no separate roadmap ID supplied).
No prepared data/processed directory. Unrun checks include React rendering,
type checking, full Vitest, build, pytest (no Python edits) and prepared-course
browser QA. At 390 × 844 open Compare plans → Explore practice putts. Check
scrolling, focus rings and 44 px controls, tap and drag each marker, zoom and
center, enter coordinates and use arrow keys. Check unsupported cells clear
the path. Change speed and hole during a request. Compare replay with returned
samples and repeat with reduced motion. Reset, close and confirm unchanged pin,
score and comparison results. Repeat offline and with missing Mayfield coverage.
