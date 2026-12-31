# Caddie and green integration review · 2026-12-31

## Combined checks before the Shot Simulator repair

The orchestrator reported 315 Python tests passed, 287 viewer tests passed and a successful viewer build (exit 0). These results supersede the earlier dependency and package failures for that environment. They do not cover the subsequent repair or manual phone QA.

## Historical worktree evidence before integration

The requested commands `.venv/bin/python -m pytest`, `npm --prefix viewer test` and `npm --prefix viewer run build` each exited 127. The interpreter, Vitest and local tsc are absent respectively. No dependencies were installed.

- `PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest --tb=line -q` exited 1 with four missing-artifact failures and two denied loopback binds. Repeating with loopback access and `--tb=short --disable-warnings` exited 1 with 285 passed, 26 skipped and four failures in 41.01 s. Three Mayfield discovery, preparation and publication checks and one Sand Ridge hand-map publication check need B7 files. The HTTP tests passed, including validation for invalid strategy, green coverage and two-point green read requests.
- `GOLFSEEK_FAST=8192 PYTHONPATH=src /opt/homebrew/bin/python3.11 -m pytest -s tests/test_caddie_benchmark.py tests/test_candidate_evaluation.py --disable-warnings` exited 0 with 9 passed and 1 skipped in 3.77 s. Four test-only pairs × two policies × 8,192 projections = 65,536. The 512 detailed attempts are separate, as is the 41,984-draw screen sweep. Held-out current minus prior was +0.0115 strokes with 0.0115 SE. The two held-out replicates cannot establish improvement. There were no penalties or unfinished outcomes on this flat fixture. See CADDIE_BENCHMARK.md for ranking changes, spread, error and calibration.
- Node 24 ran 17 tests in the four suites below, exit 0. This exercises actual adapters and test-only HTTP responses. It does not mount React. A global TypeScript 5.9.3 syntax pass in viewer with `tsc --noEmit --noCheck` exited 0. A full type check with that compiler failed with unresolved project dependencies and associated type errors. Vitest, a successful type check and Vite build remain outstanding.

Reproduce the focused fallback from the root with Node 24. The in-memory hook maps the four files' test registration to node:test and resolves relative TypeScript imports. Assertions use node:assert/strict.

```sh
cd viewer/src
node --input-type=module <<'JS'
import {registerHooks} from "node:module";
registerHooks({resolve(s,c,next) {
  if (s === "vitest") return next("node:test",c);
  if (s.startsWith(".") && !s.endsWith(".ts")) return next(s+".ts",c);
  return next(s,c);
}});
for (const suite of ["caddieIntegration","greenIntegration","caddieMap","greenExplorer"])
  await import("./"+suite+".test.ts");
JS
```

## Roadmap evidence

T129 remains in progress and is next. Its numbered Auto shot flow still needs verification against Auto plan. The owner integration is partial evidence for the dependent tasks. All seven remain todo.

| ID | Existing implementation and checks | Remaining acceptance |
|---|---|---|
| T130 | position_value and test_position_value cover modeled continuation from a lie | Verify the T129 dependency and inspect representative mapped positions |
| T131 | strategy_zones and test_strategy_zones cover grouping and reachability | Review disconnected alternatives on prepared holes |
| T132 | test_strategy_zones_api and the play server exercise local responses | Check real course, pin and player isolation |
| T133 | test_position_planning and test_candidate_evaluation exercise modeled decisions | Trace matched numbered Auto shots with penalties and fallback |
| T134 | Briefing, Spot View, DecisionMap and shot replay consume local metre geometry | Viewer tests, build and both browser sizes |
| T135 | Paired fixture rerun above | Real matched tee, layup and approach scenarios, Mayfield compatibility and observed-shot calibration if available |
| T136 | Selection and replay contracts in ARCHITECTURE.md | Full checks and hands-on trace below |

D98 applies throughout. Compare modeled strokes remaining within a stage and inspect reachability separately. A tree crossing has unknown clearance. Draw precision omits mapping error, selection effects and golfer calibration. No measured advantage or survey accuracy follows from this batch.

## Unrun desktop and phone QA

Neither data/processed nor populated viewer/public/courses is present. GREEN_COVERAGE.md lists Sand Ridge polygons for 18 holes with unknown usable terrain, and missing Mayfield polygons and terrain. No real green support count can be inferred. Recheck with `PYTHONPATH=src python scripts/green_coverage.py`. Surveyed putting-surface elevations, measured speed, current cup coordinates and held-out rolls are needed for accuracy. One metre grid spacing is a sampling interval.

On a prepared verification copy, run the three required checks above, `node scripts/viewer-smoke.mjs` (older entry flow), and the real runner in CADDIE_BENCHMARK.md. The paired real-course runner, position evaluation, real green reads, Chrome smoke and all steps below were unrun here. Use disposable local saved data for all edits.

1. Start `python -m golfseek.dev --course sand-ridge`. In desktop Chrome and at 390 × 844 deny location access. From Home open Play a Hole, choose a mapped hole and switch using the rail and picker. Inspect the north-up map, yard labels, carry window, hazards, stage reachability and Spot View. Frame an aim, rotate the viewport and collapse the drawer. Verify markers clear the toolbar and controls remain tappable.
2. Change golfer, scorecard tee, spread, wind and plan risk during delayed responses. Move a pin on its green in the developer tools. Verify old paths and odds disappear. Compare both plans, select a trial, replay and save. Reload, switch players and bulk save unsaved holes. Check the original sequence and aim survive. A scorecard tee change cannot move the mapped start.
3. Use a tee and then a manually placed simulator ball. Switch club while a cloud loads. Interrupt a request by changing modes. In Finder submit a search, change the aim and check that an earlier cloud cannot replace the new one. Stop the local server, verify the offline notice, restart and retry. Switch to Mayfield against the wrong server, then the matching server. Expect missing coverage where polygons are absent.
4. Open the 18-hole projection and a projected row. In developer mode run Caddie and Round Simulator. Compare alternatives, cancel mid-hole, restart and review two shots across holes. Confirm the original cloud stays with its shot. Check a recorded shot, next tee, missing tee and clearing a disposable hole.
5. Open practice on a supported green. Drag ball and cup independently, use keyboard and text controls, change Stimp, zoom, reset and replay with and without reduced motion. Try a mask edge, unsupported green and a hole switch during replay. Compare pin and score before and after. Submit a putt count twice for a completed simulated hole. Confirm swings plus penalties plus the latest count, and no form on unfinished holes.
6. Record time to first usable map, request count while editing, replay responsiveness, touch overlap and stale overlay behavior at both sizes. No browser performance or phone usability measurements were available here.
