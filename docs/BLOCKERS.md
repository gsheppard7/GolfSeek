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

## B5 — Git history is not established

`git status` shows no commits, and the upstream `origin/main` ref is gone. Agents must not create the initial commit, push, or rewrite remotes. A person should decide what belongs in the first commit after the generated terrain files are ignored.

## Not a blocker

USGS and OSIP responded for Sand Ridge on 2026-12-06. Discovery and the imagery export succeeded. The Python tests pass without network access.
