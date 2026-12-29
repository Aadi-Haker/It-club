import asyncio
import ipaddress
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect


MAX_SOURCE_BYTES = 100_000
MAX_INPUT_BYTES = 32_000
MAX_OUTPUT_BYTES = 100_000
MAX_EXECUTION_SECONDS = 60
DOCKER_COMMAND_TIMEOUT = 15
MAX_ACTIVE_CONTAINERS = 2
CONTAINER_MEMORY = "768m"
LOCAL_EXECUTION_ENABLED = os.getenv("APP_ENV", "development").strip().lower() != "production"


@dataclass(frozen=True)
class ContainerRuntime:
    image: str
    filename: str
    launcher: str
    smoke_code: str
    smoke_input: str = "3\n9\n2\n"


def _runtime(image, filename, command, smoke_code):
    launcher = f'set -eu; n=$(dd bs=1 count=6 2>/dev/null); dd bs=1 count=1 of=/dev/null 2>/dev/null; dd bs=1 count="$n" 2>/dev/null > /tmp/{filename}; {command}'
    return ContainerRuntime(image, filename, launcher, smoke_code)


DOCKER_LANGUAGES = {
    "Java": _runtime(
        "eclipse-temurin:21.0.6_7-jdk-alpine", "Main.java",
        "javac /tmp/Main.java; exec java -cp /tmp Main",
        "import java.util.Scanner; class Main { public static void main(String[] args) { Scanner s = new Scanner(System.in); System.out.println(\"Hello, World!\"); System.out.println(Math.max(s.nextInt(), Math.max(s.nextInt(), s.nextInt()))); } }",
    ),
    "C": _runtime(
        "gcc:14.3.0-trixie", "main.c", "gcc /tmp/main.c -o /tmp/run/main; exec /tmp/run/main",
        '#include <stdio.h>\nint main(void) { int a, b, c; puts("Hello, World!"); if (scanf("%d%d%d", &a, &b, &c) != 3) return 1; printf("%d\\n", a > b ? (a > c ? a : c) : (b > c ? b : c)); return 0; }',
    ),
    "C++": _runtime(
        "gcc:14.3.0-trixie", "main.cpp", "g++ /tmp/main.cpp -o /tmp/run/main; exec /tmp/run/main",
        '#include <algorithm>\n#include <iostream>\nint main() { int a, b, c; std::cout << "Hello, World!\\n"; if (!(std::cin >> a >> b >> c)) return 1; std::cout << std::max({a, b, c}) << "\\n"; }',
    ),
    "C#": _runtime(
        "mcr.microsoft.com/dotnet/sdk:9.0.200-alpine3.21", "Program.cs",
        "mkdir -p /tmp/empty; printf '%s\\n' '<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>' > /tmp/app.csproj; dotnet restore /tmp/app.csproj --source /tmp/empty; dotnet build /tmp/app.csproj --no-restore -c Release -o /tmp/out; exec dotnet /tmp/out/app.dll",
        'using System; class Program { static void Main() { Console.WriteLine("Hello, World!"); int a = int.Parse(Console.ReadLine()!); int b = int.Parse(Console.ReadLine()!); int c = int.Parse(Console.ReadLine()!); Console.WriteLine(Math.Max(a, Math.Max(b, c))); } }',
    ),
    "PHP": _runtime(
        "php:8.4.4-cli-alpine3.21", "main.php", "exec php /tmp/main.php",
        '<?php echo "Hello, World!\\n"; $a = (int) trim(fgets(STDIN)); $b = (int) trim(fgets(STDIN)); $c = (int) trim(fgets(STDIN)); echo max($a, $b, $c), "\\n";',
    ),
    "Swift": _runtime(
        "swift:6.0.3", "main.swift", "swift /tmp/main.swift",
        'print("Hello, World!")\nlet a = Int(readLine() ?? "0") ?? 0\nlet b = Int(readLine() ?? "0") ?? 0\nlet c = Int(readLine() ?? "0") ?? 0\nprint(max(a, b, c))',
    ),
    "Kotlin": _runtime(
        "gmazzo/kotlin:2.0.20-eclipse-temurin-21", "Main.kt",
        "export JAVA_TOOL_OPTIONS='-Duser.home=/tmp -Djansi.mode=strip'; kotlinc /tmp/Main.kt -include-runtime -d /tmp/main.jar; exec java -Duser.home=/tmp -Djansi.mode=strip -jar /tmp/main.jar",
        'fun main() { println("Hello, World!"); val values = List(3) { readln().toInt() }; println(values.maxOrNull()) }',
    ),
    "TypeScript": _runtime(
        "denoland/deno:2.2.3", "main.ts", "deno run --no-check /tmp/main.ts",
        'const decoder = new TextDecoder(); let pending = ""; async function readNumber(): Promise<number> { while (!pending.includes("\\n")) { const buffer = new Uint8Array(1024); const count = await Deno.stdin.read(buffer); if (count === null) throw new Error("End of input"); pending += decoder.decode(buffer.subarray(0, count), { stream: true }); } const end = pending.indexOf("\\n"); const line = pending.slice(0, end); pending = pending.slice(end + 1); return Number(line.trim()); } console.log("Hello, World!"); const a = await readNumber(); const b = await readNumber(); const c = await readNumber(); console.log(Math.max(a, b, c));',
    ),
    "Go": _runtime(
        "golang:1.24.0-alpine3.21", "main.go", "GOTMPDIR=/tmp/run GOMAXPROCS=1 go run /tmp/main.go",
        'package main\nimport "fmt"\nfunc main() { var a, b, c int; fmt.Println("Hello, World!"); if _, err := fmt.Scan(&a, &b, &c); err != nil { panic(err) }; if b > a { a = b }; if c > a { a = c }; fmt.Println(a) }',
    ),
    "Rust": _runtime(
        "rust:1.85.0-alpine3.21", "main.rs", "rustc /tmp/main.rs -o /tmp/run/main; exec /tmp/run/main",
        'use std::io::{self, BufRead}; fn main() { println!("Hello, World!"); let stdin = io::stdin(); let values: Vec<i32> = stdin.lock().lines().take(3).map(|line| line.unwrap().trim().parse().unwrap()).collect(); println!("{}", values.iter().max().unwrap()); }',
    ),
    "Scala": _runtime(
        "sbtscala/scala-sbt:eclipse-temurin-21.0.8_9_1.11.7_3.7.4", "Main.scala", "export JAVA_TOOL_OPTIONS='-Duser.home=/tmp -Djansi.mode=strip'; scala --server=false /tmp/Main.scala",
        'object Main { def main(args: Array[String]): Unit = { println("Hello, World!"); val values = (1 to 3).map(_ => scala.io.StdIn.readInt()); println(values.max) } }',
    ),
    "Dart": _runtime(
        "dart:3.7.0-sdk", "main.dart", "dart /tmp/main.dart",
        'import "dart:io"; void main() { print("Hello, World!"); final values = List.generate(3, (_) => int.parse(stdin.readLineSync()!)); print(values.reduce((a, b) => a > b ? a : b)); }',
    ),
    "R": _runtime(
        "r-base:4.4.3", "main.R", "exec Rscript /tmp/main.R",
        'cat("Hello, World!\\n"); values <- as.integer(readLines(file("stdin"), n = 3)); cat(max(values), "\\n", sep = "")',
    ),
    "Ruby": _runtime(
        "ruby:3.4.2-alpine3.21", "main.rb", "exec ruby /tmp/main.rb",
        'puts "Hello, World!"\nvalues = 3.times.map { Integer(gets) }\nputs values.max',
    ),
}

_ROUTES = APIRouter()
_container_slots = asyncio.Semaphore(MAX_ACTIVE_CONTAINERS)
_status_lock = asyncio.Lock()
_runtime_status = {language: {"available": False, "reason": "Runtime has not passed its container smoke test."} for language in DOCKER_LANGUAGES}
_runtime_image_ids = {}
_smoked_image_ids = {}
_status_task = None
_last_engine_check = 0.0
_engine_error = "Docker engine has not been checked."
_docker_version = None


def encode_source_frame(source):
    encoded = source.encode("utf-8")
    return f"{len(encoded):06d}\n".encode("ascii") + encoded


def build_container_arguments(language, cidfile, docker_binary="docker"):
    runtime = DOCKER_LANGUAGES[language]
    return [
        docker_binary, "run", "--rm", "--init", "--pull=never", "--cidfile", str(cidfile), "-i",
        "--network", "none", "--read-only", "--user", "65534:65534", "--cpus=1",
        f"--memory={CONTAINER_MEMORY}", f"--memory-swap={CONTAINER_MEMORY}", "--pids-limit=64",
        "--ulimit", "nofile=256:256", "--cap-drop=ALL", "--security-opt=no-new-privileges",
        "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777",
        "--tmpfs", "/tmp/run:rw,exec,nosuid,nodev,size=64m,mode=1777",
        "--env", "HOME=/tmp", "--workdir", "/tmp",
        "--entrypoint", "sh", runtime.image, "-c", runtime.launcher,
    ]


def is_loopback_browser_request(host, origin, client_host):
    try:
        parsed_origin = urlsplit(origin or "")
        parsed_host = urlsplit(f"//{host or ''}")
        client_hostname = (client_host or "").lower().rstrip(".")
        origin_hostname = (parsed_origin.hostname or "").lower().rstrip(".")
        client_is_loopback = client_hostname == "localhost" or ipaddress.ip_address(client_hostname).is_loopback
        origin_is_loopback = origin_hostname == "localhost" or ipaddress.ip_address(origin_hostname).is_loopback
    except ValueError:
        return False
    except (TypeError, AttributeError):
        return False
    return bool(
        parsed_origin.scheme in {"http", "https"}
        and parsed_origin.netloc
        and parsed_origin.netloc.lower() == (host or "").lower()
        and parsed_host.hostname
        and parsed_origin.hostname
        and client_is_loopback
        and origin_is_loopback
    )


def _run_docker_command(docker, arguments, timeout):
    try:
        process = subprocess.run(
            [docker, *arguments], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return None, f"Docker engine is unavailable: {type(error).__name__}."
    if process.returncode:
        detail = process.stderr.decode("utf-8", errors="replace").strip().splitlines()
        return None, (detail[-1][:300] if detail else "Docker command failed.")
    return process.stdout.decode("utf-8", errors="replace").strip(), None


async def _docker_command(*arguments, timeout=DOCKER_COMMAND_TIMEOUT):
    docker = shutil.which("docker")
    if not docker:
        return None, "Docker CLI is not installed or is not on PATH."
    return await asyncio.to_thread(_run_docker_command, docker, arguments, timeout)


async def _container_command(language, source, stdin_text="", websocket=None):
    if len(source.encode("utf-8")) > MAX_SOURCE_BYTES:
        return {"exit_code": 1, "stdout": "", "stderr": "Source exceeds the 100 KB limit.", "timed_out": False, "output_limited": False}
    if len(stdin_text.encode("utf-8")) > MAX_INPUT_BYTES:
        return {"exit_code": 1, "stdout": "", "stderr": "Input exceeds the 32 KB limit.", "timed_out": False, "output_limited": False}
    docker = shutil.which("docker")
    if not docker:
        return {"exit_code": 1, "stdout": "", "stderr": "Docker CLI is not installed.", "timed_out": False, "output_limited": False}

    async with _container_slots:
        with tempfile.TemporaryDirectory(prefix="itclub-code-lab-") as temporary_directory:
            cidfile = Path(temporary_directory) / "container-id"
            try:
                process = await asyncio.create_subprocess_exec(
                    *build_container_arguments(language, cidfile, docker),
                    stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                )
            except NotImplementedError:
                return {
                    "exit_code": 1,
                    "stdout": "",
                    "stderr": "The active asyncio event loop cannot launch Docker subprocesses. On Windows, start the API without Uvicorn --reload.",
                    "timed_out": False,
                    "output_limited": False,
                }
            except OSError as error:
                return {"exit_code": 1, "stdout": "", "stderr": f"Could not start Docker: {error}", "timed_out": False, "output_limited": False}

            output_queue = asyncio.Queue()
            output_bytes = 0
            captured = {"stdout": [], "stderr": []}
            input_bytes = 0
            input_over_limit = asyncio.Event()
            disconnected = asyncio.Event()

            async def read_stream(stream, name):
                nonlocal output_bytes
                while True:
                    chunk = await stream.read(4096)
                    if not chunk:
                        break
                    remaining = MAX_OUTPUT_BYTES - output_bytes
                    output_bytes += min(len(chunk), max(remaining, 0))
                    if remaining <= 0 or len(chunk) > remaining:
                        bounded = chunk[:max(remaining, 0)]
                        if bounded:
                            text = bounded.decode("utf-8", errors="replace")
                            captured[name].append(text)
                            await output_queue.put({"kind": "output", "stream": name, "text": text})
                        await output_queue.put({"kind": "output-limit"})
                        return
                    text = chunk.decode("utf-8", errors="replace")
                    captured[name].append(text)
                    await output_queue.put({"kind": "output", "stream": name, "text": text})

            async def forward_input():
                nonlocal input_bytes
                try:
                    while True:
                        message = await websocket.receive_json()
                        kind = message.get("kind") if isinstance(message, dict) else None
                        if kind == "cancel":
                            disconnected.set()
                            return
                        if kind == "eof":
                            if process.stdin and not process.stdin.is_closing():
                                process.stdin.close()
                            return
                        if kind != "stdin":
                            continue
                        line = message.get("text", "")
                        if not isinstance(line, str):
                            continue
                        encoded = (line + "\n").encode("utf-8")
                        input_bytes += len(encoded)
                        if len(encoded) > MAX_INPUT_BYTES or input_bytes > MAX_INPUT_BYTES:
                            input_over_limit.set()
                            return
                        if process.stdin and not process.stdin.is_closing():
                            process.stdin.write(encoded)
                            await process.stdin.drain()
                except (WebSocketDisconnect, OSError, RuntimeError):
                    disconnected.set()
                finally:
                    if process.stdin and not process.stdin.is_closing():
                        process.stdin.close()

            try:
                assert process.stdin is not None
                initial = encode_source_frame(source)
                if websocket is None:
                    initial += stdin_text.encode("utf-8")
                process.stdin.write(initial)
                await process.stdin.drain()
                if websocket is None:
                    process.stdin.close()

                readers = [
                    asyncio.create_task(read_stream(process.stdout, "stdout")),
                    asyncio.create_task(read_stream(process.stderr, "stderr")),
                ]
                input_task = asyncio.create_task(forward_input()) if websocket is not None else None
                wait_task = asyncio.create_task(process.wait())
                deadline = asyncio.get_running_loop().time() + MAX_EXECUTION_SECONDS
                timed_out = False
                output_limited = False

                while not wait_task.done() or not all(task.done() for task in readers):
                    if disconnected.is_set() or input_over_limit.is_set():
                        break
                    remaining_time = deadline - asyncio.get_running_loop().time()
                    if remaining_time <= 0:
                        timed_out = True
                        break
                    try:
                        event = await asyncio.wait_for(output_queue.get(), timeout=min(remaining_time, 0.1))
                    except asyncio.TimeoutError:
                        if output_queue.empty() and wait_task.done() and all(task.done() for task in readers):
                            break
                        continue
                    if websocket is not None:
                        try:
                            await websocket.send_json(event)
                        except (WebSocketDisconnect, OSError, RuntimeError):
                            disconnected.set()
                    if event.get("kind") == "output-limit":
                        output_limited = True
                        break

                if not wait_task.done():
                    process.kill()
                try:
                    exit_code = await asyncio.wait_for(wait_task, timeout=3)
                except asyncio.TimeoutError:
                    exit_code = -1
                if input_task is not None:
                    input_task.cancel()
                    await asyncio.gather(input_task, return_exceptions=True)
                await asyncio.gather(*readers, return_exceptions=True)

                if input_over_limit.is_set() and websocket is not None:
                    await websocket.send_json({"kind": "error", "text": "Input exceeded the 32 KB per-run limit."})
                if timed_out and websocket is not None:
                    await websocket.send_json({"kind": "error", "text": "Execution exceeded the 60 second time limit."})
                if output_limited and websocket is not None:
                    await websocket.send_json({"kind": "output-limit"})
                return {
                    "exit_code": exit_code,
                    "stdout": "".join(captured["stdout"]),
                    "stderr": "".join(captured["stderr"]),
                    "timed_out": timed_out,
                    "output_limited": output_limited,
                    "input_limited": input_over_limit.is_set(),
                    "cancelled": disconnected.is_set(),
                }
            finally:
                if process.returncode is None:
                    process.kill()
                    await asyncio.gather(process.wait(), return_exceptions=True)
                if cidfile.exists():
                    container_id = cidfile.read_text(encoding="ascii", errors="ignore").strip()
                    if container_id:
                        await _docker_command("rm", "--force", container_id, timeout=8)


def _expected_smoke_output(result):
    if result["exit_code"] != 0 or result["timed_out"] or result["output_limited"]:
        return False
    lines = result["stdout"].replace("\r\n", "\n").splitlines()
    return "Hello, World!" in lines and "9" in lines


async def _probe_runtime(language):
    runtime = DOCKER_LANGUAGES[language]
    try:
        result = await _container_command(language, runtime.smoke_code, runtime.smoke_input)
    except Exception as error:
        detail = str(error).strip().replace("\n", " ")[:400] or "No additional details."
        return {
            "available": False,
            "reason": f"Smoke test could not start ({type(error).__name__}): {detail}",
        }
    passed = _expected_smoke_output(result)
    if passed:
        return {"available": True, "reason": "Hello World and interactive-input smoke tests passed."}
    details = []
    if result.get("timed_out"):
        details.append(f"exceeded the {MAX_EXECUTION_SECONDS}-second time limit")
    if result.get("output_limited"):
        details.append("exceeded the output limit")
    if result.get("input_limited"):
        details.append("exceeded the input limit")
    if result.get("exit_code") != 0:
        details.append(f"exit code {result.get('exit_code')}")
    for stream in ("stderr", "stdout"):
        text = str(result.get(stream, "")).strip()
        if text:
            details.append(f"{stream}: {text[-400:]}")
    if not details:
        details.append("no diagnostic output")
    return {
        "available": False,
        "reason": f"Pinned image failed its Hello World/input smoke test ({'; '.join(details)}).",
    }


async def _check_installed_images():
    global _status_task, _last_engine_check, _engine_error, _docker_version
    now = asyncio.get_running_loop().time()
    if now - _last_engine_check < 3:
        return
    async with _status_lock:
        now = asyncio.get_running_loop().time()
        if now - _last_engine_check < 3:
            return
        _last_engine_check = now
        engine, error = await _docker_command("version", "--format", "{{.Server.Version}}")
        if error:
            _engine_error = error
            _docker_version = None
            _status_task = None
            return
        _engine_error = ""
        _docker_version = engine
        for language, runtime in DOCKER_LANGUAGES.items():
            image, image_error = await _docker_command("image", "inspect", "--format", "{{.Id}}", runtime.image)
            if image_error:
                _runtime_image_ids.pop(language, None)
                _smoked_image_ids.pop(language, None)
                _runtime_status[language] = {"available": False, "reason": f"Pinned image is not installed: {runtime.image}"}
            else:
                if image != _runtime_image_ids.get(language):
                    _runtime_image_ids[language] = image
                    _runtime_status[language] = {"available": False, "reason": "Running real Hello World and input smoke tests."}
                elif _smoked_image_ids.get(language) != image:
                    _runtime_status[language] = {"available": False, "reason": "Running real Hello World and input smoke tests."}
        if _status_task is None or _status_task.done():
            _status_task = asyncio.create_task(_smoke_check_installed_images())


async def _smoke_installed_image(language, image_id):
    try:
        result = await _probe_runtime(language)
    except Exception as error:
        detail = str(error).strip().replace("\n", " ")[:400] or "No additional details."
        result = {"available": False, "reason": f"Smoke test could not complete ({type(error).__name__}): {detail}"}
    _runtime_status[language] = result
    _smoked_image_ids[language] = image_id


async def _smoke_check_installed_images():
    checks = []
    for language, runtime in DOCKER_LANGUAGES.items():
        state = _runtime_status[language]
        image_id = _runtime_image_ids.get(language)
        if "not installed" in state["reason"] or not image_id or _smoked_image_ids.get(language) == image_id:
            continue
        checks.append(_smoke_installed_image(language, image_id))
    if checks:
        await asyncio.gather(*checks)


async def local_code_lab_status(request: Request):
    if not LOCAL_EXECUTION_ENABLED:
        return {"dockerAvailable": False, "message": "Local code execution is disabled in production.", "languages": {}}
    client_host = request.client.host if request.client else ""
    host = request.headers.get("host", "")
    origin = request.headers.get("origin") or f"{request.url.scheme}://{host}"
    if not is_loopback_browser_request(host, origin, client_host):
        return {"dockerAvailable": False, "message": "Code Lab execution is limited to this computer.", "languages": {}}
    await _check_installed_images()
    return {
        "dockerAvailable": not bool(_engine_error),
        "dockerVersion": _docker_version,
        "message": _engine_error or "Container runtimes are verified with real Hello World and stdin tests before enabling.",
        "languages": {language: dict(state) for language, state in _runtime_status.items()},
    }


@_ROUTES.get("/api/local/code-lab/status")
async def code_lab_status(request: Request):
    return await local_code_lab_status(request)


@_ROUTES.websocket("/api/local/code-lab/run")
async def code_lab_run(websocket: WebSocket):
    if not LOCAL_EXECUTION_ENABLED:
        await websocket.close(code=1008, reason="Local code execution is disabled in production.")
        return
    client_host = websocket.client.host if websocket.client else ""
    if not is_loopback_browser_request(websocket.headers.get("host"), websocket.headers.get("origin"), client_host):
        await websocket.close(code=1008, reason="Local same-origin access is required.")
        return
    docker = shutil.which("docker")
    if not docker:
        await websocket.close(code=1013, reason="Docker CLI is not installed.")
        return
    await websocket.accept()
    try:
        request = await websocket.receive_json()
    except (WebSocketDisconnect, ValueError):
        return
    language = request.get("language") if isinstance(request, dict) else None
    source = request.get("code") if isinstance(request, dict) else None
    if language not in DOCKER_LANGUAGES or not isinstance(source, str):
        await websocket.close(code=1008, reason="Unsupported language or invalid source.")
        return
    if len(source.encode("utf-8")) > MAX_SOURCE_BYTES:
        await websocket.close(code=1009, reason="Source exceeds the 100 KB limit.")
        return
    await _check_installed_images()
    if _engine_error or not _runtime_status[language]["available"]:
        await websocket.close(code=1013, reason=(_engine_error or _runtime_status[language]["reason"])[:120])
        return

    await websocket.send_json({"kind": "started"})
    result = await _container_command(language, source, websocket=websocket)
    if result.get("cancelled"):
        return
    if result.get("input_limited") or result.get("timed_out") or result.get("output_limited"):
        return
    await websocket.send_json({"kind": "complete", "exitCode": result["exit_code"]})
    await websocket.close(code=1000)


router = _ROUTES