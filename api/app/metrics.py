"""Best-effort daily totals. Only the metric name and calendar day cross this boundary."""

import logging
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import BackgroundTasks
from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.mysql import insert as insert_mysql
from sqlalchemy.dialects.sqlite import insert as insert_sqlite
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .models import DailyMetric

Metric = Literal["favorite_added", "favorite_removed", "like_added", "like_removed"]
JST = timezone(timedelta(hours=9))
RETENTION_DAYS = 90
logger = logging.getLogger(__name__)


def count_after_commit(tasks: BackgroundTasks, db: Session, metric: Metric) -> None:
    # Do not pass the request session, user or affected object to the background task.
    tasks.add_task(_increment, db.get_bind().engine, datetime.now(JST).date(), metric)


def _increment(engine: Engine, day: date, metric: Metric) -> None:
    table = DailyMetric.__table__
    values = {"day": day, "metric": metric, "total": 1}
    if engine.dialect.name == "sqlite":
        statement = (
            insert_sqlite(table)
            .values(**values)
            .on_conflict_do_update(
                index_elements=["day", "metric"], set_={"total": table.c.total + 1}
            )
        )
    else:
        statement = (
            insert_mysql(table).values(**values).on_duplicate_key_update(total=table.c.total + 1)
        )
    try:
        with engine.begin() as connection:
            connection.execute(statement)
            expired = table.c.day <= day - timedelta(days=RETENTION_DAYS)
            # Avoid taking range locks on MariaDB when there is nothing to prune.
            if connection.scalar(select(table.c.day).where(expired).limit(1)):
                connection.execute(delete(table).where(expired))
    except SQLAlchemyError:
        logger.warning("Daily metric unavailable: %s", metric)
