import asyncio
import os
import subprocess

import pytest

from starlette.requests import Request

from app import code_lab_execution
from app.code_lab_execution import (
    DOCKER_LANGUAGES,
    build_container_arguments,
    build_terminal_docker_arguments,
    encode_source_frame,
    is_loopback_browser_request,
    parse_terminal_command,
    terminal_volume_name,
)


def test_docker_runtime_inventory_has_version_pinned_images_for_all_additional_languages():
    assert set(DOCKER_LANGUAGES) == {
        "C", "C++", "C#", "PHP", "Swift", "Kotlin", "TypeScript", "Go", "Rust",
        "Scala", "Dart", "R", "Ruby",
    }
    assert all(":" in runtime.image and not runtime.image.endswith(":latest") for runtime in DOCKER_LANGUAGES.values())
    assert DOCKER_LANGUAGES["Kotlin"].image == "gmazzo/kotlin:2.0.20-eclipse-temurin-21"
    assert all("Hello, World!" in runtime.smoke_code and runtime.smoke_input.splitlines() == ["3", "9", "2"] for runtime in DOCKER_LANGUAGES.values())


def test_container_arguments_isolate_code_and_do_not_pull_images_implicitly(tmp_path):
    arguments = build_container_arguments("C", tmp_path / "container-id")

    assert "--pull=never" in arguments
    assert "--network" in arguments and arguments[arguments.index("--network") + 1] == "none"
    assert "--read-only" in arguments
    assert "--user" in arguments and arguments[arguments.index("--user") + 1] != "0:0"
    assert "--cpus=1" in arguments
    assert "--memory=768m" in arguments
    assert "--pids-limit=64" in arguments
    assert "--cap-drop=ALL" in arguments
    assert "--security-opt=no-new-privileges" in arguments
    assert "/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777" in arguments
    assert "/tmp/run:rw,exec,nosuid,nodev,size=64m,mode=1777" in arguments
    assert not any("source" in argument.lower() for argument in arguments)


def test_compiled_runtime_artifacts_use_only_the_dedicated_exec_mount():
    assert "-o /tmp/run/main" in DOCKER_LANGUAGES["C"].launcher
    assert "-o /tmp/run/main" in DOCKER_LANGUAGES["C++"].launcher
    assert "GOTMPDIR=/tmp/run" in DOCKER_LANGUAGES["Go"].launcher
    assert "GOMAXPROCS=1" in DOCKER_LANGUAGES["Go"].launcher
    assert "-o /tmp/run/main" in DOCKER_LANGUAGES["Rust"].launcher
    assert "--server=false" in DOCKER_LANGUAGES["Scala"].launcher
    assert 'readLines(file("stdin"), n = 3)' in DOCKER_LANGUAGES["R"].smoke_code


def test_source_protocol_frames_utf8_byte_length_without_shell_interpolation():
    source = "print('café')\n"
    frame = encode_source_frame(source)

    length, code = frame.split(b"\n", 1)
    assert len(length) == 7
    assert int(length) == len(source.encode("utf-8"))
    assert code == source.encode("utf-8")


def test_java_is_not_registered_as_a_docker_runtime(tmp_path):
    assert "Java" not in DOCKER_LANGUAGES
    with pytest.raises(KeyError):
        build_container_arguments("Java", tmp_path / "container-id")


def test_docker_command_works_when_event_loop_cannot_spawn_subprocesses(monkeypatch):
    monkeypatch.setattr(code_lab_execution.shutil, "which", lambda _: "docker")

    def successful_docker_command(command, **kwargs):
        assert kwargs["timeout"] == code_lab_execution.DOCKER_COMMAND_TIMEOUT
        return subprocess.CompletedProcess(command, 0, b"29.10.2", b"")

    monkeypatch.setattr(
        subprocess,
        "run",
        successful_docker_command,
    )

    def unsupported_async_subprocess(*args, **kwargs):
        raise NotImplementedError("async subprocesses are unavailable in this event loop")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", unsupported_async_subprocess)

    result = asyncio.run(code_lab_execution._docker_command("version", "--format", "{{.Server.Version}}"))

    assert result == ("29.10.2", None)


def test_container_runner_explains_unsupported_windows_event_loop(monkeypatch):
    monkeypatch.setattr(code_lab_execution.shutil, "which", lambda _: "docker")

    async def unsupported_async_subprocess(*args, **kwargs):
        raise NotImplementedError

    monkeypatch.setattr(asyncio, "create_subprocess_exec", unsupported_async_subprocess)

    result = asyncio.run(code_lab_execution._container_command("C", "int main(void) {}", ""))

    assert result["exit_code"] == 1
    assert "start the API without Uvicorn --reload" in result["stderr"]


def test_runtime_probe_reports_exceptions_instead_of_leaving_status_pending(monkeypatch):
    async def fail_to_start(*args, **kwargs):
        raise NotImplementedError("native subprocess API unavailable")

    monkeypatch.setattr(code_lab_execution, "_container_command", fail_to_start)

    result = asyncio.run(code_lab_execution._probe_runtime("C"))

    assert result["available"] is False
    assert "NotImplementedError" in result["reason"]
    assert "native subprocess API unavailable" in result["reason"]


def test_runtime_probe_reports_exit_code_and_real_stderr(monkeypatch):
    async def fail_with_permission_error(*args, **kwargs):
        return {
            "exit_code": 126,
            "stdout": "",
            "stderr": "Permission denied",
            "timed_out": False,
            "output_limited": False,
        }

    monkeypatch.setattr(code_lab_execution, "_container_command", fail_with_permission_error)

    result = asyncio.run(code_lab_execution._probe_runtime("C"))

    assert result["available"] is False
    assert "exit code 126" in result["reason"]
    assert "Permission denied" in result["reason"]


def test_smoke_scheduler_settles_status_for_each_installed_image(monkeypatch):
    image_ids = {language: f"sha256-{index}" for index, language in enumerate(DOCKER_LANGUAGES)}
    statuses = {
        language: {"available": False, "reason": "Running real Hello World and input smoke tests."}
        for language in DOCKER_LANGUAGES
    }
    smoked_images = {}

    async def passed_smoke(language):
        await asyncio.sleep(0)
        return {"available": True, "reason": f"{language} smoke passed."}

    monkeypatch.setattr(code_lab_execution, "_runtime_image_ids", image_ids)
    monkeypatch.setattr(code_lab_execution, "_runtime_status", statuses)
    monkeypatch.setattr(code_lab_execution, "_smoked_image_ids", smoked_images)
    monkeypatch.setattr(code_lab_execution, "_probe_runtime", passed_smoke)

    asyncio.run(code_lab_execution._smoke_check_installed_images())

    assert set(smoked_images) == set(DOCKER_LANGUAGES)
    assert all(state["available"] for state in statuses.values())


@pytest.mark.skipif(os.getenv("RUN_DOCKER_INTEGRATION_TESTS") != "1", reason="Set RUN_DOCKER_INTEGRATION_TESTS=1 to run Code Lab container tests.")
def test_php_container_smoke_executes_source_and_stdin():
    runtime = DOCKER_LANGUAGES["PHP"]
    result = asyncio.run(code_lab_execution._container_command("PHP", runtime.smoke_code, runtime.smoke_input))

    assert code_lab_execution._expected_smoke_output(result), result


@pytest.mark.skipif(os.getenv("RUN_DOCKER_INTEGRATION_TESTS") != "1", reason="Set RUN_DOCKER_INTEGRATION_TESTS=1 to run Code Lab container tests.")
def test_c_container_executes_printf_and_scanf_programs():
    hello_world = '#include <stdio.h>\nint main(void) {\n    printf("Hello, World!\\n");\n    return 0;\n}'
    stdin_program = (
        '#include <stdio.h>\nint main(void) {\n'
        '    int a, b, c;\n'
        '    if (scanf("%d %d %d", &a, &b, &c) != 3) return 1;\n'
        '    printf("Largest: %d\\n", a > b ? (a > c ? a : c) : (b > c ? b : c));\n'
        '    return 0;\n'
        '}'
    )

    hello_result = asyncio.run(code_lab_execution._container_command("C", hello_world))
    stdin_result = asyncio.run(code_lab_execution._container_command("C", stdin_program, "3\n9\n2\n"))

    assert hello_result["exit_code"] == 0, hello_result
    assert "Hello, World!" in hello_result["stdout"], hello_result
    assert stdin_result["exit_code"] == 0, stdin_result
    assert "Largest: 9" in stdin_result["stdout"], stdin_result


def test_code_lab_websocket_rejects_non_loopback_or_cross_origin_clients():
    assert is_loopback_browser_request("127.0.0.1:18001", "http://127.0.0.1:18001", "127.0.0.1")
    assert is_loopback_browser_request("localhost:18001", "http://localhost:18001", "127.0.0.1")
    assert not is_loopback_browser_request("127.0.0.1:18001", "http://evil.example", "127.0.0.1")
    assert not is_loopback_browser_request("example.com", "https://example.com", "203.0.113.1")


def test_terminal_parser_only_accepts_fixed_python_and_pip_commands():
    assert parse_terminal_command("python --version") == ("version",)
    assert parse_terminal_command("pip install pyttsx3") == ("install", "pyttsx3")
    assert parse_terminal_command("pip install pyttsx3==2.90") == ("install", "pyttsx3==2.90")
    for command in (
        "python -c 'import os'", "pip install pyttsx3 && whoami", "pip install https://evil.example/pkg.whl",
        "pip install pyttsx3 --no-input", "pip list; whoami", "docker ps", "npm install left-pad",
    ):
        assert parse_terminal_command(command) is None


def test_terminal_docker_command_isolated_and_package_persists_in_session_volume():
    session_id = "a1234567-1234-4234-8234-123456789abc"
    volume = terminal_volume_name(session_id)
    arguments = build_terminal_docker_arguments(volume, parse_terminal_command("pip install pyttsx3"))

    assert arguments[:3] == ["docker", "run", "--rm"]
    assert "--pull=never" in arguments
    assert arguments[arguments.index("--network") + 1] == "bridge"
    assert "--read-only" in arguments
    assert "--cpus=1" in arguments
    assert "--memory=512m" in arguments
    assert "--pids-limit=64" in arguments
    assert "--cap-drop=ALL" in arguments
    assert "--security-opt=no-new-privileges" in arguments
    assert arguments[arguments.index("--volume") + 1] == f"{volume}:/workspace"
    assert arguments[-3:] == ["--target", "/workspace/packages", "pyttsx3"]
    assert "-c" not in arguments and "--privileged" not in arguments
    assert all("source" not in value.lower() for value in arguments)


def _terminal_request(payload, origin="http://127.0.0.1:18001", client_host="127.0.0.1"):
    import json

    body = json.dumps(payload).encode("utf-8")
    sent = False

    async def receive():
        nonlocal sent
        if sent:
            return {"type": "http.request", "body": b"", "more_body": False}
        sent = True
        return {"type": "http.request", "body": body, "more_body": False}

    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
        "scheme": "http", "path": "/api/local/code-lab/terminal", "raw_path": b"/api/local/code-lab/terminal",
        "query_string": b"", "headers": [
            (b"host", b"127.0.0.1:18001"), (b"origin", origin.encode("ascii")),
            (b"content-type", b"application/json"),
        ],
        "client": (client_host, 50000), "server": ("127.0.0.1", 18001),
    }
    return Request(scope, receive)


def test_terminal_http_endpoint_rejects_shell_injection_and_non_loopback(monkeypatch):
    monkeypatch.setattr(code_lab_execution, "LOCAL_EXECUTION_ENABLED", True)
    session_id = "a1234567-1234-4234-8234-123456789abc"
    invalid = _terminal_request({"sessionId": session_id, "language": "Python", "command": "pip list; whoami"})
    response = asyncio.run(code_lab_execution.code_lab_terminal_command(invalid))
    assert response.status_code == 400
    assert "Allowed commands" in response.body.decode("utf-8")

    cross_origin = _terminal_request({"sessionId": session_id, "language": "Python", "command": "pip list"}, origin="http://evil.example")
    assert asyncio.run(code_lab_execution.code_lab_terminal_command(cross_origin)).status_code == 403

    monkeypatch.setattr(code_lab_execution.shutil, "which", lambda _: None)
    local = _terminal_request({"sessionId": session_id, "language": "Python", "command": "pip list"})
    unavailable = asyncio.run(code_lab_execution.code_lab_terminal_command(local))
    assert unavailable.status_code == 503
    assert "no host shell fallback" in unavailable.body.decode("utf-8")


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