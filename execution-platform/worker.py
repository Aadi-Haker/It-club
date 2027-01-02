"""RQ worker entry point. Untrusted source is run only in Docker containers."""

from __future__ import annotations

import io
import os
import tarfile
import time

import docker
from docker.errors import DockerException, ImageNotFound
from docker.types import LogConfig, Ulimit
from redis import Redis
from rq import Worker
from rq import get_current_job

from runner import RUNTIMES, make_runner_script

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
MAX_OUTPUT_BYTES = 100_000
MAX_SECONDS = 180


def execute_job(language: str, code: str, stdin_text: str) -> dict:
    started = time.monotonic()
    job = get_current_job()
    job_id = job.id if job else ""
    runtime = RUNTIMES[language]
    redis = Redis.from_url(REDIS_URL)
    container = None
    volume = None
    staging = None
    try:
        client = docker.from_env(timeout=5)
        volume = client.volumes.create(labels={"app": "execution-platform", "execution": "ephemeral"})
        staging = client.containers.run(
            runtime.image,
            command=["sh", "-c", "sleep 300"],
            detach=True,
            remove=False,
            network_mode="none",
            read_only=True,
            user="0:0",
            volumes={volume.name: {"bind": "/workspace", "mode": "rw"}},
            tmpfs={"/tmp": "rw,nosuid,nodev,noexec,size=16m"},
            mem_limit="128m",
            pids_limit=16,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            labels={"app": "execution-platform", "execution": "staging"},
        )
        archive = _source_archive(runtime.filename, code, stdin_text, runtime.project_file)
        if not staging.put_archive("/workspace", archive):
            raise RuntimeError("Could not stage source in the ephemeral runner volume.")
        staging.remove(force=True)
        staging = None
        runner_script = make_runner_script(runtime)
        container = client.containers.run(
            runtime.image,
            command=["sh", "-lc", runner_script],
            detach=True,
            remove=False,
            network_mode="none",
            read_only=True,
            user="65534:65534",
            working_dir="/workspace",
            volumes={volume.name: {"bind": "/workspace", "mode": "ro"}},
            tmpfs={"/tmp": "rw,nosuid,nodev,exec,size=192m,mode=1777"},
            mem_limit="768m",
            memswap_limit="768m",
            nano_cpus=1_000_000_000,
            pids_limit=64,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            ulimits=[Ulimit(name="nofile", soft=128, hard=128)],
            log_config=LogConfig(type="json-file", config={"max-size": "1m", "max-file": "1"}),
            environment={"HOME": "/tmp", "DOTNET_CLI_TELEMETRY_OPTOUT": "1", "DOTNET_NOLOGO": "1"},
            labels={"app": "execution-platform", "execution": "ephemeral"},
        )
        deadline = started + MAX_SECONDS
        cancelled = False
        while time.monotonic() < deadline:
            container.reload()
            if container.status in {"exited", "dead"}:
                break
            if job_id and redis.exists(f"execution:cancel:{job_id}"):
                cancelled = True
                container.kill()
                break
            time.sleep(0.12)
        else:
            container.kill()
            return _timed_out(started)

        if cancelled:
            return {"stdout": "", "stderr": "Execution stopped by the user.", "compile_error": None,
                    "runtime_error": "Execution cancelled.", "execution_time_ms": round((time.monotonic() - started) * 1000),
                    "exit_code": 130, "timed_out": False, "cancelled": True, "output_limited": False}

        output = container.logs(stdout=True, stderr=True, demux=True)
        if isinstance(output, tuple):
            stdout_bytes, stderr_bytes = output
        else:
            stdout_bytes, stderr_bytes = output, b""
        stdout = (stdout_bytes or b"").decode("utf-8", errors="replace")
        stderr = (stderr_bytes or b"").decode("utf-8", errors="replace")
        stdout, stdout_cut = _bounded(stdout, MAX_OUTPUT_BYTES)
        stderr, stderr_cut = _bounded(stderr, max(0, MAX_OUTPUT_BYTES - len(stdout.encode("utf-8"))))
        exit_code = container.attrs.get("State", {}).get("ExitCode", 1)
        compile_error = None
        runtime_error = None
        timed_out = (
            "__EXECUTION_COMPILE_TIMEOUT__" in stderr
            or "__EXECUTION_RUNTIME_TIMEOUT__" in stderr
            or exit_code == 124
        )
        if timed_out:
            stderr = stderr.replace("__EXECUTION_COMPILE_TIMEOUT__", "Compilation timed out.")
            stderr = stderr.replace("__EXECUTION_RUNTIME_TIMEOUT__", "Execution timed out.")
            runtime_error = "Compilation timed out." if "Compilation timed out" in stderr else "Execution timed out."
        elif "__EXECUTION_COMPILE_ERROR__" in stderr:
            stderr = stderr.replace("\n__EXECUTION_COMPILE_ERROR__", "").replace("__EXECUTION_COMPILE_ERROR__", "")
            compile_error = stderr.strip() or "Compilation failed."
        elif exit_code:
            runtime_error = stderr.strip() or f"Program exited with status {exit_code}."
        return {
            "stdout": stdout,
            "stderr": stderr,
            "compile_error": compile_error,
            "runtime_error": runtime_error,
            "execution_time_ms": round((time.monotonic() - started) * 1000),
            "exit_code": exit_code,
            "timed_out": timed_out,
            "output_limited": stdout_cut or stderr_cut,
        }
    except ImageNotFound:
        return _runner_error(f"Required runner image is missing: {runtime.image}. Pre-pull it before enabling this language.", started)
    except (DockerException, OSError, RuntimeError) as error:
        return _runner_error(f"Sandbox runner unavailable: {type(error).__name__}.", started)
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except DockerException:
                pass
        if staging is not None:
            try:
                staging.remove(force=True)
            except DockerException:
                pass
        if volume is not None:
            try:
                volume.remove(force=True)
            except DockerException:
                pass


def _source_archive(filename: str, code: str, stdin_text: str, project_file: str | None) -> io.BytesIO:
    archive = io.BytesIO()
    files = {filename: code, "stdin.txt": stdin_text}
    if project_file:
        files["App.csproj"] = project_file
    with tarfile.open(fileobj=archive, mode="w") as tar:
        for name, content in files.items():
            data = content.encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o444
            info.uid = 65534
            info.gid = 65534
            tar.addfile(info, io.BytesIO(data))
    archive.seek(0)
    return archive


def _bounded(value: str, limit: int) -> tuple[str, bool]:
    encoded = value.encode("utf-8", errors="replace")
    if len(encoded) <= limit:
        return value, False
    return encoded[:limit].decode("utf-8", errors="ignore"), True


def _runner_error(message: str, started: float) -> dict:
    return {"stdout": "", "stderr": message, "compile_error": None, "runtime_error": message,
            "execution_time_ms": round((time.monotonic() - started) * 1000), "exit_code": 125,
            "timed_out": False, "output_limited": False}


def _timed_out(started: float) -> dict:
    return {"stdout": "", "stderr": "Execution exceeded the 180-second wall-clock limit.",
            "compile_error": None, "runtime_error": "Execution timed out.",
            "execution_time_ms": round((time.monotonic() - started) * 1000), "exit_code": 124,
            "timed_out": True, "output_limited": False}


if __name__ == "__main__":
    redis = Redis.from_url(REDIS_URL)
    Worker(["code-runs"], connection=redis).work(with_scheduler=False)
