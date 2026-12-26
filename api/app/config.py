from ipaddress import ip_address
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit

from fastapi import Request
from pydantic import AnyHttpUrl, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    database_url: str = Field(default="sqlite:///./yorimichi.db", repr=False)
    require_registration_code: bool = False
    registration_code: str | None = Field(default=None, repr=False)
    google_maps_api_key: str | None = Field(default=None, repr=False)
    google_maps_url_signing_secret: str | None = Field(default=None, repr=False)
    google_places_api_key: str | None = Field(default=None, repr=False)
    google_places_monthly_request_limit: int = Field(default=40, ge=0, le=500)
    mail_transport: Literal["smtp", "resend"] = "smtp"
    mail_from: str = "よりみちライド <auth@yorimichi.test>"
    smtp_host: str = "127.0.0.1"
    smtp_port: int = Field(default=1025, ge=1, le=65535)
    resend_api_key: str | None = Field(default=None, repr=False)
    email_link_base_url: str = "http://localhost:8081"
    email_web_app_origin: str | None = None
    magic_link_ttl_minutes: int = Field(default=15, ge=1, le=60)
    apple_team_id: str | None = Field(default=None, pattern=r"^[A-Z0-9]{10}$")
    passkey_rp_id: str = "localhost"
    passkey_rp_name: str = "よりみちライド"
    passkey_allowed_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    session_ttl_hours: int = Field(default=336, ge=1, le=720)

    @model_validator(mode="after")
    def check_invite_policy(self) -> Self:
        if self.require_registration_code and not (self.registration_code or "").strip():
            raise ValueError("Invite-only registration requires a nonblank REGISTRATION_CODE")
        return self

    @property
    def google_places_configured(self) -> bool:
        return bool(self.google_places_api_key and self.google_places_monthly_request_limit >= 2)

    @field_validator("cors_origins", "passkey_allowed_origins", mode="before")
    @classmethod
    def parse_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator(
        "registration_code",
        "google_maps_api_key",
        "google_maps_url_signing_secret",
        "google_places_api_key",
        "resend_api_key",
        "apple_team_id",
        "email_web_app_origin",
        mode="before",
    )
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        return None if value == "" else value

    @field_validator("email_web_app_origin")
    @classmethod
    def validate_web_app_origin(cls, value: str | None) -> str | None:
        if value is None:
            return None

        invalid = "Expected an HTTPS origin or an HTTP loopback origin"
        if not value.isascii() or any(
            not character.isprintable() or character.isspace() or character in "\\?#"
            for character in value
        ):
            raise ValueError(invalid)

        parts = urlsplit(value)
        if (
            parts.scheme not in {"https", "http"}
            or not parts.hostname
            or parts.netloc.endswith(":")
            or parts.username is not None
            or parts.password is not None
            or parts.path not in {"", "/"}
            or parts.port == 0
        ):
            raise ValueError(invalid)

        if parts.scheme == "http" and parts.hostname != "localhost":
            try:
                loopback = ip_address(parts.hostname).is_loopback
            except ValueError:
                loopback = False
            if not loopback:
                raise ValueError(invalid)

        return str(AnyHttpUrl(value)).removesuffix("/")


def get_settings(request: Request) -> Settings:
    return request.app.state.settings
