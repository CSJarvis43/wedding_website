import csv
import io
import re
import zipfile

import pytest
from openpyxl import Workbook

from wedding.spreadsheets import (
    MAX_BYTES,
    MAX_ROWS,
    MAX_SCANNED_ROWS,
    Row,
    SpreadsheetError,
    SpreadsheetTooLarge,
    parse_spreadsheet,
)

REQUIRED = ["Household", "First name", "Last name"]
OPTIONAL = ["Nickname", "Plus-ones"]

HEADER = ["Household", "First name", "Last name", "Nickname", "Plus-ones"]
DATA = [
    ["The Doe Family", "Jane", "Doe", "", 1],
    ["The Doe Family", "John", "Doe", "Johnny", 1],
    ["Richard Roe", "Richard", "Roe", None, None],
]
EXPECTED = [
    Row(
        2,
        {
            "Household": "The Doe Family",
            "First name": "Jane",
            "Last name": "Doe",
            "Nickname": "",
            "Plus-ones": "1",
        },
    ),
    Row(
        3,
        {
            "Household": "The Doe Family",
            "First name": "John",
            "Last name": "Doe",
            "Nickname": "Johnny",
            "Plus-ones": "1",
        },
    ),
    Row(
        4,
        {
            "Household": "Richard Roe",
            "First name": "Richard",
            "Last name": "Roe",
            "Nickname": "",
            "Plus-ones": "",
        },
    ),
]


def make_csv(rows, encoding="utf-8") -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    for row in rows:
        writer.writerow(["" if v is None else v for v in row])
    return buf.getvalue().encode(encoding)


def make_xlsx(rows) -> bytes:
    wb = Workbook()
    ws = wb.active
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def parse(filename, data):
    return parse_spreadsheet(filename, data, required=REQUIRED, optional=OPTIONAL)


def test_csv_parses_with_row_numbers():
    assert parse("guests.csv", make_csv([HEADER, *DATA])) == EXPECTED


def test_csv_with_bom_parses_the_same():
    assert parse("guests.csv", make_csv([HEADER, *DATA], encoding="utf-8-sig")) == EXPECTED


def test_xlsx_parses_the_same():
    assert parse("guests.xlsx", make_xlsx([HEADER, *DATA])) == EXPECTED


def test_extension_is_case_insensitive():
    assert parse("GUESTS.XLSX", make_xlsx([HEADER, *DATA])) == EXPECTED


def test_headers_match_in_any_order_and_case_and_extra_columns_are_ignored():
    header = ["  last NAME ", "Notes", "household", "FIRST name"]
    rows = [header, ["Doe", "ignore me", "The Doe Family", "Jane"]]
    assert parse("guests.csv", make_csv(rows)) == [
        Row(
            2,
            {
                "Household": "The Doe Family",
                "First name": "Jane",
                "Last name": "Doe",
                "Nickname": "",
                "Plus-ones": "",
            },
        )
    ]


def test_values_are_trimmed():
    rows = [HEADER, ["  The Doe Family ", " Jane", "Doe  ", "", " 2 "]]
    [row] = parse("guests.csv", make_csv(rows))
    assert row.values["Household"] == "The Doe Family"
    assert row.values["Plus-ones"] == "2"


def test_blank_rows_are_skipped_but_row_numbers_still_count():
    rows = [HEADER, DATA[0], ["", "", "", "", ""], [None] * 5, DATA[2]]
    for name, data in [("g.csv", make_csv(rows)), ("g.xlsx", make_xlsx(rows))]:
        parsed = parse(name, data)
        assert [r.number for r in parsed] == [2, 5]


def with_dimension(xlsx: bytes, ref: str) -> bytes:
    """Rewrite the sheet's recorded size, as some exporters get it wrong."""
    source = zipfile.ZipFile(io.BytesIO(xlsx))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename == "xl/worksheets/sheet1.xml":
                data, count = re.subn(
                    rb'<dimension ref="[^"]*"', f'<dimension ref="{ref}"'.encode(), data
                )
                assert count == 1
            target.writestr(info, data)
    return out.getvalue()


@pytest.mark.parametrize("ref", ["A1:E1", "A1:E9000"])
def test_xlsx_rows_are_read_whatever_size_the_sheet_records(ref):
    data = with_dimension(make_xlsx([HEADER, *DATA]), ref)
    assert parse("guests.xlsx", data) == EXPECTED


def test_xlsx_numbers_become_plain_text():
    rows = [HEADER, ["The Doe Family", "Jane", "Doe", None, 2.0], ["Roe", 7, "Roe", None, 1.5]]
    parsed = parse("guests.xlsx", make_xlsx(rows))
    assert parsed[0].values["Plus-ones"] == "2"
    assert parsed[1].values["First name"] == "7"
    assert parsed[1].values["Plus-ones"] == "1.5"


def test_missing_required_column_is_rejected():
    rows = [["Household", "First name"], ["The Doe Family", "Jane"]]
    with pytest.raises(SpreadsheetError, match="Last name"):
        parse("guests.csv", make_csv(rows))


def test_repeated_column_is_rejected():
    rows = [[*HEADER, "household"], ["a", "b", "c", "d", "e", "f"]]
    with pytest.raises(SpreadsheetError, match="Household"):
        parse("guests.csv", make_csv(rows))


def test_empty_file_is_rejected():
    with pytest.raises(SpreadsheetError):
        parse("guests.csv", b"")


@pytest.mark.parametrize("filename", ["guests.pdf", "guests.xls", "guests", "guests.csv.exe"])
def test_unknown_extension_is_rejected(filename):
    with pytest.raises(SpreadsheetError, match="CSV or XLSX"):
        parse(filename, make_csv([HEADER, *DATA]))


def test_non_utf8_csv_is_rejected():
    data = make_csv([HEADER, ["Café Family", "José", "Doe", "", ""]], encoding="latin-1")
    with pytest.raises(SpreadsheetError, match="UTF-8"):
        parse("guests.csv", data)


def test_xlsx_that_is_not_a_workbook_is_rejected():
    with pytest.raises(SpreadsheetError, match="Excel"):
        parse("guests.xlsx", make_csv([HEADER, *DATA]))


def test_zip_that_is_not_a_workbook_is_rejected():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("hello.txt", "not a workbook")
    with pytest.raises(SpreadsheetError, match="Excel"):
        parse("guests.xlsx", buf.getvalue())


def test_xlsx_that_expands_too_far_is_rejected():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", b" " * 60_000_000)
    data = buf.getvalue()
    assert len(data) < MAX_BYTES
    with pytest.raises(SpreadsheetError, match="Excel"):
        parse("guests.xlsx", data)


def test_too_many_rows_is_rejected():
    rows = [HEADER] + [["H", "Jane", "Doe", "", ""]] * (MAX_ROWS + 1)
    for name, data in [("g.csv", make_csv(rows)), ("g.xlsx", make_xlsx(rows))]:
        with pytest.raises(SpreadsheetError, match=str(MAX_ROWS)):
            parse(name, data)


def test_a_sheet_of_mostly_blank_rows_stops_early():
    rows = [HEADER] + [[""] * 5] * (MAX_SCANNED_ROWS + 1) + [DATA[0]]
    with pytest.raises(SpreadsheetError, match=str(MAX_ROWS)):
        parse("g.csv", make_csv(rows))


def test_exactly_max_rows_is_allowed():
    rows = [HEADER] + [["H", "Jane", "Doe", "", ""]] * MAX_ROWS
    assert len(parse("g.csv", make_csv(rows))) == MAX_ROWS


def test_file_over_the_size_limit_is_rejected():
    with pytest.raises(SpreadsheetTooLarge):
        parse("guests.csv", b"a" * (MAX_BYTES + 1))


CSV_HEADER = "Household,First name,Last name,Notes\n"


@pytest.mark.parametrize(
    "body",
    [
        # An unclosed quote would swallow every later row into one value.
        'A,Ann,Doe,"5ft tall\nB,Bo,Doe,\nC,Cy,Doe,\n',
        'A,Ann,Doe,"5ft" tall\n',
        'A,Ann,Doe,"5ft\nB,"Bo",Doe,\n',
    ],
)
def test_a_csv_with_a_broken_quote_is_rejected_naming_the_row(body):
    data = (CSV_HEADER + "Z,Zed,Doe,\n" + body).encode()

    with pytest.raises(SpreadsheetError, match="quote marks in the row starting on line 3"):
        parse("guests.csv", data)


def test_a_quote_inside_an_unquoted_value_is_kept():
    data = (CSV_HEADER + 'A,Ann,Doe "DJ",\n').encode()

    [row] = parse("guests.csv", data)

    assert row.values["Last name"] == 'Doe "DJ"'
