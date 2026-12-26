from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from app.config import Settings
from app.main import create_app
from app.models import Base, Post, PostLike, PostReport, Spot


@pytest.fixture
def spot(session_factory):
    with session_factory() as db:
        spot = Spot(
            name="シーサイドライン",
            category="viewpoint",
            region="新潟県",
            description="海岸線を望めます。",
            latitude=37.84,
            longitude=138.84,
        )
        db.add(spot)
        db.flush()
        spot_id = spot.id
        db.commit()
        return spot_id


@pytest.fixture
def other_header(client):
    response = client.post(
        "/v1/auth/register",
        json={
            "username": "second_rider",
            "display_name": "もう一人のライダー",
            "password": "second-rider-long-password",
        },
    )
    assert response.status_code == 201
    return {"Authorization": f"Bearer {response.json()['token']}"}


def create_post(client, auth_header, body="海沿いを走りました。", spot_id=None):
    response = client.post(
        "/v1/posts",
        headers=auth_header,
        json={"body": body, "spot_id": spot_id},
    )
    assert response.status_code == 201
    return response.json()


def test_feed_orders_posts_and_filters_by_spot(client, auth_header, spot):
    stop_post = create_post(client, auth_header, "  景色を撮りました。  ", spot)
    general_post = create_post(client, auth_header)
    assert stop_post["body"] == "景色を撮りました。"
    assert stop_post["spot"] == {"id": spot, "name": "シーサイドライン"}
    assert set(stop_post["author"]) == {"id", "username", "display_name"}
    assert datetime.fromisoformat(stop_post["created_at"]).tzinfo == UTC
    assert stop_post["like_count"] == 0
    assert stop_post["liked"] is False
    assert general_post["spot"] is None
    assert client.get("/v1/posts").json() == [general_post, stop_post]
    assert client.get("/v1/posts", params={"limit": 1, "offset": 1}).json() == [stop_post]
    assert client.get("/v1/posts", params={"spot_id": spot}).json() == [stop_post]
    assert client.get("/v1/posts", params={"spot_id": spot + 1}).json() == []


def test_post_retries_reuse_the_original_and_scope_keys_to_author(
    client, auth_header, other_header, spot
):
    key = str(uuid4())
    headers = {**auth_header, "Idempotency-Key": key}
    payload = {"body": " 海沿いを走りました。 ", "spot_id": spot}
    first = client.post("/v1/posts", json=payload, headers=headers)
    assert first.status_code == 201

    replay = client.post(
        "/v1/posts", json={**payload, "body": "海沿いを走りました。"}, headers=headers
    )
    assert replay.status_code == 201
    assert replay.json() == first.json()
    assert "request_key" not in replay.json()

    assert (
        client.post(
            "/v1/posts", json={**payload, "body": "別の投稿です。"}, headers=headers
        ).status_code
        == 409
    )
    assert (
        client.post("/v1/posts", json={**payload, "spot_id": None}, headers=headers).status_code
        == 409
    )
    assert len(client.get("/v1/posts").json()) == 1

    other = client.post("/v1/posts", json=payload, headers={**other_header, "Idempotency-Key": key})
    assert other.status_code == 201
    assert other.json()["id"] != first.json()["id"]
    assert len(client.get("/v1/posts").json()) == 2


def test_concurrent_post_retries_create_only_one_row(tmp_path):
    application = create_app(
        Settings(_env_file=None, database_url=f"sqlite:///{tmp_path / 'retry.db'}")
    )
    Base.metadata.create_all(application.state.engine)
    both_writers = Barrier(2, timeout=5)

    @event.listens_for(application.state.session_factory, "before_flush")
    def synchronize_post_writes(session, _context, _instances):
        if any(isinstance(row, Post) for row in session.new):
            both_writers.wait()

    with TestClient(application) as client:
        credentials = {
            "username": "concurrent_rider",
            "display_name": "テストライダー",
            "password": "test-rider-strong-password",
        }
        token = client.post("/v1/auth/register", json=credentials).json()["token"]
        headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": str(uuid4())}

        def submit():
            return client.post("/v1/posts", json={"body": "海に到着しました。"}, headers=headers)

        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [pool.submit(submit) for _ in range(2)]
            first, second = [request.result(timeout=10) for request in requests]

        assert first.status_code == second.status_code == 201
        assert first.json() == second.json()
        assert client.get("/v1/posts").json() == [first.json()]


def test_post_rejects_malformed_idempotency_key(client, auth_header):
    response = client.post(
        "/v1/posts",
        json={"body": "停止しました。"},
        headers={**auth_header, "Idempotency-Key": "invalid"},
    )
    assert response.status_code == 422


def test_likes_are_idempotent_and_specific_to_each_viewer(client, auth_header, other_header):
    post = create_post(client, auth_header)
    like_url = f"/v1/posts/{post['id']}/like"

    for _ in range(2):
        assert client.put(like_url, headers=other_header).status_code == 204

    signed_in = client.get("/v1/posts", headers=other_header).json()[0]
    assert signed_in["liked"] is True
    assert signed_in["like_count"] == 1
    assert client.get("/v1/posts", headers=auth_header).json()[0]["liked"] is False
    assert client.get("/v1/posts").json()[0]["like_count"] == 1
    assert client.get("/v1/posts").json()[0]["liked"] is False

    for _ in range(2):
        assert client.delete(like_url, headers=other_header).status_code == 204

    assert client.get("/v1/posts", headers=other_header).json()[0] == post


def test_reports_are_idempotent_and_post_deletion_cascades(
    client, auth_header, other_header, session_factory
):
    post_id = create_post(client, auth_header)["id"]
    post_url = f"/v1/posts/{post_id}"
    assert client.put(f"{post_url}/like", headers=other_header).status_code == 204

    for reason in (" 不適切な内容があります。 ", "もう一度報告します。"):
        result = client.post(f"{post_url}/report", headers=other_header, json={"reason": reason})
        assert result.status_code == 204

    with session_factory() as db:
        reports = db.scalars(select(PostReport)).all()
        assert [report.reason for report in reports] == ["不適切な内容があります。"]

    assert client.delete(post_url, headers=other_header).status_code == 403
    assert client.delete(post_url, headers=auth_header).status_code == 204
    assert client.get("/v1/posts").json() == []
    with session_factory() as db:
        assert db.scalars(select(PostLike)).all() == []
        assert db.scalars(select(PostReport)).all() == []


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("POST", "/v1/posts", {"body": "整備しました。"}),
        ("PUT", "/v1/posts/1/like", None),
        ("DELETE", "/v1/posts/1/like", None),
        ("DELETE", "/v1/posts/1", None),
        ("POST", "/v1/posts/1/report", {"reason": "確認してください。"}),
    ],
)
def test_social_writes_require_authentication(client, method, path, payload):
    assert client.request(method, path, json=payload).status_code == 401


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("POST", "/v1/posts", {"body": "停止しました。", "spot_id": 999}),
        ("PUT", "/v1/posts/999/like", None),
        ("DELETE", "/v1/posts/999/like", None),
        ("DELETE", "/v1/posts/999", None),
        ("POST", "/v1/posts/999/report", {"reason": "確認してください。"}),
    ],
)
def test_social_missing_resources(client, auth_header, method, path, payload):
    assert client.request(method, path, json=payload, headers=auth_header).status_code == 404


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("POST", "/v1/posts", {"body": "   "}),
        ("POST", "/v1/posts", {"body": "あ" * 1001}),
        ("POST", "/v1/posts", {"body": "停止しました。", "spot_id": 0}),
        ("POST", "/v1/posts/1/report", {"reason": " "}),
        ("POST", "/v1/posts/1/report", {"reason": "あ" * 301}),
        ("DELETE", "/v1/posts/0", None),
        ("GET", "/v1/posts?spot_id=0", None),
        ("GET", "/v1/posts?limit=101", None),
        ("GET", "/v1/posts?offset=-1", None),
    ],
)
def test_social_validation(client, auth_header, method, path, payload):
    assert client.request(method, path, json=payload, headers=auth_header).status_code == 422
