from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import Session, select

from wedding import (
    admin_api,
    audit_api,
    guest_api,
    households_api,
    imports_api,
    registry_api,
)
from wedding.db import get_session
from wedding.settings import get_settings


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    get_settings()  # Fail at startup, not on the first request, if config is missing.
    yield


# The built-in docs routes are off: the ones below serve them only outside production, decided
# per request because settings aren't read when the app is created.
app = FastAPI(
    title="Wedding API", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
)
# Before admin_api, so its fixed paths win over /households/{household_id}.
app.include_router(households_api.router)
app.include_router(admin_api.router)
app.include_router(audit_api.router)
app.include_router(guest_api.router)
app.include_router(imports_api.router)
app.include_router(registry_api.public_router)
app.include_router(registry_api.household_router)
app.include_router(registry_api.admin_router)


@app.exception_handler(RequestValidationError)
async def validation_errors_without_input(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    # FastAPI's default 422 echoes each error's `input`, and for a missing field that is the
    # whole body: an address, a password, a link token. Send back only where and what kind.
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": [{"loc": list(e["loc"]), "type": e["type"]} for e in exc.errors()]},
    )


def require_docs_enabled() -> None:
    if get_settings().app_env == "production":
        raise HTTPException(status.HTTP_404_NOT_FOUND)


@app.get("/openapi.json", include_in_schema=False, dependencies=[Depends(require_docs_enabled)])
def openapi_schema() -> JSONResponse:
    return JSONResponse(app.openapi())


@app.get("/docs", include_in_schema=False, dependencies=[Depends(require_docs_enabled)])
def swagger_docs() -> HTMLResponse:
    return get_swagger_ui_html(openapi_url="/openapi.json", title=f"{app.title} docs")


@app.middleware("http")
async def no_store_private_responses(request: Request, call_next):
    # Admin and household responses carry guest data (and a link's cookie). Never let a browser
    # or shared cache keep them, so the back button on a shared computer can't show them after
    # logout. Errors included.
    response = await call_next(request)
    if request.url.path.startswith(("/api/admin", "/api/household")):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health(session: Annotated[Session, Depends(get_session)]) -> JSONResponse:
    try:
        session.exec(select(1))
    except SQLAlchemyError:
        return JSONResponse(status_code=503, content={"status": "unavailable"})
    return JSONResponse(content={"status": "ok"})
