# MSME Underwriting Desk — Synthetic Test Inputs

All names, identifiers, accounts, transactions, counterparties, and financial figures in this package are fictional and created only for software testing. Do not use them as real customer evidence or for credit decisions.

## Files

1. `01_bank_statement_FY2024-25.csv` — dated transactions, debit/credit values, running balances, and one deliberate unmatched credit.
2. `02_gst_returns_FY2024-25.json` — synthetic GSTR-1 and GSTR-3B summaries and turnover reconciliation.
3. `03_itr_financials_FY2024-25.json` — synthetic ITR-style P&L, balance sheet, cash accrual, and illustrative DSCR inputs.
4. `04_sales_invoices_FY2024-25.json` — five synthetic sales invoices including taxable value, GST, gross amount, buyer, and receipt references.
5. `05_debt_schedule_FY2024-25.json` — synthetic term-loan and working-capital facilities and debt reconciliation.
6. `06_receipts_FY2024-25.json` — invoice-linked receipts, bank references, totals, and expected unmatched-credit case.

## Upload instructions

1. Create a **new synthetic test case** in the MSME Underwriting Desk.
2. Upload the files in the numbered order above, preserving their filenames where the desk permits.
3. Map each file to its document type if prompted: bank statement, GST return, ITR/financials, sales invoices, debt schedule, and receipts.
4. Run extraction, reconciliation, and underwriting analysis. Treat the output as a test of the software workflow only; an officer must review any real case.

## Expected checks

- Bank statement opening balance: ₹20,00,000; closing balance: ₹30,60,000. The running balance should tie to the rows.
- Sales invoices: taxable turnover ₹1,20,00,000; CGST ₹10,80,000; SGST ₹10,80,000; gross invoice value ₹1,41,60,000.
- GST annual turnover and invoice register turnover should both be ₹1,20,00,000, with zero difference.
- Receipt register total should equal the invoice gross total: ₹1,41,60,000, with zero difference.
- Bank credits attributable to the provided receipts total ₹1,41,60,000. The separate **₹3,00,000 cash deposit on 2024-06-18** (`UNMATCHED-CR-001`) has no supplied invoice or receipt. Expected result: flag ₹3,00,000 as an unexplained/unmatched credit and request source evidence; do not silently classify it as sales.
- ITR illustrative DSCR is 1.60 using cash accrual ₹16,00,000 ÷ term-loan annual debt service ₹10,00,000. Debt schedule separately shows ₹72,000 annual working-capital interest; flag methodology/scope for analyst review rather than silently changing the provided illustrative ratio.
- Balance-sheet term debt and working-capital borrowing should reconcile to the debt schedule (₹18,00,000 and ₹6,00,000 respectively).

## Period — read this before uploading

Every document here is dated **FY 2024–25 (April 2024 to March 2025)**. The
New Application form defaults to the trailing 12 complete months, which does
not overlap this period at all. Open a case with the default and upload these
files and you get 12 months present, 12 months missing, so statement coverage
reads 50%, falls below the 70% bar, and **debt service cover is withheld with
no amount sized**. That is the engine correctly refusing to compute DSCR from
a statement that does not cover the period under review.

Two ways to avoid it:

* Set the application period to **01/04/2024 – 31/03/2025** before uploading
  these files, or
* use `../trailing_12m/` instead, which carries the same financial story over
  the trailing 12 months the form asks for by default. That set is generated,
  so re-run `../_generate_trailing12.py` when the window has moved on.

Note also that these documents state GST-inclusive receipts against
GST-exclusive turnover. The reconciliation agent compares banked credits with
the reported sales field, so the tax component lands in the unexplained
remainder and the materiality check raises an exception. `trailing_12m/` uses
zero-rated supplies to keep both sides on the same basis.

## Data notes

All figures are INR. Financial year is FY 2024–25. The bank CSV is a compact test statement with opening/closing balance rows and selected annual activity, not a representation of a full real bank statement. This package tests parsing, cross-document matching, arithmetic, and exception handling. It does not define a lending policy or an approval outcome.
