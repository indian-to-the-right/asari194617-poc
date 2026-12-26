"""Create signed URLs for direct delivery by Google Maps Static API."""

import base64
import hmac
from typing import Annotated
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel

from .auth import current_user
from .config import Settings, get_settings
from .db import Database
from .models import Spot

router = APIRouter(tags=["maps"], dependencies=[Depends(current_user)])

_GOOGLE_MAPS_HOST = "https://maps.googleapis.com"
_STATIC_MAP_PATH = "/maps/api/staticmap"
_DARK_STYLES = (
    "feature:all|element:geometry|color:0x253143",
    "feature:all|element:labels.text.fill|color:0xdbe5f2",
    "feature:all|element:labels.text.stroke|color:0x253143",
    "feature:road|element:geometry|color:0x485b72",
    "feature:water|element:geometry|color:0x11243a",
)


class MapImage(BaseModel):
    url: str


def _signed_url(spot: Spot, dark: bool, api_key: str, encoded_secret: str) -> str:
    padding = "=" * (-len(encoded_secret) % 4)
    secret = base64.b64decode(encoded_secret + padding, altchars=b"-_", validate=True)
    if len(secret) < 16:
        raise ValueError("Invalid Google Maps URL signing secret")

    coordinates = f"{spot.latitude:.6f},{spot.longitude:.6f}"
    parameters = [
        ("center", coordinates),
        ("zoom", "14"),
        ("size", "480x300"),
        ("scale", "2"),
        ("maptype", "roadmap"),
        ("language", "ja"),
        ("region", "JP"),
        ("markers", f"color:0x2152b5|{coordinates}"),
        ("key", api_key),
    ]
    if dark:
        parameters.extend(("style", style) for style in _DARK_STYLES)

    resource = f"{_STATIC_MAP_PATH}?{urlencode(parameters)}"
    # Google specifies HMAC-SHA1 over the escaped path and query.
    mac = hmac.digest(secret, resource.encode("ascii"), "sha1")
    signature = urlencode({"signature": base64.urlsafe_b64encode(mac).decode("ascii")})
    return f"{_GOOGLE_MAPS_HOST}{resource}&{signature}"


@router.get("/maps/static", response_model=MapImage)
def spot_map_image(
    request: Request,
    response: Response,
    db: Database,
    settings: Annotated[Settings, Depends(get_settings)],
    spot_id: Annotated[int, Query(gt=0, le=2_147_483_647)],
    dark: bool = False,
) -> MapImage:
    spot = db.get(Spot, spot_id)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")

    api_key = settings.google_maps_api_key
    signing_secret = settings.google_maps_url_signing_secret
    if not api_key or not signing_secret:
        request.state.failure_reason = "maps_config_missing"
        raise HTTPException(status_code=503, detail="Map images are unavailable")

    try:
        url = _signed_url(spot, dark, api_key, signing_secret)
    except ValueError:
        request.state.failure_reason = "maps_signing_secret_invalid"
        raise HTTPException(status_code=503, detail="Map images are unavailable") from None

    response.headers["Cache-Control"] = "private, no-store"
    return MapImage(url=url)
