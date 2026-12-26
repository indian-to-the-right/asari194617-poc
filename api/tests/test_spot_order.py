from datetime import datetime

from sqlalchemy import insert

from app.models import Spot


def test_spot_order_across_pages_with_equal_timestamps(client, session_factory):
    with session_factory.begin() as db:
        db.execute(
            insert(Spot),
            [
                {
                    "id": number,
                    "name": f"休憩所 {number}",
                    "category": "rest",
                    "region": "長岡市",
                    "description": "休憩",
                    "latitude": 37.5,
                    "longitude": 138.8,
                    "created_at": datetime(2026, 1, 1 if number % 2 else 2),
                }
                for number in range(1, 36)
            ],
        )
    ids = []
    for offset in (0, 16, 32):
        response = client.get("/v1/spots", params={"offset": offset, "limit": 16})
        assert response.status_code == 200
        ids.extend(spot["id"] for spot in response.json())
    assert ids == [*range(34, 0, -2), *range(35, 0, -2)]
