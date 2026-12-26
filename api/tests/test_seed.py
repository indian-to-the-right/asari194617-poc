import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.models import Post, SeedRun, Spot, User
from app.seed import POSTS, RIDERS, SEED_NAME, SPOTS, seed


def test_seed_is_visible_and_preserves_changes_on_rerun(client, session_factory):
    with session_factory() as session:
        assert seed(session)

    spots = client.get("/v1/spots").json()
    assert {spot["category"] for spot in spots} == {"viewpoint", "rest", "cafe", "onsen"}
    assert len(spots) == len(SPOTS)
    assert len(client.get("/v1/posts").json()) == len(POSTS)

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
                password_hash="existing-hash",
            )
        )

    with session_factory() as session:
        with pytest.raises(IntegrityError):
            seed(session)

        assert session.get(SeedRun, SEED_NAME) is None
        assert session.scalars(select(Spot)).all() == []
        assert session.scalars(select(Post)).all() == []
        assert session.scalar(select(User.display_name)) == "先に登録した利用者"
