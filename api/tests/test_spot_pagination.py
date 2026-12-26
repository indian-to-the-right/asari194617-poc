from datetime import datetime

import pytest
from sqlalchemy import insert

from app.models import Favorite, Spot


def test_spot_cursor_past_ten_thousand(client, auth_header, session_factory):
    user_id = client.get("/v1/me", headers=auth_header).json()["id"]
    count = 10_021
    with session_factory.begin() as db:
        db.execute(
            insert(Spot),
            [
                {
                    "id": number,
                    "name": f"喫茶店 {number}",
                    "category": "cafe",
                    "region": "長岡市",
                    "description": "休憩",
                    "latitude": 37.5,
                    "longitude": 138.8,
                    "created_at": datetime(2026, 1, 1, 0, 0, 0, 123456),
                }
                for number in range(1, count + 1)
            ],
        )
        db.execute(
            insert(Favorite),
            [{"user_id": user_id, "spot_id": number} for number in range(1, count + 1)],
        )

    for filters, size in [({}, 16), ({"saved": True}, 20)]:
        ids = []
        cursor = {}
        # Traverse in batches, then use the actual app page sizes around the old cutoff.
        for _ in range(102):
            limit = 100 if len(ids) < 10_000 else size
            response = client.get(
                "/v1/spots",
                params={**filters, **cursor, "limit": limit},
                headers=auth_header if filters else {},
            )
            assert response.status_code == 200
            page = response.json()
            ids.extend(spot["id"] for spot in page)
            if len(page) < limit:
                break
            cursor = {"before_id": page[-1]["id"], "before_created_at": page[-1]["created_at"]}
        assert ids == list(range(count, 0, -1))


def test_cursor_applies_filters_after_unsaving_anchor(client, auth_header, session_factory):
    user_id = client.get("/v1/me", headers=auth_header).json()["id"]
    with session_factory.begin() as db:
        for number, microsecond, name in [(1, 2, "海"), (2, 1, "海"), (3, 1, "山"), (4, 1, "海")]:
            db.add(
                Spot(
                    id=number,
                    name=name,
                    category="cafe",
                    region="長岡市",
                    description="休憩",
                    latitude=37.5,
                    longitude=138.8,
                    created_at=datetime(2026, 1, 1, 0, 0, 0, microsecond),
                )
            )
        db.flush()
        db.add_all(Favorite(user_id=user_id, spot_id=i) for i in [1, 2, 3, 4])

    filters = {"q": "海", "category": "cafe", "region": "長岡市", "saved": True, "limit": 2}
    first = client.get("/v1/spots", headers=auth_header, params=filters).json()
    assert [spot["id"] for spot in first] == [1, 4]
    assert client.delete("/v1/spots/4/favorite", headers=auth_header).status_code == 204
    filters.update(before_id=4, before_created_at="2026-01-01T09:00:00.000001+09:00")
    second = client.get("/v1/spots", headers=auth_header, params=filters).json()
    assert [spot["id"] for spot in second] == [2]


@pytest.mark.parametrize(
    "params",
    [
        {"before_id": 1},
        {"before_created_at": "2026-01-01T00:00:00Z"},
        {"before_id": 0, "before_created_at": "2026-01-01T00:00:00Z"},
        {"before_id": 1, "before_created_at": "2026-01-01T00:00:00"},
        {"before_id": 1, "before_created_at": "2026-01-01T00:00:00Z", "offset": 1},
        {"before_id": 1, "before_created_at": "0001-01-01T00:00:00+09:00"},
    ],
)
def test_reject_invalid_cursor(client, params):
    assert client.get("/v1/spots", params=params).status_code == 422
