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
    assert "features-manual.geojson" in text
    assert "holes **1–18**" in text.lower() or "Holes **1–18**" in text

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
    assert "features-manual.geojson" in text
    assert "trace-model-draft.geojson" in text
    assert re.search(r"^## Front nine first tee shot \(assumed\)\s*$", text, re.MULTILINE)
    assert "starts on the traced tee" in text.lower()
    assert "green centroid" in text.lower()
    assert "fairway" in text.lower() and "close to the green" in text.lower()
    assert "not a measured ball flight" in text.lower()
    assert "not a search result" in text.lower()
    decisions = (ROOT / "docs" / "DECISIONS.md").read_text(encoding="utf-8")
    assert "features-manual.geojson" in decisions
    assert "playing surface" in decisions
    assert "10–18 are not traced" in decisions or "10–18 are **not traced**" in decisions
    assert "trace-model-draft.geojson" in decisions
    assert "stay on disk" in decisions.lower()

    for course in ("sand-ridge", "mayfield"):
        cfg = json.loads((ROOT / "courses" / course / "config.json").read_text(encoding="utf-8"))
        assert cfg.get("verified") is False, f"{course} must stay unverified"