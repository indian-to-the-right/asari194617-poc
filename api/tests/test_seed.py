import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app import seed as seed_module
from app.models import Post, SearchTerm, SeedRun, Spot, User
from app.seed import (
    PLACE_ID_SEED_NAME,
    POSTS,
    RIDERS,
    SEARCH_SEED_NAME,
    SEARCH_TERMS,
    SEED_NAME,
    SPOTS,
    seed,
)


def test_seed_is_visible_and_preserves_changes_on_rerun(client, session_factory):
    with session_factory() as session:
        assert seed(session)
        spots = session.scalars(select(Spot).order_by(Spot.id)).all()
        assert [(spot.name, spot.region, spot.google_place_id) for spot in spots] == [
            (fixture["name"], fixture["region"], fixture["google_place_id"]) for fixture in SPOTS
        ]

    spots = client.get("/v1/spots").json()
    assert {spot["category"] for spot in spots} == {"viewpoint", "rest", "cafe", "onsen"}
    assert len(spots) == len(SPOTS)
    posts = client.get("/v1/posts").json()
    assert len(posts) == len(POSTS)
    assert {post["author"]["display_name"] for post in posts} == {"ナオ", "ミキ", "ケイ"}

    with session_factory.begin() as session:
        removed_rider = session.scalar(select(User).where(User.username == "sample_nao"))
        assert removed_rider is not None
        session.delete(removed_rider)
        changed_spot = session.scalar(select(Spot).where(Spot.name == "角田浜"))
        assert changed_spot is not None
        changed_spot.description = "現地の案内を確認してください。"

    with session_factory() as session:
        assert not seed(session)
        assert session.scalar(select(func.count()).select_from(User)) == len(RIDERS) - 1
        assert session.scalar(select(func.count()).select_from(Post)) == len(POSTS) - 2
        assert (
            session.scalar(select(Spot.description).where(Spot.name == "角田浜"))
            == "現地の案内を確認してください。"
        )


def test_same_name_spots_keep_their_own_posts_and_ids_on_rerun(session_factory, monkeypatch):
    beach = SPOTS[0]
    other = {**beach, "key": "other-beach", "region": "別の地域", "google_place_id": None}
    new_post = (2, "sample_nao", other["key"], "同じ名前の別の浜に立ち寄りました。")
    monkeypatch.setattr(seed_module, "SPOTS", (*SPOTS, other))
    monkeypatch.setattr(seed_module, "POSTS", (*POSTS, new_post))

    with session_factory() as session:
        assert seed(session)
        spots = session.scalars(select(Spot).where(Spot.name == beach["name"])).all()
        assert len(spots) == 2
        ids = {spot.region: spot.id for spot in spots}
        posts = dict(session.execute(select(Post.body, Post.spot_id)).tuples().all())
        assert posts[POSTS[0][3]] == ids[beach["region"]]
        assert posts[new_post[3]] == ids[other["region"]]
        assert posts[POSTS[-1][3]] is None

    with session_factory() as session:
        assert not seed(session)
        assert session.scalar(select(func.count()).select_from(Spot)) == len(SPOTS) + 1
        assert session.scalar(select(func.count()).select_from(Post)) == len(POSTS) + 1
        assert dict(session.execute(select(Post.body, Post.spot_id)).tuples().all()) == posts


def test_duplicate_spot_keys_roll_back_the_entire_seed(session_factory, monkeypatch):
    duplicate = {**SPOTS[0], "name": "別の浜"}
    monkeypatch.setattr(seed_module, "SPOTS", (*SPOTS, duplicate))

    with session_factory() as session:
        with pytest.raises(ValueError, match="Duplicate spot fixture key: kakudahama"):
            seed(session)

        for model in (SeedRun, Spot, Post, User, SearchTerm):
            assert session.scalar(select(func.count()).select_from(model)) == 0


def test_seed_rolls_back_if_a_reserved_username_already_exists(session_factory):
    with session_factory.begin() as session:
        session.add(
            User(
                username="sample_nao",
                display_name="先に登録した利用者",
            )
        )

    with session_factory() as session:
        with pytest.raises(IntegrityError):
            seed(session)

        assert session.get(SeedRun, SEED_NAME) is None
        assert session.get(SeedRun, SEARCH_SEED_NAME) is None
        assert session.scalars(select(Spot)).all() == []
        assert session.scalars(select(Post)).all() == []
        assert session.scalar(select(User.display_name)) == "先に登録した利用者"


def test_seed_suggestions_have_matching_spots(client, session_factory):
    with session_factory() as session:
        assert seed(session)
        counts = dict(session.execute(select(SearchTerm.term, SearchTerm.count)).tuples().all())
        assert counts == SEARCH_TERMS

    suggestions = client.get("/v1/spots/search-suggestions").json()["popular"]
    assert suggestions == list(SEARCH_TERMS)
    for term in suggestions:
        response = client.get("/v1/spots", params={"q": term})
        assert response.status_code == 200
        assert response.json(), term


def test_existing_database_gets_suggestions_without_replacing_saved_counts(session_factory):
    with session_factory.begin() as session:
        session.add(SeedRun(name=SEED_NAME))
        session.add(SearchTerm(term="角田浜", count=99))

    with session_factory() as session:
        assert seed(session)
        assert session.get(SeedRun, SEARCH_SEED_NAME) is not None
        assert session.scalars(select(Spot)).all() == []
        terms = {row.term: row for row in session.scalars(select(SearchTerm))}
        assert set(terms) == set(SEARCH_TERMS)
        assert terms["角田浜"].count == 99
        session.delete(terms["八方台"])
        session.commit()

        assert not seed(session)
        assert session.scalar(select(SearchTerm.count).where(SearchTerm.term == "角田浜")) == 99
        assert session.scalar(select(SearchTerm).where(SearchTerm.term == "八方台")) is None


def test_existing_database_fills_only_exact_unambiguous_spots_without_a_place_id(session_factory):
    fixtures = [
        {
            field: value
            for field, value in fixture.items()
            if field not in {"key", "google_place_id"}
        }
        for fixture in SPOTS
    ]
    beach, road_station, cafe, onsen, forest = fixtures
    with session_factory.begin() as session:
        session.add_all(
            [
                SeedRun(name=SEED_NAME),
                SeedRun(name=SEARCH_SEED_NAME),
                Spot(**beach),
                Spot(**road_station, google_place_id="operator-managed-id"),
                Spot(**{**cafe, "description": "施設情報を更新しました。"}),
                Spot(**onsen),
                Spot(**onsen),
            ]
        )

    with session_factory() as session:
        assert seed(session)
        assert session.get(SeedRun, PLACE_ID_SEED_NAME) is not None
        spots = session.scalars(select(Spot).order_by(Spot.id)).all()
        assert [(spot.name, spot.google_place_id) for spot in spots] == [
            (beach["name"], SPOTS[0]["google_place_id"]),
            (road_station["name"], "operator-managed-id"),
            (cafe["name"], None),
            (onsen["name"], None),
            (onsen["name"], None),
        ]
        assert all(spot.name != forest["name"] for spot in spots)
        spots[0].google_place_id = None
        session.commit()

        assert not seed(session)
        assert (
            session.scalar(select(Spot.google_place_id).where(Spot.name == beach["name"])) is None
        )
