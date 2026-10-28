"""Scenario 04 — unreadable documents.

Entity: (none — this scenario tests extraction failure handling itself,
not a specific borrower's financials).

Three documents that should each be honestly marked unreadable/empty
rather than producing fabricated zero-valued fields or transactions:
  - 01_garbage.pdf          a PDF with no financial content at all (real
                              vision call — the model should decline to
                              report any fields, not invent plausible ones)
  - 02_empty_workbook.xlsx  a completely empty .xlsx (no rows at all)
  - 03_header_only.csv      a bank-statement-shaped CSV with a valid
                              header row but zero data rows

Expected pipeline behavior:
  - 01: readable should be False (or fields/transactions empty with an
    honest unread_reason) — never a fabricated field claiming a value
    that isn't really on the page.
  - 02: readable False, "Excel file has no readable rows".
  - 03: readable True (a header with zero data rows is not itself
    unreadable — it is a real, valid statement of "no transactions in
    this period"), transactions == [], bank_credits should be "0.00"
    (a real computed sum of zero transactions, not a missing value — this
    is the one case where a true zero is the honest answer, since summing
    zero numbers is mathematically zero, not "unknown").
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_garbage_pdf, write_empty_xlsx, write_csv

OUT = Path(__file__).resolve().parent

write_garbage_pdf(OUT / "01_garbage.pdf")
write_empty_xlsx(OUT / "02_empty_workbook.xlsx")
write_csv(
    OUT / "03_header_only.csv",
    ["date", "description", "debit", "credit", "balance"],
    [],
)

print("Scenario 04 (unreadable_documents) generated:", OUT)
