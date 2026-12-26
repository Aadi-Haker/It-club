import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy.engine import make_url


BACKEND_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_ROOT / '.env')


def resolve_database_url(database_url, backend_root=BACKEND_ROOT):
    if database_url.startswith('postgres://'):
        database_url = database_url.replace('postgres://', 'postgresql+psycopg://', 1)
    if database_url.startswith('postgresql://'):
        database_url = database_url.replace('postgresql://', 'postgresql+psycopg://', 1)

    url = make_url(database_url)
    if url.get_backend_name() == 'sqlite' and url.database and url.database != ':memory:':
        database_path = Path(url.database)
        if not database_path.is_absolute():
            url = url.set(database=str((backend_root / database_path).resolve()))
    return url.render_as_string(hide_password=False)


def database_url_from_env(default_url='sqlite:///./itclub.db'):
    return resolve_database_url(os.getenv('DATABASE_URL') or default_url)