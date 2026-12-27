import subprocess
import sys
from pathlib import Path


def main():
    project_root = Path(__file__).resolve().parents[2]
    launcher = project_root / "backend" / "scripts" / "start-local.ps1"
    command = [
        "powershell.exe",
        "-NoLogo",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        str(launcher),
        "-Port",
        "18001",
    ]
    try:
        return subprocess.call(command, cwd=project_root)
    except OSError as error:
        print(f"Could not start the IT Club PowerShell launcher: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())