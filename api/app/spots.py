from datetime import UTC, datetime
from typing import Annotated, Literal
from unicodedata import normalize

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Query, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import ColumnElement, Select, and_, delete, func, literal, or_, select, update
from sqlalchemy.orm import Session

from .auth import current_user, optional_user, unauthorized
from .config import Settings, get_settings
from .db import Database, ReactionDatabase, commit_reaction
from .metrics import count_after_commit
from .models import Favorite, Post, SearchTerm, Spot, User
from .nearby import Nearby

router = APIRouter(tags=["spots"])

SpotCategory = Literal["viewpoint", "cafe", "rest", "onsen"]
category_terms: dict[str, SpotCategory] = {
    "景色": "viewpoint",
    "カフェ": "cafe",
    "休憩": "rest",
    "温泉": "onsen",
}
Viewer = Annotated[User | None, Depends(optional_user)]
SignedInUser = Annotated[User, Depends(current_user)]
SpotId = Annotated[int, Path(gt=0, le=2_147_483_647)]
SpotSettings = Annotated[Settings, Depends(get_settings)]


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
    has_photo: bool = False
    saved: bool = False
    post_count: int = 0

    @field_validator("created_at", mode="before")
    @classmethod
    def attach_utc(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=UTC)
        return value


class SearchSuggestions(BaseModel):
    popular: list[str]


class SearchEvent(BaseModel):
    query: str = Field(min_length=1, max_length=120)


def normalize_search(value: str) -> str:
    return " ".join(normalize("NFKC", value).casefold().split())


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


def spot_response(spot: Spot, saved: bool, post_count: int, settings: Settings) -> SpotPublic:
    item = SpotPublic.model_validate(spot)
    item.has_photo = bool(spot.google_place_id and settings.google_places_configured)
    item.saved = saved
    item.post_count = post_count
    return item


@router.get("/spots", response_model=list[SpotPublic])
def list_spots(
    db: Database,
    viewer: Viewer,
    settings: SpotSettings,
    near: Nearby,
    q: Annotated[str | None, Query(max_length=120)] = None,
    category: SpotCategory | None = None,
    region: Annotated[str | None, Query(max_length=100)] = None,
    saved: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
    before_created_at: AwareDatetime | None = None,
    before_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
) -> list[SpotPublic]:
    statement, favorite_exists = spot_statement(viewer)
    if near:
        statement = statement.where(near.contains_spot())
    if saved:
        if viewer is None:
            raise unauthorized()
        statement = statement.where(favorite_exists)
    if category:
        statement = statement.where(Spot.category == category)
    if region and (clean_region := region.strip()):
        statement = statement.where(Spot.region == clean_region)
    if q and (keyword := q.strip()):
        matches = [
            Spot.name.icontains(keyword, autoescape=True),
            Spot.description.icontains(keyword, autoescape=True),
            Spot.region.icontains(keyword, autoescape=True),
        ]
        if matched_category := category_terms.get(normalize_search(keyword)):
            matches.append(Spot.category == matched_category)
        statement = statement.where(or_(*matches))
    if before_created_at is not None or before_id is not None:
        if before_created_at is None or before_id is None or offset:
            raise HTTPException(
                status_code=422,
                detail="Provide before_created_at and before_id together without offset",
            )
        try:
            boundary = before_created_at.astimezone(UTC).replace(tzinfo=None)
        except OverflowError as error:
            raise HTTPException(status_code=422, detail="Invalid before_created_at") from error
        statement = statement.where(
            or_(
                Spot.created_at < boundary,
                and_(Spot.created_at == boundary, Spot.id < before_id),
            )
        )
    statement = statement.order_by(Spot.created_at.desc(), Spot.id.desc())
    return [
        spot_response(spot, is_saved, post_count, settings)
        for spot, is_saved, post_count in db.execute(statement.offset(offset).limit(limit))
    ]


@router.get("/spots/search-suggestions")
def search_suggestions(db: Database) -> SearchSuggestions:
    statement = select(SearchTerm.term).order_by(SearchTerm.count.desc(), SearchTerm.id).limit(8)
    return SearchSuggestions(popular=list(db.scalars(statement)))


@router.post("/spots/search-events", status_code=204)
def record_search_event(event: SearchEvent, db: Database) -> Response:
    query = normalize_search(event.query)
    if query:
        # Compare in memory so unapproved user input never becomes a SQL parameter.
        terms = db.execute(select(SearchTerm.id, SearchTerm.term)).all()
        term_id = next(
            (term_id for term_id, term in terms if normalize_search(term) == query), None
        )
        if term_id is not None:
            db.execute(
                update(SearchTerm)
                .where(SearchTerm.id == term_id)
                .values(count=SearchTerm.count + 1)
            )
            db.commit()
    return Response(status_code=204)


@router.get("/spots/{spot_id}", response_model=SpotPublic)
def read_spot(spot_id: SpotId, db: Database, viewer: Viewer, settings: SpotSettings) -> SpotPublic:
    statement, _ = spot_statement(viewer)
    record = db.execute(statement.where(Spot.id == spot_id)).one_or_none()
    if record is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    return spot_response(*record, settings=settings)


def require_spot(spot_id: int, db: Session) -> None:
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")


@router.put("/spots/{spot_id}/favorite", status_code=204)
def save_spot(
    spot_id: SpotId, db: ReactionDatabase, user: SignedInUser, tasks: BackgroundTasks
) -> Response:
    require_spot(spot_id, db)
    if commit_reaction(db, Favorite(user_id=user.id, spot_id=spot_id)):
        count_after_commit(tasks, db, "favorite_added")
    return Response(status_code=204)


@router.delete("/spots/{spot_id}/favorite", status_code=204)
def unsave_spot(
    spot_id: SpotId, db: ReactionDatabase, user: SignedInUser, tasks: BackgroundTasks
) -> Response:
    require_spot(spot_id, db)
    result = db.execute(
        delete(Favorite).where(Favorite.user_id == user.id, Favorite.spot_id == spot_id)
    )
    db.commit()
    if result.rowcount == 1:
        count_after_commit(tasks, db, "favorite_removed")
    return Response(status_code=204)
