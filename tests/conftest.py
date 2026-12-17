"""Exercise real package writers in isolation without replacing the local viewer's shots."""

from pathlib import Path
import shutil
from unittest.mock import patch

import pytest

from golfseek import tee_shot_carry


@pytest.fixture(scope="session")
def shot_root(tmp_path_factory):
    source = Path(__file__).resolve().parents[1]
    processed = source / "data/processed/sand-ridge"
    if not (processed / "manifest.json").is_file():
        pytest.skip("Prepare Sand Ridge for full course checks")
    root = tmp_path_factory.mktemp("shot-writers")
    (root / "courses").symlink_to(source / "courses", target_is_directory=True)
    shutil.copytree(source / "players", root / "players")
    dest = root / "data/processed/sand-ridge"
    dest.mkdir(parents=True)
    for name in (
        "manifest.json",
        "elevation.bin",
        "valid-mask.bin",
        "features.geojson",
    ):
        (dest / name).symlink_to(processed / name)
    shutil.copyfile(source / "pyproject.toml", root / "pyproject.toml")
    return root


@pytest.fixture(scope="session")
def tee_package(shot_root):
    return tee_shot_carry.write_tee_shots_json(shot_root, "sand-ridge")


@pytest.fixture
def course_package(shot_root, tee_package):
    # The two aggregate writers run the identical first-shot search. Reuse
    # those choices for the second writer, which still integrates every shot.
    import json
    from golfseek.assumed_shot import write_course_shots_json

    choices = {
        s["hole"]: s
        for s in json.loads(tee_package.read_text())["shots"]
        if s["shot"] == 1
    }
    with patch.object(
        tee_shot_carry,
        "choose_tee_shot_rest_along_green_aim",
        side_effect=lambda **kw: choices[kw["hole"]],
    ):
        return write_course_shots_json(shot_root, "sand-ridge")
