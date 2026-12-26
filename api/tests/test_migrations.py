import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import build_engine
from app.main import create_app
from app.models import Favorite, Post, SessionToken, Spot, User


def test_upgrade_keeps_accounts_sessions_and_content(tmp_path: Path, monkeypatch) -> None:
    database_url = os.environ.get("TEST_MIGRATION_DATABASE_URL", f"sqlite:///{tmp_path / 'old.db'}")
    url = make_url(database_url)
    assert url.get_backend_name() == "sqlite" or url.database == "yorimichi_migration"
    monkeypatch.setenv("DATABASE_URL", database_url)
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    engine = build_engine(database_url)
    try:
        assert not inspect(engine).get_table_names()
        command.upgrade(config, "0001")
        with TestClient(create_app()) as client:
            assert client.get("/healthz").status_code == 503
            assert client.get("/livez").status_code == 200
        with engine.begin() as connection:
            connection.execute(text("INSERT INTO seed_runs VALUES ('niigata-beta-v1')"))
            connection.execute(
                text("""
                    INSERT INTO users (id, username, display_name, password_hash, created_at)
                    VALUES (:id, :username, :name, 'legacy-hash', '2026-12-01 00:00:00')
                """),
                [
                    {"id": 10, "username": "rider", "name": "ナオ（サンプル）"},
                    {"id": 20, "username": "sample_nao", "name": "ナオ（サンプル）"},
                    {"id": 30, "username": "sample_miki", "name": "変更済み"},
                ],
            )
            connection.execute(
                text("""
                    INSERT INTO spots
                        (id, name, category, region, description, latitude, longitude, created_at)
                    VALUES
                        (40, '角田浜', 'viewpoint', '新潟市', '海岸', 37.8, 138.8, '2026-12-01 00:00:00')
                """)
            )
            connection.execute(
                text("""
                    INSERT INTO posts (id, body, user_id, spot_id, request_key, created_at)
                    VALUES (50, '海沿いを走りました。', 10, 40, 'old-key', '2026-12-01 00:00:00')
                """)
            )
            connection.execute(text("INSERT INTO favorites (user_id, spot_id) VALUES (10, 40)"))
            connection.execute(
                text("""
                    INSERT INTO session_tokens (token_hash, user_id, expires_at)
                    VALUES ('test-session', 10, '2026-12-30 00:00:00')
                """)
            )

        command.upgrade(config, "head")
        command.check(config)
        indexes = {
            index["name"]: index["column_names"] for index in inspect(engine).get_indexes("spots")
        }
        assert indexes["ix_spots_created_at_id"] == ["created_at", "id"]
        assert indexes["ix_spots_latitude_longitude"] == ["latitude", "longitude"]
        with TestClient(create_app()) as client:
            assert client.get("/healthz").status_code == 200

        with Session(engine) as session:
            rider = session.get(User, 10)
            sample = session.get(User, 20)
            edited = session.get(User, 30)
            assert rider is not None and rider.display_name == "ナオ（サンプル）"
            assert rider.email is None and rider.passkey_user_handle is None
            assert rider.password_hash == "legacy-hash"
            assert sample is not None and sample.display_name == "ナオ"
            assert sample.password_hash is None
            assert edited is not None and edited.display_name == "変更済み"
            assert edited.password_hash == "legacy-hash"
            post = session.get(Post, 50)
            assert post is not None and post.request_key == "old-key"
            assert post.user.id == 10 and post.spot.id == 40
            assert session.get(Favorite, (10, 40)) is not None
            assert session.get(Spot, 40).google_place_id is None
            assert session.scalar(select(SessionToken.user_id)) == 10

            session.add(
                User(username="new_rider", display_name="新しい利用者", email="rider@example.com")
            )
            session.commit()
            user = session.scalar(select(User).where(User.username == "new_rider"))
            assert user is not None and user.password_hash is None
    finally:
        engine.dispose()
