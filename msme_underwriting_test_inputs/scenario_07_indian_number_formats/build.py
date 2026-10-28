"""Scenario 07 — Indian number formats.

Entity: Nandini Spices Export (Synthetic), FY2024-25.

Every value is written in a different Indian real-world formatting style
on purpose, to exercise msme.normalization.normalize_amount end to end
through both the Excel deterministic-alias path and the PDF vision path:
  - Indian comma grouping (lakh/crore digit groups, e.g. 15,00,000)
  - Explicit lakh/crore suffix words (e.g. "12.5 Lakh", "2 Crore")
  - Currency symbols/prefixes (₹, Rs., INR)
  - Parenthesized negative (e.g. "(50,000)" for a loss/deficit)

Expected pipeline behavior:
  - Every field's normalized `value` should be the correct plain integer
    string regardless of how it was written on the source document.
  - `raw_value`/`raw_label` should preserve exactly what was written.
  - A genuinely negative figure (net_income reported as a loss) should
    normalize to a negative number, not be silently dropped or zeroed.

Formats used: Excel (deterministic alias path — exact string parsing),
PDF (vision path — the model must itself read Indian formatting
correctly off the page, not just alias-match a pre-normalized label).
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from _generate_scenarios import write_fields_xlsx, write_fields_pdf

OUT = Path(__file__).resolve().parent
ENTITY = "Nandini Spices Export (Synthetic)"

# ---------------------------------------------------------------------------
# Excel — deterministic alias + normalize_amount path. Each row
# deliberately uses a different real-world Indian formatting convention.
# ---------------------------------------------------------------------------
write_fields_xlsx(OUT / "01_financials_indian_formats.xlsx", [
    ["Particulars", "Amount"],
    ["Revenue", "15,00,000"],                 # Indian comma grouping -> 1500000
    ["Trade Receivables", "12.5 Lakh"],        # lakh suffix -> 1250000
    ["Net Fixed Assets", "2 Crore"],           # crore suffix -> 20000000
    ["Cash and Bank Balances", "\u20b9 3,25,000"],  # rupee symbol + comma grouping -> 325000
    ["Total Debt", "Rs. 18,00,000"],           # Rs. prefix + comma grouping -> 1800000
    ["Net Profit", "(50,000)"],                # parenthesized negative (a loss) -> -50000
])

# ---------------------------------------------------------------------------
# PDF — vision path. The model must read these Indian formats directly
# off the rendered page (no pre-normalization happens before the model
# sees it), unlike the Excel path where normalize_amount runs on an
# already-extracted string.
# ---------------------------------------------------------------------------
write_fields_pdf(
    OUT / "02_gst_return_indian_formats.pdf",
    f"{ENTITY} — GST Return Summary FY2024-25",
    [
        ("GST Summary", [
            ("GST Turnover", "14,80,000"),
            ("CGST Payable (tax breakdown, not a canonical field)", "1.332 Lakh"),
        ]),
    ],
)

print("Scenario 07 (indian_number_formats) generated:", OUT)
