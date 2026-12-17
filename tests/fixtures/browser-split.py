"""Test-only split distribution for the browser smoke check, never written to a package."""

from golfseek.areas import search_areas

from golfseek.shot_api import _local


def split(payload, runtime, body):
    x = payload["areas"][0]["center"]["x"]
    z = payload["areas"][0]["center"]["z"]
    rows = [
        dict(rest_x=x + dx + i % 5, rest_z=z + i // 5, surface="unknown")
        for dx, n in [(-24, 50), (24, 30)]
        for i in range(n)
    ]
    payload.update(
        areas=search_areas(
            rows,
            *_local(runtime, body["easting"], body["northing"]),
            body["aim_azimuth_deg"],
        ),
        resampled_count=len(rows),
        resting_local_x_m=[p["rest_x"] for p in rows],
        resting_local_z_m=[p["rest_z"] for p in rows],
        uncertainty="Test-only split cloud",
    )
    return payload
