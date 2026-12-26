import os
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.main import create_app
from app.models import Base


@pytest.fixture
def client() -> Iterator[TestClient]:
    settings = Settings(
        _env_file=None,
        database_url=os.environ.get("TEST_DATABASE_URL", "sqlite://"),
        registration_code=None,
        google_maps_api_key=None,
        google_maps_url_signing_secret=None,
        cors_origins=[],
    )
    application = create_app(settings)
    engine = application.state.engine
    if engine.url.get_backend_name() != "sqlite" and engine.url.database != "yorimichi_test":
        engine.dispose()
        pytest.fail("MariaDB integration tests require a dedicated yorimichi_test database.")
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
def auth_header(client: TestClient) -> dict[str, str]:
    result = client.post(
        "/v1/auth/register",
        json={
            "username": "test_rider",
            "display_name": "テストライダー",
            "password": "test-rider-strong-password",
        },
    )
    assert result.status_code == 201, result.text
    return {"Authorization": f"Bearer {result.json()['token']}"}
