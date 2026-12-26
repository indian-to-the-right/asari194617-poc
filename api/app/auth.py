import hashlib
import secrets
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import Database
from .models import SessionToken, User, utcnow

router = APIRouter(tags=["auth"])
bearer = HTTPBearer(auto_error=False)
password_hasher = PasswordHash.recommended()
dummy_password_hash = password_hasher.hash(secrets.token_urlsafe(32))

Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
AuthSettings = Annotated[Settings, Depends(get_settings)]


class LoginInput(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-z0-9][a-z0-9_-]+$")
    password: str = Field(min_length=1, max_length=128)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class RegisterInput(LoginInput):
    display_name: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=8, max_length=128)
    registration_code: str | None = Field(default=None, max_length=128)

    @field_validator("display_name", mode="before")
    @classmethod
    def strip_display_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    display_name: str


class TokenResponse(BaseModel):
    token: str
    user: UserPublic


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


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


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterInput, db: Database, settings: AuthSettings) -> TokenResponse:
    invite = settings.registration_code
    if invite and not secrets.compare_digest(
        (payload.registration_code or "").encode(), invite.encode()
    ):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Invalid registration code")

    user = User(
        username=payload.username,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Username already in use") from exc

    token = issue_session(db, user.id, settings.session_ttl_hours)
    response = TokenResponse(token=token, user=UserPublic.model_validate(user))
    db.commit()
    return response


@router.post("/auth/login")
def login(payload: LoginInput, db: Database, settings: AuthSettings) -> TokenResponse:
    user = db.scalar(select(User).where(User.username == payload.username))
    password_hash = user.password_hash if user else dummy_password_hash
    valid, replacement = password_hasher.verify_and_update(payload.password, password_hash)
    if not valid or user is None:
        raise unauthorized("Invalid username or password")

    # Serialize session updates for a rider, including concurrent account deletion.
    user_id = db.scalar(
        select(User.id)
        .where(User.id == user.id, User.password_hash == password_hash)
        .with_for_update()
    )
    if user_id is None:
        raise unauthorized("Invalid username or password")
    if replacement:
        user.password_hash = replacement
    token = issue_session(db, user_id, settings.session_ttl_hours)
    response = TokenResponse(token=token, user=UserPublic.model_validate(user))
    db.commit()
    return response


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(credentials: Credentials, db: Database) -> None:
    if credentials is not None:
        db.execute(
            delete(SessionToken).where(
                SessionToken.token_hash == token_digest(credentials.credentials)
            )
        )
        db.commit()


@router.get("/me")
def me(user: Annotated[User, Depends(current_user)]) -> UserPublic:
    return UserPublic.model_validate(user)


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(user: Annotated[User, Depends(current_user)], db: Database) -> None:
    db.delete(user)
    db.commit()
