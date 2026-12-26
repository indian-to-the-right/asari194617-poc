"""Populate a migrated database with the beta fixtures."""

from collections.abc import Callable
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import Settings
from .db import build_engine
from .models import Post, SearchTerm, SeedRun, Spot, User, utcnow

SEED_NAME = "niigata-beta-v1"
SEARCH_SEED_NAME = "niigata-search-v1"
PLACE_ID_SEED_NAME = "niigata-place-ids-v1"

# Geographic coordinates and facilities follow the sources linked in the runbook.
# Keys identify fixtures across renames. They are not database or provider IDs.
SPOTS = (
    {
        "key": "kakudahama",
        "name": "角田浜",
        "category": "viewpoint",
        "region": "新潟市西蒲区",
        "description": "浜から角田岬の灯台を眺められます。空気が澄んだ日には佐渡も見えます。",
        "latitude": 37.79721727,
        "longitude": 138.8249198,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "coast",
        "google_place_id": "ChIJU8Qpdmbq9F8RduUT9fTyZCU",
    },
    {
        "key": "sorairo-kugami",
        "name": "道の駅 SORAIRO 国上",
        "category": "rest",
        "region": "燕市",
        "description": "国上山のふもとで休憩できます。直売所や食堂、足湯があります。",
        "latitude": 37.662924,
        "longitude": 138.825171,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "rest",
        "google_place_id": "ChIJNwfNRS_l9F8R-nzlFGDD4Ys",
    },
    {
        "key": "tsubame-coffee",
        "name": "ツバメコーヒー",
        "category": "cafe",
        "region": "燕市",
        "description": "自家焙煎のコーヒーを飲めます。営業日はお店の案内を確認してください。",
        "latitude": 37.69236216,
        "longitude": 138.88737747,
        "parking": None,
        "illustration": "cafe",
        "google_place_id": "ChIJf_AzjtDl9F8RexL7QPB2n1I",
    },
    {
        "key": "jonnobikan",
        "name": "福寿温泉 じょんのび館",
        "category": "onsen",
        "region": "新潟市西蒲区",
        "description": "角田山の近くで日帰り入浴ができます。館内には食堂もあります。",
        "latitude": 37.75990759,
        "longitude": 138.831802,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "onsen",
        "google_place_id": "ChIJKX2e32_p9F8RGChwSktVoXY",
    },
    {
        "key": "happodai",
        "name": "八方台いこいの森",
        "category": "viewpoint",
        "region": "長岡市",
        "description": "東山連峰の野外施設で散策できます。開場期間は長岡市の案内を確認してください。",
        "latitude": 37.419442,
        "longitude": 138.937669,
        "parking": "駐車場があります。手前に急な坂があります。",
        "illustration": "mountain",
        "google_place_id": "ChIJ3ZGysM-n9V8RR9Vcgx9ELVQ",
    },
)

RIDERS = {
    "sample_nao": "ナオ",
    "sample_miki": "ミキ",
    "sample_kei": "ケイ",
}

# Hours before the first seed run, author, optional spot key, example ride note.
POSTS = (
    (
        1,
        "sample_nao",
        "kakudahama",
        "海沿いを走ったあと、浜まで歩いて灯台を見てきました。風が強かったので早めに切り上げました。",
    ),
    (
        4,
        "sample_miki",
        "sorairo-kugami",
        "燕方面へ向かう途中、足湯で休みました。長く走る日もここで一度休憩すると楽でした。",
    ),
    (
        18,
        "sample_kei",
        "tsubame-coffee",
        "昼すぎにコーヒーを飲んで、次に寄る場所を決めました。店内の本棚も見てきました。",
    ),
    (
        28,
        "sample_miki",
        "jonnobikan",
        "帰りに温泉へ寄りました。予備の靴下を持っていったので、湯上がりに履き替えられました。",
    ),
    (
        42,
        "sample_nao",
        "happodai",
        "開場期間を確認してから立ち寄りました。停めてから広場を散策しました。",
    ),
    (
        58,
        "sample_kei",
        None,
        "次は燕から海側へ走る予定です。途中で休めそうな場所を二つ保存しました。",
    ),
)

# Initial ranking weights for published fixtures. User searches increment these counts.
SEARCH_TERMS = {
    "角田浜": 26,
    "道の駅": 21,
    "新潟市": 16,
    "温泉": 13,
    "カフェ": 11,
    "八方台": 7,
    "燕市": 5,
}


def seed_once(session: Session, name: str, populate: Callable[[Session], None]) -> bool:
    claimed = False
    try:
        with session.begin():
            if session.get(SeedRun, name) is not None:
                return False

            # Claim the seed before creating any records so simultaneous runs serialize.
            session.add(SeedRun(name=name))
            session.flush()
            claimed = True
            populate(session)
    except IntegrityError:
        # A concurrent run may have committed after our first read.
        # Content collisions after the claim must still fail and roll back.
        if not claimed:
            with session.begin():
                if session.get(SeedRun, name) is not None:
                    return False
        raise
    return True


def populate_spots_and_posts(session: Session) -> None:
    now = utcnow()
    spots: dict[str, Spot] = {}
    for fixture in SPOTS:
        fields = fixture.copy()
        key = fields.pop("key")
        if key in spots:
            raise ValueError(f"Duplicate spot fixture key: {key}")
        spots[key] = Spot(**fields)
    riders = {
        username: User(
            username=username, display_name=display_name, created_at=now - timedelta(days=4)
        )
        for username, display_name in RIDERS.items()
    }
    session.add_all([*spots.values(), *riders.values()])
    session.flush()

    session.add_all(
        Post(
            user_id=riders[author].id,
            spot_id=spots[spot_key].id if spot_key is not None else None,
            body=body,
            created_at=now - timedelta(hours=hours),
        )
        for hours, author, spot_key, body in POSTS
    )


def populate_search_terms(session: Session) -> None:
    existing = set(
        session.scalars(select(SearchTerm.term).where(SearchTerm.term.in_(SEARCH_TERMS)))
    )
    session.add_all(
        SearchTerm(term=term, count=count)
        for term, count in SEARCH_TERMS.items()
        if term not in existing
    )


def populate_place_ids(session: Session) -> None:
    for fixture in SPOTS:
        fingerprint = {
            key: value for key, value in fixture.items() if key not in {"key", "google_place_id"}
        }
        candidates = session.scalars(
            select(Spot)
            .where(Spot.name == fixture["name"], Spot.region == fixture["region"])
            .with_for_update()
        )
        matches = [
            spot
            for spot in candidates
            if all(getattr(spot, field) == value for field, value in fingerprint.items())
        ]
        if len(matches) == 1 and matches[0].google_place_id is None:
            matches[0].google_place_id = fixture["google_place_id"]


def seed(session: Session) -> bool:
    """Apply each fixture set once, leaving later changes intact."""
    content_inserted = seed_once(session, SEED_NAME, populate_spots_and_posts)
    search_inserted = seed_once(session, SEARCH_SEED_NAME, populate_search_terms)
    place_ids_inserted = seed_once(session, PLACE_ID_SEED_NAME, populate_place_ids)
    return content_inserted or search_inserted or place_ids_inserted


def main() -> None:
    engine = build_engine(Settings().database_url)
    try:
        with Session(engine) as session:
            inserted = seed(session)
    finally:
        engine.dispose()
    print("テストデータを追加しました。" if inserted else "テストデータは追加済みです。")


if __name__ == "__main__":
    main()
