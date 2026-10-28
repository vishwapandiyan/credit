"""Scenario 01 — clean & consistent.

Entity: Keerti Textiles (Synthetic), FY2024-25.
Every document agrees. Balance sheet ties out exactly. Bank statement
running balance ties out row to row. GST turnover matches invoice-register
turnover matches book revenue is NOT claimed (gst_turnover and revenue stay
genuinely distinct fields, same as the original canonical package) but both
are internally correct for their own concept. No conflicts, no validation
findings expected.

Formats used (deliberately all non-JSON except the debt schedule, to
exercise PDF + Excel + CSV ingestion end to end):
  - 01_bank_statement.pdf          (PDF, transaction table)
  - 02_financials_itr.pdf          (PDF, labelled fields)
  - 03_gst_returns.xlsx            (Excel, labelled fields)
  - 04_sales_invoices_summary.csv  (CSV, labelled fields)
  - 05_debt_schedule.json          (JSON, kept structured since this
                                     document type has no dedicated
                                     line-item format in this pipeline)
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import (
    write_fields_pdf, write_transactions_pdf, write_fields_xlsx, write_csv, write_json,
)

OUT = Path(__file__).resolve().parent

ENTITY = "Keerti Textiles (Synthetic)"

# ---------------------------------------------------------------------------
# Bank statement (PDF, transaction table): opening 20,00,000 -> closing
# 27,80,000 (matches the ITR's "Cash and Bank Balance" below exactly),
# ties out row to row, no unmatched credits.
# ---------------------------------------------------------------------------
bank_rows = [
    ["2024-04-01", "Opening Balance", "0", "0", "2000000"],
    ["2024-04-10", "Customer Payment - Northline Apparel", "0", "600000", "2600000"],
    ["2024-04-22", "Supplier Payment - Yarn Co", "650000", "0", "1950000"],
    ["2024-05-08", "Customer Payment - Vista Retail", "0", "550000", "2500000"],
    ["2024-05-20", "Salary Payment", "320000", "0", "2180000"],
    ["2024-06-12", "Customer Payment - Northline Apparel", "0", "625000", "2805000"],
    ["2024-06-25", "GST Payment", "180000", "0", "2625000"],
    ["2024-07-15", "Supplier Payment - Dye Works", "720000", "0", "1905000"],
    ["2024-08-10", "Customer Payment - Vista Retail", "0", "575000", "2480000"],
    ["2024-09-18", "Term Loan EMI", "95000", "0", "2385000"],
    ["2024-10-22", "Customer Payment - Northline Apparel", "0", "650000", "3035000"],
    ["2024-11-15", "Supplier Payment - Yarn Co", "390000", "0", "2645000"],
    ["2024-12-20", "Rent Payment", "60000", "0", "2585000"],
    ["2025-01-10", "Customer Payment - Vista Retail", "0", "590000", "3175000"],
    ["2025-02-14", "Supplier Payment - Dye Works", "345000", "0", "2830000"],
    ["2025-03-28", "Other Operating Expenses", "50000", "0", "2780000"],
]
write_transactions_pdf(
    OUT / "01_bank_statement.pdf",
    f"{ENTITY} — Bank Statement FY2024-25",
    ["Date", "Description", "Debit", "Credit", "Balance"],
    bank_rows,
)

# ---------------------------------------------------------------------------
# ITR-style financials (PDF, labelled fields). Balance sheet and P&L both
# tie out exactly.
#   total_assets = fixed_assets(2,500,000) + current_assets
#   current_assets = receivables(1,200,000) + inventory(1,800,000)
#                   + cash(2,780,000) = 5,780,000
#   total_assets = 8,280,000
#   total_liabilities = equity(5,500,000) + total_debt(1,500,000)
#                      + current_liabilities(1,280,000) = 8,280,000
#   revenue(9,600,000) + other_income(90,000) - cogs(5,800,000)
#     - operating_expenses(1,450,000) - depreciation(250,000)
#     - interest_expense(180,000) = profit_before_tax(2,010,000)
#   profit_before_tax - tax_expense(410,000) = net_income(1,600,000)
# ---------------------------------------------------------------------------
write_fields_pdf(
    OUT / "02_financials_itr.pdf",
    f"{ENTITY} — ITR Financial Summary FY2024-25",
    [
        ("Profit and Loss", [
            ("Revenue from Operations", "96,00,000"),
            ("Other Income", "90,000"),
            ("Cost of Goods Sold", "58,00,000"),
            ("Operating Expenses", "14,50,000"),
            ("Depreciation", "2,50,000"),
            ("Interest Expense", "1,80,000"),
            ("Profit Before Tax", "20,10,000"),
            ("Tax Expense", "4,10,000"),
            ("Net Profit After Tax", "16,00,000"),
        ]),
        ("Balance Sheet", [
            ("Net Fixed Assets", "25,00,000"),
            ("Trade Receivables", "12,00,000"),
            ("Inventory", "18,00,000"),
            ("Cash and Bank Balance", "27,80,000"),
            ("Total Assets", "82,80,000"),
            ("Shareholders Equity", "55,00,000"),
            ("Total Debt", "15,00,000"),
            ("Trade Payables and Other Current Liabilities", "12,80,000"),
            ("Total Liabilities and Equity", "82,80,000"),
        ]),
        ("Cash Flow and Debt Service", [
            ("Operating Cash Flow", "18,50,000"),
            ("Annual Debt Service", "11,40,000"),
        ]),
    ],
)

# ---------------------------------------------------------------------------
# GST returns (Excel, labelled fields). GST turnover is its own figure,
# genuinely different from book revenue (a normal, non-conflicting
# situation — e.g. exempt supplies/timing differences), and must stay a
# separate field, never merged with `revenue`.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "03_gst_returns.xlsx", [
    ["Particulars", "Amount (INR)"],
    ["GST Turnover", 9400000],
    ["CGST Payable (tax breakdown, not a canonical field)", 846000],
    ["SGST Payable (tax breakdown, not a canonical field)", 846000],
])

# ---------------------------------------------------------------------------
# Sales invoice register summary (CSV, label/value fields sheet). The
# pipeline's CSV/Excel ingestion recognizes two shapes — a bank-statement
# transaction table, or a two-column label/value fields sheet — so a wide
# multi-column invoice-by-invoice ledger is kept as JSON elsewhere in this
# package (see the canonical 04_sales_invoices_FY2024-25.json, which uses
# an explicit `invoices` array format this CSV/Excel path does not have an
# equivalent for). This file instead represents the invoice register's own
# reported SUMMARY totals as a fields sheet, which is both realistic (an
# invoice register often IS exported as a one-page summary CSV) and
# exercises the same CSV fields-sheet path the GST Excel file above uses.
# ---------------------------------------------------------------------------
write_csv(
    OUT / "04_sales_invoices_summary.csv",
    ["Particulars", "Amount (INR)"],
    [
        ["Total Taxable Value", 9400000],
        ["Total CGST (tax breakdown, not a canonical field)", 846000],
        ["Total SGST (tax breakdown, not a canonical field)", 846000],
    ],
)

# ---------------------------------------------------------------------------
# Debt schedule (JSON — kept structured; no dedicated line-item format
# exists for this document type elsewhere in the pipeline either).
# Annual debt service 11,40,000 matches the ITR's cash-flow section above.
# ---------------------------------------------------------------------------
write_json(OUT / "05_debt_schedule.json", {
    "document_type": "debt_schedule",
    "period_start": "2024-04-01",
    "period_end": "2025-03-31",
    "obligations": [
        {
            "obligation_id": "TL-001",
            "lender": "Synthetic Bank Ltd",
            "installment": "1140000",
            "outstanding": "1500000",
            "period": "2024-04-01/2025-03-31",
        }
    ],
})

print("Scenario 01 (clean_consistent) generated:", OUT)
