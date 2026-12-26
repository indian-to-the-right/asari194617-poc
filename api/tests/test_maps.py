import base64
import hmac
from urllib.parse import parse_qs, urlsplit

import pytest

from app.config import get_settings
from app.models import Spot

SIGNING_SECRET = b"only-used-in-test-requests"
ENCODED_SECRET = base64.urlsafe_b64encode(SIGNING_SECRET).decode().rstrip("=")


@pytest.fixture
def spot_id(session_factory):
    with session_factory.begin() as session:
        spot = Spot(
            name="海沿いの展望台",
            category="viewpoint",
            region="新潟市",
            description="駐車場から海を眺められます。",
            latitude=37.77901234,
            longitude=138.81509876,
        )
        session.add(spot)
        session.flush()
        return spot.id


@pytest.fixture
def configure_maps(client):
    def configure(key="test-maps-key", secret=ENCODED_SECRET):
        settings = client.app.state.settings.model_copy(
            update={
                "google_maps_api_key": key,
                "google_maps_url_signing_secret": secret,
            }
        )
        client.app.dependency_overrides[get_settings] = lambda: settings

    yield configure
    client.app.dependency_overrides.pop(get_settings, None)


def test_signed_url(client, auth_header, spot_id, configure_maps):
    configure_maps()

    response = client.get("/v1/maps/static", params={"spot_id": spot_id}, headers=auth_header)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    url = urlsplit(response.json()["url"])
    assert (url.scheme, url.netloc, url.path) == (
        "https",
        "maps.googleapis.com",
        "/maps/api/staticmap",
    )
    query, _ = url.query.rsplit("&signature=", 1)
    parameters = parse_qs(url.query)
    assert parameters["key"] == ["test-maps-key"]
    assert parameters["center"] == ["37.779012,138.815099"]
    assert parameters["markers"] == ["color:0x2152b5|37.779012,138.815099"]
    assert "style" not in parameters
    expected = hmac.digest(SIGNING_SECRET, f"{url.path}?{query}".encode(), "sha1")
    assert base64.urlsafe_b64decode(parameters["signature"][0]) == expected
    assert ENCODED_SECRET not in response.text


def test_dark_map(client, auth_header, spot_id, configure_maps):
    configure_maps(secret=f"{ENCODED_SECRET}=")
    response = client.get(
        "/v1/maps/static", params={"spot_id": spot_id, "dark": True}, headers=auth_header
    )

    assert response.status_code == 200
    parameters = parse_qs(urlsplit(response.json()["url"]).query)
    assert "feature:water|element:geometry|color:0x11243a" in parameters["style"]


@pytest.mark.parametrize(
    ("key", "secret"),
    [
        (None, ENCODED_SECRET),
        ("test-maps-key", None),
        ("test-maps-key", "%%%%%%"),
        ("test-maps-key", "AA"),
    ],
)
def test_unavailable_map(client, auth_header, spot_id, configure_maps, key, secret):
    configure_maps(key=key, secret=secret)
    response = client.get("/v1/maps/static", params={"spot_id": spot_id}, headers=auth_header)

    assert response.status_code == 503
    assert response.json() == {"detail": "Map images are unavailable"}


def test_map_requires_account_and_known_spot(client, auth_header, spot_id, configure_maps):
    configure_maps()

    assert client.get("/v1/maps/static", params={"spot_id": spot_id}).status_code == 401
    missing = client.get("/v1/maps/static", params={"spot_id": spot_id + 10}, headers=auth_header)
    invalid = client.get("/v1/maps/static", params={"spot_id": 0}, headers=auth_header)
    overflow = client.get(
        "/v1/maps/static", params={"spot_id": 9_223_372_036_854_775_808}, headers=auth_header
    )
    assert missing.status_code == 404
    assert overflow.status_code == 422
    assert invalid.status_code == 422
