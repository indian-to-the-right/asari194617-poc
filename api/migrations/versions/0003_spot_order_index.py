"""Support newest-first spot lists without sorting the entire table.

Revision ID: 0003_spot_order_index
Revises: 0002
"""

from alembic import op

revision = "0003_spot_order_index"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_spots_created_at_id", "spots", ["created_at", "id"])


def downgrade() -> None:
    op.drop_index("ix_spots_created_at_id", table_name="spots")
