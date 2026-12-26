from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app
from app.models import Base


def test_readiness_accepts_empty_compatible_schema(client: TestClient) -> None:
    assert client.get("/livez").json() == {"status": "ok"}
    assert client.get("/healthz").status_code == 200
    with client.app.state.engine.begin() as connection:
        connection.exec_driver_sql("ALTER TABLE spots ADD COLUMN future_field INTEGER")
    assert client.get("/healthz").json() == {"status": "ok"}


@pytest.mark.parametrize(
    "schema_change",
    [None, "DROP TABLE posts", "ALTER TABLE spots DROP COLUMN google_place_id"],
)
def test_incomplete_schema_is_live_but_not_ready(schema_change: str | None) -> None:
    application = create_app(Settings(database_url="sqlite://"))
    with TestClient(application) as client:
        if schema_change is not None:
            with application.state.engine.begin() as connection:
                Base.metadata.create_all(connection)
                connection.exec_driver_sql(schema_change)
        response = client.get("/healthz")
        assert response.status_code == 503
        assert response.json() == {"detail": "database unavailable"}
        assert client.get("/livez").status_code == 200


def test_liveness_persists_when_database_is_unavailable(tmp_path: Path) -> None:
    database = tmp_path / "missing-parent" / "db.sqlite3"
    with TestClient(create_app(Settings(database_url=f"sqlite:///{database}"))) as client:
        response = client.get("/healthz")
        assert response.status_code == 503
        assert response.json() == {"detail": "database unavailable"}
        assert client.get("/livez").status_code == 200


def test_cors_allows_configured_origins_only(monkeypatch) -> None:
    monkeypatch.setenv("CORS_ORIGINS", " http://localhost:8081, ,https://example.test ")
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
    settings = Settings(database_url="sqlite://")
    assert settings.google_maps_api_key is None
    assert settings.cors_origins == ["http://localhost:8081", "https://example.test"]

    with TestClient(create_app(settings)) as client:
        request = {"access-control-request-method": "POST"}
        response = client.options(
            "/v1/auth/email/request", headers={**request, "origin": "https://example.test"}
        )
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "https://example.test"
        response = client.options(
            "/v1/auth/email/request", headers={**request, "origin": "https://other.test"}
        )
        assert "access-control-allow-origin" not in response.headers


def test_validation_error_does_not_echo_request_values() -> None:
    ticket = "secret-registration-ticket-" * 20
    with TestClient(create_app(Settings(database_url="sqlite://"))) as client:
        response = client.post(
            "/v1/auth/register",
            json={
                "username": "rider42",
                "display_name": "Rider",
                "registration_ticket": ticket,
            },
        )

    assert response.status_code == 422
    assert ticket not in response.text
    assert response.json()["detail"][0]["loc"] == ["body", "registration_ticket"]


def test_versioned_responses_are_not_cached(
    client: TestClient, auth_header: dict[str, str]
) -> None:
    for path in ("/v1/me", "/v1/spots?saved=true", "/v1/posts"):
        response = client.get(path, headers=auth_header)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"

    response = client.post("/v1/auth/logout", headers=auth_header)
    assert response.status_code == 204
    assert response.headers["cache-control"] == "private, no-store"


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("", None),
        ("https://app.example.com/", "https://app.example.com"),
        ("http://localhost:8081", "http://localhost:8081"),
        ("http://127.0.0.1:8081/", "http://127.0.0.1:8081"),
        ("http://[::1]:8081/", "http://[::1]:8081"),
    ],
)
def test_web_sign_in_origin_normalizes_safe_origins(url: str, expected: str | None) -> None:
    assert Settings(email_web_app_origin=url).email_web_app_origin == expected


@pytest.mark.parametrize(
    "url",
    [
        "https://",
        "https://app.example.com//",
        "https://app.example.com/?",
        "https://app.example.com/#",
        "https://app.example.com:",
        "https://app.example.com:0",
        "https://app.example.com:65536",
        " https://app.example.com",
        "https://app.example.com\n",
    ],
)
def test_web_sign_in_origin_rejects_ambiguous_or_insecure_urls(url: str) -> None:
    with pytest.raises(ValidationError):
        Settings(email_web_app_origin=url)
