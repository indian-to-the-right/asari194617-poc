import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from threading import Barrier
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import StaticPool

from app import metrics
from app.config import Settings
from app.db import commit_reaction
from app.main import create_app
from app.models import Base, DailyMetric, Favorite, Post, Spot, User


@pytest.fixture(name="client")
def metrics_client(request, tmp_path):
    url = make_url(os.environ.get("TEST_DATABASE_URL") or "sqlite://")
    if url.get_backend_name() != "sqlite":
        # Keep the shared client fixture and its dedicated MariaDB database guard.
        yield request.getfixturevalue("client")
        return
    if url.database not in (None, "", ":memory:"):
        pytest.fail("TEST_DATABASE_URL must use in-memory SQLite or a dedicated MariaDB.")

    # Only this fixture owns the file. Never expose its path via TEST_DATABASE_URL.
    # Concurrent transactions cannot share the single in-memory SQLite connection.
    settings = Settings(_env_file=None, database_url=f"sqlite:///{tmp_path / 'metrics.db'}")
    application = create_app(settings)
    Base.metadata.create_all(application.state.engine)
    with TestClient(application) as test_client:
        yield test_client


def test_metrics_client_rejects_persistent_sqlite(tmp_path, monkeypatch, request):
    database = tmp_path / "persistent.db"
    monkeypatch.setenv("TEST_DATABASE_URL", f"sqlite:///{database}")
    with pytest.raises(pytest.fail.Exception, match="in-memory SQLite"):
        request.getfixturevalue("client")
    assert not database.exists()


@pytest.fixture(params=["favorite", "like"])
def reaction(request, auth_header, session_factory):
    with session_factory.begin() as db:
        if request.param == "favorite":
            spot = Spot(
                name="海岸",
                category="viewpoint",
                region="新潟",
                description="海",
                latitude=37,
                longitude=138,
            )
            db.add(spot)
            db.flush()
            return f"/v1/spots/{spot.id}/favorite", "favorite"
        post = Post(body="海に到着", user_id=db.scalar(select(User.id)))
        db.add(post)
        db.flush()
        return f"/v1/posts/{post.id}/like", "like"


def totals(session_factory):
    with session_factory() as db:
        return {(row.day, row.metric): row.total for row in db.scalars(select(DailyMetric))}


def test_count_only_state_changes_across_jst_midnight(
    client, session_factory, auth_header, reaction
):
    path, metric = reaction
    assert client.put(path).status_code == 401
    assert client.delete(path, headers=auth_header).status_code == 204
    assert totals(session_factory) == {}
    midnight = datetime(2026, 12, 31, 15, tzinfo=UTC)

    with patch.object(metrics, "datetime") as clock:
        clock.now.side_effect = lambda tz: (midnight - timedelta(microseconds=1)).astimezone(tz)
        for _ in range(2):
            assert client.put(path, headers=auth_header).status_code == 204
        clock.now.side_effect = midnight.astimezone
        for _ in range(2):
            assert client.delete(path, headers=auth_header).status_code == 204

    assert totals(session_factory) == {
        (date(2026, 12, 31), f"{metric}_added"): 1,
        (date(2027, 1, 1), f"{metric}_removed"): 1,
    }


def test_concurrent_writes_count_distinct_changes(
    client, session_factory, auth_header, create_test_user, reaction
):
    assert not isinstance(client.app.state.engine.pool, StaticPool)
    path, metric = reaction
    other = create_test_user(username="second")
    barrier = Barrier(3, timeout=5)

    def submit(method, headers):
        barrier.wait()
        return client.request(method, path, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=3) as pool:
        for method in ("PUT", "DELETE"):
            futures = [pool.submit(submit, method, h) for h in [auth_header, auth_header, other]]
            assert [f.result(timeout=10) for f in futures] == [204, 204, 204]

    counts = totals(session_factory)
    assert {name: value for (_, name), value in counts.items()} == {
        f"{metric}_added": 2,
        f"{metric}_removed": 2,
    }


def test_rollback_never_enqueues_a_count(client, session_factory, auth_header, reaction):
    path, _ = reaction

    @event.listens_for(session_factory, "after_flush")
    def reject_write(_session, _context):
        raise RuntimeError("aborted transaction")

    with pytest.raises(RuntimeError, match="aborted transaction"):
        client.put(path, headers=auth_header)

    assert totals(session_factory) == {}


def test_foreign_key_failure_is_not_a_duplicate(session_factory):
    with session_factory() as db, pytest.raises(IntegrityError):
        commit_reaction(db, Favorite(user_id=123, spot_id=999))


def test_broken_metrics_do_not_rollback_changes(
    client, session_factory, auth_header, reaction, caplog
):
    path, _ = reaction
    DailyMetric.__table__.drop(client.app.state.engine)
    assert client.put(path, headers=auth_header).status_code == 204
    assert client.delete(path, headers=auth_header).status_code == 204
    assert caplog.text.count("Daily metric unavailable") == 2


def test_anonymous_totals_expire_on_next_write(client, session_factory):
    assert set(DailyMetric.__table__.columns.keys()) == {"day", "metric", "total"}
    today = date(2026, 12, 26)
    expired = today - timedelta(days=90)
    keep = expired + timedelta(days=1)
    with session_factory.begin() as db:
        db.add_all(DailyMetric(day=day, metric="like_added", total=2) for day in [expired, keep])
    metrics._increment(client.app.state.engine, today, "favorite_added")
    assert totals(session_factory) == {(keep, "like_added"): 2, (today, "favorite_added"): 1}


def test_anonymous_direction_events_are_aggregated_by_receipt_day(client, session_factory):
    path = "/v1/metrics/directions"
    received = datetime(2026, 12, 26, 15, 0, tzinfo=UTC)
    with patch.object(metrics, "datetime") as clock:
        clock.now.side_effect = received.astimezone
        for name in (
            "detail_view",
            "detail_view",
            "directions_first",
            "directions_failure",
            "directions_repeat",
            "directions_success",
        ):
            response = client.post(path, json={"event": name})
            assert response.status_code == 204
            assert response.content == b""

    day = date(2026, 12, 27)
    assert totals(session_factory) == {
        (day, "detail_view"): 2,
        (day, "directions_first"): 1,
        (day, "directions_repeat"): 1,
        (day, "directions_success"): 1,
        (day, "directions_failure"): 1,
    }


def test_direction_endpoint_rejects_untrusted_data(client, session_factory):
    path = "/v1/metrics/directions"
    for body in [
        {},
        {"event": "favorite_added"},
        {"event": "unknown"},
        *(
            {"event": "detail_view", key: "sensitive-value"}
            for key in (
                "spot_id",
                "user_id",
                "device_id",
                "query",
                "url",
                "latitude",
                "day",
                "total",
            )
        ),
    ]:
        response = client.post(path, json=body)
        assert response.status_code == 422
        assert "sensitive-value" not in response.text
    assert totals(session_factory) == {}


def test_unavailable_direction_totals_are_non_blocking(client, caplog):
    DailyMetric.__table__.drop(client.app.state.engine)
    response = client.post("/v1/metrics/directions", json={"event": "directions_failure"})
    assert response.status_code == 204
    assert "Daily metric unavailable" in caplog.text
