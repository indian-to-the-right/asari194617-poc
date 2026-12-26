from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_liveness_and_readiness() -> None:
    with TestClient(create_app(Settings(database_url="sqlite://"))) as client:
        assert client.get("/livez").json() == {"status": "ok"}
        assert client.get("/healthz").json() == {"status": "ok"}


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
            "/v1/auth/login", headers={**request, "origin": "https://example.test"}
        )
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "https://example.test"
        response = client.options(
            "/v1/auth/login", headers={**request, "origin": "https://other.test"}
        )
        assert "access-control-allow-origin" not in response.headers


def test_validation_error_does_not_echo_request_values() -> None:
    password = "secret!"
    with TestClient(create_app(Settings(database_url="sqlite://"))) as client:
        response = client.post(
            "/v1/auth/register",
            json={"username": "rider42", "display_name": "Rider", "password": password},
        )

    assert response.status_code == 422
    assert password not in response.text
    assert response.json()["detail"][0]["loc"] == ["body", "password"]


def test_versioned_responses_are_not_cached(client: TestClient, auth_header: dict) -> None:
    for path in ("/v1/me", "/v1/spots?saved=true", "/v1/posts"):
        response = client.get(path, headers=auth_header)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "private, no-store"

    response = client.post(
        "/v1/auth/login",
        json={"username": "test_rider", "password": "test-rider-strong-password"},
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
