import os
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.auth import issue_session
from app.config import Settings
from app.main import create_app
from app.models import Base, User


@pytest.fixture
def client() -> Iterator[TestClient]:
    database_url = os.environ.get("TEST_DATABASE_URL", "sqlite://")
    url = make_url(database_url)
    # Teardown drops the entire schema. Only test-owned fixtures may open SQLite files.
    if url.get_backend_name() == "sqlite":
        if url.database not in (None, "", ":memory:"):
            pytest.fail("TEST_DATABASE_URL must use in-memory SQLite or a dedicated MariaDB.")
    elif url.database != "yorimichi_test":
        pytest.fail("MariaDB integration tests require a dedicated yorimichi_test database.")

    settings = Settings(
        _env_file=None,
        database_url=database_url,
        registration_code=None,
        google_maps_api_key=None,
        google_maps_url_signing_secret=None,
        google_places_api_key=None,
        cors_origins=[],
    )
    application = create_app(settings)
    engine = application.state.engine
    Base.metadata.create_all(engine)
    with TestClient(application) as test_client:
        try:
            yield test_client
        finally:
            Base.metadata.drop_all(engine)


@pytest.fixture
def session_factory(client: TestClient) -> sessionmaker[Session]:
    return client.app.state.session_factory


@pytest.fixture
def create_test_user(session_factory: sessionmaker[Session]) -> Callable[..., dict[str, str]]:
    def create(
        username: str = "test_rider",
        display_name: str = "テストライダー",
        email: str | None = None,
    ) -> dict[str, str]:
        with session_factory.begin() as db:
            user = User(
                username=username,
                display_name=display_name,
                email=email or f"{username}@example.com",
            )
            db.add(user)
            db.flush()
            token = issue_session(db, user.id, 336)
        return {"Authorization": f"Bearer {token}"}

    return create


@pytest.fixture
def auth_header(create_test_user: Callable[..., dict[str, str]]) -> dict[str, str]:
    return create_test_user()


@pytest.fixture
def concurrent_client(client: TestClient, tmp_path: Path) -> Iterator[TestClient]:
    """Use the configured database, giving in-memory SQLite a file for separate connections."""
    if client.app.state.engine.dialect.name != "sqlite":
        yield client
        return

    settings = client.app.state.settings.model_copy(
        update={"database_url": f"sqlite:///{tmp_path / 'concurrent.db'}"}
    )
    application = create_app(settings)
    Base.metadata.create_all(application.state.engine)
    with TestClient(application) as threaded_client:
        yield threaded_client
