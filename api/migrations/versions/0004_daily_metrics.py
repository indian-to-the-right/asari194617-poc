"""Store anonymous product counts by day and action."""

import sqlalchemy as sa
from alembic import op

revision = "0004_daily_metrics"
down_revision = "0003_spot_order_index"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "daily_metrics",
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("metric", sa.String(32), primary_key=True),
        sa.Column("total", sa.BigInteger(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("daily_metrics")
