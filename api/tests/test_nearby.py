from datetime import datetime

import pytest

from app.models import Spot


def add_spot(session_factory, name, latitude, longitude, category="viewpoint"):
    with session_factory.begin() as db:
        spot = Spot(
            name=name,
            category=category,
            region="テスト地域",
            description="ライダー向けのスポットです。",
            latitude=latitude,
            longitude=longitude,
            created_at=datetime(2026, 1, 1),
        )
        db.add(spot)
        db.flush()
        return spot.id


def nearby(client, path, latitude, longitude, **filters):
    response = client.get(
        path,
        params={"near_latitude": latitude, "near_longitude": longitude, **filters},
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()


def add_post(client, auth_header, spot_id):
    response = client.post(
        "/v1/posts", headers=auth_header, json={"body": "走行記録", "spot_id": spot_id}
    )
    assert response.status_code == 201
    return response.json()


def test_nearby_spots_keep_search_and_pagination(client, session_factory):
    older = add_spot(session_factory, "中心", 37.8, 138.8)
    newer = add_spot(session_factory, "休憩所", 37.9, 138.95, "rest")
    diagonal = add_spot(session_factory, "外接矩形の角", 38.05, 139.1)
    far = add_spot(session_factory, "遠方", 35.68, 139.69)

    assert [item["id"] for item in client.get("/v1/spots").json()] == [far, diagonal, newer, older]
    assert [item["id"] for item in nearby(client, "/v1/spots", 37.8, 138.8)] == [newer, older]
    assert [item["id"] for item in nearby(client, "/v1/spots", 37.8, 138.8, radius_km=1)] == [older]
    assert [item["id"] for item in nearby(client, "/v1/spots", 37.8, 138.8, q="休憩")] == [newer]
    assert nearby(client, "/v1/spots", 0, 0) == []

    page = nearby(client, "/v1/spots", 37.8, 138.8, limit=1)
    assert [item["id"] for item in page] == [newer]
    next_page = nearby(
        client,
        "/v1/spots",
        37.8,
        138.8,
        before_id=page[0]["id"],
        before_created_at=page[0]["created_at"],
    )
    assert [item["id"] for item in next_page] == [older]


def test_nearby_posts_keep_cursors_and_filters(client, auth_header, session_factory):
    close_spot = add_spot(session_factory, "近隣", 37.8, 138.8)
    far_spot = add_spot(session_factory, "遠方", 35.68, 139.69)
    older = add_post(client, auth_header, close_spot)
    far = add_post(client, auth_header, far_spot)
    newer = add_post(client, auth_header, close_spot)
    unlinked = add_post(client, auth_header, None)

    assert client.get("/v1/posts").json() == [unlinked, newer, far, older]
    assert nearby(client, "/v1/posts", 37.8, 138.8) == [newer, older]
    assert nearby(client, "/v1/posts", 37.8, 138.8, limit=1) == [newer]
    assert nearby(client, "/v1/posts", 37.8, 138.8, spot_id=far_spot) == []
    assert nearby(
        client,
        "/v1/posts",
        37.8,
        138.8,
        before_id=newer["id"],
        before_created_at=newer["created_at"],
    ) == [older]
    assert nearby(
        client,
        "/v1/posts",
        37.8,
        138.8,
        after_id=older["id"],
        after_created_at=older["created_at"],
    ) == [newer]


@pytest.mark.parametrize("center_longitude", [180, -180])
def test_nearby_wraps_the_antimeridian(client, session_factory, center_longitude):
    east = add_spot(session_factory, "東側", 0, 179.9)
    west = add_spot(session_factory, "西側", 0, -179.9)
    add_spot(session_factory, "遠方", 0, 179.5)

    assert [item["id"] for item in nearby(client, "/v1/spots", 0, center_longitude)] == [west, east]


def test_nearby_at_a_pole_covers_all_longitudes(client, session_factory):
    east = add_spot(session_factory, "東側", 89.9, 90)
    west = add_spot(session_factory, "西側", 89.9, -90)
    add_spot(session_factory, "遠方", 88, 0)

    assert [item["id"] for item in nearby(client, "/v1/spots", 90, 0)] == [west, east]


@pytest.mark.parametrize("path", ["/v1/spots", "/v1/posts"])
@pytest.mark.parametrize(
    "params",
    [
        {"near_latitude": 37.8},
        {"near_longitude": 138.8},
        {"radius_km": 10},
        {"near_latitude": "999.1789", "near_longitude": 138.8},
        {"near_latitude": 37.8, "near_longitude": "999.1789"},
        {"near_latitude": "NaN", "near_longitude": 138.8},
        {"near_latitude": 37.8, "near_longitude": 138.8, "radius_km": "999.1789"},
    ],
)
def test_nearby_rejects_invalid_parameters_without_echoing_location(client, path, params):
    response = client.get(path, params=params)
    assert response.status_code == 422
    for value in params.values():
        assert str(value) not in response.text
    assert response.headers["cache-control"] == "private, no-store"
