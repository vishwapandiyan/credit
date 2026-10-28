"""Scenario 02 — conflicting documents.

Entity: Rohini Auto Components (Synthetic), FY2024-25.

Two financial-summary documents for the SAME entity and period disagree on
revenue, total_assets, and equity — a realistic case of two different
filings/drafts for the same year that were never reconciled. A clean bank
statement and GST return are included so the conflict is isolated to the
financial-summary figures specifically, not noise from every document.

Expected pipeline behavior:
  - case["field_conflicts"] should contain entries for revenue, total_assets,
    equity (both values preserved, neither silently dropped/averaged).
  - Metrics that depend on these fields (current_ratio if current_assets
    also conflicts, debt_to_equity, etc.) should come back
    not_computable / "conflicting verified inputs" rather than guessing.
  - Metrics that do NOT depend on conflicting fields (e.g. anything using
    only cash, receivables, which agree here) should still compute.

Formats used: PDF + Excel for the two conflicting financial summaries,
CSV for the bank statement, JSON for the GST return.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_fields_pdf, write_fields_xlsx, write_csv, write_json

OUT = Path(__file__).resolve().parent
ENTITY = "Rohini Auto Components (Synthetic)"

# ---------------------------------------------------------------------------
# Financial summary A (PDF) — the "official" filed ITR figures.
# ---------------------------------------------------------------------------
write_fields_pdf(
    OUT / "01_financials_filed_itr.pdf",
    f"{ENTITY} — Income Tax Return (ITR) Financial Statement FY2024-25",
    [
        ("Profit and Loss", [
            ("Revenue from Operations", "1,80,00,000"),
            ("Net Profit After Tax", "14,00,000"),
        ]),
        ("Balance Sheet", [
            ("Total Assets", "1,20,00,000"),
            ("Shareholders Equity", "70,00,000"),
            ("Cash and Bank Balance", "9,50,000"),
            ("Trade Receivables", "22,00,000"),
        ]),
    ],
)

# ---------------------------------------------------------------------------
# Financial summary B (Excel) — an internal management-accounts draft for
# the SAME period that was never reconciled with the filed ITR above.
# Cash and receivables genuinely agree (same bank/ledger source); revenue,
# total_assets, and equity do not.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "02_financials_management_draft.xlsx", [
    ["Particulars", "Amount (INR)"],
    ["Revenue", 21000000],
    ["Total Assets", 13800000],
    ["Net Worth", 8200000],
    ["Cash and Bank Balances", 950000],
    ["Trade Receivables", 2200000],
])

# ---------------------------------------------------------------------------
# Bank statement (CSV) — internally consistent, not itself part of the
# conflict; isolates the test to the two financial-summary documents.
# ---------------------------------------------------------------------------
bank_rows = [
    ["2024-04-01", "Opening Balance", "0", "0", "600000"],
    ["2024-04-15", "Customer Payment - Delta Motors", "0", "480000", "1080000"],
    ["2024-05-20", "Supplier Payment - Metal Works", "350000", "0", "730000"],
    ["2024-06-14", "Customer Payment - Delta Motors", "0", "510000", "1240000"],
    ["2024-07-05", "Salary Payment", "280000", "0", "960000"],
    ["2024-08-18", "Customer Payment - Omega Fleet", "0", "440000", "1400000"],
    ["2024-09-30", "Supplier Payment - Metal Works", "450000", "0", "950000"],
    ["2024-10-12", "Customer Payment - Delta Motors", "0", "400000", "1350000"],
    ["2024-11-22", "Rent Payment", "150000", "0", "1200000"],
    ["2024-12-14", "Customer Payment - Omega Fleet", "0", "380000", "1580000"],
    ["2025-01-18", "Supplier Payment - Metal Works", "420000", "0", "1160000"],
    ["2025-02-10", "Customer Payment - Delta Motors", "0", "360000", "1520000"],
    ["2025-03-30", "Other Operating Expenses", "570000", "0", "950000"],
]
write_csv(
    OUT / "03_bank_statement.csv",
    ["date", "description", "debit", "credit", "balance"],
    bank_rows,
)

# ---------------------------------------------------------------------------
# GST return (JSON) — its own turnover figure, deliberately different from
# BOTH financial summaries' revenue (a normal, non-conflicting situation —
# GST turnover and book revenue are different concepts by design).
# ---------------------------------------------------------------------------
write_json(OUT / "04_gst_return.json", {
    "document_type": "gst_return",
    "period_start": "2024-04-01",
    "period_end": "2025-03-31",
    "legal_name": ENTITY,
    "annual_reconciliation": {
        "gstr1_taxable_turnover_inr": 17500000,
        "gstr3b_taxable_turnover_inr": 17500000,
        "difference_inr": 0,
    },
    "fields": [
        {"key": "GST Turnover", "value": "17500000", "page": 1, "confidence": 0.9, "status": "verified"},
    ],
})

print("Scenario 02 (conflicting_documents) generated:", OUT)
