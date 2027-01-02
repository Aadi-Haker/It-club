"""Pinned language images and fixed launch commands; user source is never shell-interpolated."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Runtime:
    image: str
    filename: str
    command: str
    compile_command: str | None = None
    project_file: str | None = None


RUNTIMES = {
    "python": Runtime("python:3.12.8-alpine", "main.py", "python -I /workspace/main.py < /workspace/stdin.txt", "python -I -c 'import ast; ast.parse(open(\"/workspace/main.py\", encoding=\"utf-8\").read())'"),
    "java": Runtime("eclipse-temurin:21.0.6_7-jdk-alpine", "Main.java", "java -cp /tmp/classes Main < /workspace/stdin.txt", "mkdir -p /tmp/classes && javac -proc:none -d /tmp/classes /workspace/Main.java"),
    "c": Runtime("gcc:14.3.0-trixie", "main.c", "/tmp/program < /workspace/stdin.txt", "gcc -O0 -std=c17 /workspace/main.c -o /tmp/program"),
    "cpp": Runtime("gcc:14.3.0-trixie", "main.cpp", "/tmp/program < /workspace/stdin.txt", "g++ -O0 -std=c++20 /workspace/main.cpp -o /tmp/program"),
    "csharp": Runtime("mcr.microsoft.com/dotnet/sdk:9.0.200-alpine3.21", "Program.cs", "dotnet /tmp/out/App.dll < /workspace/stdin.txt", "mkdir -p /tmp/empty && dotnet restore /workspace/App.csproj --source /tmp/empty -p:BaseIntermediateOutputPath=/tmp/obj/ --ignore-failed-sources && dotnet build /workspace/App.csproj --no-restore -o /tmp/out -p:BaseIntermediateOutputPath=/tmp/obj/", "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable></PropertyGroup></Project>"),
    "php": Runtime("php:8.4.4-cli-alpine3.21", "main.php", "php /workspace/main.php < /workspace/stdin.txt", "php -l /workspace/main.php"),
    "go": Runtime("golang:1.24.0-alpine3.21", "main.go", "/tmp/program < /workspace/stdin.txt", "GOCACHE=/tmp/gocache GOPROXY=off go build -o /tmp/program /workspace/main.go"),
    "rust": Runtime("rust:1.85.0-alpine3.21", "main.rs", "/tmp/program < /workspace/stdin.txt", "rustc /workspace/main.rs -o /tmp/program"),
    "ruby": Runtime("ruby:3.4.2-alpine3.21", "main.rb", "ruby /workspace/main.rb < /workspace/stdin.txt", "ruby -c /workspace/main.rb"),
    "r": Runtime("r-base:4.4.3", "main.R", "Rscript /workspace/main.R < /workspace/stdin.txt", "Rscript -e 'parse(file=\"/workspace/main.R\")'"),
    "kotlin": Runtime("gmazzo/kotlin:2.0.20-eclipse-temurin-21", "Main.kt", "java -Duser.home=/tmp -jar /tmp/main.jar < /workspace/stdin.txt", "kotlinc /workspace/Main.kt -include-runtime -d /tmp/main.jar"),
    "scala": Runtime("sbtscala/scala-sbt:eclipse-temurin-21.0.8_9_1.11.7_3.7.4", "Main.scala", "scala -classpath /tmp/classes Main < /workspace/stdin.txt", "mkdir -p /tmp/classes && scalac -d /tmp/classes /workspace/Main.scala"),
    "dart": Runtime("dart:3.7.0-sdk", "main.dart", "dart /tmp/program.dill < /workspace/stdin.txt", "dart compile kernel /workspace/main.dart -o /tmp/program.dill"),
    "swift": Runtime("swift:6.0.3", "main.swift", "/tmp/program < /workspace/stdin.txt", "swiftc /workspace/main.swift -o /tmp/program"),
}


def make_runner_script(runtime: Runtime) -> str:
    run_command = f"timeout -k 2 60 sh -lc {_shell_quote(runtime.command)}"
    if runtime.compile_command:
        return (
            "set +e; "
            f"timeout -k 2 120 sh -lc {_shell_quote(runtime.compile_command)} 1>/tmp/compile.stdout 2>/tmp/compile.stderr; rc=$?; "
            "if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then echo __EXECUTION_COMPILE_TIMEOUT__ >&2; exit 124; fi; "
            "if [ $rc -ne 0 ]; then cat /tmp/compile.stdout; cat /tmp/compile.stderr >&2; "
            "echo __EXECUTION_COMPILE_ERROR__ >&2; exit $rc; fi; "
            f"{run_command}; rc=$?; "
            "if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then echo __EXECUTION_RUNTIME_TIMEOUT__ >&2; exit 124; fi; "
            "exit $rc"
        )
    return (
        f"set +e; {run_command}; rc=$?; "
        "if [ $rc -eq 124 ] || [ $rc -eq 137 ]; then echo __EXECUTION_RUNTIME_TIMEOUT__ >&2; exit 124; fi; "
        "exit $rc"
    )


def _shell_quote(value: str) -> str:
    """Quote fixed runner configuration for the inner shell (never source text)."""
    return "'" + value.replace("'", "'\"'\"'") + "'"
