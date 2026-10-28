"""One-off generator for the scenario test-fixture folders under
msme_underwriting_test_inputs/. Not part of the application — run this
script manually to (re)build the fixtures:

    python msme_underwriting_test_inputs/_generate_scenarios.py

All data is synthetic. Produces real, readable PDFs (via reportlab, not
scanned images) and real .xlsx workbooks (via openpyxl) alongside CSV/JSON,
so every supported ingestion path (parse_bank_csv, parse_excel_document,
_vision_extract, parse_json_document) has fixture coverage.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas
import openpyxl

ROOT = Path(__file__).resolve().parent


# ---------------------------------------------------------------------------
# PDF helpers
# ---------------------------------------------------------------------------

def write_fields_pdf(path: Path, title: str, sections: list[tuple[str, list[tuple[str, str]]]]) -> None:
    """A text-based PDF laid out as a labelled financial statement:
    a title, then one or more sections, each a list of (label, value) rows.
    This is the shape _vision_extract's financial-fields prompt expects to
    read back out.
    """
    c = canvas.Canvas(str(path), pagesize=A4)
    width, height = A4
    y = height - 2 * cm
    c.setFont("Helvetica-Bold", 14)
    c.drawString(2 * cm, y, title)
    y -= 1 * cm
    c.setFont("Helvetica", 10)
    for section_title, rows in sections:
        if y < 3 * cm:
            c.showPage()
            y = height - 2 * cm
            c.setFont("Helvetica", 10)
        c.setFont("Helvetica-Bold", 11)
        c.drawString(2 * cm, y, section_title)
        y -= 0.6 * cm
        c.setFont("Helvetica", 10)
        for label, value in rows:
            if y < 2 * cm:
                c.showPage()
                y = height - 2 * cm
                c.setFont("Helvetica", 10)
            c.drawString(2.3 * cm, y, str(label))
            c.drawRightString(width - 2 * cm, y, str(value))
            y -= 0.5 * cm
        y -= 0.3 * cm
    c.save()


def write_transactions_pdf(path: Path, title: str, header: list[str], rows: list[list[str]]) -> None:
    """A text-based PDF laid out as a transaction table (date/description/
    debit/credit/balance style) — the shape _vision_extract_bank_statement's
    prompt expects to read back out."""
    c = canvas.Canvas(str(path), pagesize=A4)
    width, height = A4
    y = height - 2 * cm
    c.setFont("Helvetica-Bold", 14)
    c.drawString(2 * cm, y, title)
    y -= 1 * cm
    col_x = [2 * cm, 5 * cm, 10.5 * cm, 13.5 * cm, 16.5 * cm]
    c.setFont("Helvetica-Bold", 9)
    for cx, h in zip(col_x, header):
        c.drawString(cx, y, h)
    y -= 0.5 * cm
    c.line(2 * cm, y + 0.15 * cm, width - 2 * cm, y + 0.15 * cm)
    c.setFont("Helvetica", 9)
    page_num = 1
    for row in rows:
        if y < 2 * cm:
            c.drawRightString(width - 2 * cm, 1.3 * cm, f"Page {page_num}")
            c.showPage()
            page_num += 1
            y = height - 2 * cm
            c.setFont("Helvetica-Bold", 9)
            for cx, h in zip(col_x, header):
                c.drawString(cx, y, h)
            y -= 0.5 * cm
            c.setFont("Helvetica", 9)
        for cx, cell in zip(col_x, row):
            c.drawString(cx, y, str(cell))
        y -= 0.45 * cm
    c.drawRightString(width - 2 * cm, 1.3 * cm, f"Page {page_num}")
    c.save()


def write_garbage_pdf(path: Path) -> None:
    """A PDF with no financial content at all — used for the unreadable-
    document scenario (vision model should honestly decline, not invent
    numbers)."""
    c = canvas.Canvas(str(path), pagesize=A4)
    c.setFont("Helvetica", 10)
    c.drawString(2 * cm, 20 * cm, "This page intentionally contains no financial data.")
    c.drawString(2 * cm, 19 * cm, "Lorem ipsum dolor sit amet, consectetur adipiscing elit.")
    c.save()


# ---------------------------------------------------------------------------
# Excel helpers
# ---------------------------------------------------------------------------

def write_fields_xlsx(path: Path, rows: list[list]) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    for row in rows:
        ws.append(row)
    wb.save(path)


def write_transactions_xlsx(path: Path, header: list[str], rows: list[list]) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(header)
    for row in rows:
        ws.append(row)
    wb.save(path)


def write_empty_xlsx(path: Path) -> None:
    wb = openpyxl.Workbook()
    wb.save(path)


# ---------------------------------------------------------------------------
# CSV helper
# ---------------------------------------------------------------------------

def write_csv(path: Path, header: list[str] | None, rows: list[list]) -> None:
    with path.open("w", newline="") as handle:
        writer = csv.writer(handle)
        if header:
            writer.writerow(header)
        for row in rows:
            writer.writerow(row)


def write_json(path: Path, payload: dict) -> None:
    path.write_text(json.dumps(payload, indent=2))


if __name__ == "__main__":
    print("Import this module from the scenario_*.py builders; run those instead.")
