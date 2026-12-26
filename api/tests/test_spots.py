import pytest
from sqlalchemy import select

from app.models import Post, SearchTerm, Spot


@pytest.fixture
def spot_ids(session_factory) -> dict[str, int]:
    with session_factory() as db:
        spots = {
            "lookout": Spot(
                name="夕日の展望台",
                category="viewpoint",
                region="柏崎市",
                description="日本海を見渡せます。",
                latitude=37.36,
                longitude=138.53,
                parking="駐車場があります。",
                illustration="coast",
                google_place_id="known-lookout-place",
            ),
            "cafe": Spot(
                name="Rider's Cafe",
                category="cafe",
                region="長岡市",
                description="米粉100%のケーキを出します。",
                latitude=37.44,
                longitude=138.83,
                parking=None,
                illustration=None,
            ),
            "rest": Spot(
                name="道の駅",
                category="rest",
                region="長岡市",
                description="バイクを停めて休めます。",
                latitude=37.5,
                longitude=138.8,
            ),
        }
        db.add_all(spots.values())
        db.flush()
        ids = {name: spot.id for name, spot in spots.items()}
        db.commit()
        return ids


def test_list_spots_search_filters_and_paginates(client, spot_ids):
    response = client.get("/v1/spots")
    assert response.status_code == 200
    spots = response.json()
    assert [spot["id"] for spot in spots] == list(reversed(spot_ids.values()))
    assert all(not spot["saved"] and spot["post_count"] == 0 for spot in spots)
    assert all(spot["created_at"].endswith("Z") for spot in spots)

    response = client.get("/v1/spots", params={"region": " 長岡市 ", "category": "cafe"})
    assert [spot["id"] for spot in response.json()] == [spot_ids["cafe"]]

    response = client.get("/v1/spots", params={"limit": 1, "offset": 1})
    assert [spot["id"] for spot in response.json()] == [spot_ids["cafe"]]

    for keyword in ("  rider ", "100%", "%"):
        response = client.get("/v1/spots", params={"q": keyword})
        assert [spot["id"] for spot in response.json()] == [spot_ids["cafe"]]

    response = client.get("/v1/spots", params={"q": "_"})
    assert response.json() == []

    response = client.get("/v1/spots", params={"q": "ｶﾌｪ"})
    assert [spot["id"] for spot in response.json()] == [spot_ids["cafe"]]


@pytest.mark.parametrize(
    "params",
    [
        {"category": "unknown"},
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
        {"offset": 10_001},
        {"q": "a" * 121},
    ],
)
def test_list_rejects_invalid_filters(client, params):
    assert client.get("/v1/spots", params=params).status_code == 422


def test_spot_detail_counts_posts(client, auth_header, session_factory, spot_ids):
    user_id = client.get("/v1/me", headers=auth_header).json()["id"]
    spot_id = spot_ids["lookout"]
    with session_factory() as db:
        db.add(Post(body="夕方に寄りました。", user_id=user_id, spot_id=spot_id))
        db.commit()

    response = client.get(f"/v1/spots/{spot_id}")
    assert response.status_code == 200
    spot = response.json()
    assert spot["name"] == "夕日の展望台"
    assert spot["region"] == "柏崎市"
    assert spot["description"] == "日本海を見渡せます。"
    assert spot["illustration"] == "coast"
    assert spot["parking"] == "駐車場があります。"
    assert spot["latitude"] == 37.36
    assert spot["longitude"] == 138.53
    assert spot["post_count"] == 1
    assert spot["has_photo"] is False
    assert "google_place_id" not in spot
    assert client.get("/v1/spots/999999").status_code == 404
    assert client.get("/v1/spots/0").status_code == 422
    assert client.get("/v1/spots/9223372036854775808").status_code == 422


def test_spot_photo_availability_requires_config_and_place_id(client, spot_ids, monkeypatch):
    settings = client.app.state.settings
    spot_path = f"/v1/spots/{spot_ids['lookout']}"
    monkeypatch.setattr(settings, "google_places_api_key", None)
    monkeypatch.setattr(settings, "google_places_monthly_request_limit", 2)
    assert client.get(spot_path).json()["has_photo"] is False

    monkeypatch.setattr(settings, "google_places_api_key", "test-places-key")
    monkeypatch.setattr(settings, "google_places_monthly_request_limit", 0)
    assert client.get(spot_path).json()["has_photo"] is False

    monkeypatch.setattr(settings, "google_places_monthly_request_limit", 1)
    assert client.get(spot_path).json()["has_photo"] is False

    monkeypatch.setattr(settings, "google_places_monthly_request_limit", 2)
    assert client.get(spot_path).json()["has_photo"] is True
    spots = client.get("/v1/spots").json()
    assert [spot["id"] for spot in spots if spot["has_photo"]] == [spot_ids["lookout"]]


def test_favorites_require_sign_in(client, spot_ids):
    path = f"/v1/spots/{spot_ids['cafe']}/favorite"
    assert client.put(path).status_code == 401
    assert client.delete(path).status_code == 401
    response = client.get("/v1/spots", params={"saved": True})
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "Bearer"


def test_favorites_are_private_and_idempotent(client, auth_header, spot_ids):
    spot_id = spot_ids["cafe"]
    spot_path = f"/v1/spots/{spot_id}"
    favorites = f"{spot_path}/favorite"
    assert client.delete(favorites, headers=auth_header).status_code == 204
    for _ in range(2):
        response = client.put(favorites, headers=auth_header)
        assert response.status_code == 204
        assert response.content == b""

    saved = client.get("/v1/spots", headers=auth_header, params={"saved": True}).json()
    assert [(spot["id"], spot["saved"]) for spot in saved] == [(spot_id, True)]
    assert client.get(spot_path, headers=auth_header).json()["saved"] is True
    assert client.get(spot_path).json()["saved"] is False

    for _ in range(2):
        assert client.delete(favorites, headers=auth_header).status_code == 204

    assert client.get(spot_path, headers=auth_header).json()["saved"] is False
    assert client.get("/v1/spots", headers=auth_header, params={"saved": True}).json() == []


def test_favorites_require_existing_spot(client, auth_header):
    path = "/v1/spots/999999/favorite"
    assert client.put(path, headers=auth_header).status_code == 404
    assert client.delete(path, headers=auth_header).status_code == 404


def test_search_suggestions_are_ranked_and_bounded(client, session_factory):
    path = "/v1/spots/search-suggestions"
    assert client.get(path).json() == {"popular": []}
    with session_factory() as db:
        db.add_all(SearchTerm(term=f"候補 {number}", count=1) for number in range(9))
        db.add(SearchTerm(term="角田浜", count=2))
        db.commit()

    response = client.get(path)
    assert response.status_code == 200
    assert response.json() == {"popular": ["角田浜", *(f"候補 {number}" for number in range(7))]}


def test_search_events_only_count_curated_matches(client, session_factory):
    with session_factory() as db:
        db.add_all(
            [
                SearchTerm(term="道の駅", count=3),
                SearchTerm(term="Rider Cafe", count=1),
                SearchTerm(term="カフェ", count=0),
            ]
        )
        db.commit()

    path = "/v1/spots/search-events"
    for query in ("  ＲＩＤＥＲ　 cafe ", "rider CAFE", "Rider Cafe", "ｶﾌｪ"):
        response = client.post(path, json={"query": query})
        assert response.status_code == 204
        assert response.content == b""

    for query in ("新潟市中央区一番町1-2", "角田浜・道の駅", "Rider Cafe の近く", "　"):
        assert client.post(path, json={"query": query}).status_code == 204

    with session_factory() as db:
        counts = dict(db.execute(select(SearchTerm.term, SearchTerm.count)).tuples().all())
    assert counts == {"道の駅": 3, "Rider Cafe": 4, "カフェ": 1}
    assert client.get("/v1/spots/search-suggestions").json() == {
        "popular": ["Rider Cafe", "道の駅", "カフェ"]
    }


@pytest.mark.parametrize("payload", [{}, {"query": ""}, {"query": "a" * 121}, {"query": 1}])
def test_search_event_rejects_invalid_input(client, payload):
    assert client.post("/v1/spots/search-events", json=payload).status_code == 422
