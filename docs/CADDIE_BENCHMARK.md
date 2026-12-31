# Paired caddie benchmark

Run from the worktree root on a prepared machine. The recorded environment was macOS arm64, Python 3.11.18, NumPy 2.4.6 and Shapely 2.2.0.

```sh
PYTHONPATH=src /opt/homebrew/bin/python3.11 scripts/benchmark_caddie.py --split both --repeats 3 --budget 24 --fast 8192
GOLFSEEK_FAST=8192 /opt/homebrew/bin/python3.11 -m pytest -s tests/test_caddie_benchmark.py tests/test_candidate_evaluation.py
```

The first command returned exit 2 and zero scenarios. Both data/processed/{sand-ridge,mayfield}/manifest.json files are absent. All Sand Ridge selection, terrain, hazard and stability trials and all Mayfield compatibility checks remain unrun. Follow B7 for prepared files. No replacement maps or players were generated. Only the default player JSON was present.

## Protocol

The runner emits JSON lines. Use --split dev before freezing changes, then --split held once. Every third Sand Ridge hole and all of Mayfield are reserved. Each mapped tee and pin pair supplies a tee start and available fairway waypoints. A 5 m lateral by 10 m longitudinal scan within 30 m of the straight line adds at most one valid mapped rough, deep rough and bunker start each. These probes can miss features or cross neighboring holes. Inspect the logged coordinates and lies. Each local player faces calm, 4 m/s from east and west, and 6 m/s from north. The handlers construct club and target sets independently.

Replicate seeds start at 1100000 for development and 5100000 for held-out cases. The prior and current strategy handlers select at half and full budget. Stability means identical winning club, partial carry and aim. On seed +100000000 both winners receive the same 64 detailed strike draws with current position scoring, plus a vectorized flat screen. Counts cover explicit replays and projections only. Identical decisions repeat the same sample. Selection, tee probes and internal continuation draws are excluded from counts. Timings include selection separately.

New minus prior is a paired difference in simulated strokes. The sample standard deviation of replicate differences divided by the square root of complete pairs gives the scenario SE. Missing recommendations and unscorable replays are excluded and counted. Unfinished draws retain production costs. Seeds repeat across scenarios, so pooling them as independent trials would understate uncertainty. Replay favors the current model's assumptions. It cannot establish real scoring gains.

## Test-only evidence

Two synthetic flat fairway starts, two replicates each, 8 and 16 selection draws per candidate. Both clubs in the fixture were available. All full-budget winners used the 8-iron. The high-volume rerun computed 65,536 projections and 512 detailed attempts over eight policy replays. The paired test file took 3.54 s. The combined run took 4.05 s including a separate 41,984-projection sweep. Per policy, selection took 217–361 ms, projection 0.2–0.3 ms and detailed evaluation 188–216 ms. The default pytest budget is 512 projections per replay.

| Case | Prior mean | Current mean | Difference ± SE | Stable prior / current | Absolute 32 to 64 stroke change |
|---|---:|---:|---:|---:|---:|
| Development, 150 m calm | 2.902 | 2.902 | 0 ± 0 | 2/2 and 2/2 | 0.038–0.058 |
| Held out, 125 m eastward into 4 m/s | 3.643 | 3.654 | +0.0115 ± 0.0115 | 2/2 and 1/2 | 0.006–0.018 |

No penalties, unfinished draws or downside strokes occurred. This fixture gives no evidence of hazard performance. Two replicates give a weak precision estimate. Identical choices explain zero paired SE. The held-out ranking change warrants larger selection budgets near ties before drawing conclusions.

Detailed radial spread (root sum of coordinate variances) ranged from 11.75 to 14.41 m. Fast versus detailed mean rest separation was 1.05–4.32 m. Matched first-64 mean absolute rest error was 3.60–5.04 m and per-replay p90 was 6.54–9.24 m. Only complete replays support matched errors. Zero-noise calm 8-iron rest differed by 1.35 m. The flat screen omits detailed launch variation, aerodynamic integration and terrain response. Retain detailed finalist scoring. Mirrored wind, head/tail wind, larger spread, boundaries, water and missing terrain checks passed.

Before refinement, seed 41's first longitudinal normal changed from −1.358 to +0.903 when increasing 8 to 16 draws. Independent random streams now preserve prefixes. This changes previous seeded estimates. The screen also defaulted to zero carry/lateral correlation while detailed sampling used 0.2. Both now default to 0.2 and accept explicit overrides. Regression tests cover prefix and correlation consistency. No fitting to the held-out case was performed.

## Observed-shot calibration

With consent, record the pre-shot profile, intended club, aim, partial carry, start, lie, wind, pin, model revision and predicted distribution. Record observed landing and rest in the same projected meters with measurement uncertainty, hazards, penalties and unresolved shots. Keep misses and report missingness. Split by golfer and round before fitting bias, dispersion, correlation and mishit frequency on development data. Freeze parameters and compare both versions on untouched rounds using carry and lateral residuals, interval coverage, penalty Brier scores and completed-hole scores with round-clustered intervals. A causal strategy comparison needs prospective allocation and recorded adherence. There were no observed-shot accuracy trials here.
