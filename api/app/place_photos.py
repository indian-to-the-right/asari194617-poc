import re
from datetime import UTC, datetime
from enum import IntEnum
from typing import Annotated
from urllib.parse import parse_qsl, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Response
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import Database, insert_if_absent
from .models import PhotoUsage, Spot

router = APIRouter(tags=["place photos"])
PLACES_BASE_URL = "https://places.googleapis.com/v1"
RESOURCE_SEGMENT = re.compile(r"[A-Za-z0-9_-]+")
IMAGE_HOST = re.compile(r"lh[0-9]+\.googleusercontent\.com")
MAPS_LINK_HOST = re.compile(r"(?:www\.google\.com|maps\.google\.com|maps\.app\.goo\.gl)")
NO_STORE = {"Cache-Control": "private, no-store"}
REQUESTS_PER_LOOKUP = 2


class PhotoWidth(IntEnum):
    thumbnail = 400
    detail = 960


class GoogleAuthor(BaseModel):
    display_name: str = Field(alias="displayName", min_length=1)
    uri: str | None = None
    photo_uri: str | None = Field(default=None, alias="photoUri")


class GooglePhoto(BaseModel):
    name: str
    attributions: list[GoogleAuthor] = Field(default_factory=list, alias="authorAttributions")
    google_maps_uri: str | None = Field(default=None, alias="googleMapsUri")


class GooglePlace(BaseModel):
    photos: list[GooglePhoto] = Field(default_factory=list)


class GoogleMedia(BaseModel):
    photo_uri: str = Field(alias="photoUri")


class AuthorAttribution(BaseModel):
    display_name: str
    uri: str | None
    photo_uri: str | None


class PlacePhoto(BaseModel):
    url: str
    attributions: list[AuthorAttribution]
    google_maps_uri: str


def unavailable(status_code: int) -> HTTPException:
    detail = "Photo not available" if status_code == 404 else "Photo service unavailable"
    return HTTPException(status_code, detail, headers=NO_STORE)


def reserve_requests(db: Session, limit: int) -> bool:
    # Count attempts before contacting Google, even if the client disconnects or Google errors.
    month = datetime.now(UTC).strftime("%Y-%m")
    insert_if_absent(db, PhotoUsage, values={"month": month, "requests": 0}, key_column="month")
    result = db.execute(
        update(PhotoUsage)
        .where(PhotoUsage.month == month, PhotoUsage.requests <= limit - REQUESTS_PER_LOOKUP)
        .values(requests=PhotoUsage.requests + REQUESTS_PER_LOOKUP)
        .execution_options(synchronize_session=False)
    )
    reserved = result.rowcount == 1
    db.commit()
    return reserved


def safe_google_url(value: str | None, allowed_host: re.Pattern[str], api_key: str) -> str | None:
    if not value or any(character.isspace() or ord(character) < 32 for character in value):
        return None
    if value.startswith("//"):
        value = f"https:{value}"
    try:
        url = urlsplit(value)
        if url.scheme != "https" or not allowed_host.fullmatch(url.netloc):
            return None
        params = parse_qsl(url.query, max_num_fields=40)
    except ValueError:
        return None
    secret_parameters = {"key", "api_key", "x-goog-api-key"}
    if api_key in value or any(
        name.lower() in secret_parameters or api_key in term for name, term in params
    ):
        return None
    return value


def create_places_client() -> httpx.Client:
    return httpx.Client(
        base_url=PLACES_BASE_URL,
        follow_redirects=False,
        timeout=httpx.Timeout(4.0, connect=2.0),
        trust_env=False,
    )


def lookup_photo(place_id: str, api_key: str, max_width: PhotoWidth) -> PlacePhoto:
    key_header = {"X-Goog-Api-Key": api_key}
    resource_prefix = f"places/{place_id}/photos/"
    try:
        with create_places_client() as client:
            response = client.get(
                f"places/{place_id}", headers={**key_header, "X-Goog-FieldMask": "photos"}
            )
            if response.status_code == 404:
                raise unavailable(404)
            response.raise_for_status()
            place = GooglePlace.model_validate_json(response.content)
            for photo in place.photos:
                source = safe_google_url(photo.google_maps_uri, MAPS_LINK_HOST, api_key)
                if not source or not photo.name.startswith(resource_prefix):
                    continue
                name = photo.name.removeprefix(resource_prefix)
                if not RESOURCE_SEGMENT.fullmatch(name):
                    continue
                response = client.get(
                    f"{resource_prefix}{name}/media",
                    headers=key_header,
                    params={
                        "maxWidthPx": int(max_width),
                        "maxHeightPx": int(max_width),
                        "skipHttpRedirect": "true",
                    },
                )
                if response.status_code == 404:
                    raise unavailable(404)
                response.raise_for_status()
                media = GoogleMedia.model_validate_json(response.content)
                image = safe_google_url(media.photo_uri, IMAGE_HOST, api_key)
                if image is None or any(
                    api_key in author.display_name for author in photo.attributions
                ):
                    raise unavailable(503)
                return PlacePhoto(
                    url=image,
                    google_maps_uri=source,
                    attributions=[
                        AuthorAttribution(
                            display_name=author.display_name,
                            uri=safe_google_url(author.uri, MAPS_LINK_HOST, api_key),
                            photo_uri=safe_google_url(author.photo_uri, IMAGE_HOST, api_key),
                        )
                        for author in photo.attributions
                    ],
                )
    except (httpx.HTTPError, ValidationError):
        raise unavailable(503) from None
    raise unavailable(404)


@router.get("/spot-photos/{spot_id}", response_model=PlacePhoto)
def spot_photo(
    spot_id: Annotated[int, Path(gt=0)],
    db: Database,
    settings: Annotated[Settings, Depends(get_settings)],
    response: Response,
    max_width: PhotoWidth = PhotoWidth.detail,
) -> PlacePhoto:
    api_key = settings.google_places_api_key
    if not api_key or not settings.google_places_configured:
        raise unavailable(404)
    place_id = db.scalar(select(Spot.google_place_id).where(Spot.id == spot_id))
    if not place_id or not RESOURCE_SEGMENT.fullmatch(place_id):
        raise unavailable(404)
    if not reserve_requests(db, settings.google_places_monthly_request_limit):
        raise unavailable(503)
    response.headers.update(NO_STORE)
    return lookup_photo(place_id, api_key, max_width)
