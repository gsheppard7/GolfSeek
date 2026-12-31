"""Green-only analysis in local east/south metres, independent of display LOD."""

import math
import numpy as np
import shapely

VERSION = "green.v1"
INTERVAL = 0.10


def metadata(runtime, hole):
    return dict(
        version=VERSION,
        course_id=runtime.course_id,
        hole=hole,
        crs=str(runtime.grid.crs),
        verified=False,
        quality="practice_estimate",
        origin_m=[runtime.grid.origin_center_x, runtime.grid.origin_center_y],
        spacing_m=[runtime.grid.spacing_x, -runtime.grid.spacing_y],
        note="Practice only. Grid spacing is not survey accuracy. Edge and noisy cells excluded.",
    )


class Green:
    def __init__(self, runtime, hole):
        self.info = metadata(runtime, hole)
        self.poly = poly = runtime.greens.get(hole)
        self.reason = "missing_polygon"
        if poly is None or poly.is_empty:
            return
        if not poly.is_valid:
            self.reason = "invalid_polygon"
            return
        self.reason = "insufficient_coverage"
        grid = runtime.grid
        self.dx, self.dz = self.info["spacing_m"]
        west, south, east, north = poly.bounds
        x, z = grid.local_xz(west, north)
        u, v = grid.local_xz(east, south)
        c, r = max(0, math.floor(x / self.dx)), max(0, math.floor(z / self.dz))
        end_c, end_r = min(grid.width, math.ceil(u / self.dx) + 1), min(
            grid.height, math.ceil(v / self.dz) + 1
        )
        self.info.update(
            polygon_area_m2=poly.area,
            valid_area_m2=0.0,
            valid_samples=0,
            inside_samples=0,
        )
        if end_c <= c or end_r <= r:
            return
        self.x0, self.z0 = c * self.dx, r * self.dz
        self.info["offset_m"] = [self.x0, self.z0]
        e = grid.origin_center_x + np.arange(c, end_c) * self.dx
        n = grid.origin_center_y - np.arange(r, end_r)[:, None] * self.dz
        inside = shapely.intersects_xy(poly, e, n)
        h = runtime.elevation[r:end_r, c:end_c]
        valid = inside & runtime.valid[r:end_r, c:end_c].astype(bool) & np.isfinite(h)
        self.info.update(
            valid_samples=int(valid.sum()), inside_samples=int(inside.sum())
        )
        if min(h.shape) < 4:
            return
        # Median of three parallel centred differences rejects a single bad pair.
        w = np.lib.stride_tricks.sliding_window_view(np.where(valid, h, np.nan), (3, 3))
        gx = np.median(w[:, :, :, 2] - w[:, :, :, 0], axis=2) / (2 * self.dx)
        gz = np.median(w[:, :, 2, :] - w[:, :, 0, :], axis=2) / (2 * self.dz)
        residual = (
            w
            - w[:, :, 1, 1, None, None]
            - gx[:, :, None, None] * np.arange(-1, 2) * self.dx
            - gz[:, :, None, None] * np.arange(-1, 2)[:, None] * self.dz
        )
        noise = np.max(np.abs(residual), axis=(2, 3))
        ok = np.isfinite(noise) & (noise <= 0.05)
        self.info["noisy_samples"] = int(np.sum(np.isfinite(noise) & ~ok))
        self.nodes = np.pad(
            np.stack([h[1:-1, 1:-1], gx, gz, noise], axis=-1), ((1, 1), (1, 1), (0, 0))
        )
        self.nodes[~np.pad(ok, 1)] = np.nan
        self.mask = np.isfinite(
            np.lib.stride_tricks.sliding_window_view(self.nodes[:, :, 0], (2, 2))
        ).all(axis=(2, 3))
        # Exclude notches and interior rings even when all four nodes are inside.
        i, j = np.where(self.mask)
        self.mask[i, j] = shapely.covers(
            poly, shapely.box(e[j], n[i + 1, 0], e[j + 1], n[i, 0])
        )
        self.info["valid_area_m2"] = float(self.mask.sum() * self.dx * self.dz)
        if self.mask.any():
            self.reason = None

    def sample(self, x, z):
        a, b = (x - self.x0) / self.dx, (z - self.z0) / self.dz
        j, i = math.floor(a), math.floor(b)
        for r in (i, i - 1) if b == i else (i,):
            for c in (j, j - 1) if a == j else (j,):
                if (
                    0 <= r < self.mask.shape[0]
                    and 0 <= c < self.mask.shape[1]
                    and self.mask[r, c]
                ):
                    t, s = a - c, b - r
                    p, q = self.nodes[r : r + 2, c : c + 2]
                    return (1 - s) * ((1 - t) * p[0] + t * p[1]) + s * (
                        (1 - t) * q[0] + t * q[1]
                    )
        return None

    def segment(self, x, z, u, v):
        # Check every crossed cell, including short diagonal corner clips.
        cuts = [0.0, 1.0]
        for start, end, origin, d in (
            (x, u, self.x0, self.dx),
            (z, v, self.z0, self.dz),
        ):
            lo, hi = sorted(((start - origin) / d, (end - origin) / d))
            for k in range(math.floor(lo) + 1, math.ceil(hi)):
                cuts.append((origin + k * d - start) / (end - start))
        cuts.sort()
        for a, b in zip(cuts, cuts[1:]):
            t = (a + b) / 2
            if self.sample(x + t * (u - x), z + t * (v - z)) is None:
                return False
        return self.sample(u, v) is not None

    def failure(self, x, z):
        e, n = self.info["origin_m"]
        return (
            "unsafe_gap_or_edge"
            if shapely.intersects_xy(self.poly, e + x, n - z)
            else "off_green"
        )

    def coverage(self):
        result = dict(self.info, supported=self.reason is None, reason=self.reason)
        if self.reason:
            return result
        result.update(
            mask=self.mask.tolist(),
            nodes=np.where(np.isfinite(self.nodes), self.nodes, None).tolist(),
            contour_interval_m=INTERVAL,
            contours=list(self.contours()),
        )
        return result

    def contours(self):
        # Split each supported quad along NW-SE for unambiguous saddle cases.
        for i, j in zip(*np.where(self.mask)):
            pts = [
                (
                    float(self.x0 + c * self.dx),
                    float(self.z0 + r * self.dz),
                    float(self.nodes[r, c, 0]),
                )
                for r, c in ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))
            ]
            for tri in (pts[:3], [pts[0], pts[2], pts[3]]):
                heights = [p[2] for p in tri]
                for k in range(
                    math.floor(min(heights) / INTERVAL) + 1,
                    math.floor(max(heights) / INTERVAL) + 1,
                ):
                    level = k * INTERVAL
                    line = []
                    for (x, z, h), (u, v, y) in zip(tri, tri[1:] + tri[:1]):
                        if min(h, y) < level <= max(h, y):
                            t = (level - h) / (y - h)
                            line.append([x + t * (u - x), z + t * (v - z)])
                    if len(line) == 2 and line[0] != line[1]:
                        yield [level, *line]
