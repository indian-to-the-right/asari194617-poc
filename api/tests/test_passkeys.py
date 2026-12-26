import hashlib
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from sqlalchemy import select
from webauthn.helpers import bytes_to_base64url

from app.auth import issue_session
from app.config import Settings
from app.main import create_app
from app.models import Base, PasskeyChallenge, PasskeyCredential, User, utcnow

PASSKEY_PATH = "/v1/auth/passkeys"
RP_ID = "api.geek-poc.asari194617.com"
ORIGIN = f"https://{RP_ID}"
b64url = bytes_to_base64url


class SoftwareAuthenticator:
    """Generate deterministic WebAuthn structures with a fresh test signing key."""

    def __init__(self):
        self.private_key = ec.generate_private_key(ec.SECP256R1())
        self.credential_id = secrets.token_bytes(32)

    def _credential(self, response: dict) -> dict:
        credential_id = b64url(self.credential_id)
        return {
            "id": credential_id,
            "rawId": credential_id,
            "type": "public-key",
            "response": response,
        }

    @staticmethod
    def _client_data(ceremony: str, challenge: str, origin: str, cross_origin: bool) -> bytes:
        return json.dumps(
            {
                "type": ceremony,
                "challenge": challenge,
                "origin": origin,
                "crossOrigin": cross_origin,
            }
        ).encode()

    @staticmethod
    def _auth_header(rp_id: str, authenticator_flags: int, counter: int) -> bytes:
        return (
            hashlib.sha256(rp_id.encode()).digest()
            + bytes((authenticator_flags,))
            + counter.to_bytes(4, "big")
        )

    def create(
        self,
        challenge: str,
        *,
        origin: str = ORIGIN,
        rp_id: str = RP_ID,
        user_verification: bool = True,
        cross_origin: bool = False,
    ) -> dict:
        client_data = self._client_data("webauthn.create", challenge, origin, cross_origin)
        key = self.private_key.public_key().public_numbers()
        public_key = cbor2.dumps(
            {1: 2, 3: -7, -1: 1, -2: key.x.to_bytes(32, "big"), -3: key.y.to_bytes(32, "big")}
        )
        flags = 0x41 | (0x04 if user_verification else 0)
        attested = b"\x00" * 16 + len(self.credential_id).to_bytes(2, "big") + self.credential_id
        auth_data = self._auth_header(rp_id, flags, 0) + attested + public_key
        attestation = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        return self._credential(
            {
                "clientDataJSON": b64url(client_data),
                "attestationObject": b64url(attestation),
                "transports": ["internal", "hybrid"],
            }
        )

    def assert_credential(
        self,
        challenge: str,
        handle: str | None,
        *,
        counter: int = 1,
        origin: str = ORIGIN,
        rp_id: str = RP_ID,
        user_verification: bool = True,
        cross_origin: bool = False,
        good_signature: bool = True,
    ) -> dict:
        client_data = self._client_data("webauthn.get", challenge, origin, cross_origin)
        flags = 0x01 | (0x04 if user_verification else 0)
        authenticator_data = self._auth_header(rp_id, flags, counter)
        signed_data = authenticator_data + hashlib.sha256(client_data).digest()
        signer = self.private_key if good_signature else ec.generate_private_key(ec.SECP256R1())
        signature = signer.sign(signed_data, ec.ECDSA(hashes.SHA256()))
        return self._credential(
            {
                "clientDataJSON": b64url(client_data),
                "authenticatorData": b64url(authenticator_data),
                "signature": b64url(signature),
                "userHandle": handle,
            }
        )


@pytest.fixture
def configured_client(client, monkeypatch):
    settings = client.app.state.settings.model_copy(
        update={"passkey_rp_id": RP_ID, "passkey_allowed_origins": [ORIGIN]}
    )
    monkeypatch.setattr(client.app.state, "settings", settings)
    return client


@pytest.fixture
def create_rider(session_factory):
    def create(username="passkey-rider", *, email="rider-passkey@example.test"):
        with session_factory.begin() as db:
            user = User(username=username, display_name="テストライダー", email=email)
            db.add(user)
            db.flush()
            token = issue_session(db, user.id, 1)
            return {"Authorization": f"Bearer {token}"}

    return create


def register_options(client, headers) -> dict:
    response = client.post(f"{PASSKEY_PATH}/register/options", headers=headers)
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["Cache-Control"]
    return response.json()


def login_options(client) -> dict:
    response = client.post(f"{PASSKEY_PATH}/login/options")
    assert response.status_code == 200, response.text
    assert "no-store" in response.headers["Cache-Control"]
    return response.json()


def register_credential(client, headers, challenge, credential, *, name=None):
    return client.post(
        f"{PASSKEY_PATH}/register/verify",
        headers=headers,
        json={"challenge_id": challenge, "credential": credential, "name": name},
    )


def login_credential(client, challenge, credential):
    return client.post(
        f"{PASSKEY_PATH}/login/verify",
        json={"challenge_id": challenge, "credential": credential},
    )


@pytest.fixture
def rider_passkey(configured_client, create_rider):
    headers = create_rider()
    options = register_options(configured_client, headers)
    challenge = options["challenge_id"]
    authenticator = SoftwareAuthenticator()
    response = register_credential(
        configured_client, headers, challenge, authenticator.create(challenge), name=" iPhone "
    )
    assert response.status_code == 204, response.text
    return headers, authenticator, options["options"]["user"]["id"]


def test_register_authenticate_and_remove(configured_client, create_rider, rider_passkey):
    client = configured_client
    headers, authenticator, handle = rider_passkey
    registration = register_options(client, headers)
    options = registration["options"]
    assert options["authenticatorSelection"]["residentKey"] == "required"
    assert options["authenticatorSelection"]["userVerification"] == "required"
    assert options["rp"]["id"] == RP_ID
    assert options["challenge"] == registration["challenge_id"]
    assert options["user"]["id"] == handle
    assert options["excludeCredentials"][0]["id"] == b64url(authenticator.credential_id)
    assert options["excludeCredentials"][0]["transports"] == ["internal", "hybrid"]

    login = login_options(client)
    options = login["options"]
    assert options.get("allowCredentials") in ([], None)
    assert options["userVerification"] == "required"
    assert options["rpId"] == RP_ID

    challenge = login["challenge_id"]
    assertion = authenticator.assert_credential(challenge, handle)
    result = login_credential(client, challenge, assertion)
    assert result.is_success, result.text
    assert "no-store" in result.headers["Cache-Control"]
    assert result.json()["user"]["username"] == "passkey-rider"
    assert result.json()["user"]["has_email"] is True
    new_session = {"Authorization": f"Bearer {result.json()['token']}"}
    assert client.get("/v1/me", headers=new_session).is_success
    assert login_credential(client, challenge, assertion).status_code == 401

    passkeys = client.get(PASSKEY_PATH, headers=headers).json()
    assert len(passkeys) == 1
    assert set(passkeys[0]) == {"id", "name", "created_at"}
    assert passkeys[0]["name"] == "iPhone"
    assert passkeys[0]["created_at"].endswith("Z")
    path = f"{PASSKEY_PATH}/{passkeys[0]['id']}"
    other_rider = create_rider("other-rider", email="other-passkey@example.test")
    assert client.get(PASSKEY_PATH, headers=other_rider).json() == []
    assert client.delete(path, headers=other_rider).status_code == 404
    assert client.delete(path, headers=headers).status_code == 204
    assert client.get(PASSKEY_PATH, headers=headers).json() == []
    challenge = login_options(client)["challenge_id"]
    assert (
        login_credential(
            client, challenge, authenticator.assert_credential(challenge, handle)
        ).status_code
        == 401
    )


def test_passkey_registration_requires_verified_email_and_session(configured_client, create_rider):
    client = configured_client
    path = f"{PASSKEY_PATH}/register/options"
    assert client.post(path).status_code == 401
    assert client.post(path, headers=create_rider(email=None)).status_code == 403
    assert client.get(PASSKEY_PATH).status_code == 401


def test_passkeys_can_be_disabled(client):
    assert client.post(f"{PASSKEY_PATH}/login/options").status_code == 503


def test_challenge_is_scoped_to_account_and_ceremony(configured_client, create_rider):
    client = configured_client
    headers = create_rider()
    other_rider = create_rider("other-rider", email="other-passkey@example.test")
    challenge = register_options(client, headers)["challenge_id"]
    credential = SoftwareAuthenticator().create(challenge)

    assert register_credential(client, other_rider, challenge, credential).status_code == 401
    assert login_credential(client, challenge, credential).status_code == 401
    assert register_credential(client, headers, challenge, credential).status_code == 204
    assert register_credential(client, headers, challenge, credential).status_code == 401


def test_invalid_registration_consumes_challenge(configured_client, create_rider):
    client = configured_client
    headers = create_rider()
    challenge = register_options(client, headers)["challenge_id"]
    authenticator = SoftwareAuthenticator()
    invalid = authenticator.create(challenge, origin="https://example.invalid")
    assert register_credential(client, headers, challenge, invalid).status_code == 401
    assert (
        register_credential(client, headers, challenge, authenticator.create(challenge)).status_code
        == 401
    )


@pytest.mark.parametrize(
    "flaw",
    [
        {"rp_id": "example.invalid"},
        {"user_verification": False},
        {"cross_origin": True},
    ],
)
def test_registration_enforces_rp_and_user_verification(configured_client, create_rider, flaw):
    client = configured_client
    headers = create_rider()
    challenge = register_options(client, headers)["challenge_id"]
    credential = SoftwareAuthenticator().create(challenge, **flaw)
    assert register_credential(client, headers, challenge, credential).status_code == 401


def test_expired_challenges_are_rejected_and_pruned(configured_client, session_factory):
    client = configured_client
    challenge = login_options(client)["challenge_id"]
    with session_factory.begin() as db:
        db.scalars(select(PasskeyChallenge)).one().expires_at = utcnow() - timedelta(seconds=1)

    result = login_credential(client, challenge, {})
    assert result.status_code == 401
    assert result.json()["detail"] == "Invalid or expired passkey request"

    login_options(client)
    with session_factory() as db:
        challenge_row = db.scalars(select(PasskeyChallenge)).one()
        assert challenge_row.expires_at > utcnow()


def test_duplicate_credential_is_rejected(configured_client, create_rider, rider_passkey):
    client = configured_client
    _, authenticator, _ = rider_passkey
    target = create_rider("other-rider", email="other-passkey@example.test")
    challenge = register_options(client, target)["challenge_id"]
    duplicate = register_credential(client, target, challenge, authenticator.create(challenge))
    assert duplicate.status_code == 409
    assert client.get(PASSKEY_PATH, headers=target).json() == []


def test_enrollment_limit_and_payload_bounds(configured_client, rider_passkey, monkeypatch):
    client = configured_client
    headers, _, _ = rider_passkey
    monkeypatch.setattr("app.passkeys._MAX_CREDENTIALS", 1)
    assert client.post(f"{PASSKEY_PATH}/register/options", headers=headers).status_code == 409
    challenge = login_options(client)["challenge_id"]
    assert login_credential(client, challenge, {"id": "x" * 32_769}).status_code == 422
    assert client.delete(f"{PASSKEY_PATH}/2147483648", headers=headers).status_code == 422


@pytest.mark.parametrize(
    "flaw",
    [
        {"origin": "https://example.invalid"},
        {"rp_id": "example.invalid"},
        {"user_verification": False},
        {"cross_origin": True},
        {"good_signature": False},
    ],
)
def test_login_requires_valid_signature_rp_origin_and_uv(configured_client, rider_passkey, flaw):
    client = configured_client
    _, authenticator, handle = rider_passkey
    challenge = login_options(client)["challenge_id"]
    credential = authenticator.assert_credential(challenge, handle, **flaw)
    assert login_credential(client, challenge, credential).status_code == 401


def test_login_rejects_bad_user_handle_and_malformed_credential(configured_client, rider_passkey):
    client = configured_client
    _, authenticator, _ = rider_passkey
    for bad_handle in (None, b64url(b"wrong handle")):
        challenge = login_options(client)["challenge_id"]
        assertion = authenticator.assert_credential(challenge, bad_handle)
        assert login_credential(client, challenge, assertion).status_code == 401

    challenge = login_options(client)["challenge_id"]
    assert login_credential(client, challenge, {}).status_code == 401


def test_login_updates_sign_count_and_rejects_rollback(
    configured_client, rider_passkey, session_factory
):
    client = configured_client
    _, authenticator, handle = rider_passkey
    first = login_options(client)["challenge_id"]
    assert (
        login_credential(
            client, first, authenticator.assert_credential(first, handle, counter=2)
        ).status_code
        == 200
    )
    with session_factory() as db:
        credential = db.scalars(select(PasskeyCredential)).one()
        assert credential.sign_count == 2
        assert credential.last_used_at is not None

    for counter in (1, 2):
        challenge = login_options(client)["challenge_id"]
        assertion = authenticator.assert_credential(challenge, handle, counter=counter)
        assert login_credential(client, challenge, assertion).status_code == 401


def test_anonymous_options_are_rate_limited(configured_client):
    for _ in range(30):
        login_options(configured_client)
    result = configured_client.post(f"{PASSKEY_PATH}/login/options")
    assert result.status_code == 429
    assert 0 < int(result.headers["Retry-After"]) <= 60


def test_only_one_request_can_consume_same_challenge(tmp_path):
    app = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'passkey-race.db'}",
            passkey_rp_id=RP_ID,
            passkey_allowed_origins=[ORIGIN],
        )
    )
    Base.metadata.create_all(app.state.engine)

    barrier = Barrier(2)
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=2) as executor:
        challenge = login_options(client)["challenge_id"]

        def verify():
            barrier.wait(timeout=5)
            return login_credential(client, challenge, {}).json()["detail"]

        futures = [executor.submit(verify) for _ in range(2)]
        assert sorted(job.result(timeout=10) for job in futures) == [
            "Invalid or expired passkey request",
            "Passkey sign-in failed",
        ]
