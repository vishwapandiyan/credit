"""Scenario 05 — balance sheet arithmetic errors.

Entity: Mallika Foods (Synthetic), FY2024-25.

Deliberately broken arithmetic in two independent places:
  1. The ITR's own balance sheet: total_assets does NOT equal the
     document's own stated current_assets + net_fixed_assets (total_assets
     is overstated by 500,000 relative to the stated current_assets line,
     which itself correctly sums receivables+inventory+cash).
  2. The bank statement's running balance breaks at one row (a row's
     stated balance does not equal opening +/- that row's debit/credit),
     simulating a transcription error or a skipped transaction.

Expected pipeline behavior:
  - msme.field_validation.check_balance_sheet_arithmetic should produce a
    validation_findings entry for the total_assets mismatch.
  - msme.field_validation.check_bank_balance_continuity should produce a
    validation_findings entry (severity=error) at the broken row, and
    (per the function's existing cascading behavior observed earlier
    this session) likely a second finding for the next row too, since
    the break propagates forward until the next anchor point.
  - Neither error should be silently corrected or hidden — the fields
    stay exactly as stated on the documents, with the mismatch surfaced
    as a separate, additive finding.

Formats used: PDF (ITR with the balance sheet error), Excel (GST return,
clean, isolates the test to the two deliberate errors), CSV (bank
statement with the broken running balance).
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_fields_pdf, write_fields_xlsx, write_csv

OUT = Path(__file__).resolve().parent
ENTITY = "Mallika Foods (Synthetic)"

# ---------------------------------------------------------------------------
# ITR (PDF) — total_assets is deliberately wrong. Real components:
#   net_fixed_assets 1,800,000 + current_assets (900,000 + 1,100,000 +
#   600,000 = 2,600,000) = 4,400,000 actual sum, but the document STATES
#   total_assets as 4,900,000 — a 500,000 overstatement versus its own
#   component lines.
# ---------------------------------------------------------------------------
write_fields_pdf(
    OUT / "01_itr_bad_balance_sheet.pdf",
    f"{ENTITY} — ITR Financial Summary FY2024-25",
    [
        ("Profit and Loss", [
            ("Revenue from Operations", "68,00,000"),
            ("Net Profit After Tax", "4,80,000"),
        ]),
        ("Balance Sheet", [
            ("Net Fixed Assets", "18,00,000"),
            ("Trade Receivables", "9,00,000"),
            ("Inventory", "11,00,000"),
            ("Cash and Bank Balances", "6,00,000"),
            ("Current Assets", "26,00,000"),
            ("Total Assets", "49,00,000"),
            ("Shareholders Equity", "32,00,000"),
            ("Total Debt", "10,00,000"),
            ("Trade Payables", "7,00,000"),
        ]),
    ],
)

# ---------------------------------------------------------------------------
# GST return (Excel) — internally clean, isolates the test to the two
# deliberate errors above/below.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "02_gst_return.xlsx", [
    ["Particulars", "Amount (INR)"],
    ["GST Turnover", 6500000],
])

# ---------------------------------------------------------------------------
# Bank statement (CSV) — running balance breaks at the 4th data row: the
# document states a balance that does not match opening + credit - debit.
# Real arithmetic up to row 3: 500000 + 300000 - 150000 = 650000 (correct,
# matches row 3's stated balance). Row 4 then states credit 200000 but a
# balance of 900000 instead of the correct 850000 (650000 + 200000) — a
# deliberate 50,000 discrepancy. All later rows continue arithmetic
# correctly from the (wrong) stated balance, matching the real-world
# pattern of a single transcription error that the rest of the statement
# is internally consistent with going forward.
# ---------------------------------------------------------------------------
bank_rows = [
    ["2024-04-01", "Opening Balance", "0", "0", "500000"],
    ["2024-04-15", "Customer Payment - Spice Traders", "0", "300000", "800000"],
    ["2024-05-10", "Supplier Payment - Grain Co", "150000", "0", "650000"],
    ["2024-06-05", "Customer Payment - Spice Traders", "0", "200000", "900000"],
    ["2024-07-12", "Supplier Payment - Grain Co", "120000", "0", "780000"],
    ["2024-08-20", "Customer Payment - Retail Chain", "0", "260000", "1040000"],
]
write_csv(
    OUT / "03_bank_statement_broken_balance.csv",
    ["date", "description", "debit", "credit", "balance"],
    bank_rows,
)

print("Scenario 05 (balance_sheet_arithmetic_errors) generated:", OUT)
