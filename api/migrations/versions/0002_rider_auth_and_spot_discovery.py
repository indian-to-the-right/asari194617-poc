"""Add passwordless authentication and spot discovery metadata.

Revision ID: 0002
Revises: 0001
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import mysql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

utc_datetime = sa.DateTime().with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb")
email_type = sa.String(254).with_variant(
    mysql.VARCHAR(254, charset="utf8mb4", collation="utf8mb4_bin"), "mysql", "mariadb"
)
seed_authors = (
    ("sample_nao", "ナオ（サンプル）", "ナオ"),
    ("sample_miki", "ミキ（サンプル）", "ミキ"),
    ("sample_kei", "ケイ（サンプル）", "ケイ"),
)


def upgrade() -> None:
    with op.batch_alter_table("users") as users:
        users.add_column(sa.Column("email", email_type, nullable=True))
        users.add_column(sa.Column("passkey_user_handle", sa.String(64), nullable=True))
        users.alter_column("password_hash", existing_type=sa.String(255), nullable=True)
        users.create_unique_constraint("uq_users_email", ["email"])
        users.create_unique_constraint("uq_users_passkey_user_handle", ["passkey_user_handle"])
    op.add_column("spots", sa.Column("google_place_id", sa.String(255), nullable=True))

    op.create_table(
        "auth_links",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("token_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("expires_at", utc_datetime, nullable=False),
        sa.Column("consumed_at", utc_datetime),
    )
    op.create_index("ix_auth_links_expires_at", "auth_links", ["expires_at"])
    op.create_index("ix_auth_links_user_id", "auth_links", ["user_id"])

    op.create_table(
        "auth_rate_limits",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("window_started_at", utc_datetime, nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
    )
    op.create_index(
        "ix_auth_rate_limits_window_started_at", "auth_rate_limits", ["window_started_at"]
    )

    op.create_table(
        "passkey_challenges",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("challenge_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("expires_at", utc_datetime, nullable=False),
        sa.Column("consumed_at", utc_datetime),
    )
    op.create_index("ix_passkey_challenges_expires_at", "passkey_challenges", ["expires_at"])
    op.create_index("ix_passkey_challenges_user_id", "passkey_challenges", ["user_id"])

    op.create_table(
        "passkey_credentials",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("credential_id_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("credential_id", sa.LargeBinary(1024), nullable=False),
        sa.Column("public_key", sa.LargeBinary(2048), nullable=False),
        sa.Column("sign_count", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.String(80)),
        sa.Column("transports", sa.JSON()),
        sa.Column("created_at", utc_datetime, nullable=False),
        sa.Column("last_used_at", utc_datetime),
    )
    op.create_index("ix_passkey_credentials_user_id", "passkey_credentials", ["user_id"])

    op.create_table(
        "search_terms",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("term", sa.String(120), nullable=False, unique=True),
        sa.Column("count", sa.Integer(), nullable=False),
    )
    op.create_table(
        "photo_usage",
        sa.Column("month", sa.String(7), primary_key=True),
        sa.Column("requests", sa.Integer(), nullable=False),
    )

    users = sa.table(
        "users", sa.column("username"), sa.column("display_name"), sa.column("password_hash")
    )
    runs = sa.table("seed_runs", sa.column("name"))
    seeded = (
        sa.select(runs.c.name).where(runs.c.name == op.inline_literal("niigata-beta-v1")).exists()
    )
    mysql_connection = op.get_context().dialect.name in {"mysql", "mariadb"}
    for username, previous_name, display_name in seed_authors:
        screen_name = op.inline_literal(previous_name)
        existing_name = users.c.display_name
        if mysql_connection:
            # The installation-wide collation may treat similar strings as equal.
            screen_name = sa.cast(screen_name, mysql.BINARY)
            existing_name = sa.cast(existing_name, mysql.BINARY)
        op.execute(
            users.update()
            .where(
                seeded,
                users.c.username == op.inline_literal(username),
                existing_name == screen_name,
            )
            .values(display_name=op.inline_literal(display_name), password_hash=None)
        )


def downgrade() -> None:
    # Reverting the schema would discard verified identities and credentials.
    raise RuntimeError("Restore a pre-migration snapshot to downgrade passwordless authentication.")
