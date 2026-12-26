from alembic import context
from sqlalchemy import Connection

from app.config import Settings
from app.db import build_engine
from app.models import Base

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=Settings().database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def migrate_sqlite(connection: Connection) -> None:
    # Batch ALTER rebuilds referenced tables. Keep the existing rows and validate
    # the finished schema before committing the change.
    connection.exec_driver_sql("PRAGMA foreign_keys = OFF")
    connection.commit()
    with connection.begin():
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        context.configure(connection=connection, target_metadata=target_metadata)
        context.run_migrations()
        with connection.exec_driver_sql("PRAGMA foreign_key_check") as violations:
            if violations.first() is not None:
                raise RuntimeError("SQLite migration would violate a foreign key constraint.")


def run_migrations_online() -> None:
    engine = build_engine(Settings().database_url)
    try:
        with engine.connect() as connection:
            if connection.dialect.name == "sqlite":
                migrate_sqlite(connection)
            else:
                context.configure(connection=connection, target_metadata=target_metadata)
                with context.begin_transaction():
                    context.run_migrations()
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
