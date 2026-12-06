# Agent instructions

GolfSeek is a local, terrain-first golf ball recovery project. The repository already has a working Sand Ridge ingestion pipeline and browser viewer. Continue that implementation. Do not restart it, replace it, or reorganize it to match an older layout sketch.

## Read first

1. `docs/PROGRESS.md` — what works, what the last session verified, what to do next.
2. `docs/TASKS.md` — the only roadmap. Statuses are `done`, `todo`, `in_progress`, and `blocked`.
3. `docs/BLOCKERS.md` — human gates. Do not clear an entry unless its condition is actually met.
4. `docs/DECISIONS.md` — choices already made. Add a new entry when you choose something that later sessions would otherwise redo.
5. `docs/ARCHITECTURE.md` and `docs/PROJECT_SPEC.md` — current shape and product requirements.

An overnight session is started by `python overnight.py`. It picks one runnable task and passes you that id. Implement that task only.

## Working rules

- Preserve behavior that tests and the Sand Ridge package already cover.
- Course geometry comes from `courses/<id>/config.json`. Do not hardcode Sand Ridge extents in the library.
- Do not invent elevation, imagery, hole numbers, bunker outlines, or accuracy claims. Synthetic data stays in tests and is labeled test-only.
- Do not set `verified` to true. A person has to confirm all 18 holes first. See `docs/BLOCKERS.md`.
- Store physics quantities in meters. Yards and international feet are display conversions.
- Keep the analysis grid independent of the coarser render mesh.
- Do not scrape Google tiles or download a whole county. Keep source, date, CRS, and license notes with any new raster.
- Ball flight, Monte Carlo, phone capture, and drones are later tasks. Do not start them while an earlier runnable task is unfinished.
- Do not create this repository's first git commit, do not push, and do not `git add` large rasters, binaries, `node_modules`, or secrets. There is no commit yet; leave history to a person.
- Do not delete a file named `STOP` in the repo root. That file tells `overnight.py` to halt.

## When you finish a task

- Run the task's tests, plus `pytest` if you touched Python.
- Mark the task `done` only after those checks pass. If you could not finish, set `blocked` or leave `todo`, and say why in `docs/PROGRESS.md` and, when a person is required, `docs/BLOCKERS.md`.
- Update `docs/PROGRESS.md` with the files you changed, the commands you ran, and the next task id.
- Stop. The orchestrator starts a fresh session for the next task.

## Status meanings

| Status | Meaning |
| --- | --- |
| `done` | Acceptance criteria were met and the check was run. |
| `todo` | Ready, or waiting on a dependency that is not finished. |
| `in_progress` | A session started it and did not finish. Pick it up before newer work. |
| `blocked` | A person, missing file, or external decision is required. Do not pretend it is done. |
