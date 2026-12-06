# Architecture

## What exists today

GolfSeek is a local monorepo. Python builds a georeferenced terrain package. A Vite app displays it. There is no server, account system, or database.

```
courses/<id>/config.json          AOI, CRS, input paths
data/raw/<id>/{dem,imagery}/      local GeoTIFFs (gitignored when large)
        imagery-2006/             reference only; prepare does not drape it
data/processed/<id>/              analysis package (gitignored)
viewer/public/courses/<id>/       copy the viewer actually fetches
src/golfseek/                     preparation library
viewer/src/                       React Three Fiber viewer
tests/                            pytest, including synthetic fixtures
```

The blueprint sketched `terrain/golfseek` and `web/`. The code lives in `src/golfseek` and `viewer/`. Leave it there.

### Preparation

`python -m golfseek.discover --course <id>` queries the National Map products API and inventories local rasters. It writes `data/processed/<id>/discovery.json`. It does not download and it does not invent an empty result.

`python -m golfseek.fetch_imagery --course <id>` requests one OSIP `exportImage` of the working AOI in EPSG:3753, then writes a georeferenced GeoTIFF and a JSON sidecar. The service edge cap is handled by asking for at most 4000 pixels on the long side.

`python -m golfseek.prepare --course <id>` reads the config, clips DEM tiles onto an EPSG:26917 meter grid, and writes the analysis package. When the source is already on that grid it copies a window instead of resampling. A requested spacing finer than the coarsest DEM is an error. Imagery may be bilinearly resampled onto the same grid and is labeled as display-only. Nodata stays nodata. Exit code 2 means the package was written but coverage is incomplete.

Shared geometry is `GridSpec` in `src/golfseek/grid.py`. Sampling is `sample_height` in `src/golfseek/sample.py`. The viewer repeats that bilinear rule in `viewer/src/geo.ts` and projects with proj4. Those two implementations must keep agreeing.

### Rendering

Vite serves `viewer/public`. The app loads `/courses/<id>/manifest.json`, `elevation.bin`, `valid-mask.bin`, `texture.png`, and `hillshade.png`. The default course is `sand-ridge`. `?course=` selects another id.

The mesh stride comes from `render_spacing_m` (3 m). Vertex height is elevation minus `base_elevation_m`. A slider scales Y for display only. Clicks sample the full analysis grid. OrbitControls supplies orbit, wheel zoom, and right-drag pan. Top-down sets camera up so north is screen-up. A cone at the north side of the mesh points north, and the panel shows N.

### Course-local frame

Origin is the center of the northwest pixel.

- X east = easting − origin easting
- Y up = elevation − base elevation (lowest valid cell on the last Sand Ridge run)
- Z south = origin northing − northing

Rows increase south. `spacing_y` in the manifest is negative.

## Intended shape

Keep this split as later gates arrive.

| Piece | Where it should live | When |
| --- | --- | --- |
| Ingest and grids | `src/golfseek` | Now |
| Viewer publish | One explicit copy or link from `data/processed/<id>` to `viewer/public/courses/<id>` | Next. Today the Sand Ridge viewer files are a separate copy made by hand |
| Surface classes | `courses/<id>/features.geojson`, copied by prepare, drawn by the viewer | After the publish step. Classes: tee, green, fairway, rough, bunker, water, tree canopy, cart path, unknown |
| Deterministic ball step | A new module beside sampling, tested on synthetic surfaces first | After Gate B tasks are done |
| Monte Carlo and search regions | A later module that calls the deterministic step | After the deterministic tests pass |
| Phone and drone | Not in this repository's viewer | Blocked on recordings, permission, and field protocol |

Physics must sample `elevation.bin` / the analysis grid, not the 3 m mesh, and must ignore the exaggeration slider.

## Data flow

```
config.json
    -> discover (catalog only)
    -> fetch_imagery or a manual GeoTIFF
    -> prepare
         -> data/processed/<id>/{manifest,elevation.bin,valid-mask.bin,terrain.tif,texture.png,hillshade.png,qa.json}
         -> viewer/public/courses/<id>   (manual today; should become part of the pipeline)
    -> Vite viewer
         -> mesh at render spacing
         -> click -> proj4 + bilinear sample of the full grid
```

Mayfield uses the same commands and a different config. No Mayfield rasters are on disk.

## Boundaries

- `find_root` walks upward for `pyproject.toml` and `courses/`.
- Network I/O uses `curl` so binary downloads are not corrupted by text handling. Failures stay failures.
- Checksums of source GeoTIFFs are stored on the manifest source records.
- `viewer/dist` is a production build artifact and is gitignored.
