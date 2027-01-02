# Local Docker Code Lab

Python, JavaScript, SQL, Java, C, TypeScript, PHP, R, and Ruby run locally in browser workers; HTML uses a sandboxed preview. C++, C#, Swift, Kotlin, Go, Rust, Scala, and Dart use the local API in disposable Docker containers; code is sent over a same-origin WebSocket and is never executed directly by Python or a host shell. Containers have no network, run as UID/GID `65534:65534`, have a read-only root filesystem, a 128 MB `/tmp` tmpfs mounted `noexec`, and a separate 64 MB executable `/tmp/run` tmpfs for compiled outputs. CPU, memory, process, time, stdin, and output limits remain in force, and containers are forcibly removed after each run.

C uses the self-hosted YoWASP Clang/LLVM WASM toolchain by default, so the browser compiler does not require Docker or a remote compiler. Use **Add .c / .h files** to load multiple flat-named local files; the editor compiles every `.c` file and resolves quoted headers in the local virtual filesystem. `gcc:14.3.0-trixie` is retained as an optional single-file fallback only when the local API verifies the pinned image with its actual input smoke tests. Install the Clang dependency with `npm --prefix frontend ci`; it is about 100 MB unpacked and its runtime assets are served from this site.

The service does not pull images. It reports each language as unavailable until its exact version-tagged image is present and a real Hello World plus typed largest-of-three smoke test passes. Docker's version-specific tags are used instead of `latest`.

## Docker Desktop on Windows

1. If Docker CLI is missing, install Docker Desktop from [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) and enable the WSL 2 backend during setup.
2. Launch Docker Desktop from the Windows Start menu and wait until it reports **Engine running**. Use Linux containers.
3. Open PowerShell in the project directory and run `docker info`. It must show Server information, not a daemon connection error.
4. Before downloading, leave at least 20 GB free in Docker storage for pinned images, expanded layers, and temporary container files. Image transfer is several gigabytes; exact download and stored sizes vary by platform and Docker layer cache. Check `docker system df` first, and do not prune shared Docker data to make room.

5. Download the pinned language images:

```powershell
docker pull gcc:14.3.0-trixie
docker pull mcr.microsoft.com/dotnet/sdk:9.0.200-alpine3.21
docker pull swift:6.0.3
docker pull gmazzo/kotlin:2.0.20-eclipse-temurin-21
docker pull golang:1.24.0-alpine3.21
docker pull rust:1.85.0-alpine3.21
docker pull sbtscala/scala-sbt:eclipse-temurin-21.0.8_9_1.11.7_3.7.4
docker pull dart:3.7.0-sdk
```

`gcc:14.3.0-trixie` supplies C and C++; for Code Lab it is only required by the optional C fallback and the C++ compiler. Each Docker run is still offline (`--network none`); pulling is a one-time host setup action. The service never pulls images itself. Java uses the self-hosted browser WebAssembly compiler/runtime and requires no Docker image. TypeScript, PHP, R, and Ruby continue to use their pinned browser runtimes.

## Start and verify

Run `npm --prefix frontend ci` once, start the site, then open `http://127.0.0.1:18001/programs.html?lang=c`. C should show **Browser Local · Ready** and run without Docker. To test the optional fallback, start Docker Desktop and install the pinned `gcc:14.3.0-trixie` image; the local status endpoint only reports it ready after its real Hello World and stdin smoke tests pass. Other Docker languages still require their pinned images.

HTML is a preview rather than a compiler: its form computes the largest value in a sandboxed iframe. SQL uses local SQLite's `input()` function for terminal input.