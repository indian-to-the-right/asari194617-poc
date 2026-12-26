import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_ios_requirements_are_supported_without_disclosing_configuration() -> None:
    settings = Settings(
        _env_file=None,
        database_url="sqlite://",
        mail_transport="resend",
        resend_api_key="test-secret",
        email_link_base_url="https://example.test",
        passkey_rp_id="example.test",
        passkey_allowed_origins=["https://example.test"],
    )
    with TestClient(create_app(settings)) as client:
        response = client.get("/v1/capabilities")
    required = json.loads((Path(__file__).parents[2] / "mobile/api-requirements.json").read_text())
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    assert response.json() == {
        "capabilities": [
            "spots-v1",
            "posts-v1",
            "nearby-v1",
            "email-sign-in-v1",
            "open-registration-v1",
            "passkeys-v1",
        ]
    }
    assert required and set(required) <= set(response.json()["capabilities"])


def test_disabled_auth_features_are_not_advertised() -> None:
    settings = Settings(
        _env_file=None,
        database_url="sqlite://",
        mail_transport="resend",
        resend_api_key=None,
        passkey_allowed_origins=[],
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/v1/capabilities").json() == {
            "capabilities": ["spots-v1", "posts-v1", "nearby-v1"]
        }
