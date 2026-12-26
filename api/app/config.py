from typing import Annotated

from fastapi import Request
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = Field(default="sqlite:///./yorimichi.db", repr=False)
    registration_code: str | None = Field(default=None, repr=False)
    google_maps_api_key: str | None = Field(default=None, repr=False)
    google_maps_url_signing_secret: str | None = Field(default=None, repr=False)
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    session_ttl_hours: int = Field(default=336, ge=1, le=720)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator(
        "registration_code", "google_maps_api_key", "google_maps_url_signing_secret", mode="before"
    )
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        return None if value == "" else value


def get_settings(request: Request) -> Settings:
    return request.app.state.settings
