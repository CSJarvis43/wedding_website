"""Read uploaded CSV and XLSX spreadsheets in memory.

Uploads hold real guest data, so they are parsed from bytes and never written
to disk. Limits keep a small file from doing a lot of work: MAX_BYTES on the
upload, MAX_UNZIPPED_BYTES on what an XLSX may expand to, MAX_ROWS data rows,
and MAX_COLUMNS columns read from an XLSX.
"""

import csv
import io
import zipfile
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import PurePath

from openpyxl import load_workbook

MAX_BYTES = 1_000_000
MAX_UNZIPPED_BYTES = 20_000_000
MAX_ROWS = 1_000
MAX_COLUMNS = 100
# Rows read in total, blank ones included, so a sheet of empty rows still stops.
MAX_SCANNED_ROWS = MAX_ROWS * 5


class SpreadsheetError(ValueError):
    """The file can't be used. The message is safe to show the admin."""


class SpreadsheetTooLarge(SpreadsheetError):
    pass


@dataclass(frozen=True)
class Row:
    """One data row: its spreadsheet row number and its values by column name."""

    number: int
    values: dict[str, str]


def parse_spreadsheet(
    filename: str, data: bytes, *, required: Sequence[str], optional: Sequence[str] = ()
) -> list[Row]:
    """Parse a .csv or .xlsx upload into rows keyed by the given column names.

    Headers are matched ignoring case and surrounding spaces, in any order;
    other columns are ignored. Values are trimmed text, blank rows are skipped,
    and row numbers count the header as row 1.
    """
    if len(data) > MAX_BYTES:
        raise SpreadsheetTooLarge(f"The file is larger than {MAX_BYTES // 1_000_000} MB.")

    suffix = PurePath(filename).suffix.lower()
    if suffix == ".csv":
        lines = _csv_lines(data)
    elif suffix == ".xlsx":
        lines = _xlsx_lines(data)
    else:
        raise SpreadsheetError("Upload a CSV or XLSX file.")

    return _rows(lines, required, optional)


def _csv_lines(data: bytes) -> Iterator[list[str]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise SpreadsheetError("The CSV file must be saved as UTF-8.") from None
    # Strict, or an unclosed quote silently swallows every later row into one value.
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    start = 1  # the line the row being read begins on
    try:
        for values in reader:
            yield values
            start = reader.line_num + 1
    except csv.Error:
        # csv's own message ("unexpected end of data") means nothing to an admin.
        raise SpreadsheetError(
            "The CSV file couldn't be read. "
            f"Check the quote marks in the row starting on line {start}."
        ) from None


def _xlsx_lines(data: bytes) -> Iterator[list[str]]:
    unreadable = SpreadsheetError("The file couldn't be read as an Excel workbook.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            unzipped = sum(info.file_size for info in archive.infolist())
    except zipfile.BadZipFile:
        raise unreadable from None
    if unzipped > MAX_UNZIPPED_BYTES:
        raise unreadable

    try:
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:  # openpyxl raises many types for a bad workbook
        raise unreadable from None
    try:
        sheet = workbook.worksheets[0]
        # Read the rows that are there, not the size the file records, which some
        # exporters get wrong (too small silently drops rows).
        sheet.reset_dimensions()
        for values in sheet.iter_rows(max_col=MAX_COLUMNS, values_only=True):
            yield [_cell_text(value) for value in values]
    except SpreadsheetError:
        raise
    except Exception:
        raise unreadable from None
    finally:
        workbook.close()


def _cell_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _rows(
    lines: Iterable[list[str]], required: Sequence[str], optional: Sequence[str]
) -> list[Row]:
    lines = iter(lines)
    header = next(lines, None)
    if header is None:
        raise SpreadsheetError("The file is empty.")
    columns = _match_header(header, required, optional)

    rows: list[Row] = []
    for number, line in enumerate(lines, start=2):
        if number > MAX_SCANNED_ROWS + 1:
            raise SpreadsheetError(f"The file has more than {MAX_ROWS} rows.")
        cells = [cell.strip() for cell in line]
        if not any(cells):
            continue
        if len(rows) == MAX_ROWS:
            raise SpreadsheetError(f"The file has more than {MAX_ROWS} rows.")
        values = {name: "" for name in (*required, *optional)}
        for index, name in columns.items():
            if index < len(cells):
                values[name] = cells[index]
        rows.append(Row(number, values))
    return rows


def _match_header(
    header: list[str], required: Sequence[str], optional: Sequence[str]
) -> dict[int, str]:
    known = {name.casefold(): name for name in (*required, *optional)}
    columns: dict[int, str] = {}
    for index, cell in enumerate(header):
        name = known.get(cell.strip().casefold())
        if name is None:
            continue
        if name in columns.values():
            raise SpreadsheetError(f"The column “{name}” appears more than once.")
        columns[index] = name

    missing = [name for name in required if name not in columns.values()]
    if missing:
        raise SpreadsheetError("Missing columns: " + ", ".join(missing) + ".")
    return columns
