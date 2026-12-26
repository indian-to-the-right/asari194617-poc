"""Index geographic searches.

Revision ID: 0005_spot_location_index
Revises: 0004_daily_metrics
"""

from alembic import op

revision = "0005_spot_location_index"
down_revision = "0004_daily_metrics"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_spots_latitude_longitude", "spots", ["latitude", "longitude"])


def downgrade() -> None:
    op.drop_index("ix_spots_latitude_longitude", table_name="spots")
