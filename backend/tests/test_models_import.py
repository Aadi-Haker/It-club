import os
import subprocess
import sys
from pathlib import Path


BACKEND_ROOT = Path(__file__).resolve().parents[1]


def test_alembic_upgrade_uses_models_without_admin_credentials(tmp_path):
    database_path = (tmp_path / 'alembic-smoke.db').as_posix()
    environment = os.environ.copy()
    environment.update({
        'APP_ENV': 'development',
        'APP_SECRET': '',
        'ADMIN_USERNAME': '',
        'ADMIN_PASSWORD': '',
        'DATABASE_URL': f'sqlite:///{database_path}',
        'PYTHON_DOTENV_DISABLED': '1',
    })

    result = subprocess.run(
        [sys.executable, '-m', 'alembic', 'upgrade', 'head'],
        cwd=BACKEND_ROOT,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert (tmp_path / 'alembic-smoke.db').is_file()