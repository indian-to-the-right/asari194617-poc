from collections.abc import Iterator, Mapping
from math import cos, sin
from sqlite3 import SQLITE_CONSTRAINT_PRIMARYKEY
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.dialects.mysql import insert as insert_mysql
from sqlalchemy.dialects.sqlite import insert as insert_sqlite
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from .models import Base, Favorite, PostLike


def build_engine(database_url: str) -> Engine:
    url = make_url(database_url)
    if url.get_backend_name() != "sqlite":
        return create_engine(url, pool_pre_ping=True, pool_recycle=1800, hide_parameters=True)

    use_memory_database = url.database in (None, "", ":memory:")
    engine = create_engine(
        url,
        connect_args={"check_same_thread": False},
        poolclass=StaticPool if use_memory_database else None,
        hide_parameters=True,
    )

    @event.listens_for(engine, "connect")
    def configure_sqlite(connection, _record):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.close()
        # SQLite builds may omit SQL math functions. Match MariaDB's nearby predicates.
        connection.create_function("sin", 1, sin, deterministic=True)
        connection.create_function("cos", 1, cos, deterministic=True)

    return engine


def build_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def get_db(request: Request) -> Iterator[Session]:
    with request.app.state.session_factory() as session:
        yield session


Database = Annotated[Session, Depends(get_db)]


def insert_if_absent(
    db: Session, model: type[Base], *, values: Mapping[str, int | str], key_column: str
) -> None:
    """Insert a row or preserve the existing row when its key already exists."""
    if db.get_bind().dialect.name == "sqlite":
        statement = insert_sqlite(model).values(**values).on_conflict_do_nothing()
    else:
        statement = (
            insert_mysql(model)
            .values(**values)
            .on_duplicate_key_update({key_column: values[key_column]})
        )
    db.execute(statement)


def get_reaction_db(db: Database) -> Session:
    # Set the isolation level before current_user reads the session. MariaDB may
    # reject a concurrent retry against an older REPEATABLE READ snapshot (1020).
    if db.get_bind().dialect.name in {"mysql", "mariadb"}:
        db.connection(execution_options={"isolation_level": "READ COMMITTED"})
    return db


ReactionDatabase = Annotated[Session, Depends(get_reaction_db)]


def commit_reaction(db: Session, reaction: Favorite | PostLike) -> bool:
    """Commit a single reaction, distinguishing a new row from an idempotent retry."""
    # MariaDB with CLIENT_FOUND_ROWS reports 1 for both an insert and a no-op upsert.
    # Let the primary key arbitrate concurrent attempts without a read-before-write race.
    db.add(reaction)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if (
            getattr(error.orig, "sqlite_errorcode", None) == SQLITE_CONSTRAINT_PRIMARYKEY
            or error.orig.args[0] == 1062  # MariaDB duplicate key
        ):
            return False
        raise
    return True
