from dotenv import dotenv_values

from scripts.ensure_local_env import ensure_frontend_api_env, ensure_local_env
from app.settings import BACKEND_ROOT, resolve_database_url


def test_local_env_persists_secret_once_and_adds_port_origins(tmp_path):
    env_path = tmp_path / '.env'
    env_path.write_text(
        'APP_ENV=development\n'
        'APP_SECRET=REPLACE_WITH_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS\n'
        'ADMIN_USERNAME=001\n'
        'ADMIN_PASSWORD=fixture-password-at-least-14\n'
        'DATABASE_URL=sqlite:///../test_itclub.db\n'
        'COOKIE_SECURE=false\n'
        'CORS_ORIGINS=http://localhost:8080,http://127.0.0.1:8080\n',
        encoding='utf-8',
    )

    assert ensure_local_env(env_path, 18002) is True
    first_values = dotenv_values(env_path)
    generated_secret = first_values['APP_SECRET']
    assert len(generated_secret) == 64
    assert first_values['ADMIN_USERNAME'] == '001'
    assert first_values['DATABASE_URL'] == 'sqlite:///../test_itclub.db'
    assert first_values['COOKIE_SECURE'] == 'false'
    assert 'http://127.0.0.1:18002' in first_values['CORS_ORIGINS']
    assert 'http://localhost:18002' in first_values['CORS_ORIGINS']

    assert ensure_local_env(env_path, 18002) is False
    assert dotenv_values(env_path)['APP_SECRET'] == generated_secret


def test_local_env_preserves_existing_secret_and_adds_default_port(tmp_path):
    env_path = tmp_path / '.env'
    env_path.write_text(
        'APP_SECRET=' + 'a' * 64 + '\n'
        'CORS_ORIGINS=http://localhost:8080\n',
        encoding='utf-8',
    )

    assert ensure_local_env(env_path, 18001) is False
    values = dotenv_values(env_path)
    assert values['APP_SECRET'] == 'a' * 64
    assert 'http://127.0.0.1:18001' in values['CORS_ORIGINS']
    assert 'http://localhost:18001' in values['CORS_ORIGINS']


def test_frontend_local_api_urls_follow_selected_port_and_preserve_site_url(tmp_path):
    frontend_root = tmp_path / 'frontend'
    frontend_root.mkdir()
    (frontend_root / '.env.example').write_text(
        'NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000\n'
        'NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:18001\n'
        'NEXT_PUBLIC_LEGACY_SITE_URL=http://127.0.0.1:18001\n',
        encoding='utf-8',
    )

    ensure_frontend_api_env(frontend_root, 18003)

    values = dotenv_values(frontend_root / '.env.local')
    assert values['NEXT_PUBLIC_SITE_URL'] == 'http://127.0.0.1:3000'
    assert values['NEXT_PUBLIC_API_BASE_URL'] == 'http://127.0.0.1:18003'
    assert values['NEXT_PUBLIC_LEGACY_SITE_URL'] == 'http://127.0.0.1:18003'


def test_relative_sqlite_url_is_anchored_to_backend_not_current_directory(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)

    resolved = resolve_database_url('sqlite:///../test_itclub.db', BACKEND_ROOT)

    assert resolved.endswith('/test_itclub.db') or resolved.endswith('\\test_itclub.db')
    assert str(BACKEND_ROOT.parent / 'test_itclub.db').replace('\\', '/') in resolved.replace('\\', '/')