import hashlib
import secrets
from datetime import timedelta
from math import ceil
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import Database
from .mailer import MailDeliveryError, send_sign_in_link
from .models import AuthLink, AuthRateLimit, SessionToken, User, utcnow

router = APIRouter(tags=["auth"])
bearer = HTTPBearer(auto_error=False)

Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
AuthSettings = Annotated[Settings, Depends(get_settings)]

SIGN_IN = "sign_in"
LINK_EMAIL = "link_email"
REGISTER = "register"
MAIL_RATE_WINDOW = timedelta(minutes=10)
MAIL_PER_IP_LIMIT = 20
MAIL_PER_EMAIL_LIMIT = 3
AUTH_CLEANUP_BATCH_SIZE = 100
RATE_BUCKET_RETENTION = timedelta(days=1)


class EmailInput(BaseModel):
    email: EmailStr = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, email: str) -> str:
        return email.lower()


class VerifyInput(BaseModel):
    token: str = Field(min_length=1, max_length=256)


class RegisterInput(BaseModel):
    registration_ticket: str = Field(min_length=1, max_length=256)
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-z0-9][a-z0-9_-]+$")
    display_name: str = Field(min_length=1, max_length=50)
    registration_code: str | None = Field(default=None, max_length=128)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("display_name", mode="before")
    @classmethod
    def strip_display_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    display_name: str


class AccountPublic(UserPublic):
    has_email: bool

    @classmethod
    def for_user(cls, user: User) -> "AccountPublic":
        return cls(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
            has_email=user.email is not None,
        )


class TokenResponse(BaseModel):
    token: str
    user: AccountPublic


class RegistrationTicketResponse(BaseModel):
    registration_ticket: str


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def unauthorized(detail: str = "Authentication required") -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def optional_user(credentials: Credentials, db: Database) -> User | None:
    if credentials is None:
        return None

    user = db.scalar(
        select(User)
        .join(SessionToken, SessionToken.user_id == User.id)
        .where(
            SessionToken.token_hash == token_digest(credentials.credentials),
            SessionToken.expires_at > utcnow(),
        )
    )
    if user is None:
        raise unauthorized("Invalid or expired session")
    return user


def current_user(user: Annotated[User | None, Depends(optional_user)]) -> User:
    if user is None:
        raise unauthorized()
    return user


def issue_session(db: Session, user_id: int, lifetime_hours: int) -> str:
    now = utcnow()
    expired = db.scalars(
        select(SessionToken.id).where(
            SessionToken.user_id == user_id,
            SessionToken.expires_at <= now,
        )
    ).all()
    if expired:
        db.execute(delete(SessionToken).where(SessionToken.id.in_(expired)))
    token = secrets.token_urlsafe(32)
    db.add(
        SessionToken(
            token_hash=token_digest(token),
            user_id=user_id,
            expires_at=now + timedelta(hours=lifetime_hours),
        )
    )
    return token


def complete_sign_in(db: Session, user: User, settings: Settings) -> TokenResponse:
    token = issue_session(db, user.id, settings.session_ttl_hours)
    response = TokenResponse(token=token, user=AccountPublic.for_user(user))
    db.commit()
    return response


def throttle(db: Session, key: str, limit: int, window: timedelta) -> None:
    now = utcnow()
    digest = token_digest(key)
    entry = {"key": digest, "window_started_at": now, "attempts": 0}
    if db.get_bind().dialect.name == "sqlite":
        insertion = sqlite_insert(AuthRateLimit).values(**entry)
        db.execute(insertion.on_conflict_do_nothing(index_elements=[AuthRateLimit.key]))
    else:
        insertion = mysql_insert(AuthRateLimit).values(**entry)
        db.execute(insertion.on_duplicate_key_update(key=AuthRateLimit.key))

    bucket = db.scalars(
        select(AuthRateLimit).where(AuthRateLimit.key == digest).with_for_update()
    ).one()
    remaining = (bucket.window_started_at + window - now).total_seconds()
    if remaining <= 0:
        bucket.window_started_at = now
        bucket.attempts = 0
    elif bucket.attempts >= limit:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many requests",
            headers={"Retry-After": str(ceil(remaining))},
        )
    bucket.attempts += 1


def prune_expired_auth(db: Session) -> None:
    now = utcnow()
    stale_bucket = AuthRateLimit.window_started_at <= now - RATE_BUCKET_RETENTION
    stale_keys = db.scalars(
        select(AuthRateLimit.key)
        .where(stale_bucket)
        .order_by(AuthRateLimit.window_started_at)
        .limit(AUTH_CLEANUP_BATCH_SIZE)
    ).all()
    if stale_keys:
        db.execute(delete(AuthRateLimit).where(AuthRateLimit.key.in_(stale_keys), stale_bucket))

    expired_link = AuthLink.expires_at <= now
    expired_ids = db.scalars(
        select(AuthLink.id)
        .where(expired_link)
        .order_by(AuthLink.expires_at)
        .limit(AUTH_CLEANUP_BATCH_SIZE)
    ).all()
    if expired_ids:
        db.execute(delete(AuthLink).where(AuthLink.id.in_(expired_ids), expired_link))
    db.commit()


def create_link(
    db: Session, settings: Settings, email: str, purpose: str, user_id: int | None = None
) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        AuthLink(
            token_digest=token_digest(token),
            email=email,
            purpose=purpose,
            user_id=user_id,
            expires_at=utcnow() + timedelta(minutes=settings.magic_link_ttl_minutes),
        )
    )
    return token


def deliver_link(
    db: Session,
    settings: Settings,
    request: Request,
    email: str,
    purpose: str,
    user_id: int | None = None,
) -> Response:
    prune_expired_auth(db)
    peer = request.client.host if request.client else "unknown"
    throttle(db, f"mail:email:{email}", MAIL_PER_EMAIL_LIMIT, MAIL_RATE_WINDOW)
    throttle(db, f"mail:ip:{peer}", MAIL_PER_IP_LIMIT, MAIL_RATE_WINDOW)
    token = create_link(db, settings, email, purpose, user_id)
    db.commit()
    try:
        send_sign_in_link(settings, email, token)
    except MailDeliveryError:
        db.execute(
            delete(AuthLink).where(
                AuthLink.token_digest == token_digest(token),
                AuthLink.consumed_at.is_(None),
            )
        )
        db.commit()
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Email temporarily unavailable"
        ) from None
    return Response(status_code=status.HTTP_202_ACCEPTED)


def invalid_link() -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired link")


def read_link(db: Session, token: str, purposes: tuple[str, ...]) -> AuthLink:
    link = db.scalar(
        select(AuthLink).where(
            AuthLink.token_digest == token_digest(token),
            AuthLink.purpose.in_(purposes),
            AuthLink.consumed_at.is_(None),
            AuthLink.expires_at > utcnow(),
        )
    )
    if link is None:
        raise invalid_link()
    return link


def consume_link(db: Session, link: AuthLink) -> None:
    now = utcnow()
    result = db.execute(
        update(AuthLink)
        .where(AuthLink.id == link.id, AuthLink.consumed_at.is_(None), AuthLink.expires_at > now)
        .values(consumed_at=now)
    )
    if result.rowcount != 1:
        raise invalid_link()


@router.post("/auth/email/request", status_code=status.HTTP_202_ACCEPTED)
def request_email(
    payload: EmailInput, request: Request, db: Database, settings: AuthSettings
) -> Response:
    return deliver_link(db, settings, request, payload.email, SIGN_IN)


@router.post("/auth/email/link", status_code=status.HTTP_202_ACCEPTED)
def request_email_link(
    payload: EmailInput,
    request: Request,
    db: Database,
    settings: AuthSettings,
    user: Annotated[User, Depends(current_user)],
) -> Response:
    if user.email is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "An email address is already linked")
    return deliver_link(db, settings, request, payload.email, LINK_EMAIL, user.id)


def bind_legacy_email(db: Session, user: User, link: AuthLink, settings: Settings) -> TokenResponse:
    # Write the account first to match the lock order of account deletion.
    try:
        result = db.execute(
            update(User).where(User.id == user.id, User.email.is_(None)).values(email=link.email)
        )
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Email address already in use") from exc
    if result.rowcount != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "An email address is already linked")
    consume_link(db, link)
    return complete_sign_in(db, user, settings)


@router.post("/auth/email/verify")
def verify_email(
    payload: VerifyInput, db: Database, settings: AuthSettings, credentials: Credentials
) -> TokenResponse | RegistrationTicketResponse:
    if db.get_bind().dialect.name in {"mysql", "mariadb"}:
        # Let the conditional writes see the latest committed row after waiting for a lock.
        db.connection(execution_options={"isolation_level": "READ COMMITTED"})
    link = read_link(db, payload.token, (SIGN_IN, LINK_EMAIL))
    if link.purpose == LINK_EMAIL:
        user = optional_user(credentials, db)
        if user is None:
            raise unauthorized()
        if user.id != link.user_id:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Sign in to the account that requested this link"
            )
        return bind_legacy_email(db, user, link, settings)

    consume_link(db, link)
    user = db.scalar(select(User).where(User.email == link.email).with_for_update())
    if user is not None:
        return complete_sign_in(db, user, settings)

    ticket = create_link(db, settings, link.email, REGISTER)
    db.commit()
    return RegistrationTicketResponse(registration_ticket=ticket)


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterInput, db: Database, settings: AuthSettings) -> TokenResponse:
    link = read_link(db, payload.registration_ticket, (REGISTER,))
    invite = settings.registration_code
    if invite and not secrets.compare_digest(
        (payload.registration_code or "").encode(), invite.encode()
    ):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Invalid registration code")

    consume_link(db, link)
    user = User(username=payload.username, display_name=payload.display_name, email=link.email)
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Email address or username already in use"
        ) from exc
    return complete_sign_in(db, user, settings)


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(credentials: Credentials, db: Database) -> None:
    if credentials is not None:
        db.execute(
            delete(SessionToken).where(
                SessionToken.token_hash == token_digest(credentials.credentials)
            )
        )
        db.commit()


@router.post("/auth/logout-others", status_code=status.HTTP_204_NO_CONTENT)
def logout_others(credentials: Credentials, db: Database) -> None:
    if credentials is None:
        raise unauthorized()

    # Validate and lock the calling session until its siblings have been removed.
    digest = token_digest(credentials.credentials)
    user_id = db.scalar(
        select(SessionToken.user_id)
        .where(SessionToken.token_hash == digest, SessionToken.expires_at > utcnow())
        .with_for_update()
    )
    if user_id is None:
        raise unauthorized("Invalid or expired session")
    db.execute(
        delete(SessionToken).where(
            SessionToken.user_id == user_id,
            SessionToken.token_hash != digest,
        )
    )
    db.commit()


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)]) -> AccountPublic:
    return AccountPublic.for_user(user)


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(user: Annotated[User, Depends(current_user)], db: Database) -> None:
    db.delete(user)
    db.commit()
