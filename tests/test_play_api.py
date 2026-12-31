"""Health and validation for the local shot server. Does not load a course grid."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from types import SimpleNamespace

from golfseek.dev import server_command
from golfseek.play_server import error_payload, health_payload, make_handler


class _Grid:
    width = 4
    height = 3
    spacing_x = 1.0


def _runtime() -> SimpleNamespace:
    return SimpleNamespace(course_id="demo", grid=_Grid())


def _request(port: int, path: str, body: bytes | None = None, method: str = "GET") -> tuple[int, dict]:
    data = body
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=5) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode())


def test_error_payload_is_nonempty_json():
    payload = error_payload("invalid_input", "missing easting")
    assert payload["code"] == "invalid_input"
    assert payload["message"] == "missing easting"
    assert payload["error"] == "missing easting"
    encoded = json.dumps(payload)
    assert encoded.strip()
    assert json.loads(encoded)["message"]


def test_health_reports_course_grid_and_model():
    payload = health_payload(_runtime())  # type: ignore[arg-type]
    assert payload["ok"] is True
    assert payload["course_id"] == "demo"
    assert payload["grid"] == {"width": 4, "height": 3, "spacing_m": 1.0}
    assert payload["model"]
    assert payload["verified"] is False


def test_http_health_and_malformed_shot():
    from http.server import ThreadingHTTPServer

    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(_runtime()))  # type: ignore[arg-type]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    try:
        status, health = _request(port, "/api/health")
        assert status == 200
        assert health["ok"] is True
        assert health["grid"]["width"] == 4
        status, bad = _request(port, "/api/shot", b"not-json", method="POST")
        assert status == 400
        assert bad["code"] == "invalid_json"
        assert bad["message"]
        assert bad["error"]
        status, missing = _request(port, "/api/shot", b"{}", method="POST")
        assert status == 400
        assert missing["code"] == "invalid_input"
        assert missing["message"]
        for route, payload in [
            ("/api/green-coverage", {"hole": 0}),
            ("/api/green-read", {"hole": 19, "ball": {}, "cup": {}}),
            ("/api/strategy", {"hole": 1}),
        ]:
            status, error = _request(port, route, json.dumps(payload).encode(), method="POST")
            assert status == 400
            assert error["code"] == "invalid_input"
            assert error["message"]
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def test_dev_command_names_the_course():
    command = server_command("sand-ridge", 8765, python="python")
    assert command[1:3] == ["-m", "golfseek.play_server"]
    assert "--course" in command
    assert "sand-ridge" in command
    assert "8765" in command
