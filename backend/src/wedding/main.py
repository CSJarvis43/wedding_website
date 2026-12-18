from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import Session, select

from wedding import admin_api
from wedding.db import get_session
from wedding.settings import get_settings


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    get_settings()  # Fail at startup, not on the first request, if config is missing.
    yield


app = FastAPI(title="Wedding API", lifespan=lifespan)
app.include_router(admin_api.router)


@app.middleware("http")
async def no_store_admin_responses(request: Request, call_next):
    # Admin responses carry guest data. Never let a browser or shared cache keep them, so the
    # back button on a shared computer can't show them after logout. Errors included.
    response = await call_next(request)
    if request.url.path.startswith("/api/admin"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health(session: Annotated[Session, Depends(get_session)]) -> JSONResponse:
    try:
        session.exec(select(1))
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"status": "unavailable"})
    return JSONResponse(content={"status": "ok"})
