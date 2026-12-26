from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    Double,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.mysql import DATETIME, VARCHAR
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

utc_datetime = DateTime().with_variant(DATETIME(fsp=6), "mysql", "mariadb")


def utcnow() -> datetime:
    # MariaDB DATETIME and SQLite persist naive values. The API treats them as UTC.
    return datetime.now(UTC).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("email", name="uq_users_email"),
        UniqueConstraint("passkey_user_handle", name="uq_users_passkey_user_handle"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(32), unique=True)
    display_name: Mapped[str] = mapped_column(String(50))
    email: Mapped[str | None] = mapped_column(
        String(254).with_variant(
            VARCHAR(254, charset="utf8mb4", collation="utf8mb4_bin"), "mysql", "mariadb"
        )
    )
    passkey_user_handle: Mapped[str | None] = mapped_column(String(64))
    # Keep the legacy column for image rollback during the passwordless transition.
    password_hash: Mapped[str | None] = mapped_column(String(255), deferred=True)
    created_at: Mapped[datetime] = mapped_column(utc_datetime, default=utcnow)

    posts: Mapped[list["Post"]] = relationship(back_populates="user", passive_deletes="all")


class SessionToken(Base):
    __tablename__ = "session_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(utc_datetime, index=True)


class AuthLink(Base):
    __tablename__ = "auth_links"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_digest: Mapped[str] = mapped_column(String(64), unique=True)
    email: Mapped[str] = mapped_column(String(254))
    purpose: Mapped[str] = mapped_column(String(32))
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    expires_at: Mapped[datetime] = mapped_column(utc_datetime, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(utc_datetime)


class AuthRateLimit(Base):
    __tablename__ = "auth_rate_limits"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(utc_datetime, index=True)
    attempts: Mapped[int] = mapped_column(default=0)


class PasskeyCredential(Base):
    __tablename__ = "passkey_credentials"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    credential_id_hash: Mapped[str] = mapped_column(String(64), unique=True)
    credential_id: Mapped[bytes] = mapped_column(LargeBinary(1024))
    public_key: Mapped[bytes] = mapped_column(LargeBinary(2048))
    sign_count: Mapped[int] = mapped_column(BigInteger)
    name: Mapped[str | None] = mapped_column(String(80))
    transports: Mapped[list[str] | None] = mapped_column(JSON())
    created_at: Mapped[datetime] = mapped_column(utc_datetime, default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(utc_datetime)


class PasskeyChallenge(Base):
    __tablename__ = "passkey_challenges"

    id: Mapped[int] = mapped_column(primary_key=True)
    challenge_digest: Mapped[str] = mapped_column(String(64), unique=True)
    purpose: Mapped[str] = mapped_column(String(32))
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    expires_at: Mapped[datetime] = mapped_column(utc_datetime, index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(utc_datetime)


class DailyMetric(Base):
    __tablename__ = "daily_metrics"

    day: Mapped[date] = mapped_column(primary_key=True)
    metric: Mapped[str] = mapped_column(String(32), primary_key=True)
    total: Mapped[int] = mapped_column(BigInteger)


class SearchTerm(Base):
    __tablename__ = "search_terms"

    id: Mapped[int] = mapped_column(primary_key=True)
    term: Mapped[str] = mapped_column(String(120), unique=True)
    count: Mapped[int] = mapped_column(default=0)


class PhotoUsage(Base):
    __tablename__ = "photo_usage"

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    requests: Mapped[int] = mapped_column(default=0)


class Spot(Base):
    __tablename__ = "spots"
    __table_args__ = (
        CheckConstraint("latitude >= -90 AND latitude <= 90", name="spot_valid_latitude"),
        CheckConstraint("longitude >= -180 AND longitude <= 180", name="spot_valid_longitude"),
        CheckConstraint(
            "category IN ('viewpoint', 'cafe', 'rest', 'onsen')", name="spot_valid_category"
        ),
        Index("ix_spots_category_region", "category", "region"),
        Index("ix_spots_created_at_id", "created_at", "id"),
        Index("ix_spots_latitude_longitude", "latitude", "longitude"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(20))
    region: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text())
    latitude: Mapped[float] = mapped_column(Double)
    longitude: Mapped[float] = mapped_column(Double)
    parking: Mapped[str | None] = mapped_column(String(200))
    illustration: Mapped[str | None] = mapped_column(String(80))
    google_place_id: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(utc_datetime, default=utcnow)

    posts: Mapped[list["Post"]] = relationship(back_populates="spot", passive_deletes="all")


class Post(Base):
    __tablename__ = "posts"
    __table_args__ = (
        Index("ix_posts_created_at_id", "created_at", "id"),
        UniqueConstraint("user_id", "request_key", name="uq_posts_user_request_key"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    body: Mapped[str] = mapped_column(String(1000))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    spot_id: Mapped[int | None] = mapped_column(
        ForeignKey("spots.id", ondelete="SET NULL"), index=True
    )
    request_key: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(utc_datetime, default=utcnow)

    user: Mapped[User] = relationship(back_populates="posts")
    spot: Mapped[Spot | None] = relationship(back_populates="posts")


class Favorite(Base):
    __tablename__ = "favorites"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    spot_id: Mapped[int] = mapped_column(
        ForeignKey("spots.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class PostLike(Base):
    __tablename__ = "post_likes"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    post_id: Mapped[int] = mapped_column(
        ForeignKey("posts.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class PostReport(Base):
    __tablename__ = "post_reports"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    post_id: Mapped[int] = mapped_column(
        ForeignKey("posts.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    reason: Mapped[str] = mapped_column(String(400))
    created_at: Mapped[datetime] = mapped_column(utc_datetime, default=utcnow)


class SeedRun(Base):
    __tablename__ = "seed_runs"

    name: Mapped[str] = mapped_column(String(64), primary_key=True)
