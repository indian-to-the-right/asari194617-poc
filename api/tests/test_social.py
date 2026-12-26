import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import event, select, update

from app.auth import issue_session
from app.models import Post, PostLike, PostReport, Spot, User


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
def other_header(create_test_user):
    return create_test_user(username="second_rider", display_name="もう一人のライダー")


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
    assert stop_post["spot"] == {
        "id": spot,
        "name": "シーサイドライン",
        "latitude": 37.84,
        "longitude": 138.84,
    }
    assert set(stop_post["author"]) == {"id", "username", "display_name"}
    assert datetime.fromisoformat(stop_post["created_at"]).tzinfo == UTC
    assert stop_post["like_count"] == 0
    assert stop_post["liked"] is False
    assert general_post["spot"] is None
    assert client.get("/v1/posts").json() == [general_post, stop_post]
    assert client.get("/v1/posts", params={"limit": 1, "offset": 1}).json() == [stop_post]
    assert client.get("/v1/posts", params={"spot_id": spot}).json() == [stop_post]
    assert client.get("/v1/posts", params={"spot_id": spot + 1}).json() == []


def test_map_feed_only_pages_posts_at_registered_spots(client, auth_header, spot, session_factory):
    older = create_post(client, auth_header, "海岸で休憩しました。", spot)
    newer = create_post(client, auth_header, "波が穏やかでした。", spot)
    unlinked = create_post(client, auth_header)

    assert client.get("/v1/posts", params={"located": False}).json() == [unlinked, newer, older]
    assert client.get("/v1/posts", params={"located": True}).json() == [newer, older]
    assert client.get("/v1/posts", params={"located": True, "limit": 1, "offset": 1}).json() == [
        older
    ]
    assert client.get("/v1/posts", params={"located": True, "spot_id": spot}).json() == [
        newer,
        older,
    ]

    with session_factory() as db:
        db.delete(db.get(Spot, spot))
        db.commit()
    assert client.get("/v1/posts", params={"located": True}).json() == []
    assert client.get("/v1/posts").json() == [
        unlinked,
        {**newer, "spot": None},
        {**older, "spot": None},
    ]


def test_feed_cursors_follow_timestamp_and_id_even_after_anchor_is_deleted(
    client, auth_header, session_factory
):
    oldest, same_time_lower, newest, same_time_higher = [
        create_post(client, auth_header, f"走行記録 {number}")["id"] for number in range(4)
    ]
    timestamps = {
        oldest: datetime(2026, 1, 1, 10),
        same_time_lower: datetime(2026, 1, 1, 11, 0, 0, 123456),
        newest: datetime(2026, 1, 1, 12),
        same_time_higher: datetime(2026, 1, 1, 11, 0, 0, 123456),
    }
    with session_factory() as db:
        for post_id, created_at in timestamps.items():
            db.execute(update(Post).where(Post.id == post_id).values(created_at=created_at))
        db.commit()

    first_page = client.get("/v1/posts", params={"limit": 2}).json()
    assert [post["id"] for post in first_page] == [newest, same_time_higher]
    anchor = first_page[-1]
    newer = client.get(
        "/v1/posts",
        params={"after_id": same_time_lower, "after_created_at": anchor["created_at"]},
    ).json()
    assert [post["id"] for post in newer] == [newest, same_time_higher]

    assert client.delete(f"/v1/posts/{anchor['id']}", headers=auth_header).status_code == 204

    older = client.get(
        "/v1/posts",
        params={"before_id": anchor["id"], "before_created_at": anchor["created_at"]},
    ).json()
    assert [post["id"] for post in older] == [same_time_lower, oldest]

    between = client.get(
        "/v1/posts",
        params={
            "before_id": newest,
            "before_created_at": first_page[0]["created_at"],
            "after_id": oldest,
            "after_created_at": "2026-01-01T19:00:00+09:00",
        },
    ).json()
    assert [post["id"] for post in between] == [same_time_lower]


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


@pytest.mark.parametrize("different_body", [False, True], ids=["same-body", "different-body"])
def test_concurrent_post_retries_create_only_one_row(concurrent_client, different_body):
    application = concurrent_client.app
    if expected := os.environ.get("EXPECTED_TEST_DATABASE"):
        dialect = application.state.engine.dialect
        backend = "mariadb" if getattr(dialect, "is_mariadb", False) else dialect.name
        assert backend == expected

    both_writers = Barrier(2, timeout=5)
    connection_ids = set()
    with application.state.session_factory() as db:
        user = User(
            username="concurrent_rider",
            display_name="テストライダー",
            email="concurrent_rider@example.test",
        )
        db.add(user)
        db.flush()
        token = issue_session(db, user.id, 336)
        db.commit()

    @event.listens_for(application.state.session_factory, "before_flush")
    def synchronize_post_writes(session, _context, _instances):
        if any(isinstance(row, Post) for row in session.new):
            connection_ids.add(id(session.connection().connection.driver_connection))
            both_writers.wait()

    headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": str(uuid4())}
    original = "海に到着しました。"
    bodies = [original, "山に到着しました。" if different_body else original]

    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [
            pool.submit(concurrent_client.post, "/v1/posts", json={"body": body}, headers=headers)
            for body in bodies
        ]
        responses = [request.result(timeout=10) for request in requests]

    assert len(connection_ids) == 2
    statuses = [response.status_code for response in responses]
    assert sorted(statuses) == [201, 409 if different_body else 201]
    winner = statuses.index(201)
    post = responses[winner].json()
    assert post["body"] == bodies[winner]
    if not different_body:
        assert responses[0].json() == responses[1].json()
    assert concurrent_client.get("/v1/posts").json() == [post]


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
        ("GET", "/v1/posts?before_id=1", None),
        ("GET", "/v1/posts?after_created_at=2026-01-01T19%3A00%3A00Z", None),
        ("GET", "/v1/posts?before_id=1&before_created_at=2026-01-01T19%3A00%3A00", None),
        ("GET", "/v1/posts?after_id=1&after_created_at=0001-01-01T00%3A00%3A00%2B01%3A00", None),
    ],
)
def test_social_validation(client, auth_header, method, path, payload):
    assert client.request(method, path, json=payload, headers=auth_header).status_code == 422
