# Decisions

## D1 — Keep `src/golfseek` and `viewer/`

The blueprint suggested `terrain/golfseek` and `web/`. The implementation uses a src-layout package and a Vite app named `viewer`. Moving them would break the README and the tests for no gain.

## D2 — Horizontal CRS EPSG:26917

NAD83 / UTM zone 17N matches the Sand Ridge 3DEP tile and keeps the course in meters. Mayfield's longitude is also in zone 17, so the same default is stored in its config until a tile says otherwise. Working bounds that must not grow are stored in the projected CRS. A longitude/latitude box is only a discovery window.

## D3 — Pixel centers, north-to-south rows, Z south

The stored origin is the center of the northwest pixel. The GeoTIFF affine stores that pixel's corner, half a cell northwest. Rows increase south. The render frame is X east, Y up from the base elevation, Z south. Texture UVs use the same column and row. This is the contract in `grid.py`, the manifest, and `viewer/src/geo.ts`.

## D4 — Do not upsample the DEM

Output spacing is the coarsest source spacing unless the config asks for something coarser. A finer request throws. Display imagery may be resampled onto the elevation grid and must be described as display-only. The Sand Ridge DEM was copied with a direct window because it was already on the 1 m grid.

## D5 — NAVD88 is a product definition, not a local benchmark

The GeoTIFF has no vertical CRS tag. Elevations are treated as NAVD88 meters because that is how USGS 1 m 3DEP products are defined. The manifest says so. Phone altitude must not be mixed with these heights.

## D6 — NAD83 displayed as WGS84 is a null transform here

proj4 and pyproj both apply a zero-parameter NAD83-to-WGS84 step. Click coordinates are that transform. They are not surveyed control. The difference is on the order of a meter in this part of Ohio.

## D7 — International yard and foot for display

0.9144 m and 0.3048 m. US survey feet stay inside EPSG:3753 when reading Ohio imagery. They are not used for the elevation readout.

## D8 — OSIP export instead of a county download

`fetch_imagery` asks the current ImageServer for one AOI export and stores the service extent. The long edge is capped at 4000 pixels because the service rejects a larger export. Native footprint resolution is recorded and is not the export resolution.

## D9 — Dataset name for 3DEP discovery

The products query that returned tiles is `Digital Elevation Model (DEM) 1 meter`. The shorter title `1-meter DEM` is tried second and was not the one that matched. Discovery records the attempt rather than substituting a guessed URL.

## D10 — `curl` for HTTP

Discovery and imagery download use curl so a binary body is not parsed as text. A failure is an error string, not a fabricated product.

## D11 — Render spacing is visual only

The mesh starts at 3 m. Clicks and future physics use the 1 m analysis grid. The exaggeration slider scales the mesh Y axis and must not change reported elevation.

## D12 — `verified` stays false until a person checks every hole

Agents must not flip it after a visual impression of "golf ground" in the texture. The working rectangle was expanded from the 2006 OSIP tile because fairways leave that tile, and it was stopped 20 m inside the DEM. That is a coverage choice, not an 18-hole survey.

## D13 — No git commit from the overnight agents yet

The repository has no commits and the remote tracking branch is gone. Large terrain files are gitignored, but a first commit is a human decision. Agents edit the worktree and update these docs instead.

## D14 — Cursor CLI for overnight sessions

`overnight.py` launches `cursor-agent` with `--print --force --trust --workspace` and `--model`. It does not use the Grok `agent` binary, which has a different flag set. Each session is a new process group so a timeout can signal the whole tree. A second orchestrator exits while the lock file under `logs/overnight/` is held.

## D15 — Default overnight model is composer-2.5

This Cursor CLI build rewrites the slug `composer-2` to `composer-2.5`. `cursor-agent --help` documents parameter overrides only inside that id: `context`, `effort`, and `fast`. There is no separate reasoning flag. `cursor-agent models` on this machine requires a login, so the account catalog could not be listed. The unattended default is therefore `composer-2.5` with no extra parameters. Pass `--model` to override. The script rejects parameter keys the help text does not document.
