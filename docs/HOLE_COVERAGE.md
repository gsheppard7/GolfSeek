# Sand Ridge hole coverage (not verified)

Authoritative geometry for this note comes from `courses/sand-ridge/holes.json` (numbered fairway corridors and attached polygon counts) and `data/processed/sand-ridge/shots.json` (assumed-shot results). Regenerate those files before updating this document if features or shots change.

Holes **1–18** use hand-traced polygons on `features-manual.geojson` (the configured playing map), exported from `features-manual.gpkg`. That export is the playing surface. It was not copied from `trace-model-draft.geojson` or the computer map. **`courses/sand-ridge/config.json` keeps `verified: false`.** No agent or automated step should set it to true until a person confirms all eighteen holes on imagery (task T14).

## What assumed shots do not claim

Sand Ridge **`shots.json`** paths (and the hole 1 Monte Carlo cloud in the viewer) are **Gate E demos**, not field search output.

Each deterministic shot **starts inside** the numbered **fairway** polygon for that hole (`representative_point` on the fairway union), not on a traced or guessed **tee**. Every hole shares one **assumed launch** (`45 m/s` speed and `12°` launch angle in `launch_assumptions`—labeled assumptions, not launch-monitor data). **Aim** is from the fairway **centroid** toward the point on the fairway boundary **farthest** from that centroid—a stand-in because tee and green ends are not known.

Therefore these results are **not**:

- a **tee location** or tee-box geometry;
- a **measured ball flight** or calibrated carry for a real club and ball; or
- a **search-time** resting distribution from phone capture, consented field shots, or drone data (those inputs do not exist in the repo; task T20 stays blocked).

Bounce and roll use the analysis-grid elevation and polygon **surface-class** lookup with **assumed** coefficients. Monte Carlo disks describe noisy launches around the same assumed setup; they do not define where to look for a lost ball on the course.

## Playing map

`courses/sand-ridge/config.json` sets `playing_features` to `features-manual.geojson`. **Holes 1–18** of that file are the **playing surface** for the hole index, published viewer overlay, `shots.json`, and `tee-shots.json`. The back nine came from the hand GeoPackage export, not from `trace-model-draft.geojson` or `features.geojson`.

`trace-model-draft.geojson` and the computer map `courses/sand-ridge/features.geojson` **stay on disk** unchanged. They are reference maps, not the configured playing path. `verified` stays false.

## Front nine first tee shot (assumed)

For holes 1–18, the first assumed shot **starts on the traced tee polygon**, **aims at that hole's green centroid**, and the carry search **prefers a fairway or green rest close to the green** (`data/processed/sand-ridge/tee-shots.json`, `python -m golfseek.tee_shot_carry --course sand-ridge`). When the first rest is not on the green, one planned second shot uses the same preferences. These paths are **not a measured ball flight** and **not a search result** (not launch-monitor data, phone capture, or field search output).

## Callouts

| Issue | Holes |
| --- | --- |
| No numbered fairway | 4, 8 (on `trace-model-draft.geojson`; the computer map still has those fairways) |
| Very small fairway (&lt; 1 500 m² union area) | 12, 17 |
| No attached bunker polygon | 2, 4, 8, 17 |

“Attached” counts are polygons that already carry the hole number on `features.geojson` (tracing plus within-40 m attachment to a numbered fairway). Water is listed per hole but is not part of the bunker callout.

Assumed shots: `shots.json` lists **no** `missing_holes`; every numbered fairway has one deterministic result under the shared launch assumptions documented in that file.

## Hole 1

- **Numbered fairway:** yes (2 corridor polygons)
- **Fairway area:** 4 929.59 m²
- **Attached bunkers:** 3
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 2

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 5 210 m²
- **Attached bunkers:** 0
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes
- **Note:** no attached bunker polygon

## Hole 3

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 11 214 m²
- **Attached bunkers:** 2
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 4

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 820 m²
- **Attached bunkers:** 0
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes
- **Note:** very small fairway; no attached bunker polygon

## Hole 5

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 5 788 m²
- **Attached bunkers:** 3
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 6

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 9 252 m²
- **Attached bunkers:** 4
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 7

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 6 286 m²
- **Attached bunkers:** 2
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 8

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 1 126 m²
- **Attached bunkers:** 0
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes
- **Note:** very small fairway; no attached bunker polygon

## Hole 9

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 5 708 m²
- **Attached bunkers:** 1
- **Attached water:** 1
- **Assumed shot in `shots.json`:** yes

## Hole 10

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 6 420 m²
- **Attached bunkers:** 2
- **Attached water:** 2
- **Assumed shot in `shots.json`:** yes

## Hole 11

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 5 976 m²
- **Attached bunkers:** 4
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 12

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 1 172 m²
- **Attached bunkers:** 1
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes
- **Note:** very small fairway

## Hole 13

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 6 660 m²
- **Attached bunkers:** 3
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 14

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 8 934 m²
- **Attached bunkers:** 8
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 15

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 5 826 m²
- **Attached bunkers:** 3
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 16

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 8 466 m²
- **Attached bunkers:** 5
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Hole 17

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 1 198 m²
- **Attached bunkers:** 0
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes
- **Note:** very small fairway; no attached bunker polygon

## Hole 18

- **Numbered fairway:** yes (1 corridor polygon)
- **Fairway area:** 11 182 m²
- **Attached bunkers:** 3
- **Attached water:** 0
- **Assumed shot in `shots.json`:** yes

## Sources

| File | Role |
| --- | --- |
| `courses/sand-ridge/holes.json` | Fairway union area, attached counts by class |
| `data/processed/sand-ridge/shots.json` | One assumed shot per numbered fairway; empty `missing_holes` |