import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, Field, StringConstraints, field_validator
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import (
    base64url_to_bytes,
    bytes_to_base64url,
    parse_authentication_credential_json,
    parse_client_data_json,
    parse_registration_credential_json,
)
from webauthn.helpers.cose import COSEAlgorithmIdentifier
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    AuthenticatorTransport,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from .auth import TokenResponse, complete_sign_in, current_user, throttle, unauthorized
from .config import Settings, get_settings
from .db import Database
from .models import PasskeyChallenge, PasskeyCredential, User, utcnow

router = APIRouter(prefix="/auth/passkeys", tags=["passkeys"])
CurrentUser = Annotated[User, Depends(current_user)]
CredentialId = Annotated[int, Path(gt=0, le=2_147_483_647)]

_CHALLENGE_LIFETIME = timedelta(minutes=5)
_BURST_WINDOW = timedelta(minutes=1)
_MAX_CREDENTIALS = 12
_MAX_CREDENTIAL_ID_BYTES = 1024
_MAX_PUBLIC_KEY_BYTES = 2048
_SUPPORTED_ALGORITHMS = [
    COSEAlgorithmIdentifier.ECDSA_SHA_256,
    COSEAlgorithmIdentifier.RSASSA_PKCS1_v1_5_SHA_256,
]


class PasskeyOptions(BaseModel):
    challenge_id: str
    options: dict[str, Any]


class CeremonyResponse(BaseModel):
    challenge_id: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    credential: dict[str, Any]

    @field_validator("credential")
    @classmethod
    def bound_credential(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(value)) > 32_768:
            raise ValueError("Passkey response is too large")
        return value


class RegistrationResponse(CeremonyResponse):
    name: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None
    ) = None


class PasskeyPublic(BaseModel):
    id: int
    name: str | None
    created_at: datetime


def passkey_settings(settings: Annotated[Settings, Depends(get_settings)]) -> Settings:
    if not settings.passkey_rp_id or not settings.passkey_allowed_origins:
        raise HTTPException(status_code=503, detail="Passkeys are unavailable")
    return settings


PasskeySettings = Annotated[Settings, Depends(passkey_settings)]


def _digest(raw_value: bytes) -> str:
    return hashlib.sha256(raw_value).hexdigest()


def _issue_challenge(db: Database, purpose: str, user_id: int | None = None) -> bytes:
    now = utcnow()
    expired_ids = db.scalars(
        select(PasskeyChallenge.id)
        .where(PasskeyChallenge.expires_at <= now)
        .order_by(PasskeyChallenge.expires_at)
        .limit(50)
    ).all()
    if expired_ids:
        db.execute(delete(PasskeyChallenge).where(PasskeyChallenge.id.in_(expired_ids)))

    challenge = secrets.token_bytes(32)
    db.add(
        PasskeyChallenge(
            challenge_digest=_digest(challenge),
            user_id=user_id,
            purpose=purpose,
            expires_at=now + _CHALLENGE_LIFETIME,
        )
    )
    db.commit()
    return challenge


def _consume_challenge(
    db: Database, challenge_id: str, purpose: str, user_id: int | None = None
) -> bytes:
    now = utcnow()
    challenge = base64url_to_bytes(challenge_id)
    result = db.execute(
        update(PasskeyChallenge)
        .where(
            PasskeyChallenge.challenge_digest == _digest(challenge),
            PasskeyChallenge.expires_at > now,
            PasskeyChallenge.consumed_at.is_(None),
            PasskeyChallenge.purpose == purpose,
            PasskeyChallenge.user_id == user_id,
        )
        .values(consumed_at=now)
    )
    # Persist consumption before reading credentials or verifying untrusted bytes.
    # A failed verification also requires a fresh challenge.
    db.commit()
    if result.rowcount != 1:
        raise unauthorized("Invalid or expired passkey request")
    return challenge


def _lock_user(db: Database, user_id: int) -> User | None:
    return db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _verified_email_user(db: Database, user_id: int) -> User:
    user = _lock_user(db, user_id)
    if user is None or user.email is None:
        raise HTTPException(
            status_code=403, detail="Verify an email address before adding a passkey"
        )
    return user


def _registered_passkeys(db: Database, user_id: int) -> list[PasskeyCredential]:
    return list(
        db.scalars(
            select(PasskeyCredential)
            .where(PasskeyCredential.user_id == user_id)
            .limit(_MAX_CREDENTIALS)
            .with_for_update()
        )
    )


def _require_passkey_room(credentials: list[PasskeyCredential]) -> None:
    if len(credentials) >= _MAX_CREDENTIALS:
        raise HTTPException(status_code=409, detail="Remove a passkey before adding another")


def _passkey_options(response: Response, challenge: bytes, options_json: str) -> PasskeyOptions:
    response.headers["Cache-Control"] = "no-store"
    return PasskeyOptions(
        challenge_id=bytes_to_base64url(challenge), options=json.loads(options_json)
    )


def _check_client_context(client_data_json: bytes) -> None:
    if parse_client_data_json(client_data_json).cross_origin:
        raise WebAuthnException("Cross-origin passkey requests are unsupported")


def _request_scope(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/register/options")
def registration_options(
    response: Response, db: Database, user: CurrentUser, settings: PasskeySettings
) -> PasskeyOptions:
    throttle(db, f"passkey:register-options:{user.id}", 15, _BURST_WINDOW)
    account = _verified_email_user(db, user.id)
    registered = _registered_passkeys(db, account.id)
    _require_passkey_room(registered)
    if account.passkey_user_handle is None:
        account.passkey_user_handle = secrets.token_hex(32)
    handle = bytes.fromhex(account.passkey_user_handle)

    challenge = _issue_challenge(db, "register", account.id)
    options = generate_registration_options(
        rp_id=settings.passkey_rp_id,
        rp_name=settings.passkey_rp_name,
        user_name=account.username,
        user_display_name=account.display_name,
        user_id=handle,
        challenge=challenge,
        timeout=int(_CHALLENGE_LIFETIME.total_seconds() * 1000),
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[
            PublicKeyCredentialDescriptor(
                id=credential.credential_id,
                transports=[
                    AuthenticatorTransport(transport) for transport in credential.transports
                ]
                if credential.transports
                else None,
            )
            for credential in registered
        ],
        supported_pub_key_algs=_SUPPORTED_ALGORITHMS,
    )
    return _passkey_options(response, challenge, options_to_json(options))


@router.post("/register/verify", status_code=204)
def registration_verify(
    payload: RegistrationResponse, db: Database, user: CurrentUser, settings: PasskeySettings
) -> None:
    throttle(db, f"passkey:register-verify:{user.id}", 15, _BURST_WINDOW)
    challenge = _consume_challenge(db, payload.challenge_id, "register", user.id)
    account = _verified_email_user(db, user.id)
    _require_passkey_room(_registered_passkeys(db, account.id))
    try:
        parsed = parse_registration_credential_json(payload.credential)
        _check_client_context(parsed.response.client_data_json)
        verified = verify_registration_response(
            credential=parsed,
            expected_challenge=challenge,
            expected_rp_id=settings.passkey_rp_id,
            expected_origin=settings.passkey_allowed_origins,
            require_user_verification=True,
            supported_pub_key_algs=_SUPPORTED_ALGORITHMS,
        )
    except (WebAuthnException, ValueError, TypeError):
        raise unauthorized("Invalid passkey registration") from None

    if (
        not secrets.compare_digest(parsed.raw_id, verified.credential_id)
        or len(verified.credential_id) > _MAX_CREDENTIAL_ID_BYTES
        or len(verified.credential_public_key) > _MAX_PUBLIC_KEY_BYTES
    ):
        raise unauthorized("Invalid passkey registration")

    db.add(
        PasskeyCredential(
            credential_id_hash=_digest(verified.credential_id),
            credential_id=verified.credential_id,
            public_key=verified.credential_public_key,
            sign_count=verified.sign_count,
            user_id=account.id,
            name=payload.name,
            transports=list(
                dict.fromkeys(transport.value for transport in parsed.response.transports)
            )
            if parsed.response.transports
            else None,
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="This passkey is already registered") from None


@router.post("/login/options")
def login_options(
    request: Request, response: Response, db: Database, settings: PasskeySettings
) -> PasskeyOptions:
    throttle(db, f"passkey:login-options:{_request_scope(request)}", 30, _BURST_WINDOW)
    challenge = _issue_challenge(db, "login")
    options = generate_authentication_options(
        rp_id=settings.passkey_rp_id,
        challenge=challenge,
        timeout=int(_CHALLENGE_LIFETIME.total_seconds() * 1000),
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    return _passkey_options(response, challenge, options_to_json(options))


@router.post("/login/verify")
def login_verify(
    payload: CeremonyResponse,
    request: Request,
    response: Response,
    db: Database,
    settings: PasskeySettings,
) -> TokenResponse:
    throttle(db, f"passkey:login-verify:{_request_scope(request)}", 30, _BURST_WINDOW)
    challenge = _consume_challenge(db, payload.challenge_id, "login")
    error = unauthorized("Passkey sign-in failed")
    try:
        parsed = parse_authentication_credential_json(payload.credential)
        _check_client_context(parsed.response.client_data_json)
    except (WebAuthnException, ValueError, TypeError):
        raise error from None

    credential_digest = _digest(parsed.raw_id)
    user_id = db.scalar(
        select(PasskeyCredential.user_id).where(
            PasskeyCredential.credential_id_hash == credential_digest
        )
    )
    user = _lock_user(db, user_id) if user_id is not None else None
    if user is None or not user.passkey_user_handle:
        raise error
    handle = parsed.response.user_handle
    if handle is None or not secrets.compare_digest(
        handle, bytes.fromhex(user.passkey_user_handle)
    ):
        raise error

    credential = db.scalar(
        select(PasskeyCredential)
        .where(
            PasskeyCredential.credential_id_hash == credential_digest,
            PasskeyCredential.user_id == user.id,
        )
        .with_for_update()
    )
    if credential is None:
        raise error
    try:
        verified = verify_authentication_response(
            credential=parsed,
            expected_challenge=challenge,
            expected_rp_id=settings.passkey_rp_id,
            expected_origin=settings.passkey_allowed_origins,
            credential_public_key=credential.public_key,
            credential_current_sign_count=credential.sign_count,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, TypeError):
        raise error from None

    updated = db.execute(
        update(PasskeyCredential)
        .where(
            PasskeyCredential.id == credential.id,
            PasskeyCredential.sign_count == credential.sign_count,
        )
        .values(sign_count=verified.new_sign_count, last_used_at=utcnow())
    )
    if updated.rowcount != 1:
        raise error
    response.headers["Cache-Control"] = "no-store"
    return complete_sign_in(db, user, settings)


@router.get("")
def list_passkeys(response: Response, db: Database, user: CurrentUser) -> list[PasskeyPublic]:
    credentials = db.scalars(
        select(PasskeyCredential)
        .where(PasskeyCredential.user_id == user.id)
        .order_by(PasskeyCredential.created_at.desc(), PasskeyCredential.id.desc())
    )
    response.headers["Cache-Control"] = "no-store"
    return [
        PasskeyPublic(
            id=credential.id,
            name=credential.name,
            created_at=credential.created_at.replace(tzinfo=UTC),
        )
        for credential in credentials
    ]


@router.delete("/{credential_id}", status_code=204)
def delete_passkey(credential_id: CredentialId, db: Database, user: CurrentUser) -> None:
    _lock_user(db, user.id)
    result = db.execute(
        delete(PasskeyCredential).where(
            PasskeyCredential.id == credential_id,
            PasskeyCredential.user_id == user.id,
        )
    )
    db.commit()
    if result.rowcount != 1:
        raise HTTPException(status_code=404, detail="Passkey not found")
