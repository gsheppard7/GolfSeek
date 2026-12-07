"""Analysis-grid geometry.

Pixel convention is explicit and shared with the viewer:

* Rows run north to south. Columns run west to east.
* The stored origin is the center of the northwest pixel (row 0, column 0),
  not the corner of that pixel. GeoTIFF / GDAL affines locate the corner,
  half a pixel northwest of this origin. Both are recorded in the manifest.
* Spacing x is meters east per column. Spacing y is meters north per row,
  so it is negative.
* The course-local frame used for rendering is X east, Y up (elevation minus
  the base elevation), Z south. Z = -(northing - origin northing). Texture
  UVs address the same ground point as the elevation sample.
"""

from __future__ import annotations

from dataclasses import dataclass

from rasterio.transform import Affine


@dataclass(frozen=True)
class GridSpec:
    crs: str
    width: int
    height: int
    origin_center_x: float
    origin_center_y: float
    spacing_x: float
    spacing_y: float

    def __post_init__(self) -> None:
        if self.width < 2 or self.height < 2:
            raise ValueError("grid must be at least 2x2")
        if self.spacing_x <= 0:
            raise ValueError("spacing_x must be positive (east)")
        if self.spacing_y >= 0:
            raise ValueError("spacing_y must be negative (row increases south)")

    @property
    def spacing(self) -> float:
        return self.spacing_x

    @property
    def left(self) -> float:
        return self.origin_center_x - self.spacing_x / 2.0

    @property
    def top(self) -> float:
        return self.origin_center_y - self.spacing_y / 2.0

    @property
    def right(self) -> float:
        return self.left + self.width * self.spacing_x

    @property
    def bottom(self) -> float:
        return self.top + self.height * self.spacing_y

    @property
    def affine_corner(self) -> Affine:
        """GDAL affine. (c, f) is the upper-left corner of pixel (0, 0)."""
        return Affine(self.spacing_x, 0.0, self.left, 0.0, self.spacing_y, self.top)

    def center(self, col: float, row: float) -> tuple[float, float]:
        return (
            self.origin_center_x + col * self.spacing_x,
            self.origin_center_y + row * self.spacing_y,
        )

    def local_xz(self, easting: float, northing: float) -> tuple[float, float]:
        """Meters east of the northwest pixel, and meters south of it."""
        x_east = easting - self.origin_center_x
        z_south = -(northing - self.origin_center_y)
        return x_east, z_south

    def column_row(self, easting: float, northing: float) -> tuple[float, float]:
        col = (easting - self.origin_center_x) / self.spacing_x
        row = (northing - self.origin_center_y) / self.spacing_y
        return col, row


def grid_spec_from_manifest(manifest: dict) -> GridSpec:
    """Reconstruct the analysis grid from a prepared ``manifest.json``."""
    bounds = manifest["bounds_projected"]
    spacing = float(manifest["spacing_m"]["x_east"])
    return grid_from_edges(
        crs=bounds.get("crs") or manifest.get("crs_horizontal", "EPSG:26917"),
        left=float(bounds["west"]),
        bottom=float(bounds["south"]),
        right=float(bounds["east"]),
        top=float(bounds["north"]),
        spacing=spacing,
    )


def point_in_projected_bounds(
    easting: float,
    northing: float,
    grid: GridSpec,
) -> bool:
    """True when the horizontal point lies inside the analysis grid envelope."""
    return grid.left <= easting <= grid.right and grid.bottom <= northing <= grid.top


def grid_from_edges(
    *,
    crs: str,
    left: float,
    bottom: float,
    right: float,
    top: float,
    spacing: float,
) -> GridSpec:
    """Build a grid whose pixel edges are the given bounds and whose cells are `spacing` meters."""
    width = int(round((right - left) / spacing))
    height = int(round((top - bottom) / spacing))
    if abs(left + width * spacing - right) > 1e-6 or abs(bottom + height * spacing - top) > 1e-6:
        raise ValueError("bounds are not an integer number of pixels")
    return GridSpec(
        crs=crs,
        width=width,
        height=height,
        origin_center_x=left + spacing / 2.0,
        origin_center_y=top - spacing / 2.0,
        spacing_x=spacing,
        spacing_y=-spacing,
    )
