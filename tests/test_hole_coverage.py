"""T29/T33 — docs/HOLE_COVERAGE.md documents Sand Ridge holes and assumed-shot limits."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_hole_coverage_has_eighteen_headings_and_config_stays_unverified():
    text = (ROOT / "docs" / "HOLE_COVERAGE.md").read_text(encoding="utf-8")
    for n in range(1, 19):
        assert re.search(rf"^## Hole {n}\s*$", text, re.MULTILINE), f"missing heading for hole {n}"
    assert "verified: false" in text or "`verified: false`" in text
    assert "Tee and green ends were not identified" in text

    config = json.loads(
        (ROOT / "courses" / "sand-ridge" / "config.json").read_text(encoding="utf-8")
    )
    assert config.get("verified") is False


def test_assumed_shots_limits_section_present_and_courses_stay_unverified():
    text = (ROOT / "docs" / "HOLE_COVERAGE.md").read_text(encoding="utf-8")
    assert re.search(r"^## What assumed shots do not claim\s*$", text, re.MULTILINE)
    assert "start inside" in text.lower() or "starts inside" in text.lower()
    assert "shared assumed launch" in text.lower() or "one **assumed launch**" in text
    assert "centroid" in text.lower() and "far" in text.lower()
    assert "tee location" in text.lower()
    assert "measured ball flight" in text.lower()
    assert "search-time" in text.lower()
    assert re.search(r"^## Playing map\s*$", text, re.MULTILINE)
    assert "trace-model-draft.geojson" in text
    decisions = (ROOT / "docs" / "DECISIONS.md").read_text(encoding="utf-8")
    assert "playing surface for now" in decisions

    for course in ("sand-ridge", "mayfield"):
        cfg = json.loads((ROOT / "courses" / course / "config.json").read_text(encoding="utf-8"))
        assert cfg.get("verified") is False, f"{course} must stay unverified"