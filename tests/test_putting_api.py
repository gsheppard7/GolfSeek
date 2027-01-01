"""Exercise real handler dispatch without binding a socket."""

import io, json
import pytest
from golfseek.putting import green_request, putt_cloud
from golfseek.play_server import make_handler
from tests.test_green_analysis import terrain
from tests.test_putting import BODY


def post(runtime, path, body):
    cls = make_handler(runtime)
    handler = object.__new__(cls)
    handler.path = "/api/" + path
    data = json.dumps(body).encode()
    handler.rfile = io.BytesIO(data)
    handler.headers = {"Content-Length": str(len(data))}
    replies = []
    handler._send = lambda code, payload: replies.append(
        (code, json.loads(json.dumps(payload, allow_nan=False)))
    )
    handler.do_POST()
    return replies[0]


def test_routes(monkeypatch):
    rt = terrain()
    assert post(rt, "green-coverage", {"hole": 1})[1]["mask"][5][5]
    assert post(rt, "green-read", BODY)[1]["replay"]["outcome"] == "holed"
    assert post(rt, "green-read", dict(BODY, stimp_ft=0))[0] == 400
    monkeypatch.setattr("golfseek.putting._pin_xy", lambda rt, h: (106, 188))
    request = dict(
        hole=1,
        model="practice_putt",
        **BODY["ball"],
        aim_azimuth_deg=0,
        count=8,
        seed=3,
    )
    status, cloud = post(rt, "cloud", request)
    assert status == 200 and cloud["trajectory_count_completed"] == 8
    assert post(rt, "cloud", request)[1] == cloud
    tuned = post(rt, "cloud", dict(request, stimp_ft=10))
    assert tuned[0] == 200 and tuned[1]["surface_mix"]["counts"]["holed"] > 0
    assert tuned == post(rt, "cloud", dict(request, stimp_ft=10))


def test_legacy_green_point_and_missing_data():
    from types import SimpleNamespace

    rt = terrain()
    rt.manifest = {}
    rt.lookup = SimpleNamespace(surface_class_at=lambda e, n: "rough")
    assert post(rt, "green-read", BODY["ball"])[1]["drop_m"] is None
    rt.valid[:] = False
    assert post(rt, "green-read", BODY)[1]["reason"] == "insufficient_coverage"
    assert post(rt, "green-coverage", dict(hole=2))[1]["reason"] == "missing_polygon"


@pytest.mark.parametrize("hole", [True, False, 1.0, 1.5, "1", "bad", None, [], {}, 0, 19])
def test_non_integer_or_out_of_range_hole(hole):
    rt = terrain()
    cloud = dict(model="practice_putt", **BODY["ball"], aim_azimuth_deg=0, seed=3)
    for route, body in [("green-coverage", {}), ("green-read", BODY), ("cloud", cloud)]:
        status, error = post(rt, route, dict(body, hole=hole))
        assert status == 400
        assert error["code"] == "invalid_input"
        assert error["message"] == "Expected hole number 1–18."


@pytest.mark.parametrize("hole", [True, False, 1.0, 1.5, "1", "bad", None, 0, 19])
@pytest.mark.parametrize("entry, options", [
    (putt_cloud, {}),
    (green_request, {}),
    (green_request, {"coverage": True}),
])
def test_invalid_hole_before_terrain_lookup(hole, entry, options):
    with pytest.raises(ValueError, match=r"^Expected hole number 1–18\.$"):
        entry(object(), {"hole": hole}, **options)
