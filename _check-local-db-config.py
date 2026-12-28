from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy.engine import make_url


project_root = Path(__file__).resolve().parent
backend_root = project_root / "backend"
values = dotenv_values(backend_root / ".env")
raw_url = values.get("DATABASE_URL")
url = make_url(raw_url or "sqlite:///./itclub.db")
database = Path(url.database) if url.database else None
if url.get_backend_name() == "sqlite" and database and database != Path(":memory:"):
    resolved = database if database.is_absolute() else (backend_root / database).resolve()
    print("backend/.env DATABASE_URL:", "configured" if raw_url else "not set; application default")
    print("database backend: sqlite")
    print("SQLite database path:", resolved)
else:
    print("backend/.env DATABASE_URL:", "configured" if raw_url else "not set; application default")
    print("database backend:", url.get_backend_name())
    print("database name:", url.database or "not set")