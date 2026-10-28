"""Scenario 03 — missing & incomplete data.

Entity: Suhana Crafts (Synthetic), FY2024-25.

Deliberately sparse: a bank statement covering only 4 of 12 months, an
ITR PDF reporting only P&L figures (no balance sheet section at all —
cash/receivables/inventory/total_assets/equity are genuinely absent, not
zero), and NO debt schedule document at all.

Expected pipeline behavior:
  - coverage.missing_months should list the 8 absent months.
  - coverage.missing_documents should list "debt_schedule" is NOT itself
    a required_documents entry (per policies/working_capital_v1.yaml,
    required docs are bank_statement/gst_return/itr — debt_schedule is
    not required), so this specifically tests that DSCR/debt-service
    metrics come back not_computable for a genuine missing-input reason
    even when the case still reaches ready_for_review.
  - Metrics needing current_assets/equity/total_debt/debt_service should
    be not_computable with reason "missing input: <field>" — never
    zero-filled or guessed.
  - Metrics needing only revenue/cogs/tax figures (all present) should
    still compute normally.

Formats used: CSV (sparse bank statement), PDF (partial ITR, P&L only),
Excel (GST return).
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_fields_pdf, write_fields_xlsx, write_csv

OUT = Path(__file__).resolve().parent
ENTITY = "Suhana Crafts (Synthetic)"

# ---------------------------------------------------------------------------
# Bank statement (CSV) — only April, May, June, and December are present;
# the other 8 months of FY2024-25 are genuinely missing documents, not
# zero-activity months.
# ---------------------------------------------------------------------------
bank_rows = [
    ["2024-04-01", "Opening Balance", "0", "0", "400000"],
    ["2024-04-18", "Customer Payment - Craft Bazaar", "0", "220000", "620000"],
    ["2024-05-10", "Supplier Payment - Raw Material Co", "180000", "0", "440000"],
    ["2024-05-25", "Customer Payment - Craft Bazaar", "0", "250000", "690000"],
    ["2024-06-14", "Salary Payment", "90000", "0", "600000"],
    ["2024-12-20", "Customer Payment - Festive Orders", "0", "310000", "910000"],
]
write_csv(
    OUT / "01_bank_statement_partial.csv",
    ["date", "description", "debit", "credit", "balance"],
    bank_rows,
)

# ---------------------------------------------------------------------------
# ITR (PDF) — P&L only. No balance sheet section exists on this page at
# all, so cash/receivables/inventory/total_assets/equity/current_liabilities
# must come back genuinely missing (not zero, not fabricated).
# ---------------------------------------------------------------------------
write_fields_pdf(
    OUT / "02_itr_profit_and_loss_only.pdf",
    f"{ENTITY} — ITR Profit and Loss Statement FY2024-25 (Schedule BP extract)",
    [
        ("Profit and Loss", [
            ("Revenue from Operations", "42,00,000"),
            ("Cost of Goods Sold", "26,00,000"),
            ("Operating Expenses", "8,50,000"),
            ("Profit Before Tax", "7,50,000"),
            ("Tax Expense", "1,60,000"),
            ("Net Profit After Tax", "5,90,000"),
        ]),
    ],
)

# ---------------------------------------------------------------------------
# GST return (Excel) — present and complete, included so this scenario
# isolates "missing balance sheet + missing months" rather than every
# document type being incomplete.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "03_gst_return.xlsx", [
    ["Particulars", "Amount (INR)"],
    ["GST Turnover", 4000000],
])

print("Scenario 03 (missing_and_incomplete) generated:", OUT)
