import json
import logging
import re
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, union_all
from sqlalchemy.exc import SQLAlchemyError

from app import association, auth, maps, metrics, passkeys, place_photos, social, spots
from app.config import Settings
from app.db import Database, build_engine, build_session_factory
from app.models import Base

# Resolve every mapped column in one round trip without reading any data.
# A newer schema can have extra columns during an application rollback.
schema_probe = union_all(
    *(
        select(1).select_from(select(table).limit(0).subquery())
        for table in Base.metadata.tables.values()
    )
)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    engine = build_engine(settings.database_url)

    @asynccontextmanager
    async def lifespan(_application: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            engine.dispose()

    application = FastAPI(title="Yorimichi Ride API", version="0.1.0", lifespan=lifespan)
    application.state.settings = settings
    application.state.engine = engine
    application.state.session_factory = build_session_factory(engine)

    if settings.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_methods=["GET", "POST", "PUT", "DELETE"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
            expose_headers=["X-Request-ID"],
        )

    @application.middleware("http")
    async def response_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        started = perf_counter()
        # nginx replaces incoming IDs. Direct clients may omit the header.
        request_id = request.headers.get("X-Request-ID", "")
        if not re.fullmatch("[a-f0-9]{32}", request_id):
            request_id = uuid4().hex
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        if request.url.path.startswith("/v1/"):
            response.headers["Cache-Control"] = "private, no-store"
        if reason := getattr(request.state, "failure_reason", None):
            logging.getLogger(__name__).warning(
                json.dumps(
                    {
                        "request_id": request_id,
                        "reason": reason,
                        "status": response.status_code,
                        "duration_ms": round((perf_counter() - started) * 1000, 2),
                    }
                )
            )
        return response

    @application.exception_handler(RequestValidationError)
    async def validation_error_response(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {"loc": error["loc"], "msg": error["msg"], "type": error["type"]}
            for error in exc.errors()
        ]
        return JSONResponse(status_code=422, content={"detail": errors})

    @application.get("/v1/capabilities", tags=["release"])
    def capabilities() -> dict[str, list[str]]:
        supported = ["spots-v1", "posts-v1", "nearby-v1"]
        if settings.mail_transport == "smtp" or settings.resend_api_key:
            supported.extend(("email-sign-in-v1", "open-registration-v1"))
        if settings.passkey_rp_id and settings.passkey_allowed_origins:
            supported.append("passkeys-v1")
        return {"capabilities": supported}

    @application.get("/livez", tags=["health"])
    def liveness() -> dict[str, str]:
        return {"status": "ok"}

    @application.get("/healthz", tags=["health"])
    def readiness(db: Database) -> dict[str, str]:
        try:
            db.execute(schema_probe).close()
        except SQLAlchemyError as exc:
            raise HTTPException(status_code=503, detail="database unavailable") from exc
        return {"status": "ok"}

    application.include_router(association.router)
    for router in (
        auth.router,
        passkeys.router,
        spots.router,
        social.router,
        maps.router,
        metrics.router,
        place_photos.router,
    ):
        application.include_router(router, prefix="/v1")

    return application


app = create_app()
