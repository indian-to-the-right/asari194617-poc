from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier

import pytest
from sqlalchemy import select, update

from app import auth
from app.config import Settings
from app.models import AuthLink, AuthRateLimit, SessionToken, User, utcnow

EMAIL = "rider@example.org"


@pytest.fixture
def outbox(monkeypatch):
    messages = []

    def capture(_settings, email, token):
        messages.append((email, token))

    monkeypatch.setattr(auth, "send_sign_in_link", capture)
    return messages


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def request_email(client, outbox, email=EMAIL):
    response = client.post("/v1/auth/email/request", json={"email": email})
    assert response.status_code == 202
    assert not response.content
    return outbox[-1][1]


def verify(client, token, headers=None):
    return client.post("/v1/auth/email/verify", json={"token": token}, headers=headers)


def ticket_for(client, outbox, email=EMAIL):
    result = verify(client, request_email(client, outbox, email))
    assert result.status_code == 200
    return result.json()["registration_ticket"]


def register(client, ticket, **changes):
    data = {
        "registration_ticket": ticket,
        "username": "  Rider_1  ",
        "display_name": "  テストライダー  ",
    }
    return client.post("/v1/auth/register", json={**data, **changes})


def add_legacy_rider(session_factory, username="legacy_rider"):
    with session_factory() as db:
        user = User(username=username, display_name="既存ライダー")
        db.add(user)
        db.flush()
        token = auth.issue_session(db, user.id, 72)
        db.commit()
        return user.id, bearer(token)


def test_legacy_password_requests_cannot_create_sessions_or_accounts(
    client, outbox, session_factory
):
    user_id, session = add_legacy_rider(session_factory)
    old_login = {"username": "legacy_rider", "password": "old-password"}
    old_registration = {**old_login, "username": "new_rider", "display_name": "ライダー"}

    assert client.post("/v1/auth/login", json=old_login).status_code == 404
    response = client.post("/v1/auth/register", json=old_registration)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "registration_ticket"]
    assert old_login["password"] not in response.text
    assert outbox == []
    assert client.get("/v1/me", headers=session).json()["id"] == user_id
    with session_factory() as db:
        assert db.scalars(select(User.id)).all() == [user_id]
        assert db.scalars(select(SessionToken.user_id)).all() == [user_id]


def test_sign_up_then_sign_in_uses_email_and_opaque_tokens(client, outbox, session_factory):
    mail_token = request_email(client, outbox, "  RIDER@EXAMPLE.ORG  ")
    assert outbox[-1] == (EMAIL, mail_token)
    with session_factory() as db:
        row = db.scalar(select(AuthLink))
        assert row.token_digest == auth.token_digest(mail_token)
        assert row.token_digest != mail_token

    verification = verify(client, mail_token)
    assert verification.status_code == 200
    assert set(verification.json()) == {"registration_ticket"}
    data = register(client, verification.json()["registration_ticket"])
    assert data.status_code == 201
    account = data.json()
    assert account["user"] == {
        "id": account["user"]["id"],
        "username": "rider_1",
        "display_name": "テストライダー",
        "has_email": True,
    }
    assert client.get("/v1/me", headers=bearer(account["token"])).json() == account["user"]
    with session_factory() as db:
        user = db.get(User, account["user"]["id"])
        assert user.email == EMAIL
        stored = db.scalar(select(SessionToken).where(SessionToken.user_id == user.id))
        assert stored.token_hash == auth.token_digest(account["token"])

    second_mail_token = request_email(client, outbox)
    login = verify(client, second_mail_token, headers=bearer("stale-session"))
    assert login.status_code == 200
    assert login.json()["user"] == account["user"]
    assert login.json()["token"] != account["token"]


def test_purpose_isolation_and_single_use(client, outbox):
    mail_token = request_email(client, outbox)
    assert register(client, mail_token).status_code == 400
    result = verify(client, mail_token)
    assert result.status_code == 200
    ticket = result.json()["registration_ticket"]
    assert verify(client, ticket).status_code == 400
    assert verify(client, mail_token).status_code == 400
    assert register(client, ticket).status_code == 201
    assert register(client, ticket).status_code == 400


@pytest.mark.parametrize("legacy_code", [None, "", "retired-invite"])
def test_legacy_invite_environment_does_not_block_verified_signup(
    client, outbox, monkeypatch, legacy_code
):
    monkeypatch.setenv("REQUIRE_REGISTRATION_CODE", "true")
    if legacy_code is None:
        monkeypatch.delenv("REGISTRATION_CODE", raising=False)
    else:
        monkeypatch.setenv("REGISTRATION_CODE", legacy_code)
    monkeypatch.setattr(
        client.app.state,
        "settings",
        Settings(_env_file=None),
    )
    assert register(client, ticket_for(client, outbox)).status_code == 201


def test_registration_accepts_legacy_client_invite_field(client, outbox):
    ticket = ticket_for(client, outbox)
    account = register(client, ticket, registration_code="old-client-code")
    assert account.status_code == 201
    assert client.get("/v1/me", headers=bearer(account.json()["token"])).status_code == 200


def test_conflicting_username_leaves_ticket_available(client, outbox):
    assert register(client, ticket_for(client, outbox)).status_code == 201
    ticket = ticket_for(client, outbox, "second@example.org")
    assert register(client, ticket).status_code == 409
    assert register(client, ticket, username="rider_2").status_code == 201


def test_same_email_can_only_create_one_account(client, outbox):
    first_ticket = ticket_for(client, outbox)
    second_ticket = ticket_for(client, outbox)
    assert register(client, first_ticket).status_code == 201
    assert register(client, second_ticket, username="rider_2").status_code == 409


def test_expired_links_tickets_and_sessions_are_rejected(client, outbox, session_factory):
    ticket = ticket_for(client, outbox)
    link = request_email(client, outbox)
    with session_factory() as db:
        old = utcnow() - timedelta(seconds=2)
        db.execute(update(AuthLink).values(expires_at=old))
        db.commit()

    assert verify(client, link).status_code == 400
    assert register(client, ticket).status_code == 400
    account = register(client, ticket_for(client, outbox)).json()
    with session_factory() as db:
        db.execute(update(SessionToken).values(expires_at=old))
        db.commit()
    response = client.get("/v1/me", headers=bearer(account["token"]))
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_email_requests_do_not_reveal_account_existence(client, outbox):
    account = register(client, ticket_for(client, outbox)).json()
    for email in (EMAIL, "unregistered@example.org"):
        result = client.post("/v1/auth/email/request", json={"email": email})
        assert result.status_code == 202
        assert not result.content
    assert client.get("/v1/me", headers=bearer(account["token"])).status_code == 200


def test_email_rate_limit_normalizes_address_and_resets_after_window(
    client, outbox, session_factory
):
    for _ in range(auth.MAIL_PER_EMAIL_LIMIT):
        request_email(client, outbox)
    response = client.post("/v1/auth/email/request", json={"email": "RIDER@EXAMPLE.ORG"})
    assert response.status_code == 429
    assert 0 < int(response.headers["retry-after"]) <= 600
    assert len(outbox) == auth.MAIL_PER_EMAIL_LIMIT
    with session_factory() as db:
        old = utcnow() - auth.MAIL_RATE_WINDOW - timedelta(seconds=1)
        db.execute(update(AuthRateLimit).values(window_started_at=old))
        db.commit()
    request_email(client, outbox)
    assert len(outbox) == auth.MAIL_PER_EMAIL_LIMIT + 1


def test_ip_limit_crosses_email_addresses(client, outbox, monkeypatch):
    monkeypatch.setattr(auth, "MAIL_PER_IP_LIMIT", 2)
    request_email(client, outbox, "first@example.org")
    request_email(client, outbox, "second@example.org")
    response = client.post("/v1/auth/email/request", json={"email": "third@example.org"})
    assert response.status_code == 429
    assert len(outbox) == 2


def test_email_request_cleans_expired_links_and_stale_buckets(client, outbox, session_factory):
    old_token = request_email(client, outbox, "old@example.org")
    with session_factory() as db:
        db.execute(update(AuthLink).values(expires_at=utcnow() - timedelta(seconds=2)))
        db.execute(update(AuthRateLimit).values(window_started_at=utcnow() - timedelta(days=2)))
        db.commit()

    active_token = request_email(client, outbox)
    with session_factory() as db:
        links = db.scalars(select(AuthLink.token_digest)).all()
        rate_keys = db.scalars(select(AuthRateLimit.key)).all()
        assert links == [auth.token_digest(active_token)]
        assert len(rate_keys) == 2
    assert verify(client, old_token).status_code == 400


def test_failed_delivery_revokes_only_its_own_link(client, outbox, monkeypatch):
    working = request_email(client, outbox)

    def fail_delivery(_settings, email, token):
        outbox.append((email, token))
        raise auth.MailDeliveryError("private upstream data")

    monkeypatch.setattr(auth, "send_sign_in_link", fail_delivery)
    failed = client.post("/v1/auth/email/request", json={"email": EMAIL})
    assert failed.status_code == 503
    assert "private upstream data" not in failed.text
    assert verify(client, outbox[-1][1]).status_code == 400
    assert verify(client, working).status_code == 200


def test_legacy_account_can_link_email_and_keeps_identity(client, outbox, session_factory):
    user_id, old_session = add_legacy_rider(session_factory)
    assert client.get("/v1/me", headers=old_session).json()["has_email"] is False
    assert client.post("/v1/auth/email/link", json={"email": EMAIL}).status_code == 401
    queued = client.post("/v1/auth/email/link", json={"email": EMAIL}, headers=old_session)
    assert queued.status_code == 202
    assert not queued.content
    token = outbox[-1][1]
    _other_user_id, other_session = add_legacy_rider(session_factory, "other_rider")
    assert verify(client, token).status_code == 401
    assert verify(client, token, headers=bearer("stale-session")).status_code == 401
    assert verify(client, token, headers=other_session).status_code == 403
    result = verify(client, token, headers=old_session)
    assert result.status_code == 200
    data = result.json()
    assert data["user"]["id"] == user_id
    assert data["user"]["has_email"] is True
    assert client.get("/v1/me", headers=bearer(data["token"])).json()["id"] == user_id
    assert client.get("/v1/me", headers=old_session).json()["has_email"] is True
    assert verify(client, token, headers=old_session).status_code == 400
    assert verify(client, request_email(client, outbox)).json()["user"]["id"] == user_id
    assert (
        client.post(
            "/v1/auth/email/link", json={"email": "other@example.org"}, headers=old_session
        ).status_code
        == 409
    )


def test_email_binding_conflict_does_not_replace_the_owner(client, outbox, session_factory):
    owner = register(client, ticket_for(client, outbox)).json()["user"]["id"]
    legacy_user_id, legacy_session = add_legacy_rider(session_factory)
    response = client.post("/v1/auth/email/link", json={"email": EMAIL}, headers=legacy_session)
    assert response.status_code == 202
    assert verify(client, outbox[-1][1], headers=legacy_session).status_code == 409
    with session_factory() as db:
        assert db.get(User, owner).email == EMAIL
        assert db.get(User, legacy_user_id).email is None


def test_invalid_input_is_rejected_without_echoing_the_value(client):
    invalid = "invalid-address-value"
    result = client.post("/v1/auth/email/request", json={"email": invalid})
    assert result.status_code == 422
    assert invalid not in result.text
    assert verify(client, "invalid").status_code == 400
    assert client.get("/v1/me").status_code == 401


def test_concurrent_verification_consumes_only_once(concurrent_client, outbox):
    token = request_email(concurrent_client, outbox)
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(verify, concurrent_client, token) for _ in range(2)]
        assert sorted(request.result().status_code for request in requests) == [200, 400]


def test_concurrent_email_requests_share_one_quota(concurrent_client, outbox, monkeypatch):
    monkeypatch.setattr(auth, "MAIL_PER_EMAIL_LIMIT", 1)
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [
            pool.submit(concurrent_client.post, "/v1/auth/email/request", json={"email": EMAIL})
            for _ in range(2)
        ]
        assert sorted(request.result().status_code for request in requests) == [202, 429]
    assert len(outbox) == 1


def test_concurrent_bindings_can_set_only_one_email(concurrent_client, outbox, monkeypatch):
    session_factory = concurrent_client.app.state.session_factory
    user_id, old_session = add_legacy_rider(session_factory)
    for email in (EMAIL, "other@example.org"):
        response = concurrent_client.post(
            "/v1/auth/email/link", json={"email": email}, headers=old_session
        )
        assert response.status_code == 202

    before_binding = Barrier(2, timeout=5)
    bind_email = auth.bind_legacy_email

    def bind_together(db, user, link, settings):
        before_binding.wait()
        return bind_email(db, user, link, settings)

    monkeypatch.setattr(auth, "bind_legacy_email", bind_together)
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [
            pool.submit(verify, concurrent_client, token, old_session) for _email, token in outbox
        ]
        statuses = [request.result(timeout=10).status_code for request in requests]
    assert sorted(statuses) == [200, 409]
    with session_factory() as db:
        assert db.get(User, user_id).email == outbox[statuses.index(200)][0]


def test_logout_others_preserves_current_session_and_other_accounts(client, outbox, auth_header):
    account = register(client, ticket_for(client, outbox)).json()
    first = bearer(account["token"])
    second = bearer(verify(client, request_email(client, outbox)).json()["token"])
    current = bearer(verify(client, request_email(client, outbox)).json()["token"])

    for _ in range(2):
        result = client.post("/v1/auth/logout-others", headers=current)
        assert result.status_code == 204
        assert not result.content
    assert client.get("/v1/me", headers=first).status_code == 401
    assert client.get("/v1/me", headers=second).status_code == 401
    assert client.post("/v1/auth/logout-others", headers=first).status_code == 401
    assert client.get("/v1/me", headers=current).status_code == 200
    assert client.get("/v1/me", headers=auth_header).status_code == 200


def test_logout_others_requires_a_live_session(client, outbox, session_factory):
    account = register(client, ticket_for(client, outbox)).json()
    current = bearer(verify(client, request_email(client, outbox)).json()["token"])
    with session_factory.begin() as db:
        db.execute(
            update(SessionToken)
            .where(SessionToken.token_hash == auth.token_digest(account["token"]))
            .values(expires_at=utcnow() - timedelta(seconds=1))
        )
    assert client.post("/v1/auth/logout-others").status_code == 401
    response = client.post("/v1/auth/logout-others", headers=bearer(account["token"]))
    assert response.status_code == 401
    assert client.get("/v1/me", headers=current).status_code == 200


def test_logout_and_account_deletion_revoke_the_correct_sessions(client, outbox, session_factory):
    first = register(client, ticket_for(client, outbox)).json()
    second = verify(client, request_email(client, outbox)).json()
    third = verify(client, request_email(client, outbox)).json()
    for _ in range(2):
        result = client.post("/v1/auth/logout", headers=bearer(first["token"]))
        assert result.status_code == 204
        assert not result.content
    assert client.post("/v1/auth/logout").status_code == 204
    assert client.get("/v1/me", headers=bearer(first["token"])).status_code == 401
    assert client.get("/v1/me", headers=bearer(second["token"])).status_code == 200
    assert client.delete("/v1/me", headers=bearer(second["token"])).status_code == 204
    assert client.get("/v1/me", headers=bearer(second["token"])).status_code == 401
    assert client.get("/v1/me", headers=bearer(third["token"])).status_code == 401
    with session_factory() as db:
        assert db.get(User, first["user"]["id"]) is None
        assert (
            db.scalar(select(SessionToken).where(SessionToken.user_id == first["user"]["id"]))
            is None
        )
