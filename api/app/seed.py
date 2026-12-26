"""Populate a migrated database with the beta fixtures."""

from datetime import timedelta
from secrets import token_urlsafe

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import hash_password
from .config import Settings
from .db import build_engine
from .models import Post, SeedRun, Spot, User, utcnow

SEED_NAME = "niigata-beta-v1"

# Geographic coordinates and facilities follow the sources linked in the runbook.
SPOTS = (
    {
        "name": "角田浜",
        "category": "viewpoint",
        "region": "新潟市西蒲区",
        "description": "浜から角田岬の灯台を眺められます。空気が澄んだ日には佐渡も見えます。",
        "latitude": 37.79721727,
        "longitude": 138.8249198,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "coast",
    },
    {
        "name": "道の駅 SORAIRO 国上",
        "category": "rest",
        "region": "燕市",
        "description": "国上山のふもとで休憩できます。直売所や食堂、足湯があります。",
        "latitude": 37.662924,
        "longitude": 138.825171,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "rest",
    },
    {
        "name": "ツバメコーヒー",
        "category": "cafe",
        "region": "燕市",
        "description": "自家焙煎のコーヒーを飲めます。営業日はお店の案内を確認してください。",
        "latitude": 37.69236216,
        "longitude": 138.88737747,
        "parking": None,
        "illustration": "cafe",
    },
    {
        "name": "福寿温泉 じょんのび館",
        "category": "onsen",
        "region": "新潟市西蒲区",
        "description": "角田山の近くで日帰り入浴ができます。館内には食堂もあります。",
        "latitude": 37.75990759,
        "longitude": 138.831802,
        "parking": "駐車場があります。二輪は現地の案内に従ってください。",
        "illustration": "onsen",
    },
    {
        "name": "八方台いこいの森",
        "category": "viewpoint",
        "region": "長岡市",
        "description": "東山連峰の野外施設で散策できます。開場期間は長岡市の案内を確認してください。",
        "latitude": 37.419442,
        "longitude": 138.937669,
        "parking": "駐車場があります。手前に急な坂があります。",
        "illustration": "mountain",
    },
)

RIDERS = {
    "sample_nao": "ナオ（サンプル）",
    "sample_miki": "ミキ（サンプル）",
    "sample_kei": "ケイ（サンプル）",
}

# Hours before the first seed run, author, optional spot, example ride note.
POSTS = (
    (
        1,
        "sample_nao",
        "角田浜",
        "海沿いを走ったあと、浜まで歩いて灯台を見てきました。風が強かったので早めに切り上げました。",
    ),
    (
        4,
        "sample_miki",
        "道の駅 SORAIRO 国上",
        "燕方面へ向かう途中、足湯で休みました。長く走る日もここで一度休憩すると楽でした。",
    ),
    (
        18,
        "sample_kei",
        "ツバメコーヒー",
        "昼すぎにコーヒーを飲んで、次に寄る場所を決めました。店内の本棚も見てきました。",
    ),
    (
        28,
        "sample_miki",
        "福寿温泉 じょんのび館",
        "帰りに温泉へ寄りました。予備の靴下を持っていったので、湯上がりに履き替えられました。",
    ),
    (
        42,
        "sample_nao",
        "八方台いこいの森",
        "開場期間を確認してから立ち寄りました。停めてから広場を散策しました。",
    ),
    (
        58,
        "sample_kei",
        None,
        "次は燕から海側へ走る予定です。途中で休めそうな場所を二つ保存しました。",
    ),
)


def seed(session: Session) -> bool:
    """Insert the fixtures in one transaction, leaving later changes intact."""
    claimed = False
    try:
        with session.begin():
            if session.get(SeedRun, SEED_NAME) is not None:
                return False

            # Claim the seed before creating any records so simultaneous runs serialize.
            session.add(SeedRun(name=SEED_NAME))
            session.flush()
            claimed = True

            now = utcnow()
            spots = {data["name"]: Spot(**data) for data in SPOTS}
            riders = {
                username: User(
                    username=username,
                    display_name=display_name,
                    password_hash=hash_password(token_urlsafe(32)),
                    created_at=now - timedelta(days=4),
                )
                for username, display_name in RIDERS.items()
            }
            session.add_all([*spots.values(), *riders.values()])
            session.flush()

            session.add_all(
                Post(
                    user_id=riders[author].id,
                    spot_id=spots[name].id if name is not None else None,
                    body=body,
                    created_at=now - timedelta(hours=hours),
                )
                for hours, author, name, body in POSTS
            )
    except IntegrityError:
        # A concurrent run may have committed after our first read.
        # Content collisions after the claim must still fail and roll back.
        if not claimed and session.get(SeedRun, SEED_NAME) is not None:
            return False
        raise
    return True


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
