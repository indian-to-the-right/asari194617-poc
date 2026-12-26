import sqlite3
from contextlib import closing
from pathlib import Path

import pytest


def test_client_rejects_persistent_sqlite_before_writing(tmp_path: Path, monkeypatch, request):
    database = tmp_path / "development.db"
    with closing(sqlite3.connect(database)) as db:
        db.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT)")
        db.execute("INSERT INTO users VALUES (1, 'keep_me')")
        db.commit()
    original = database.read_bytes()
    monkeypatch.setenv("TEST_DATABASE_URL", f"sqlite:///{database}")

    with pytest.raises(pytest.fail.Exception, match="in-memory SQLite"):
        request.getfixturevalue("client")

    assert database.read_bytes() == original
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("SELECT * FROM users").fetchall() == [(1, "keep_me")]
