# Blockers

Items here need a person. Agents record new ones; they do not delete an entry because it is inconvenient.

## B1 — Sand Ridge extent review completed 2026-12-17

The user confirmed all 18 holes and room for plausible misses on the current viewer's OSIP aerial imagery (`osip-export.tif`). This closes T14 for the current working rectangle. The separate `verified` flag in `courses/sand-ridge/config.json` remains false and is reserved for a person to edit. This review covers extent only.

The 2006 tile `N2320680` does not cover the whole course. The OSIP export used for the texture is coarser than the native frame. Either source can be older than a renovation.

## B2 — No permission to treat club GIS or scorecard geometry as ours

Hole numbers and bunker outlines need a scorecard check or tracing the agent is willing to defend from the imagery date. There is no club-provided survey in the repo. Do not fetch private course data.

## B4 — Phone, field, and drone inputs do not exist

There are no consented videos, launch-monitor shots, or drone approvals in the repo. Task `T20` stays blocked. Do not synthesize a phone pipeline to fill the gap.

## B6 — No recording for video launch estimates

Tasks T61–T64 stay blocked. There is no local swing recording in the repo. Do not estimate launch speed from video, and do not state a yardage error, until a person adds a recording and T20 is no longer blocked.

## B7 — Prepared course packages in verification worktrees, resolved for project checks 2026-12-27

The project owner reports that project checks now run with the prepared Mayfield and Sand Ridge files and that all pytest tests pass (exit 0, 2026-12-27). This no longer blocks pytest. The viewer checks, smoke script and T135 evaluation have no recorded run with these packages. The original entry follows as a setup reference.

2026-12-31 combined checks before the Shot Simulator repair passed according to the orchestrator (315 Python tests, 287 viewer tests and viewer build exit 0). The package limitation below is local to individual worktrees. Smoke and T135 evidence remain separate.

2026-12-31 verification worktree exception. This worktree lacks data/processed and populated viewer/public/courses. Python 3.11 with loopback access reproduced four package failures. The virtual environment and viewer dependencies are also absent. Retain the prior project result. Prepared files and a provisioned verification environment are needed for the outstanding checks in CADDIE_GREEN_QA.md.

`data/processed/` and the course folders in `viewer/public/courses/` are gitignored, so a new Git worktree never contains them. Three tests in `tests/test_mayfield_discovery.py` and one in `tests/test_publish.py` read those files and fail without them. Source edits cannot fix this. Do not commit the packages, write stand-in files or turn these tests into skips.

A person, or the setup step that creates each verification worktree, needs to do this from the worktree root before running pytest:

1. Copy `data/processed/sand-ridge` and `data/processed/mayfield` from a checkout where discover and prepare have been run. Copy them rather than linking the folders, so nothing run in the worktree can change the originals.
2. Run `PYTHONPATH=src <python> -m golfseek.publish --course sand-ridge`, then the same command with `--course mayfield`. `PYTHONPATH=src` matters when that Python has another checkout installed editable.

Each repair attempt gets a new worktree, so a one-time copy does not carry over. The same packages are needed for the Sand Ridge tests that currently skip, the viewer smoke script and the T135 evaluation. This entry clears when pytest passes in a verification worktree with the packages in place.

## B5 — Git history is not established

`git status` shows no commits, and the upstream `origin/main` ref is gone. Agents must not create the initial commit, push, or rewrite remotes. A person should decide what belongs in the first commit after the generated terrain files are ignored.

## Not a blocker

USGS and OSIP responded for Sand Ridge on 2026-12-06. Discovery and the imagery export succeeded. The Python tests pass without network access.
