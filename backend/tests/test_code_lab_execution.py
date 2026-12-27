import asyncio
import os

import pytest

from starlette.requests import Request

from app import code_lab_execution
from app.code_lab_execution import (
    DOCKER_LANGUAGES,
    build_container_arguments,
    encode_source_frame,
    is_loopback_browser_request,
)


def test_docker_runtime_inventory_has_version_pinned_images_for_all_additional_languages():
    assert set(DOCKER_LANGUAGES) == {
        "Java", "C", "C++", "C#", "PHP", "Swift", "Kotlin", "TypeScript", "Go", "Rust",
        "Scala", "Dart", "R", "Ruby",
    }
    assert all(":" in runtime.image and not runtime.image.endswith(":latest") for runtime in DOCKER_LANGUAGES.values())
    assert all("Hello, World!" in runtime.smoke_code and runtime.smoke_input.splitlines() == ["3", "9", "2"] for runtime in DOCKER_LANGUAGES.values())


def test_container_arguments_isolate_code_and_do_not_pull_images_implicitly(tmp_path):
    arguments = build_container_arguments("Java", tmp_path / "container-id")

    assert "--pull=never" in arguments
    assert "--network" in arguments and arguments[arguments.index("--network") + 1] == "none"
    assert "--read-only" in arguments
    assert "--user" in arguments and arguments[arguments.index("--user") + 1] != "0:0"
    assert "--cpus=1" in arguments
    assert "--memory=768m" in arguments
    assert "--pids-limit=64" in arguments
    assert "--cap-drop=ALL" in arguments
    assert "--security-opt=no-new-privileges" in arguments
    assert "--tmpfs" in arguments
    assert not any("source" in argument.lower() for argument in arguments)


def test_source_protocol_frames_utf8_byte_length_without_shell_interpolation():
    source = "print('café')\n"
    frame = encode_source_frame(source)

    length, code = frame.split(b"\n", 1)
    assert len(length) == 6
    assert int(length) == len(source.encode("utf-8"))
    assert code == source.encode("utf-8")


@pytest.mark.skipif(os.getenv("RUN_DOCKER_INTEGRATION_TESTS") != "1", reason="Set RUN_DOCKER_INTEGRATION_TESTS=1 to run Code Lab container tests.")
def test_php_container_smoke_executes_source_and_stdin():
    runtime = DOCKER_LANGUAGES["PHP"]
    result = asyncio.run(code_lab_execution._container_command("PHP", runtime.smoke_code, runtime.smoke_input))

    assert code_lab_execution._expected_smoke_output(result), result


def test_code_lab_websocket_rejects_non_loopback_or_cross_origin_clients():
    assert is_loopback_browser_request("127.0.0.1:18001", "http://127.0.0.1:18001", "127.0.0.1")
    assert is_loopback_browser_request("localhost:18001", "http://localhost:18001", "127.0.0.1")
    assert not is_loopback_browser_request("127.0.0.1:18001", "http://evil.example", "127.0.0.1")
    assert not is_loopback_browser_request("example.com", "https://example.com", "203.0.113.1")


def test_status_endpoint_restricts_requests_to_same_origin_loopback(monkeypatch):
    async def no_docker_check():
        return None

    monkeypatch.setattr(code_lab_execution, "LOCAL_EXECUTION_ENABLED", True)
    monkeypatch.setattr(code_lab_execution, "_check_installed_images", no_docker_check)
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "GET",
        "scheme": "http", "path": "/api/local/code-lab/status", "raw_path": b"/api/local/code-lab/status",
        "query_string": b"", "headers": [(b"host", b"127.0.0.1:18001"), (b"origin", b"http://127.0.0.1:18001")],
        "client": ("10.0.0.8", 50000), "server": ("127.0.0.1", 18001),
    }

    response = asyncio.run(code_lab_execution.local_code_lab_status(Request(scope)))

    assert response == {
        "dockerAvailable": False,
        "message": "Code Lab execution is limited to this computer.",
        "languages": {},
    }