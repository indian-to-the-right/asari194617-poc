from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from .config import Settings
from .db import build_engine, build_session_factory
from .models import SessionToken, utcnow

BATCH_SIZE = 500
MAX_BATCHES = 20


def purge_expired_sessions(
    sessions: sessionmaker[Session],
    *,
    cutoff: datetime,
    batch_size: int = BATCH_SIZE,
    max_batches: int = MAX_BATCHES,
) -> int:
    """Delete expired rows in short transactions using the expiry index."""
    deleted = 0
    for _ in range(max_batches):
        with sessions.begin() as db:
            ids = db.scalars(
                select(SessionToken.id)
                .where(SessionToken.expires_at <= cutoff)
                .order_by(SessionToken.expires_at, SessionToken.id)
                .limit(batch_size)
            ).all()
            if not ids:
                break
            result = db.execute(
                delete(SessionToken).where(
                    SessionToken.id.in_(ids),
                    SessionToken.expires_at <= cutoff,
                )
            )
        deleted += result.rowcount
        if len(ids) < batch_size:
            break
    return deleted


def main() -> None:
    engine = build_engine(Settings().database_url)
    try:
        deleted = purge_expired_sessions(build_session_factory(engine), cutoff=utcnow())
    except SQLAlchemyError:
        raise SystemExit("Expired session cleanup failed.") from None
    finally:
        engine.dispose()
    print(f"expired_sessions_deleted={deleted}")


if __name__ == "__main__":
    main()
