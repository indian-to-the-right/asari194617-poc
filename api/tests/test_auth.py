from datetime import timedelta

from pwdlib.hashers.argon2 import Argon2Hasher
from sqlalchemy import select

from app.models import SessionToken, User, utcnow


def login_input(username="rider_1"):
    return {"username": username, "password": "roadside-coffee"}


def register_input(username="rider_1"):
    return {**login_input(username), "display_name": "  テストライダー  "}


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def test_register_normalizes_identity_and_creates_session(client, session_factory):
    result = client.post("/v1/auth/register", json=register_input("  Rider_1  "))
    assert result.status_code == 201

    data = result.json()
    assert data["user"] == {
        "id": data["user"]["id"],
        "username": "rider_1",
        "display_name": "テストライダー",
    }
    assert client.get("/v1/me", headers=bearer(data["token"])).json() == data["user"]
    with session_factory() as db:
        user = db.get(User, data["user"]["id"])
        assert user.password_hash.startswith("$argon2id$")
        assert user.password_hash != register_input()["password"]
        session = db.scalar(select(SessionToken).where(SessionToken.user_id == user.id))
        assert session.token_hash != data["token"]
        assert len(session.token_hash) == 64


def test_register_rejects_duplicate_username(client):
    assert client.post("/v1/auth/register", json=register_input()).status_code == 201
    assert client.post("/v1/auth/register", json=register_input("RIDER_1")).status_code == 409


def test_register_requires_invitation_when_configured(client, monkeypatch):
    monkeypatch.setattr(
        client.app.state,
        "settings",
        client.app.state.settings.model_copy(update={"registration_code": "試走会"}),
    )
    for code in (None, "wrong"):
        response = client.post(
            "/v1/auth/register", json={**register_input(), "registration_code": code}
        )
        assert response.status_code == 403

    response = client.post(
        "/v1/auth/register", json={**register_input(), "registration_code": "試走会"}
    )
    assert response.status_code == 201


def test_invalid_form_is_rejected(client):
    for invalid_field in (
        {"username": "名前"},
        {"username": "a"},
        {"display_name": "   "},
        {"password": "short"},
        {"registration_code": "x" * 129},
    ):
        response = client.post("/v1/auth/register", json={**register_input(), **invalid_field})
        assert response.status_code == 422

    response = client.post("/v1/auth/register", json={**register_input(), "password": "hideme"})
    assert "hideme" not in response.text


def test_login_distinguishes_valid_session_from_failed_credentials(client):
    client.post("/v1/auth/register", json=register_input())
    unknown = client.post("/v1/auth/login", json=login_input("unknown"))
    wrong = client.post("/v1/auth/login", json={**login_input(), "password": "wrong"})
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.headers["www-authenticate"] == "Bearer"
    assert unknown.json() == wrong.json()

    good = client.post("/v1/auth/login", json=login_input("RIDER_1"))
    assert good.status_code == 200
    assert client.get("/v1/me", headers=bearer(good.json()["token"])).status_code == 200


def test_login_upgrades_older_password_parameters(client, session_factory):
    user_id = client.post("/v1/auth/register", json=register_input()).json()["user"]["id"]
    older_hash = Argon2Hasher(time_cost=1).hash(login_input()["password"])
    with session_factory() as db:
        db.get(User, user_id).password_hash = older_hash
        db.commit()

    assert client.post("/v1/auth/login", json=login_input()).status_code == 200
    with session_factory() as db:
        assert db.get(User, user_id).password_hash != older_hash


def test_unauthenticated_and_expired_sessions(client, session_factory):
    assert client.get("/v1/me").status_code == 401
    assert client.get("/v1/me", headers=bearer("invalid")).status_code == 401
    data = client.post("/v1/auth/register", json=register_input()).json()
    with session_factory() as db:
        session = db.scalar(select(SessionToken).where(SessionToken.user_id == data["user"]["id"]))
        session.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()

    assert client.get("/v1/me", headers=bearer(data["token"])).status_code == 401
    assert client.post("/v1/auth/login", json=login_input()).status_code == 200
    with session_factory() as db:
        assert (
            len(
                db.scalars(
                    select(SessionToken).where(SessionToken.user_id == data["user"]["id"])
                ).all()
            )
            == 1
        )


def test_logout_revokes_one_session_and_can_be_repeated(client):
    first = client.post("/v1/auth/register", json=register_input()).json()
    second = client.post("/v1/auth/login", json=login_input()).json()
    for _ in range(2):
        result = client.post("/v1/auth/logout", headers=bearer(first["token"]))
        assert result.status_code == 204
        assert not result.content
    assert client.post("/v1/auth/logout").status_code == 204
    assert client.get("/v1/me", headers=bearer(first["token"])).status_code == 401
    assert client.get("/v1/me", headers=bearer(second["token"])).status_code == 200


def test_delete_account_revokes_all_sessions(client, session_factory):
    first = client.post("/v1/auth/register", json=register_input()).json()
    second = client.post("/v1/auth/login", json=login_input()).json()
    assert client.delete("/v1/me", headers=bearer(first["token"])).status_code == 204
    for session in (first, second):
        assert client.get("/v1/me", headers=bearer(session["token"])).status_code == 401
    assert client.post("/v1/auth/login", json=login_input()).status_code == 401
    with session_factory() as db:
        assert db.get(User, first["user"]["id"]) is None
        assert (
            db.scalar(select(SessionToken).where(SessionToken.user_id == first["user"]["id"]))
            is None
        )
