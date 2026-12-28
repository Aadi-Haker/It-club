import hashlib
import sqlite3
from datetime import datetime
from pathlib import Path


project_root = Path(__file__).resolve().parent
source_path = project_root / "test_itclub.db"
backup_dir = Path(r"C:\Users\Win-User\Desktop\IT-club-phase1-security-20261227-161238999")
backup_dir.mkdir(parents=True, exist_ok=True)
backup_path = backup_dir / f"test_itclub-before-session-revocation-{datetime.now():%H%M%S%f}.db"

with sqlite3.connect(source_path, timeout=30) as source:
    source.execute("PRAGMA busy_timeout=30000")
    before = source.execute("SELECT COUNT(*) FROM admin_sessions WHERE revoked = 0").fetchone()[0]
    with sqlite3.connect(backup_path) as backup:
        source.backup(backup)
        backup.commit()
        integrity = backup.execute("PRAGMA integrity_check").fetchone()[0]
    if integrity != "ok":
        raise RuntimeError(f"External database backup failed integrity check: {integrity}")
    cursor = source.execute("UPDATE admin_sessions SET revoked = 1 WHERE revoked = 0")
    revoked = cursor.rowcount
    source.commit()
    after = source.execute("SELECT COUNT(*) FROM admin_sessions WHERE revoked = 0").fetchone()[0]

digest = hashlib.sha256(backup_path.read_bytes()).hexdigest()
print("Active database:", source_path)
print("External SQLite backup:", backup_path)
print("Backup integrity:", integrity)
print("Backup SHA-256:", digest)
print("Unrevoked sessions before:", before)
print("Sessions revoked:", revoked)
print("Unrevoked sessions after:", after)