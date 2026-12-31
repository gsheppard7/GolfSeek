# Green reader v1

Both routes accept JSON POST on the current course server. No request saves a pin,
changes a score or records a stroke. A point-only `/api/green-read` with top-level
`easting,northing` keeps the existing downhill walk. Use the two-point form below
for inverse putting. Discard pending replies when course, hole or inputs change.

## Coverage

Send `{"hole":1}` to `/api/green-coverage`. Common response fields are
`version: "green.v1"`, `course_id`, integer `hole`, `crs`, `quality: "practice_estimate"`,
`verified: false`, `note`, `supported` and `reason` (null on success).
All positions returned in pairs are local [x east, z south] metres except
`origin_m`, the projected [E,N] of the northwest analysis pixel centre.
Convert by E = origin E + x and N = origin N − z. Heights are absolute package
metres. Subtract the manifest base for viewer Y.

- `spacing_m` gives positive [dx,dz]. `offset_m` is the local position of crop
  node [0][0]. Node [row][column] adds [column × dx, row × dz].
- `nodes` stores [height, dh/dx, dh/dz, max local residual in metres].
  Unsupported entries have four nulls. Downhill is the negative gradient.
  Percent grade is 100 times gradient magnitude. Hide arrows on flat terrain.
- `mask[row][column]` authorizes the cell southeast of that node. The mask
  has one fewer row and column. A shared edge can use either supported cell.
  Only allow placement on supported cells. The server checks every crossed cell.
- `contours` contains [height, [x,z], [x,z]] line segments at
  `contour_interval_m` (0.10 m), interpolated on two triangles per valid cell.
- `polygon_area_m2`, `valid_area_m2`, `inside_samples`, `valid_samples` and
  `noisy_samples` describe coverage where available. See GREEN_COVERAGE.md.

Each derivative uses the median of three parallel centred differences.
All nine samples must be finite, valid and on the numbered green union.
The maximum absolute deviation from a centre-anchored tangent plane must
be at most 0.05 m, a conservative heuristic that can also reject real curvature.
Each cell needs four supported nodes and full polygon containment.
Bilinear height and gradient sampling can smooth or miss local breaks.
Spacing and residuals do not establish survey precision.

## Inverse read

POST `/api/green-read` with integer `hole` (1–18), `ball` and `cup` objects each
containing projected `easting` and `northing` in metres, and optional `stimp_ft`
(5–15, default 10). The read echoes local `ball_m`, `cup_m` and Stimp setting.

- `aim_deg_from_east` increases clockwise toward south. `aim_m` intersects
  the initial line with the perpendicular through the cup. `aim_offset_m`
  is positive right looking from ball to cup. The aim marker may be outside
  the polygon. `break_m` is absolute aim correction and `break_direction`
  is net bend (opposite aim side, straight below 5 mm). Inspect the path for double breaks.
- `speed_m_s` is initial ball speed. `flat_roll_m` gives equivalent level putt length.
- `replay.trajectory` rows are [x,z,height,elapsed seconds,speed m/s].
  `closest` is [x,z,speed m/s,time s] at closest tested approach before capture.
  A holed replay ends at the cup with zero speed.
- `sensitivity` holds fixed-launch scenarios with Stimp distance ±10%, aim ±1.5°
  or launch speed ±5%, one change per case. Each has `case`, `outcome`, last
  supported `end_m`, and `remaining_m` (null for incomplete paths).
  Outcomes are holed, stopped, off_green, unsafe_gap_or_edge or time_limit.
  These are stress cases without probability weights.
- HTTP 200 with `supported:false` gives missing_polygon, invalid_polygon,
  insufficient_coverage, already_at_cup (within 5 cm), unsafe_gap_or_edge,
  off_green, time_limit or no_solution. Clear any old recommendation.
  Invalid inputs use the server's HTTP 400 envelope.

Existing seeded `practice_putt` clouds and planner scoring keep their default
behavior. Adding `stimp_ft` to a practice cloud opts into the inverse line to the
current pin with seeded 1.5° aim and 10% energy standard deviations. Only
completed rolls enter the distribution. Compare requested and completed counts.

## Model and limits

Conceptual reference: A. R. Penner, *The physics of putting*,
https://www.raypenner.com/golf-putting.pdf. The paper was not retrieved or
checked locally. These are implementation approximations, without paper-specific
coefficient or validation claims.

Use small slopes, pure rolling solid sphere acceleration −(5/7)g times
the gradient and effective drag opposite velocity. For assumed ramp exit
1.83 m/s, drag = 1.83² / (2 × Stimp feet × 0.3048). No second friction term.
Update velocity on changing slopes every 25 ms and move by mean velocity.
Stop below 0.005 m/s or after 20 s. Reuse the existing simplified 5 cm
capture radius and 1.1 m/s ceiling at closest segment approach. There is no
lip collision, initial skid, grain, wind or measured local resistance model.

Start with net elevation work plus drag work and target 0.45 m/s at the cup.
Correct heading and energy from closest approach for up to 20 tries, limited
to 6 m/s and 1.25 rad deviation. Require centre miss under 12 mm, terminal
speed within 0.08 m/s of target and a captured replay. These are numerical
tolerances only. Failure can reflect the search bounds or missing terrain.
Calibrate against independent surveyed lines and repeated measured launches,
holding out greens and days to evaluate path, finish distance and capture.

## Repeatable checks

Run `python -m pytest -s tests/test_putting.py::test_inverse_sweep`.
The test-only planes combine independent east and south grades of −3%, 0 and
3%, distances 0.1, 1, 3, 7 and 14 m and Stimp 7, 10 and 13 ft. The bounded
solver returned 133 captured replays from 135 inputs. Both 14 m cases on
−3% east grade with ±3% cross grade at 13 ft returned no_solution. This
checks numerical behavior on known surfaces. It cannot estimate a golfer's make rate.

For browser QA with prepared terrain, inspect both POST responses on a
390 × 844 viewport. Place both points inside the mask, replay and compare
the last point with the cup. Move one point into a masked cell and check that
the old path disappears. Change hole and speed during a pending read, check
the reply belongs to the latest inputs, and verify saved pins and score stay
unchanged. Confirm point-only downhill reads and legacy practice replay still work.
