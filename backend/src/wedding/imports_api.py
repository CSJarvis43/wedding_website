"""Admin imports, under /api/admin/imports: the guest list template, preview and confirm.

The pattern (D18): upload a file and get a preview that saves nothing, then confirm by
sending back the valid rows, which are checked again before anything is created.
"""

import csv
import io
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from openpyxl import Workbook
from pydantic import BaseModel, Field

from wedding.admin_api import CurrentAdmin, DbSession
from wedding.guest_import import (
    OPTIONAL_COLUMNS,
    REQUIRED_COLUMNS,
    GuestRow,
    ImportPlan,
    apply_import,
    lock_imports,
    plan_import,
    rows_from_spreadsheet,
)
from wedding.postable_import import (
    ApplyResult,
    ConfirmRow,
    HouseholdIndex,
    ImportRejected,
    PostablePlan,
    RowPlan,
    SourceRow,
    UnknownHousehold,
    apply_postable,
    parse_postable,
    plan_postable,
    plan_row,
)
from wedding.spreadsheets import (
    MAX_BYTES,
    MAX_ROWS,
    SpreadsheetError,
    SpreadsheetTooLarge,
    parse_spreadsheet,
)

router = APIRouter(prefix="/api/admin/imports", tags=["admin"])

TEMPLATE_COLUMNS = [*REQUIRED_COLUMNS, *OPTIONAL_COLUMNS]
# Obviously fake examples, showing that one household spans several rows.
TEMPLATE_EXAMPLES = [
    ["The Doe Family", "Jane", "Doe", "", 1, ""],
    ["The Doe Family", "John", "Doe", "Johnny", 1, ""],
    ["The Doe Family", "Jim", "Doe", "", 1, "maybe"],
]
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _download(content: bytes, media_type: str, filename: str) -> Response:
    return Response(
        content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/guests/template.csv")
def guest_template_csv(_admin: CurrentAdmin) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(TEMPLATE_COLUMNS)
    writer.writerows(TEMPLATE_EXAMPLES)
    # With a BOM, so Excel opens it as UTF-8.
    content = buffer.getvalue().encode("utf-8-sig")
    return _download(content, "text/csv; charset=utf-8", "guest-list-template.csv")


@router.get("/guests/template.xlsx")
def guest_template_xlsx(_admin: CurrentAdmin) -> Response:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Guests"
    sheet.append(TEMPLATE_COLUMNS)
    for example in TEMPLATE_EXAMPLES:
        sheet.append([value if value != "" else None for value in example])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return _download(buffer.getvalue(), XLSX_TYPE, "guest-list-template.xlsx")


async def read_upload(request: Request) -> bytes:
    """The raw request body, read from the stream and refused past MAX_BYTES.

    Taking the file as the body (not multipart) keeps it in memory: Starlette spools
    multipart files over 1 MiB to a temporary file before any size check could run.
    """
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_BYTES:
            raise HTTPException(
                status.HTTP_413_CONTENT_TOO_LARGE,
                f"The file is larger than {MAX_BYTES // 1_000_000} MB.",
            )
    return bytes(data)


@router.post("/guests/preview")
def preview_guest_import(
    _admin: CurrentAdmin,
    session: DbSession,
    file_format: Annotated[str, Query(alias="format", max_length=10)],
    data: Annotated[bytes, Depends(read_upload)],
) -> ImportPlan:
    """Plan an import from an uploaded file, `?format=csv` or `xlsx`. Saves nothing.

    Only the type is sent, never the filename: URLs end up in access logs, and a
    guest list's filename can hold family names.
    """
    try:
        rows = parse_spreadsheet(
            f"upload.{file_format}", data, required=REQUIRED_COLUMNS, optional=OPTIONAL_COLUMNS
        )
    except SpreadsheetTooLarge as error:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, str(error)) from None
    except SpreadsheetError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from None
    guest_rows, too_long = rows_from_spreadsheet(rows)
    return plan_import(session, guest_rows, flagged=too_long)


class ConfirmRequest(BaseModel):
    rows: list[GuestRow] = Field(max_length=MAX_ROWS)


class ConfirmResult(BaseModel):
    households_created: int
    guests_created: int  # invited ones
    maybe_guests_created: int


@router.post("/guests")
def confirm_guest_import(
    _admin: CurrentAdmin, session: DbSession, body: ConfirmRequest
) -> ConfirmResult:
    """Create the households and guests for rows from a preview, all or nothing.

    The rows are planned again here, so anything created since the preview is skipped,
    not duplicated, and confirming twice creates nothing the second time.
    """
    lock_imports(session)
    plan = plan_import(session, body.rows, lock=True)
    if plan.flagged:
        problems = " ".join(f"Row {f.row}: {f.message}" for f in plan.flagged[:5])
        more = len(plan.flagged) - 5
        if more > 0:
            problems += f" And {more} more."
        session.rollback()
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"Nothing was imported. {problems}",
        )
    households, guests, maybes = apply_import(session, plan)
    session.commit()
    return ConfirmResult(
        households_created=households, guests_created=guests, maybe_guests_created=maybes
    )


# Postable address book import: fill in addresses and contacts for existing households.


@router.post("/postable/preview")
def preview_postable_import(
    _admin: CurrentAdmin,
    session: DbSession,
    file_format: Annotated[str, Query(alias="format", max_length=10)],
    data: Annotated[bytes, Depends(read_upload)],
) -> PostablePlan:
    """Plan an import of Postable's export, `?format=csv` or `xlsx`. Saves nothing."""
    try:
        rows = parse_postable(file_format, data)
    except SpreadsheetTooLarge as error:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, str(error)) from None
    except SpreadsheetError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from None
    return plan_postable(session, rows)


class ResolveRequest(BaseModel):
    row: SourceRow
    household_id: int = Field(ge=1, le=2**31 - 1)


@router.post("/postable/resolve")
def resolve_postable_row(_admin: CurrentAdmin, session: DbSession, body: ResolveRequest) -> RowPlan:
    """Plan one row against the household the admin picked, with that household's real data."""
    try:
        return plan_row(HouseholdIndex.load(session), body.row, body.household_id)
    except UnknownHousehold:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That household wasn't found.") from None


class PostableConfirmRequest(BaseModel):
    rows: list[ConfirmRow] = Field(max_length=MAX_ROWS)


@router.post("/postable")
def confirm_postable_import(
    _admin: CurrentAdmin, session: DbSession, body: PostableConfirmRequest
) -> ApplyResult:
    """Save the rows the admin reviewed, all or nothing. They are checked again here."""
    try:
        result = apply_postable(session, body.rows)
    except ImportRejected as error:
        session.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from None
    session.commit()
    return result
