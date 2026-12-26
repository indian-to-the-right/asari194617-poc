import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app


@pytest.mark.parametrize("code", [None, "", "   ", "\t\u3000"])
def test_invite_only_settings_reject_blank_code_without_echoing_values(code: str | None):
    with pytest.raises(ValidationError, match="REGISTRATION_CODE") as error:
        Settings(
            _env_file=None,
            require_registration_code=True,
            registration_code=code,
            resend_api_key="dummy-mail-secret",
        )
    assert "dummy-mail-secret" not in str(error.value)
    assert "input_value" not in str(error.value)


@pytest.mark.parametrize("required, code", [(False, None), (True, "試走会")])
def test_valid_invite_policy_starts_api(required: bool, code: str | None):
    settings = Settings(
        _env_file=None,
        database_url="sqlite://",
        require_registration_code=required,
        registration_code=code,
    )
    with TestClient(create_app(settings)) as client:
        assert client.get("/livez").status_code == 200
    assert settings.registration_code == code


@pytest.mark.skipif(shutil.which("docker") is None, reason="Docker Compose is not installed")
@pytest.mark.parametrize(
    "production, code", [(False, None), (True, None), (True, ""), (True, " \t"), (True, "試走会")]
)
def test_compose_registration_policy(production: bool, code: str | None):
    # Only render the local configuration. Never read the developer's .env or start services.
    command = ["docker", "compose", "--env-file", os.devnull, "-f", "compose.yml"]
    if production:
        command.extend(["-f", "compose.production.yml"])
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(Path.home()),
        "MARIADB_PASSWORD": "dummy-password",
        "MARIADB_ROOT_PASSWORD": "dummy-root-password",
        "RESEND_API_KEY": "dummy-mail-secret",
        "MAIL_FROM": "rider@example.test",
        "EMAIL_LINK_BASE_URL": "https://example.test",
        "APPLE_TEAM_ID": "ABC1234567",
        "FORWARDED_ALLOW_IPS": "127.0.0.1",
    }
    if code is not None:
        env["REGISTRATION_CODE"] = code

    result = subprocess.run(
        [*command, "config", "--format", "json"],
        cwd=Path(__file__).resolve().parents[2],
        env=env,
        text=True,
        capture_output=True,
        timeout=15,
    )
    if production and not code:
        assert result.returncode != 0
        assert "REGISTRATION_CODE" in result.stderr
        assert "dummy-mail-secret" not in result.stderr
        return

    assert result.returncode == 0, result.stderr
    services = json.loads(result.stdout)["services"]
    for service in ("migrate", "seed", "api"):
        environment = services[service]["environment"]
        required = environment.get("REQUIRE_REGISTRATION_CODE", "false")
        assert required == str(production).lower()
        assert environment["REGISTRATION_CODE"] == (code or "")
