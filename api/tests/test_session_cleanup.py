from datetime import timedelta

from sqlalchemy import select

from app.models import SessionToken, User, utcnow
from app.session_cleanup import purge_expired_sessions


def test_cleanup_is_bounded_and_preserves_active_sessions(
    client, session_factory, create_test_user
) -> None:
    cutoff = utcnow()
    active_headers = create_test_user(username="active_rider")
    with session_factory.begin() as db:
        dormant = User(username="dormant_rider", display_name="Dormant rider")
        db.add(dormant)
        db.flush()
        dormant_id = dormant.id
        db.add_all(
            [
                SessionToken(token_hash=f"{number:064x}", user_id=dormant_id, expires_at=expiry)
                for number, expiry in enumerate(
                    (
                        cutoff,
                        cutoff - timedelta(days=5),
                        cutoff - timedelta(days=1),
                        cutoff + timedelta(microseconds=1),
                    )
                )
            ]
        )

    def dormant_expiries():
        with session_factory() as db:
            return db.scalars(
                select(SessionToken.expires_at)
                .where(SessionToken.user_id == dormant_id)
                .order_by(SessionToken.expires_at)
            ).all()

    assert purge_expired_sessions(session_factory, cutoff=cutoff, batch_size=2, max_batches=1) == 2
    assert dormant_expiries() == [cutoff, cutoff + timedelta(microseconds=1)]
    assert purge_expired_sessions(session_factory, cutoff=cutoff, batch_size=1) == 1
    assert purge_expired_sessions(session_factory, cutoff=cutoff) == 0
    assert dormant_expiries() == [cutoff + timedelta(microseconds=1)]
    assert client.get("/v1/me", headers=active_headers).status_code == 200
    with session_factory() as db:
        assert db.get(User, dormant_id) is not None
