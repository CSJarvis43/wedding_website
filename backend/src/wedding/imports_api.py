"""Admin imports, under /api/admin/imports: the guest list template, preview and confirm.

The pattern (D18): upload a file and get a preview that saves nothing, then confirm by
sending back the valid rows, which are checked again before anything is created.
"""

import csv
import io
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from openpyxl import Workbook

from wedding.admin_api import CurrentAdmin, DbSession
from wedding.guest_import import (
    OPTIONAL_COLUMNS,
    REQUIRED_COLUMNS,
    ImportPlan,
    plan_import,
    rows_from_spreadsheet,
)
from wedding.spreadsheets import (
    MAX_BYTES,
    SpreadsheetError,
    SpreadsheetTooLarge,
    parse_spreadsheet,
)

router = APIRouter(prefix="/api/admin/imports", tags=["admin"])

TEMPLATE_COLUMNS = [*REQUIRED_COLUMNS, *OPTIONAL_COLUMNS]
# Obviously fake examples, showing that one household spans several rows.
TEMPLATE_EXAMPLES = [
    ["The Doe Family", "Jane", "Doe", "", 1],
    ["The Doe Family", "John", "Doe", "Johnny", 1],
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
    filename: Annotated[str, Query(min_length=1, max_length=255)],
    data: Annotated[bytes, Depends(read_upload)],
) -> ImportPlan:
    """Plan an import from an uploaded .csv or .xlsx. Saves nothing."""
    try:
        rows = parse_spreadsheet(
            filename, data, required=REQUIRED_COLUMNS, optional=OPTIONAL_COLUMNS
        )
    except SpreadsheetTooLarge as error:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, str(error)) from None
    except SpreadsheetError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(error)) from None
    return plan_import(session, rows_from_spreadsheet(rows))
