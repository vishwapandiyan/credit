"""Scenario 06 — unmatched bank credit.

Entity: Devika Handicrafts (Synthetic), FY2024-25.

A clean, otherwise-consistent case where total bank credits exceed
reported sales by a deliberate, unexplained amount — one bank credit is a
cash deposit with no supporting invoice/receipt/loan/transfer evidence,
the same test pattern as the canonical 6-file package's
UNMATCHED-CR-001 (₹3,00,000), but delivered via PDF (bank statement) and
Excel (ITR/financials) instead of CSV/JSON, to confirm
msme.agent_reconcile.investigate's classification-by-description-text
logic works identically regardless of source format.

Numbers:
  - Reported sales/revenue: 50,00,000
  - Total bank credits: 54,50,000, composed of:
      - 50,00,000 of genuine, invoice-attributable customer receipts
      - 1,50,000 a loan disbursement (own-account/loan proceeds —
        explained, not sales)
      - 3,00,000 a cash deposit with no stated source (the deliberate
        unexplained credit)
  - Expected: unexplained_amount == 3,00,000, evidence_status
    "unresolved" (loan proceeds are explained and excluded; sales matches
    the genuine receipts).

Formats used: PDF (bank statement transaction table via vision),
Excel (ITR/financials fields sheet).
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_transactions_pdf, write_fields_xlsx

OUT = Path(__file__).resolve().parent
ENTITY = "Devika Handicrafts (Synthetic)"

# ---------------------------------------------------------------------------
# Bank statement (PDF, transaction table via vision). Opening 10,00,000.
# Genuine customer receipts total 50,00,000 (matches sales exactly). One
# loan disbursement of 1,50,000 (own-account/loan proceeds, explained).
# One deliberate unmatched cash deposit of 3,00,000 with no stated source
# — the description text itself flags it, mirroring the canonical
# package's UNMATCHED-CR-001 pattern so agent_reconcile's
# description-text classifier recognizes it regardless of source format.
# ---------------------------------------------------------------------------
rows = []
bal = 1000000


def credit(date, desc, amt):
    global bal
    bal += amt
    rows.append([date, desc, "0", str(amt), str(bal)])


def debit(date, desc, amt):
    global bal
    bal -= amt
    rows.append([date, desc, str(amt), "0", str(bal)])


credit("2024-04-10", "Customer Payment - Artisan Collective", 1200000)
debit("2024-04-22", "Supplier Payment - Craft Materials Co", 350000)
credit("2024-05-15", "Customer Payment - Heritage Retail", 1100000)
debit("2024-06-01", "Salary Payment", 180000)
credit("2024-06-18", "Cash deposit - source not stated (UNMATCHED-CR-001)", 300000)
credit("2024-07-10", "Customer Payment - Artisan Collective", 1300000)
debit("2024-08-05", "Supplier Payment - Craft Materials Co", 420000)
credit("2024-09-12", "Loan Disbursement - Term Loan Facility", 150000)
credit("2024-10-20", "Customer Payment - Heritage Retail", 1400000)
debit("2024-11-15", "Rent Payment", 90000)

write_transactions_pdf(
    OUT / "01_bank_statement.pdf",
    f"{ENTITY} — Bank Statement FY2024-25",
    ["Date", "Description", "Debit", "Credit", "Balance"],
    rows,
)

# ---------------------------------------------------------------------------
# ITR/financials (Excel) — reported sales/revenue of 50,00,000, which
# matches the genuine customer receipts exactly (1,200,000 + 1,100,000 +
# 1,300,000 + 1,400,000 = 5,000,000). The loan proceeds and unmatched
# deposit are NOT part of this figure, by design.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "02_financials.xlsx", [
    ["Particulars", "Amount (INR)"],
    ["Revenue", 5000000],
    ["Net Profit After Tax", 420000],
])

print("Scenario 06 (unmatched_bank_credit) generated:", OUT)
print("Final bank balance:", bal)
print("Total credits:", 1200000 + 1100000 + 300000 + 1300000 + 150000 + 1400000)
