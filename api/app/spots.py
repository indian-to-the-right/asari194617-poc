from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, field_validator
from sqlalchemy import ColumnElement, Select, delete, func, literal, or_, select
from sqlalchemy.dialects.mysql import insert as insert_mysql
from sqlalchemy.dialects.sqlite import insert as insert_sqlite
from sqlalchemy.orm import Session

from .auth import current_user, optional_user, unauthorized
from .db import Database
from .models import Favorite, Post, Spot, User

router = APIRouter(tags=["spots"])

SpotCategory = Literal["viewpoint", "cafe", "rest", "onsen"]
Viewer = Annotated[User | None, Depends(optional_user)]
SignedInUser = Annotated[User, Depends(current_user)]
SpotId = Annotated[int, Path(gt=0, le=2_147_483_647)]


class SpotPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    category: SpotCategory
    region: str
    description: str
    latitude: float
    longitude: float
    parking: str | None
    illustration: str | None
    created_at: AwareDatetime
    saved: bool = False
    post_count: int = 0

    @field_validator("created_at", mode="before")
    @classmethod
    def attach_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


def spot_statement(
    viewer: User | None,
) -> tuple[Select[tuple[Spot, bool, int]], ColumnElement[bool]]:
    post_count = select(func.count(Post.id)).where(Post.spot_id == Spot.id).scalar_subquery()
    saved: ColumnElement[bool] = literal(False)
    if viewer:
        saved = (
            select(Favorite.spot_id)
            .where(Favorite.spot_id == Spot.id, Favorite.user_id == viewer.id)
            .exists()
        )
    return select(Spot, saved, post_count), saved


def spot_response(spot: Spot, saved: bool, post_count: int) -> SpotPublic:
    item = SpotPublic.model_validate(spot)
    item.saved = saved
    item.post_count = post_count
    return item


@router.get("/spots", response_model=list[SpotPublic])
def list_spots(
    db: Database,
    viewer: Viewer,
    q: Annotated[str | None, Query(max_length=120)] = None,
    category: SpotCategory | None = None,
    region: Annotated[str | None, Query(max_length=100)] = None,
    saved: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
) -> list[SpotPublic]:
    statement, favorite_exists = spot_statement(viewer)
    if saved:
        if viewer is None:
            raise unauthorized()
        statement = statement.where(favorite_exists)
    if category:
        statement = statement.where(Spot.category == category)
    if region and (clean_region := region.strip()):
        statement = statement.where(Spot.region == clean_region)
    if q and (keyword := q.strip()):
        statement = statement.where(
            or_(
                Spot.name.icontains(keyword, autoescape=True),
                Spot.description.icontains(keyword, autoescape=True),
                Spot.region.icontains(keyword, autoescape=True),
            )
        )
    statement = statement.order_by(Spot.created_at.desc(), Spot.id.desc())
    return [
        spot_response(spot, is_saved, post_count)
        for spot, is_saved, post_count in db.execute(statement.offset(offset).limit(limit))
    ]


@router.get("/spots/{spot_id}", response_model=SpotPublic)
def read_spot(spot_id: SpotId, db: Database, viewer: Viewer) -> SpotPublic:
    statement, _ = spot_statement(viewer)
    record = db.execute(statement.where(Spot.id == spot_id)).one_or_none()
    if record is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    return spot_response(*record)


def require_spot(spot_id: int, db: Session) -> None:
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")


@router.put("/spots/{spot_id}/favorite", status_code=204)
def save_spot(spot_id: SpotId, db: Database, user: SignedInUser) -> Response:
    require_spot(spot_id, db)
    identity = {"user_id": user.id, "spot_id": spot_id}

    if db.get_bind().dialect.name == "sqlite":
        statement = insert_sqlite(Favorite).values(**identity).on_conflict_do_nothing()
    else:
        statement = (
            insert_mysql(Favorite).values(**identity).on_duplicate_key_update(spot_id=spot_id)
        )
    db.execute(statement)
    db.commit()
    return Response(status_code=204)


@router.delete("/spots/{spot_id}/favorite", status_code=204)
def unsave_spot(spot_id: SpotId, db: Database, user: SignedInUser) -> Response:
    require_spot(spot_id, db)
    db.execute(delete(Favorite).where(Favorite.user_id == user.id, Favorite.spot_id == spot_id))
    db.commit()
    return Response(status_code=204)
