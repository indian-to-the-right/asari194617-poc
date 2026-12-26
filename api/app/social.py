from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    Header,
    HTTPException,
    Path,
    Query,
    Response,
    status,
)
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import and_, delete, func, literal, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, contains_eager, joinedload

from .auth import UserPublic, current_user, optional_user
from .db import Database, ReactionDatabase, commit_reaction, insert_if_absent
from .metrics import count_after_commit
from .models import Post, PostLike, PostReport, Spot, User
from .nearby import Nearby, NearbyArea

router = APIRouter(tags=["social"])
SignedInUser = Annotated[User, Depends(current_user)]
Viewer = Annotated[User | None, Depends(optional_user)]
PostId = Annotated[int, Path(gt=0, le=2_147_483_647)]
QueryId = Annotated[int | None, Query(gt=0, le=2_147_483_647)]
PostBody = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
ReportReason = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]


class PostCreate(BaseModel):
    body: PostBody
    spot_id: int | None = Field(default=None, gt=0, le=2_147_483_647)


class ReportCreate(BaseModel):
    reason: ReportReason


class PostSpot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    latitude: float
    longitude: float


class PostPublic(BaseModel):
    id: int
    body: str
    author: UserPublic
    spot: PostSpot | None
    created_at: datetime
    like_count: int
    liked: bool


def _public(post: Post, like_count: int, liked: bool) -> PostPublic:
    return PostPublic(
        id=post.id,
        body=post.body,
        author=UserPublic.model_validate(post.user),
        spot=PostSpot.model_validate(post.spot) if post.spot else None,
        created_at=post.created_at.replace(tzinfo=UTC),
        like_count=like_count,
        liked=liked,
    )


def _locked_post(db: Session, post_id: int) -> Post:
    # Serialize changes to the same post and keep its foreign keys present until commit.
    post = db.get(Post, post_id, with_for_update=True)
    if post is None:
        raise HTTPException(status_code=404, detail="Post not found")
    return post


def _posts_for_viewer(viewer_id: int | None, near: NearbyArea | None = None):
    like_count = (
        select(func.count()).where(PostLike.post_id == Post.id).correlate(Post).scalar_subquery()
    )
    liked = (
        select(PostLike.user_id)
        .where(PostLike.post_id == Post.id, PostLike.user_id == viewer_id)
        .correlate(Post)
        .exists()
        if viewer_id is not None
        else literal(False)
    )
    statement = select(Post, like_count, liked).options(joinedload(Post.user))
    if near:
        return (
            statement.join(Post.spot).options(contains_eager(Post.spot)).where(near.contains_spot())
        )
    return statement.options(joinedload(Post.spot))


def _post_boundary(
    created_at: datetime | None, post_id: int | None, direction: str
) -> tuple[datetime, int] | None:
    if created_at is None and post_id is None:
        return None
    if created_at is None or post_id is None:
        raise HTTPException(
            status_code=422, detail=f"Provide {direction}_id and {direction}_created_at together"
        )
    try:
        return created_at.astimezone(UTC).replace(tzinfo=None), post_id
    except OverflowError as error:
        raise HTTPException(status_code=422, detail=f"Invalid {direction}_created_at") from error


@router.get("/posts")
def list_posts(
    db: Database,
    viewer: Viewer,
    near: Nearby,
    spot_id: QueryId = None,
    located: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
    before_id: QueryId = None,
    before_created_at: AwareDatetime | None = None,
    after_id: QueryId = None,
    after_created_at: AwareDatetime | None = None,
) -> list[PostPublic]:
    statement = (
        _posts_for_viewer(viewer.id if viewer else None, near)
        .order_by(Post.created_at.desc(), Post.id.desc())
        .limit(limit)
        .offset(offset)
    )
    if spot_id is not None:
        statement = statement.where(Post.spot_id == spot_id)
    if located:
        statement = statement.where(Post.spot_id.is_not(None))
    if before := _post_boundary(before_created_at, before_id, "before"):
        created_at, anchor_id = before
        statement = statement.where(
            or_(
                Post.created_at < created_at,
                and_(Post.created_at == created_at, Post.id < anchor_id),
            )
        )
    if after := _post_boundary(after_created_at, after_id, "after"):
        created_at, anchor_id = after
        statement = statement.where(
            or_(
                Post.created_at > created_at,
                and_(Post.created_at == created_at, Post.id > anchor_id),
            )
        )
    return [_public(post, count, is_liked) for post, count, is_liked in db.execute(statement)]


def _replay_post(db: Session, user_id: int, key: str, payload: PostCreate) -> PostPublic | None:
    existing = db.execute(
        _posts_for_viewer(user_id).where(Post.user_id == user_id, Post.request_key == key)
    ).one_or_none()
    if existing is None:
        return None
    post, count, is_liked = existing
    if post.body != payload.body or post.spot_id != payload.spot_id:
        raise HTTPException(status_code=409, detail="Idempotency key already used for another post")
    return _public(post, count, is_liked)


@router.post("/posts", status_code=status.HTTP_201_CREATED)
def create_post(
    payload: PostCreate,
    db: Database,
    user: SignedInUser,
    idempotency_key: Annotated[UUID | None, Header(alias="Idempotency-Key")] = None,
) -> PostPublic:
    user_id = user.id
    key = str(idempotency_key) if idempotency_key is not None else None
    if key and (replay := _replay_post(db, user_id, key, payload)) is not None:
        return replay

    spot = db.get(Spot, payload.spot_id) if payload.spot_id is not None else None
    if payload.spot_id is not None and spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    post = Post(body=payload.body, user=user, spot=spot, request_key=key)
    db.add(post)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        # A concurrent request can reserve the key after our initial lookup.
        if key and (replay := _replay_post(db, user_id, key, payload)) is not None:
            return replay
        if payload.spot_id is not None and db.get(Spot, payload.spot_id) is None:
            raise HTTPException(status_code=404, detail="Spot not found") from None
        raise
    result = _public(post, like_count=0, liked=False)
    db.commit()
    return result


@router.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_post(post_id: PostId, db: Database, user: SignedInUser) -> Response:
    post = _locked_post(db, post_id)
    if post.user_id != user.id:
        raise HTTPException(status_code=403, detail="Only the author can delete this post")
    db.delete(post)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/posts/{post_id}/like", status_code=status.HTTP_204_NO_CONTENT)
def like_post(
    post_id: PostId, db: ReactionDatabase, user: SignedInUser, tasks: BackgroundTasks
) -> Response:
    _locked_post(db, post_id)
    if commit_reaction(db, PostLike(user_id=user.id, post_id=post_id)):
        count_after_commit(tasks, db, "like_added")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/posts/{post_id}/like", status_code=status.HTTP_204_NO_CONTENT)
def unlike_post(
    post_id: PostId, db: ReactionDatabase, user: SignedInUser, tasks: BackgroundTasks
) -> Response:
    _locked_post(db, post_id)
    result = db.execute(
        delete(PostLike).where(PostLike.user_id == user.id, PostLike.post_id == post_id)
    )
    db.commit()
    if result.rowcount == 1:
        count_after_commit(tasks, db, "like_removed")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/posts/{post_id}/report", status_code=status.HTTP_204_NO_CONTENT)
def report_post(
    post_id: PostId, payload: ReportCreate, db: Database, user: SignedInUser
) -> Response:
    _locked_post(db, post_id)
    insert_if_absent(
        db,
        PostReport,
        values={"user_id": user.id, "post_id": post_id, "reason": payload.reason},
        key_column="post_id",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
