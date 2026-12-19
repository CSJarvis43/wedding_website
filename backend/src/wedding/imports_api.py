"""Admin imports, under /api/admin/imports: the guest list template, preview and confirm.

The pattern (D18): upload a file and get a preview that saves nothing, then confirm by
sending back the valid rows, which are checked again before anything is created.
"""

import csv
import io

from fastapi import APIRouter, Response
from openpyxl import Workbook

from wedding.admin_api import CurrentAdmin
from wedding.guest_import import OPTIONAL_COLUMNS, REQUIRED_COLUMNS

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
