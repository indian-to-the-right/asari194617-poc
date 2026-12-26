from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app import place_photos
from app.db import build_engine, build_session_factory
from app.models import PhotoUsage, Spot

KEY = "unit-test-places-api-key"
PLACE_ID = "ChIJ_example-spot"
PHOTO_NAME = f"places/{PLACE_ID}/photos/AQ_example-photo"
PHOTO_URL = "https://lh3.googleusercontent.com/p/example-photo=w960"
SOURCE_URL = "https://www.google.com/maps/reviews/data=!example"
PHOTO = {
    "name": PHOTO_NAME,
    "googleMapsUri": SOURCE_URL,
    "authorAttributions": [
        {
            "displayName": "Example photographer",
            "uri": "//maps.google.com/maps/contrib/123",
            "photoUri": "//lh3.googleusercontent.com/a/example-avatar",
        }
    ],
}
SPOT_FIELDS = {
    "name": "テストの展望所",
    "category": "viewpoint",
    "region": "新潟市",
    "description": "テスト用です。",
    "latitude": 37.9,
    "longitude": 139.0,
}


@pytest.fixture
def spot(session_factory: sessionmaker[Session]) -> int:
    with session_factory() as db:
        record = Spot(**SPOT_FIELDS, google_place_id=PLACE_ID)
        db.add(record)
        db.commit()
        return record.id


def enable_photos(client: TestClient, limit: int = 40) -> None:
    client.app.state.settings = client.app.state.settings.model_copy(
        update={"google_places_api_key": KEY, "google_places_monthly_request_limit": limit}
    )


def mock_google(
    monkeypatch: pytest.MonkeyPatch, handle: Callable[[httpx.Request], httpx.Response]
) -> None:
    transport = httpx.MockTransport(handle)
    monkeypatch.setattr(
        place_photos,
        "create_places_client",
        lambda: httpx.Client(
            base_url="https://places.googleapis.com/v1",
            transport=transport,
            follow_redirects=False,
        ),
    )


def never_google(request: httpx.Request) -> httpx.Response:
    pytest.fail(f"Unexpected Google request for {request.url.path}")


def test_photo_uses_fresh_metadata_and_preserves_attribution(
    client: TestClient, spot: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = []

    def handle(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.headers["X-Goog-Api-Key"] == KEY
        assert request.url.host == "places.googleapis.com"
        assert request.method == "GET"
        assert KEY not in str(request.url)
        if request.url.path == f"/v1/places/{PLACE_ID}":
            assert request.headers["X-Goog-FieldMask"] == "photos"
            return httpx.Response(200, json={"photos": [PHOTO]})
        assert request.url.path == f"/v1/{PHOTO_NAME}/media"
        assert dict(request.url.params) == {
            "maxWidthPx": "400",
            "maxHeightPx": "400",
            "skipHttpRedirect": "true",
        }
        return httpx.Response(200, json={"photoUri": PHOTO_URL})

    enable_photos(client)
    mock_google(monkeypatch, handle)
    for _ in range(2):
        response = client.get(f"/v1/spot-photos/{spot}?max_width=400")
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "private, no-store"
        assert KEY not in response.text
        assert response.json() == {
            "url": PHOTO_URL,
            "google_maps_uri": SOURCE_URL,
            "attributions": [
                {
                    "display_name": "Example photographer",
                    "uri": "https://maps.google.com/maps/contrib/123",
                    "photo_uri": "https://lh3.googleusercontent.com/a/example-avatar",
                }
            ],
        }
    assert len(calls) == 4


def test_disabled_and_unconfigured_spots_do_not_contact_google(
    client: TestClient,
    spot: int,
    monkeypatch: pytest.MonkeyPatch,
    session_factory: sessionmaker[Session],
) -> None:
    mock_google(monkeypatch, never_google)
    client.app.state.settings = client.app.state.settings.model_copy(
        update={"google_places_api_key": None}
    )
    assert client.get(f"/v1/spot-photos/{spot}").status_code == 404
    enable_photos(client, 0)
    assert client.get(f"/v1/spot-photos/{spot}").status_code == 404
    enable_photos(client)
    with session_factory() as db:
        unconfigured, invalid = Spot(**SPOT_FIELDS), Spot(**SPOT_FIELDS, google_place_id="../../")
        db.add_all([unconfigured, invalid])
        db.commit()
        for missing_id in (unconfigured.id, invalid.id, invalid.id + 100):
            assert client.get(f"/v1/spot-photos/{missing_id}").status_code == 404
        assert db.scalar(select(PhotoUsage)) is None


def test_throttles_outbound_requests_per_month(
    client: TestClient,
    spot: int,
    monkeypatch: pytest.MonkeyPatch,
    session_factory: sessionmaker[Session],
) -> None:
    calls = []

    def handle(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if request.url.path.endswith("/media"):
            assert request.url.params["maxWidthPx"] == "960"
            return httpx.Response(200, json={"photoUri": PHOTO_URL})
        return httpx.Response(200, json={"photos": [PHOTO]})

    enable_photos(client, 3)
    mock_google(monkeypatch, handle)
    assert client.get(f"/v1/spot-photos/{spot}").status_code == 200
    denied = client.get(f"/v1/spot-photos/{spot}")
    assert denied.status_code == 503
    assert denied.headers["cache-control"] == "private, no-store"
    assert len(calls) == 2
    with session_factory() as db:
        assert db.scalar(select(PhotoUsage.requests)) == 2


def test_parallel_requests_share_the_same_budget(
    session_factory: sessionmaker[Session], tmp_path: Path
) -> None:
    engine = None
    with session_factory() as db:
        is_in_memory_sqlite = db.get_bind().dialect.name == "sqlite"
    if is_in_memory_sqlite:
        # A file gives each worker its own SQLite connection, as in local development.
        engine = build_engine(f"sqlite:///{tmp_path / 'photo-usage.db'}")
        PhotoUsage.__table__.create(engine)
        session_factory = build_session_factory(engine)

    def reserve(_: int) -> bool:
        with session_factory() as db:
            return place_photos.reserve_requests(db, limit=8)

    try:
        with ThreadPoolExecutor(max_workers=8) as workers:
            results = list(workers.map(reserve, range(12)))
        assert sum(results) == 4
        with session_factory() as db:
            assert db.scalar(select(PhotoUsage.requests)) == 8
    finally:
        if engine is not None:
            engine.dispose()


@pytest.mark.parametrize(
    "invalid_photo",
    [
        {"name": PHOTO_NAME, "googleMapsUri": "http://www.google.com/maps/test"},
        {"name": PHOTO_NAME},
        {"name": PHOTO_NAME, "googleMapsUri": "https://www.google.com@example.org/maps/test"},
        {"name": PHOTO_NAME, "googleMapsUri": "https://www.google.com.bad.test/maps/test"},
        {"name": "unqualified-photo", "googleMapsUri": SOURCE_URL},
        {"name": "places/other/photos/foreign-photo", "googleMapsUri": SOURCE_URL},
        {"name": f"{PHOTO_NAME}/unexpected-path", "googleMapsUri": SOURCE_URL},
    ],
)
def test_skips_unsafe_or_unattributable_media(
    client: TestClient, spot: int, monkeypatch: pytest.MonkeyPatch, invalid_photo: dict
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.path == f"/v1/places/{PLACE_ID}"
        return httpx.Response(200, json={"photos": [invalid_photo]})

    enable_photos(client)
    mock_google(monkeypatch, handle)
    response = client.get(f"/v1/spot-photos/{spot}")
    assert response.status_code == 404


@pytest.mark.parametrize(
    "unsafe_uri",
    [
        "https://bad.example/photo",
        "https://lh3.googleusercontent.com.bad.test/photo",
        "https://lh3.googleusercontent.com/p/photo?key=public",
        f"https://lh3.googleusercontent.com/p/{KEY}",
        "https://[unclosed-example",
    ],
)
def test_media_url_cannot_expose_off_host_uri_or_secret(
    client: TestClient, spot: int, monkeypatch: pytest.MonkeyPatch, unsafe_uri: str
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/media"):
            return httpx.Response(200, json={"photoUri": unsafe_uri})
        return httpx.Response(200, json={"photos": [PHOTO]})

    enable_photos(client)
    mock_google(monkeypatch, handle)
    response = client.get(f"/v1/spot-photos/{spot}")
    assert response.status_code == 503
    assert unsafe_uri not in response.text
    assert KEY not in response.text


@pytest.mark.parametrize(
    ("provider_status", "expected_status"), [(404, 404), (403, 503), (429, 503), (302, 503)]
)
def test_provider_http_errors_hide_provider_body_and_do_not_follow_redirect(
    client: TestClient,
    spot: int,
    monkeypatch: pytest.MonkeyPatch,
    provider_status: int,
    expected_status: int,
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "places.googleapis.com"
        return httpx.Response(
            provider_status, text=KEY, headers={"Location": "https://offsite.example"}
        )

    enable_photos(client)
    mock_google(monkeypatch, handle)
    response = client.get(f"/v1/spot-photos/{spot}")
    assert response.status_code == expected_status
    assert KEY not in response.text


def test_network_failure_and_invalid_size(
    client: TestClient, spot: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    def times_out(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout(KEY, request=request)

    enable_photos(client)
    mock_google(monkeypatch, times_out)
    assert client.get(f"/v1/spot-photos/{spot}?max_width=401").status_code == 422
    response = client.get(f"/v1/spot-photos/{spot}")
    assert response.status_code == 503
    assert KEY not in response.text
