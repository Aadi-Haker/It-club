import argparse
import re
import secrets
from pathlib import Path

from dotenv import dotenv_values


def _set_value(contents, name, value):
    assignment = re.compile(rf'(?m)^([ \t]*{re.escape(name)}[ \t]*=)[^\r\n]*')
    if assignment.search(contents):
        return assignment.sub(lambda match: f'{match.group(1)}{value}', contents, count=1)
    if contents and not contents.endswith(('\n', '\r')):
        contents += '\n'
    return f'{contents}{name}={value}\n'


def ensure_local_env(env_path, port):
    contents = env_path.read_text(encoding='utf-8') if env_path.exists() else ''
    values = dotenv_values(env_path) if env_path.exists() else {}
    secret = values.get('APP_SECRET')
    generated_secret = not isinstance(secret, str) or len(secret) < 32 or secret.strip().upper().startswith(('REPLACE_', 'CHANGE_ME', 'YOUR_'))
    if generated_secret:
        contents = _set_value(contents, 'APP_SECRET', secrets.token_hex(32))

    raw_origins = values.get('CORS_ORIGINS')
    origins = [origin.strip().rstrip('/') for origin in raw_origins.split(',') if origin.strip()] if isinstance(raw_origins, str) else []
    for host in ('127.0.0.1', 'localhost'):
        origin = f'http://{host}:{port}'
        if origin not in origins:
            origins.append(origin)
    contents = _set_value(contents, 'CORS_ORIGINS', ','.join(origins))

    if not env_path.exists() or contents != env_path.read_text(encoding='utf-8'):
        env_path.write_text(contents, encoding='utf-8')
    return generated_secret


def ensure_frontend_api_env(frontend_root, port):
    frontend_root = Path(frontend_root)
    env_path = frontend_root / '.env.local'
    example_path = frontend_root / '.env.example'
    contents = env_path.read_text(encoding='utf-8') if env_path.exists() else (
        example_path.read_text(encoding='utf-8') if example_path.exists() else ''
    )
    api_url = f'http://127.0.0.1:{port}'
    contents = _set_value(contents, 'NEXT_PUBLIC_API_BASE_URL', api_url)
    contents = _set_value(contents, 'NEXT_PUBLIC_LEGACY_SITE_URL', api_url)
    if not env_path.exists() or contents != env_path.read_text(encoding='utf-8'):
        env_path.write_text(contents, encoding='utf-8')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, required=True)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('port must be between 1 and 65535')

    env_path = Path(__file__).resolve().parents[1] / '.env'
    if not env_path.is_file():
        raise SystemExit('backend/.env is missing; start-local.ps1 creates it from the example.')
    generated = ensure_local_env(env_path, args.port)
    ensure_frontend_api_env(Path(__file__).resolve().parents[2] / 'frontend', args.port)
    if generated:
        print('Created a persistent local APP_SECRET in backend/.env; its value is not displayed.')


if __name__ == '__main__':
    main()