from base64 import b64encode
from hashlib import sha256
from re import search

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app

ASSOCIATION_PATHS = ("/.well-known/apple-app-site-association", "/apple-app-site-association")


@pytest.mark.parametrize("path", ASSOCIATION_PATHS)
def test_aasa_has_associated_services_without_redirect(path: str) -> None:
    settings = Settings(_env_file=None, database_url="sqlite://", apple_team_id="ABCD123456")
    with TestClient(create_app(settings)) as client:
        response = client.get(path, follow_redirects=False)

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert "location" not in response.headers
    assert response.json() == {
        "applinks": {
            "details": [
                {
                    "appIDs": ["ABCD123456.com.asari194617.geekpoc"],
                    "components": [{"/": "/auth/verify"}],
                }
            ]
        },
        "webcredentials": {"apps": ["ABCD123456.com.asari194617.geekpoc"]},
    }


@pytest.mark.parametrize("path", ASSOCIATION_PATHS)
def test_aasa_is_disabled_without_team_id(path: str) -> None:
    settings = Settings(_env_file=None, database_url="sqlite://", apple_team_id=None)
    with TestClient(create_app(settings)) as client:
        response = client.get(path, follow_redirects=False)

    assert response.status_code == 404
    assert response.headers["content-type"] == "application/json"


def test_migration_guide_is_public_and_does_not_collect_credentials() -> None:
    settings = Settings(_env_file=None, database_url="sqlite://", magic_link_ttl_minutes=7)
    with TestClient(create_app(settings)) as client:
        response = client.get("/auth/migration?token=untrusted_marker", follow_redirects=False)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert response.headers["referrer-policy"] == "no-referrer"
    assert "form-action 'none'" in response.headers["content-security-policy"]
    assert "untrusted_marker" not in response.text
    assert "招待コード" not in response.text
    assert "<form" not in response.text
    assert "<script" not in response.text
    for instruction in (
        "TestFlight",
        "最新版に更新",
        "有効期限が切れる前に",
        "メールアドレスを登録する",
        "7分以内",
        "フィードバック",
        "本人確認",
    ):
        assert instruction in response.text


def test_email_landing_is_static_and_limits_script_and_styles_to_embedded_content() -> None:
    settings = Settings(
        _env_file=None, database_url="sqlite://", apple_team_id=None, email_web_app_origin=None
    )
    with TestClient(create_app(settings)) as client:
        response = client.get("/auth/verify?token=untrusted_token_marker", follow_redirects=False)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "untrusted_token_marker" not in response.text
    assert 'id="open-app" rel="noreferrer" hidden' in response.text
    assert 'id="open-web"' not in response.text
    assert 'lang="ja"' in response.text
    assert "yorimichi-ride://auth/verify?token=" in response.text

    csp = response.headers["content-security-policy"]
    assert "default-src 'none'" in csp
    assert "frame-ancestors 'none'" in csp
    assert "form-action 'none'" in csp
    assert "unsafe-inline" not in csp
    for tag in ("script", "style"):
        inline = search(rf"<{tag}>([\s\S]+)</{tag}>", response.text)
        assert inline is not None
        digest = b64encode(sha256(inline[1].encode()).digest()).decode("ascii")
        assert f"{tag}-src 'sha256-{digest}'" in csp


@pytest.mark.parametrize("origin", ["http://localhost:8081", "https://ride.example"])
def test_email_landing_links_to_configured_browser_origin(origin: str) -> None:
    settings = Settings(_env_file=None, database_url="sqlite://", email_web_app_origin=origin)
    with TestClient(create_app(settings)) as client:
        response = client.get(
            "/auth/verify",
            params={"origin": "https://untrusted.example", "token": "attacker_input"},
        )

    assert response.status_code == 200
    assert f'id="open-web" rel="noreferrer" href="{origin}/auth/verify" hidden' in response.text
    assert "https://untrusted.example" not in response.text
    assert "attacker_input" not in response.text


@pytest.mark.parametrize(
    "origin",
    [
        "javascript:alert(1)",
        "//untrusted.example",
        "http://untrusted.example",
        "http://localhost.untrusted.example:8081",
        "https://user:secret@ride.example",
        "https://ride.example/auth/verify",
        "https://ride.example?next=untrusted.example",
        "https://ride.example#token=untrusted",
        'https://ride.example/" onmouseover="alert(1)',
        "https://ride.example\\@untrusted.example",
    ],
)
def test_email_landing_rejects_origins_with_extra_components(origin: str) -> None:
    with pytest.raises(ValidationError, match="email_web_app_origin"):
        Settings(_env_file=None, email_web_app_origin=origin)
