import sys
from pathlib import Path

from dotenv import dotenv_values


def main():
    env_path = Path(__file__).resolve().parents[1] / '.env'
    settings = dotenv_values(env_path)
    username = settings.get('ADMIN_USERNAME')
    password = settings.get('ADMIN_PASSWORD')
    missing = []

    if not isinstance(username, str) or not username.strip() or username.strip().startswith('REPLACE_'):
        missing.append('ADMIN_USERNAME')
    if not isinstance(password, str) or len(password) < 14 or password.startswith('REPLACE_'):
        missing.append('ADMIN_PASSWORD (at least 14 characters)')

    if missing:
        print('Set ' + ' and '.join(missing) + ' in backend/.env; values are not displayed.')
        return 1

    print('Local Super Admin settings are present; values are not displayed.')
    return 0


if __name__ == '__main__':
    sys.exit(main())