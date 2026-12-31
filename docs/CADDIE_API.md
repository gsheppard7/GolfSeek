# Caddie v1

These local estimates use the current course package and provisional player settings. No calibration or verification is implied. Clients can continue to use the existing fields. Ignore an unfamiliar version, discard late responses after any input change, and hide the read if the card is absent. A saved plan may predate simulation. Never attach a current projection to that saved plan without recomputing its actual shot.

## Producers

| Producer | Card location | Decision |
| --- | --- | --- |
| browse_clubs | clubs[].caddie and optimal.caddie for physics-scored clubs | Top six screened clubs plus requested clubs, 20 draws each. Rank by preference-weighted decision_cost. Surface rates include unfinished draws in the denominator. Screen-only estimates follow finalists and have no card. |
| strategy_response | recommendation.caddie and alternatives[].caddie | Up to eight candidate lines, 8–40 detailed draws per line. choices.conservative and choices.aggressive are cards from the same comparison and may agree. |
| simulate_shot and simulate_hole | trial.shots[].decision.caddie and decision.alternatives[].caddie | Fast screening followed by up to nine detailed finalists per decision, 32 draws each. |
| compare | plans[].tee_aim.caddie | Fixed opening club, requested offset and 64 draws. |
| plan_hole | plans[].caddie, recommended.caddie | 32 draws for the actual opening line. Paired full-hole trials decide the plan. |
| round_projection | holes[].caddie and alternatives[].caddie | Three or fewer 12-draw finalists, then up to two paired plans. Saved overrides suppress the fresh winner's card. |
| plan_target_zones | zones[].caddie and zones[].finish_probability | Opening zones use plan draws when provided. Standalone requests model the mapped tee and zone aim in calm conditions. Later-shot guide polygons may have no card. |

A card is specific to the opening or current shot. The full plan's stats and the opening's modeled expected strokes have different continuations. Existing strategy-zone finish probabilities use the shared flat screen on their own lattice. They are separate from detailed draws. A zone's position value estimates strokes remaining **from** that lie. Its finish probability estimates reaching it. Never multiply one by the other to obtain an expected score.

## Card fields

| Field | Meaning |
| --- | --- |
| version, input_id | Literal `caddie.v1` and opaque SHA-256 input fingerprint. Compare only within one version. |
| estimate, assumptions, position_model | Model status, wind, gust spread, correlation, calibration and tree-height limitations, and continuation method. |
| hole, club_id, seed, draws | Selected hole and club, comparison seed and requested draw denominator. The execution seed is independent. |
| units, origin_xz, pin_xz, aim_xz, rest_xz | Local meters as [x east, z south]. Aim follows the intended bearing at median projected first-contact range. Rest is the coordinate-wise median after bounce and roll. Neither median guarantees a playable point. |
| aim_deg, carry_m | Clockwise from east and projected carry along that bearing. Display yards by dividing meters by 0.9144, international feet by 0.3048. Legacy bag and miss edits keep their explicit yard suffix. |
| landing_window_xz, fairway_green_window_xz | Component-wise first-contact p10 and p90 corners. Second window conditions on at least three fairway or green rests. These rectangles can cross hazards and do not have a fixed joint containment probability. |
| water_on_line, water_carry_m | 256 mapped samples to aim. Approximate first mapped dry point beyond the last water sample, null for no crossing or unresolved far bank. Narrow hazards can be missed. No tree clearance inference. |
| danger_side | More bunker, unknown or water rests left or right of aim, null for ties. |
| counts, probabilities | Requested-draw shares for penalty, water, unknown, bunker, green, fairway, fairway_or_green, rough, mishit, danger_left, danger_right and unfinished. Events overlap. Unfinished means no integrated result. Never renormalize them away. |
| max_probability_se | Worst-case binomial standard error 0.5 / sqrt(draws) for a single fixed line. Excludes selection bias and model uncertainty. |
| expected_strokes, downside_strokes, costs | Mean including replay penalties, downside index in stroke units, and preference-specific ranking costs. |

## Assumptions and replay

Wind speed is m/s, from clockwise compass degrees, with zero speed by default. Shared normal gust multipliers have SD 0.12 and bounds 0.5–1.5. Detailed planning uses club carry and lateral spread, correlation (default 0.2), a separate club mishit probability, and a common strike draw. Mishits scale speed by 0.85 and lateral spread by 1.8 instead of the regular 1.2. Zero club spread and zero mishits remove strike variation. Wind variability remains in wind. The flat screen uses zero correlation where none was provided, nominal rollout and approximate drift. It prunes options. Detailed flight uses the existing analysis DEM, actual lie scaling, mapped impact, bounce and rollout. No additional flat rollout is added.

Existing skill presets already scale the bag. Optional per-club `skill_history` accepts `source="measured"`, integer count of at least two and available carry_std_m, lateral_std_m, carry_lateral_correlation or mishit_probability. Use comparable full swings with ordinary strike spread separated from mishits. Valid values replace corresponding defaults. Manual club_ranges take precedence. Correlation must be in [-1,1]. Missing summaries leave bag settings intact. Finder confirmations and simulated positions are never calibration data.

Water costs one swing and one penalty followed by replay from the same decision. Unmapped rest incurs one drop penalty. Missing integrations cost eight further strokes. A line with no continuation cannot win. The current green uses estimated putts. Other playable rests use the selected preview or D98 position continuation once. Strategy defaults to position_value, older planners preserve preview unless requested. The downside index averages weights 2 for water, 1 for unknown, 0.5 for bunker and 8 for unfinished. Ranking adds 0.5 times downside for conservative, 0.15 for balanced and zero for aggressive. This is a preference adjustment, never a second charge to expected strokes. Strategy defaults to balanced. Unspecified planner preference uses expected strokes. Full plans rank uncapped completed scores plus eight times unfinished share and apply preference to the larger of opening downside and p90 minus mean. Display stats retain existing caps.

Candidate clouds are limited to 64 draws and 32 entries per strategy. Keys include course features, manifest, analysis arrays, grid, optional data_revision, hole, tee, start, pin, player, clubs, edits, conditions, model, seed and count. Prepared arrays and features are immutable within a runtime. Reload after package changes. Round cache includes all pins, tees and pars. The legacy strategy benchmark is callable as `golfseek.shot_api.prior_strategy_response(runtime, body)`. Finder and ordinary clouds keep their original sampler unless replaying a versioned planning request.

## Verification

Run `python3.11 -m pytest tests/test_candidate_evaluation.py tests/test_caddie_contract.py -s`. The test-only vector batch uses 82 lines × 512 samples. The calm zero-spread 8-iron fixture allows 12 m absolute difference in final range for screening, with mirrored lateral drift checked to 0.05 m in detailed physics. These are regression thresholds for the fixtures. The measured fixture difference was 1.35 m. No inference about course accuracy follows. The optional Sand Ridge handler check requires a local prepared package.

For phone QA at 390 × 844, switch hole, player, tee and pin between requests, change wind and aim, then compare each displayed club and window with the latest card. Confirm an older saved plan and a missing green show no unrelated read. Replay a decision with its original request and compare the median rest. Check finder localization separately.

### Worktree verification on 2026-12-30

Changed Python modules under `src/golfseek` include candidate_evaluation, monte_carlo, hole_strategy, shot_api, planner, hole_planner, optimal_zones, strategy_zones and profiles. New tests are in `tests/test_candidate_evaluation.py` and `tests/test_caddie_contract.py`.

- `/opt/homebrew/bin/python3.11 -m pytest tests/test_candidate_evaluation.py tests/test_caddie_contract.py -s --tb=short` exited 0 with 10 passed and one skipped. The fast synthetic batch produced 41,984 rest points.
- `/opt/homebrew/bin/python3.11 -m pytest --tb=short` with loopback access exited 1 with 270 passed, 24 skipped and four missing-artifact failures. The Mayfield discovery, QA and viewer manifest files and Sand Ridge processed features were absent.
- In `viewer`, `npm test` and `npm run build` exited 127 because Vitest and tsc were absent. No installs or downloads. Prepared-course replay and phone QA remain unverified.
