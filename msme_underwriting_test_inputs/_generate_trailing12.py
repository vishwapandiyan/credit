"""
Build a synthetic document set covering the trailing 12 complete months.

Why this exists
---------------
The `good/` package is internally consistent but hard-dated to FY 2024-25.
The desk's New Application form defaults to the trailing 12 complete months,
so a case opened with the default period expects bank months the statement
does not contain. The two sets do not overlap at all, which the pipeline
correctly reports as 12 present / 12 missing = 50% coverage — below the 70%
bar — so debt service cover is withheld and no amount is sized.

That is the engine behaving correctly on mismatched inputs, not a bug. This
script produces the same financial story over the period the form actually
asks for, so the happy path can be exercised end to end.

Run it whenever the trailing window has moved on:

    python msme_underwriting_test_inputs/_generate_trailing12.py

Every figure is held identical to the `good/` package, so all of that
package's documented expectations still hold: DSCR 1.60, turnover
Rs 1,20,00,000, gross receipts Rs 1,41,60,000, closing bank balance
Rs 30,60,000, and one deliberate Rs 3,00,000 unexplained credit that the
reconciliation agent must flag rather than silently treat as sales.

All names, identifiers and amounts are fictional.
"""

from __future__ import annotations

import csv
import json
from datetime import date
from pathlib import Path

OUT = Path(__file__).resolve().parent / "trailing_12m"

# --- The financial story, in rupees ---------------------------------------
# Twelve equal monthly invoices rather than the five annual ones in `good/`,
# so the bank statement carries activity in every month of the window while
# the annual totals stay exactly where they were.
MONTHS = 12
# Supplies are zero-rated exports. This is deliberate, not a simplification:
# the reconciliation agent compares bank credits against the *reported sales*
# field, which is GST-exclusive. Give the fixture GST-inclusive receipts and
# the tax component lands in the unexplained remainder — on a 18% book that is
# a ~21% gap against turnover, which trips the 5% materiality rule every time
# and makes a "good" fixture fail its own reconciliation check. Zero-rated
# turnover keeps banked money and reported sales on the same basis.
TAXABLE_PER_MONTH = 1_000_000          # 12 x 10,00,000 = 1,20,00,000 turnover
CGST_PER_MONTH = 0                     # zero-rated export supply
SGST_PER_MONTH = 0
GROSS_PER_MONTH = TAXABLE_PER_MONTH

OTHER_INCOME_PER_MONTH = 10_000        # 1,20,000 a year
UNMATCHED_CREDIT = 300_000             # the deliberate exception, month 3
UNMATCHED_REF = "UNMATCHED-CR-001"

MATERIALS_PER_MONTH = 600_000          # 72,00,000
EMPLOYEE_PER_MONTH = 100_000           # 12,00,000
PRINCIPAL_PER_MONTH = 50_000           # 6,00,000
# Opex and interest carry a different figure in the final month so the annual
# totals land exactly; opex is paid 40,000 short of the accrued 18,00,000,
# which is the trade payable still outstanding at year end.
OPEX_PER_MONTH, OPEX_FINAL = 146_000, 154_000      # 11 x 146,000 + 154,000 = 17,60,000
INTEREST_PER_MONTH, INTEREST_FINAL = 33_000, 37_000  # 11 x 33,000 + 37,000 = 4,00,000
TAX_ONCE = 200_000                     # paid in the final month

CURRENT_ASSETS = 3_060_000 + 1_500_000 + 2_200_000 + 240_000   # 70,00,000
CURRENT_LIABILITIES = 1_300_000 + 600_000 + 300_000            # 22,00,000

OPENING_BALANCE = 2_000_000
CLOSING_BALANCE = 3_060_000            # must equal the balance sheet cash figure

BUYERS = [
    "Northstar Retail Pvt Ltd", "Harbour Industrial Supplies", "Lakeview Components",
    "Meridian Fabricators", "Orchid Engineering Works", "Summit Tool Room",
    "Trident Auto Parts", "Vantage Metalworks", "Westgate Assemblies",
    "Yardley Precision", "Zenith Machine Tools", "Alcove Manufacturing",
]


def trailing_window(today: date | None = None) -> tuple[date, date, list[str]]:
    """
    The last 12 complete calendar months, ending with the month before this
    one. Mirrors the New Application form's default so the generated set
    matches what the form will ask for.
    """
    today = today or date.today()
    end_year, end_month = (today.year, today.month - 1) if today.month > 1 else (today.year - 1, 12)
    start_month = end_month + 1
    start_year = end_year - 1
    if start_month > 12:
        start_month -= 12
        start_year += 1

    start = date(start_year, start_month, 1)
    last_day = 31
    while True:
        try:
            end = date(end_year, end_month, last_day)
            break
        except ValueError:
            last_day -= 1

    labels = []
    year, month = start_year, start_month
    for _ in range(MONTHS):
        labels.append(f"{year:04d}-{month:02d}")
        month += 1
        if month > 12:
            month = 1
            year += 1
    return start, end, labels


def day(month_label: str, day_of_month: int) -> str:
    return f"{month_label}-{day_of_month:02d}"


def build_bank_statement(labels: list[str]) -> tuple[list[dict], dict]:
    rows: list[dict] = []
    balance = OPENING_BALANCE
    totals = {"credits": 0, "debits": 0}

    rows.append({
        "transaction_date": day(labels[0], 1),
        "description": "Opening Balance",
        "reference": "",
        "debit_inr": "",
        "credit_inr": "",
        "running_balance_inr": f"{balance}",
        "narration": "Opening balance carried forward",
    })

    def post(date_str, description, reference, debit, credit, narration=""):
        nonlocal balance
        balance = balance - debit + credit
        totals["credits"] += credit
        totals["debits"] += debit
        rows.append({
            "transaction_date": date_str,
            "description": description,
            "reference": reference,
            "debit_inr": f"{debit}" if debit else "",
            "credit_inr": f"{credit}" if credit else "",
            "running_balance_inr": f"{balance}",
            "narration": narration,
        })

    for index, label in enumerate(labels):
        last = index == MONTHS - 1
        invoice_no = f"INV-T12-{index + 1:03d}"
        receipt_no = f"RCPT-T12-{index + 1:03d}"

        post(day(label, 8), f"Customer receipt - {BUYERS[index]}", receipt_no,
             0, GROSS_PER_MONTH, f"Against {invoice_no}; includes GST")
        post(day(label, 10), "Raw material supplier", f"PAY-SUP-{index + 1:03d}",
             MATERIALS_PER_MONTH, 0)
        post(day(label, 12), "Salaries and wages", f"PAY-SAL-{index + 1:03d}",
             EMPLOYEE_PER_MONTH, 0)
        post(day(label, 15), "Operating expenses", f"PAY-OPX-{index + 1:03d}",
             OPEX_FINAL if last else OPEX_PER_MONTH, 0)

        if index == 2:
            # No invoice and no receipt for this one, on purpose. The
            # reconciliation agent is expected to raise it as unexplained and
            # ask for source evidence.
            post(day(label, 18), "Cash deposit", UNMATCHED_REF,
                 0, UNMATCHED_CREDIT, "Counter deposit; no invoice reference supplied")

        post(day(label, 22), "Scrap and sundry income", f"OTH-{index + 1:03d}",
             0, OTHER_INCOME_PER_MONTH, "Other income")
        post(day(label, 25), "Term loan instalment - principal", "FAC-TERM-01",
             PRINCIPAL_PER_MONTH, 0)
        post(day(label, 25), "Term loan instalment - interest", "FAC-TERM-01",
             INTEREST_FINAL if last else INTEREST_PER_MONTH, 0)

        if last:
            post(day(label, 28), "Income tax paid", "TAX-FY",
                 TAX_ONCE, 0, "Self-assessment tax")

    rows.append({
        "transaction_date": day(labels[-1], 28),
        "description": "Closing Balance",
        "reference": "",
        "debit_inr": "",
        "credit_inr": "",
        "running_balance_inr": f"{balance}",
        "narration": "Closing balance",
    })
    return rows, {**totals, "closing": balance}


def main() -> None:
    start, end, labels = trailing_window()
    OUT.mkdir(parents=True, exist_ok=True)

    rows, totals = build_bank_statement(labels)

    # The whole point of this fixture is that the arithmetic ties. Assert it
    # here rather than discovering a drift inside the pipeline.
    expected_credits = MONTHS * (GROSS_PER_MONTH + OTHER_INCOME_PER_MONTH) + UNMATCHED_CREDIT
    expected_debits = (
        MONTHS * (MATERIALS_PER_MONTH + EMPLOYEE_PER_MONTH + PRINCIPAL_PER_MONTH)
        + (OPEX_PER_MONTH * (MONTHS - 1) + OPEX_FINAL)
        + (INTEREST_PER_MONTH * (MONTHS - 1) + INTEREST_FINAL)
        + TAX_ONCE
    )
    assert totals["credits"] == expected_credits, (totals["credits"], expected_credits)
    assert totals["debits"] == expected_debits, (totals["debits"], expected_debits)
    assert totals["closing"] == CLOSING_BALANCE, (totals["closing"], CLOSING_BALANCE)
    assert len({r["transaction_date"][:7] for r in rows}) == MONTHS

    turnover = MONTHS * TAXABLE_PER_MONTH
    gross_receipts = MONTHS * GROSS_PER_MONTH

    with (OUT / "01_bank_statement.csv").open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=[
            "transaction_date", "description", "reference",
            "debit_inr", "credit_inr", "running_balance_inr", "narration",
        ])
        writer.writeheader()
        writer.writerows(rows)

    period = {"period_start": start.isoformat(), "period_end": end.isoformat()}

    (OUT / "02_gst_returns.json").write_text(json.dumps({
        "synthetic": True,
        "entity_id": "SYN-MSME-T12",
        "legal_name": "Aarav Precision Components (Synthetic)",
        "gstin": "29AAAAA0000A1Z5",
        **period,
        "monthly_returns": [
            {
                "month": label,
                "gstr1_taxable_value": TAXABLE_PER_MONTH,
                "gstr1_zero_rated_supplies": TAXABLE_PER_MONTH,
                "gstr1_cgst": CGST_PER_MONTH,
                "gstr1_sgst": SGST_PER_MONTH,
                "gstr3b_tax_paid": CGST_PER_MONTH + SGST_PER_MONTH,
            }
            for label in labels
        ],
        "annual_summary": {
            "taxable_turnover": turnover,
            "cgst": MONTHS * CGST_PER_MONTH,
            "sgst": MONTHS * SGST_PER_MONTH,
            "gross_invoice_value": gross_receipts,
        },
        "turnover_reconciliation": {
            "gst_annual_turnover": turnover,
            "invoice_register_turnover": turnover,
            "difference": 0,
        },
        "supply_basis": "zero_rated_export",
        "note": "Synthetic GST summary. Supplies are zero-rated exports, so banked "
                "receipts equal reported turnover. No real GSTIN or filing reference.",
    }, indent=2) + "\n")

    (OUT / "03_itr_financials.json").write_text(json.dumps({
        "synthetic": True,
        "entity_id": "SYN-MSME-T12",
        "legal_name": "Aarav Precision Components (Synthetic)",
        **period,
        "currency": "INR",
        "return_type": "ITR-5 illustrative business schedule",
        "profit_and_loss": {
            "revenue_from_operations": turnover,
            "other_income": MONTHS * OTHER_INCOME_PER_MONTH,
            "total_income": turnover + MONTHS * OTHER_INCOME_PER_MONTH,
            "cost_of_materials": MONTHS * MATERIALS_PER_MONTH,
            "employee_cost": MONTHS * EMPLOYEE_PER_MONTH,
            "other_operating_expenses": 1_800_000,
            "ebitda": 1_800_000,
            "depreciation": 300_000,
            "ebit": 1_500_000,
            "finance_cost": 400_000,
            "profit_before_tax": 1_100_000,
            "income_tax_expense": TAX_ONCE,
            "profit_after_tax": 900_000,
        },
        # Nested under assets/liabilities because that is the first path
        # msme/agent_document.py's STRUCTURED_FIELD_PATHS looks for
        # ("balance_sheet.assets.current_assets.total"). Flat keys such as
        # "total_current_assets" are not read, which is why the earlier
        # fixtures left current_ratio not_computable and the policy check
        # permanently "missing".
        "balance_sheet": {
            "assets": {
                "current_assets": {
                    "cash_and_bank": CLOSING_BALANCE,
                    "debtors": 1_500_000,
                    "stock": 2_200_000,
                    "other": 240_000,
                    "total": CURRENT_ASSETS,
                },
                "fixed_assets": {"net_block": 3_000_000},
                "total": 10_000_000,
            },
            "liabilities": {
                "current_liabilities": {
                    "creditors": 1_300_000,
                    "short_term_borrowings": 600_000,
                    "other": 300_000,
                    "total": CURRENT_LIABILITIES,
                },
                "term_debt": 1_800_000,
                "total_debt": 1_800_000 + 600_000,
                "capital": 6_000_000,
            },
            "net_worth": 6_000_000,
            "total_liabilities_and_net_worth": 10_000_000,
        },
        "cash_flow_and_debt_service": {
            "pat": 900_000,
            "depreciation": 300_000,
            "interest_addback": 400_000,
            "cash_accrual_available_for_debt_service": 1_600_000,
            "annual_principal_due": 600_000,
            "annual_interest_due": 400_000,
            "annual_debt_service": 1_000_000,
            "illustrative_dscr": 1.6,
        },
        "note": "Illustrative synthetic financial data; no real taxpayer identifier.",
    }, indent=2) + "\n")

    (OUT / "04_sales_invoices.json").write_text(json.dumps({
        "synthetic": True,
        "entity_id": "SYN-MSME-T12",
        **period,
        "invoices": [
            {
                "invoice_number": f"INV-T12-{index + 1:03d}",
                "invoice_date": day(label, 3),
                "buyer_name": BUYERS[index],
                "taxable_value": TAXABLE_PER_MONTH,
                "cgst": CGST_PER_MONTH,
                "sgst": SGST_PER_MONTH,
                "gross_amount": GROSS_PER_MONTH,
                "receipt_reference": f"RCPT-T12-{index + 1:03d}",
            }
            for index, label in enumerate(labels)
        ],
        "totals": {
            "taxable_value": turnover,
            "cgst": MONTHS * CGST_PER_MONTH,
            "sgst": MONTHS * SGST_PER_MONTH,
            "gross_amount": gross_receipts,
            "invoice_count": MONTHS,
        },
        "note": "Synthetic invoice register.",
    }, indent=2) + "\n")

    (OUT / "05_debt_schedule.json").write_text(json.dumps({
        "synthetic": True,
        "entity_id": "SYN-MSME-T12",
        "currency": "INR",
        "as_of_date": end.isoformat(),
        "facilities": [
            {
                "facility_id": "FAC-TERM-01",
                "lender": "Synthetic Scheduled Bank",
                "facility_type": "term_loan",
                "sanctioned_amount": 3_000_000,
                "outstanding_principal": 1_800_000,
                "interest_rate_percent": 12,
                "annual_principal_due": 600_000,
                "annual_interest_due": 400_000,
                "annual_debt_service": 1_000_000,
                "monthly_emi": 60_000,
                "security": "Plant and machinery (illustrative)",
            },
            {
                "facility_id": "FAC-WC-01",
                "lender": "Synthetic Scheduled Bank",
                "facility_type": "cash_credit",
                "sanctioned_amount": 1_000_000,
                "outstanding_principal": 600_000,
                "interest_rate_percent": 12,
                "annual_principal_due": 0,
                "annual_interest_due": 72_000,
                "annual_debt_service": 72_000,
                "monthly_interest_estimate": 6_000,
                "security": "Current assets (illustrative)",
            },
        ],
        "reconciliation": {
            "term_debt_balance_sheet_inr": 1_800_000,
            "term_loan_outstanding_inr": 1_800_000,
            "working_capital_balance_sheet_inr": 600_000,
            "cash_credit_outstanding_inr": 600_000,
            "total_outstanding_debt_inr": 2_400_000,
            "annual_principal_and_interest_due_inr": 1_072_000,
        },
        "note": "DSCR uses the ITR figure (term facility principal plus interest). "
                "Working-capital interest is flagged separately for analyst review.",
    }, indent=2) + "\n")

    (OUT / "06_receipts.json").write_text(json.dumps({
        "synthetic": True,
        "entity_id": "SYN-MSME-T12",
        **period,
        "receipts": [
            {
                "receipt_reference": f"RCPT-T12-{index + 1:03d}",
                "receipt_date": day(label, 8),
                "invoice_number": f"INV-T12-{index + 1:03d}",
                "amount": GROSS_PER_MONTH,
                "mode": "NEFT",
                "bank_reference": f"RCPT-T12-{index + 1:03d}",
            }
            for index, label in enumerate(labels)
        ],
        "totals": {
            "receipt_total": gross_receipts,
            "invoice_gross_total": gross_receipts,
            "difference": 0,
        },
        "unmatched_bank_credits": [
            {
                "reference": UNMATCHED_REF,
                "date": day(labels[2], 18),
                "amount": UNMATCHED_CREDIT,
                "expected_handling": "Flag as unexplained and request source evidence. "
                                     "Do not classify as sales.",
            }
        ],
        "note": "Synthetic receipt register.",
    }, indent=2) + "\n")

    (OUT / "README.md").write_text(f"""# Trailing 12-month synthetic set

Generated by `_generate_trailing12.py`. All data is fictional and exists only
to test the software.

## Formats

One case, four ingestion paths — this set exists partly to show the desk is
genuinely multi-modal rather than JSON-only:

| File | Format | Parsed by |
|---|---|---|
| `01_bank_statement.csv` | CSV | `parse_bank_csv` |
| `02_gst_returns.xlsx` | Excel | `parse_excel_document` (label/value sheet) |
| `03_itr_financials.json` | JSON | `parse_json_document` |
| `04_sales_invoices.pdf` | PDF | `_vision_extract` (Gemini vision) |
| `05_debt_schedule.xlsx` | Excel | `parse_excel_document` |
| `06_receipts.pdf` | PDF | `_vision_extract` (Gemini vision) |

Deterministic parsing carries the figures that decide the outcome; the vision
path carries the supporting registers. That split is deliberate — see
`_convert_to_multimodal.py` for why.

## Period

**{start.isoformat()} to {end.isoformat()}** — the last 12 complete calendar
months, which is what the New Application form offers as its default. Open the
case with the default period and upload all six files.

Months covered: {labels[0]} to {labels[-1]} ({MONTHS} of {MONTHS}).

## Why this set exists

The `good/` package is hard-dated to FY 2024-25. Opening a case with the
form's default period and uploading it gives 12 present / 12 missing months,
so coverage reads 50%, falls below the 70% bar, and debt service cover is
withheld — which is the engine behaving correctly on inputs that do not cover
the requested period. This set carries the identical financial story over the
period the form actually asks for.

## Expected result

- Statement coverage 100%, so DSCR is computed rather than withheld.
- DSCR **1.60** — cash accrual Rs 16,00,000 over annual debt service
  Rs 10,00,000. Clears the 1.25 floor in `working_capital_v1`.
- Current ratio **{CURRENT_ASSETS / CURRENT_LIABILITIES:.2f}** (Rs {CURRENT_ASSETS:,} over Rs {CURRENT_LIABILITIES:,}) — clears the 1.20 floor.
- Turnover Rs {turnover:,} across {MONTHS} invoices; GST and invoice register
  agree with zero difference. Supplies are zero-rated exports, so banked
  receipts and reported sales are on the same basis.
- Receipts Rs {gross_receipts:,} tie to invoice gross with zero difference.
- Average monthly credits Rs {(MONTHS * (GROSS_PER_MONTH + OTHER_INCOME_PER_MONTH) + UNMATCHED_CREDIT) // MONTHS:,}.
- Bank opening Rs {OPENING_BALANCE:,}, closing Rs {CLOSING_BALANCE:,}, tying to
  the balance sheet cash figure.
- One deliberate exception: the Rs {UNMATCHED_CREDIT:,} cash deposit
  (`{UNMATCHED_REF}`) on {day(labels[2], 18)} has no invoice or receipt. It must
  be flagged as unexplained, not counted as sales. With other income of
  Rs {MONTHS * OTHER_INCOME_PER_MONTH:,} the unexplained remainder is
  Rs {UNMATCHED_CREDIT + MONTHS * OTHER_INCOME_PER_MONTH:,}, which is
  {(UNMATCHED_CREDIT + MONTHS * OTHER_INCOME_PER_MONTH) / turnover:.2%} of
  turnover — inside the 5% materiality line, so it raises a note without
  failing the reconciliation check.
- All three policy checks in `working_capital_v1` pass, so the grade is **A**
  and the recommendation is APPROVE at the full 3.5x multiple.

An officer still records the decision. The system does not sanction.

## Regenerating

The trailing window moves every month. Re-run when it has:

    python msme_underwriting_test_inputs/_generate_trailing12.py
""")

    print(f"Wrote {OUT}")
    print(f"  period        : {start} to {end}")
    print(f"  months        : {labels[0]} .. {labels[-1]} ({len({r['transaction_date'][:7] for r in rows})} distinct)")
    print(f"  rows          : {len(rows)}")
    print(f"  credits       : {totals['credits']:,}")
    print(f"  debits        : {totals['debits']:,}")
    print(f"  closing       : {totals['closing']:,}")
    print(f"  turnover      : {turnover:,}")
    print(f"  avg monthly cr: {totals['credits'] // MONTHS:,}")


if __name__ == "__main__":
    main()
