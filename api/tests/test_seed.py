import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.models import Post, SearchTerm, SeedRun, Spot, User
from app.seed import POSTS, RIDERS, SEARCH_SEED_NAME, SEARCH_TERMS, SEED_NAME, SPOTS, seed


def test_seed_is_visible_and_preserves_changes_on_rerun(client, session_factory):
    with session_factory() as session:
        assert seed(session)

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
