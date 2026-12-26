import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest


@pytest.mark.skipif(shutil.which("docker") is None, reason="Docker Compose is not installed")
@pytest.mark.parametrize("production", [False, True], ids=["development", "production"])
@pytest.mark.parametrize("legacy_config", [False, True], ids=["clean-env", "legacy-env"])
def test_compose_ignores_legacy_invite_config(production: bool, legacy_config: bool):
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
    if legacy_config:
        env["REQUIRE_REGISTRATION_CODE"] = "true"
        env["REGISTRATION_CODE"] = "retired-invite"

    result = subprocess.run(
        [*command, "config", "--format", "json"],
        cwd=Path(__file__).resolve().parents[2],
        env=env,
        text=True,
        capture_output=True,
        timeout=15,
    )
    assert result.returncode == 0, result.stderr
    services = json.loads(result.stdout)["services"]
    for service in ("migrate", "seed", "api"):
        environment = services[service]["environment"]
        assert "REQUIRE_REGISTRATION_CODE" not in environment
        assert "REGISTRATION_CODE" not in environment
