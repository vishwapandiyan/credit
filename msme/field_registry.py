"""Canonical financial field registry for the Document Intelligence Agent.

This is the single source of truth for every financial field the desk
understands. It does not compute anything and does not parse documents —
`msme/normalization.py` and `msme/agent_document.py` use it to resolve a raw
extracted label to a canonical field_id, and `utils/msme_calculations.py`
consumes the canonical field_id as the `key` on `case["fields"]` entries
exactly as it does today (see `msme/fields.py::read_field`).

Every canonical field_id here is either:
  - consumed directly by a METRIC_SPECS formula in utils/msme_calculations.py
    (the full list was read from that file, not guessed), or
  - consumed directly by msme/agent_reconcile.py (`sales`, `bank_credits`) or
    msme/agent_cashflow.py (`operating_cash_flow`, `debt_service`), or
  - a deliberately SEPARATE concept (gst_turnover, net_sales, other_income)
    that must never be merged into `sales`/`revenue` just because a source
    label looks similar (requirement: never conflate gross sales, net sales,
    GST turnover, and bank credits).

Each FieldDefinition carries:
  field_id            canonical key written to case["fields"][i]["key"]
  display_name        human-readable label
  accounting_meaning  one sentence describing what the figure represents
  data_type           "amount" | "ratio" | "count" | "date" | "text"
  unit                "INR" | "ratio" | "days" | "percent" | "text" | "date"
  document_types       which document_type values this field is normally
                       extracted from (informational — not enforced as a
                       hard filter, since real filings vary)
  aliases              deterministic alias strings. Alias matching is
                       case-insensitive and ignores surrounding punctuation/
                       whitespace (see normalization.py), but the alias
                       string itself encodes the real label variants seen in
                       Indian MSME filings (GST returns, ITR schedules, bank
                       exports) — including the ones in
                       msme_underwriting_test_inputs/.
  derived_from         for a field that is itself computed from other
                       canonical fields during normalization (e.g. a nested
                       JSON file that gives components but not a total),
                       the list of canonical field_ids summed/derived. Empty
                       for fields that are always extracted directly.
  is_distinct_from     canonical field_ids this field must NEVER be merged
                       with even if a label looks similar — documents the
                       "do not conflate" boundaries explicitly so alias
                       tables added later don't accidentally cross them.
"""

from __future__ import annotations

from dataclasses import dataclass, field as dataclass_field


@dataclass(frozen=True)
class FieldDefinition:
    field_id: str
    display_name: str
    accounting_meaning: str
    data_type: str
    unit: str
    document_types: tuple[str, ...]
    aliases: tuple[str, ...] = ()
    derived_from: tuple[str, ...] = ()
    is_distinct_from: tuple[str, ...] = ()


def _norm_alias(text: str) -> str:
    """Normalize an alias string the same way normalization.py normalizes an
    incoming raw label, so registry authors can write aliases in natural
    casing/punctuation and still match. Kept here (not imported from
    normalization.py) to avoid a circular import; normalization.py imports
    this module, not the other way around.
    """
    import re

    lowered = text.strip().lower()
    lowered = re.sub(r"[^a-z0-9]+", " ", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


REGISTRY: dict[str, FieldDefinition] = {}


def _register(definition: FieldDefinition) -> None:
    REGISTRY[definition.field_id] = definition


# --- Balance sheet: assets --------------------------------------------------

_register(FieldDefinition(
    field_id="current_assets",
    display_name="Current assets",
    accounting_meaning="Assets expected to be converted to cash or used within one year.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "current assets", "total current assets", "current assets total",
    ),
))

_register(FieldDefinition(
    field_id="inventory",
    display_name="Inventory",
    accounting_meaning="Stock of raw materials, work-in-progress, and finished goods held.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "inventory", "stock", "closing stock", "stock in hand", "stock-in-trade",
        "inventories",
    ),
))

_register(FieldDefinition(
    field_id="receivables",
    display_name="Trade receivables",
    accounting_meaning="Amounts owed to the business by customers for goods or services already delivered.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "receivables", "trade receivables", "sundry debtors", "debtors",
        "accounts receivable", "trade debtors",
    ),
    is_distinct_from=("related_party_receivables",),
))

_register(FieldDefinition(
    field_id="related_party_receivables",
    display_name="Related-party receivables",
    accounting_meaning="Receivables owed by group/related entities, tracked separately from arm's-length trade receivables.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "related party receivables", "due from related parties", "group company receivables",
    ),
    is_distinct_from=("receivables",),
))

_register(FieldDefinition(
    field_id="cash",
    display_name="Cash and bank balances",
    accounting_meaning="Cash on hand plus balances held in bank accounts at the reporting date.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "cash", "cash and bank", "cash and bank balances", "cash and cash equivalents",
        "cash in hand", "bank balance",
    ),
))

_register(FieldDefinition(
    field_id="net_fixed_assets",
    display_name="Net fixed assets",
    accounting_meaning="Fixed assets (property, plant, equipment) net of accumulated depreciation.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "net fixed assets", "fixed assets", "fixed assets net block", "net block",
        "property plant and equipment",
    ),
))

_register(FieldDefinition(
    field_id="total_assets",
    display_name="Total assets",
    accounting_meaning="Sum of all assets reported on the balance sheet.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("total assets",),
    derived_from=("current_assets", "net_fixed_assets"),
))

# --- Balance sheet: liabilities ---------------------------------------------

_register(FieldDefinition(
    field_id="current_liabilities",
    display_name="Current liabilities",
    accounting_meaning="Obligations due within one year, including trade payables and short-term borrowings.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("current liabilities", "total current liabilities"),
))

_register(FieldDefinition(
    field_id="payables",
    display_name="Trade payables",
    accounting_meaning="Amounts the business owes to its suppliers for goods or services already received.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "payables", "trade payables", "sundry creditors", "creditors",
        "accounts payable", "trade creditors",
    ),
))

_register(FieldDefinition(
    field_id="total_debt",
    display_name="Total debt",
    accounting_meaning="All interest-bearing borrowings, short- and long-term, outstanding at the reporting date.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr", "debt_schedule"),
    aliases=(
        "total debt", "total borrowings", "outstanding debt",
        "total outstanding debt",
    ),
    derived_from=("short_term_debt", "long_term_debt"),
    is_distinct_from=("total_liabilities",),
))

_register(FieldDefinition(
    field_id="total_liabilities",
    display_name="Total liabilities",
    accounting_meaning="All amounts owed by the business, both debt and non-debt (e.g. trade payables, provisions).",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("total liabilities and net worth", "total liabilities"),
    is_distinct_from=("total_debt",),
))

_register(FieldDefinition(
    field_id="short_term_debt",
    display_name="Short-term debt",
    accounting_meaning="Borrowings due within one year, including working-capital/cash-credit facilities.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr", "debt_schedule"),
    aliases=(
        "short term debt", "current borrowings", "cash credit outstanding",
        "working capital borrowing",
    ),
))

_register(FieldDefinition(
    field_id="long_term_debt",
    display_name="Long-term debt",
    accounting_meaning="Borrowings with a maturity beyond one year, such as term loans.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr", "debt_schedule"),
    aliases=("long term debt", "term debt", "term loan outstanding"),
))

_register(FieldDefinition(
    field_id="outside_liabilities",
    display_name="Outside liabilities",
    accounting_meaning="Total liabilities owed to parties outside the business (all liabilities excluding net worth).",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("outside liabilities", "total outside liabilities"),
))

# --- Balance sheet: equity ---------------------------------------------------

_register(FieldDefinition(
    field_id="equity",
    display_name="Equity (net worth)",
    accounting_meaning="Owner's capital plus retained earnings — the residual claim on assets after liabilities.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "equity", "shareholders equity", "capital", "owners equity",
        "proprietor capital", "partners capital",
    ),
    is_distinct_from=("tangible_net_worth",),
))

# "equity" and "net_worth" are the same accounting figure, but
# utils/msme_calculations.py reads them under two different parameter
# names (debt_to_equity etc. take `equity`; liabilities_to_net_worth etc.
# take `net_worth`). Rather than let one alias string resolve to two
# field_ids (an ambiguous mapping, not a deterministic one), "net worth" is
# its own canonical id with its own alias text, and ALIASES_IMPLY_ALSO
# below tells the normalization layer to additionally write the `equity`
# field whenever a document's own label is literally "net worth" (and vice
# versa only is NOT done — "equity"-labeled fields stay equity-only, since
# an ITR calling something "capital" is a narrower claim than a balance
# sheet's "net worth" line, and conflating them in that direction would be
# exactly the kind of near-synonym merge this registry exists to prevent).
_register(FieldDefinition(
    field_id="net_worth",
    display_name="Net worth",
    accounting_meaning="Same accounting concept as equity; kept as a separate canonical id because policy ratios reference it by this name specifically.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("net worth",),
))

# Deliberate, explicit dual-write rules (NOT alias collisions): when a
# document's raw label normalizes to the alias on the left, normalization.py
# also writes a copy of the field under the canonical id(s) on the right,
# each copy carrying its own field_id/provenance. This is the only place
# controlled duplication is allowed, and it exists solely because two
# formula modules address the identical accounting figure by different
# parameter names — it must never be used to merge genuinely distinct
# concepts (gross sales vs net sales vs GST turnover vs bank credits).
ALIASES_IMPLY_ALSO: dict[str, tuple[str, ...]] = {
    "net worth": ("equity",),
}

_register(FieldDefinition(
    field_id="tangible_net_worth",
    display_name="Tangible net worth",
    accounting_meaning="Net worth excluding intangible assets (goodwill, deferred expenses) — used in leverage covenants.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("tangible net worth", "net worth excluding intangibles"),
    is_distinct_from=("equity",),
))

# --- Profit & loss -----------------------------------------------------------

_register(FieldDefinition(
    field_id="revenue",
    display_name="Revenue",
    accounting_meaning="Total income earned from the business's ordinary operating activities during the period, net of discounts/returns as reported by the business itself.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "revenue", "revenue from operations", "total revenue", "net revenue",
        "turnover", "total income",
    ),
    is_distinct_from=("sales", "gst_turnover", "bank_credits", "other_income"),
))

_register(FieldDefinition(
    field_id="sales",
    display_name="Sales",
    accounting_meaning="Reported sales/turnover figure as stated by the business (e.g. in a tax filing) — tracked separately from `revenue` because the two are sourced from different document types and must be cross-checked, not assumed identical.",
    data_type="amount", unit="INR",
    document_types=("gst_return", "itr", "invoice"),
    aliases=(
        "sales", "gross sales", "total sales", "sales turnover",
    ),
    is_distinct_from=("revenue", "gst_turnover", "bank_credits", "net_sales"),
))

_register(FieldDefinition(
    field_id="net_sales",
    display_name="Net sales",
    accounting_meaning="Sales after deducting returns, allowances, and discounts — a distinct figure from gross sales and must never be substituted for it.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("net sales", "sales net of returns"),
    is_distinct_from=("sales", "revenue", "gst_turnover"),
))

_register(FieldDefinition(
    field_id="gst_turnover",
    display_name="GST taxable turnover",
    accounting_meaning="Taxable turnover as declared in GST returns (GSTR-1/GSTR-3B) — a tax-filing figure that can legitimately differ from book revenue (e.g. due to exempt supplies, timing) and must never be merged into `sales` or `revenue`.",
    data_type="amount", unit="INR",
    document_types=("gst_return",),
    aliases=(
        "gst turnover", "taxable turnover", "taxable value", "outward supplies taxable value",
        "gstr3b taxable turnover", "gstr1 taxable turnover", "total taxable value",
    ),
    is_distinct_from=("sales", "revenue", "net_sales", "bank_credits"),
))

_register(FieldDefinition(
    field_id="bank_credits",
    display_name="Bank credits",
    accounting_meaning="Sum of credit-side entries on a bank statement for the period — raw cash inflow, NOT revenue, since it includes loan proceeds, transfers, refunds, and capital injections that are not sales.",
    data_type="amount", unit="INR",
    document_types=("bank_statement",),
    aliases=("bank credits", "total credits"),
    is_distinct_from=("sales", "revenue", "net_sales", "gst_turnover"),
))

_register(FieldDefinition(
    field_id="other_income",
    display_name="Other income",
    accounting_meaning="Income not from the business's core operating activities (e.g. interest income, rental income).",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("other income", "non operating income"),
    is_distinct_from=("revenue", "sales"),
))

_register(FieldDefinition(
    field_id="gross_profit",
    display_name="Gross profit",
    accounting_meaning="Revenue minus cost of goods sold, before operating expenses.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("gross profit",),
))

_register(FieldDefinition(
    field_id="cogs",
    display_name="Cost of goods sold",
    accounting_meaning="Direct cost of producing/acquiring the goods or services sold during the period.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "cogs", "cost of goods sold", "cost of materials", "cost of materials consumed",
        "cost of sales",
    ),
))

_register(FieldDefinition(
    field_id="operating_income",
    display_name="Operating income",
    accounting_meaning="Profit from core operations before interest and tax, excluding non-operating items.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("operating income", "operating profit"),
    is_distinct_from=("ebit",),
))

_register(FieldDefinition(
    field_id="ebit",
    display_name="EBIT",
    accounting_meaning="Earnings before interest and tax — operating profit used as the numerator for interest coverage.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("ebit", "earnings before interest and tax", "profit before interest and tax"),
))

_register(FieldDefinition(
    field_id="net_income",
    display_name="Net income",
    accounting_meaning="Profit after all expenses, interest, and tax — the bottom line of the P&L.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "net income", "net profit", "profit after tax", "pat",
        "profit for the year",
    ),
))

_register(FieldDefinition(
    field_id="profit_before_tax",
    display_name="Profit before tax",
    accounting_meaning="Profit after all expenses and interest but before income tax.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("profit before tax", "pbt"),
))

_register(FieldDefinition(
    field_id="tax_expense",
    display_name="Tax expense",
    accounting_meaning="Income tax charged against profit for the period.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("tax expense", "income tax expense", "provision for tax"),
))

_register(FieldDefinition(
    field_id="interest_expense",
    display_name="Interest expense",
    accounting_meaning="Finance cost incurred on borrowings during the period.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("interest expense", "finance cost", "finance costs", "interest cost"),
))

_register(FieldDefinition(
    field_id="depreciation",
    display_name="Depreciation",
    accounting_meaning="Non-cash charge allocating the cost of tangible fixed assets over their useful life.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("depreciation",),
))

_register(FieldDefinition(
    field_id="amortisation",
    display_name="Amortisation",
    accounting_meaning="Non-cash charge allocating the cost of intangible assets over their useful life.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("amortisation", "amortization"),
))

_register(FieldDefinition(
    field_id="operating_expenses",
    display_name="Operating expenses",
    accounting_meaning="Expenses incurred in normal business operations, excluding cost of goods sold and finance costs.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("operating expenses", "other operating expenses", "employee cost"),
))

_register(FieldDefinition(
    field_id="fixed_charges",
    display_name="Fixed charges",
    accounting_meaning="Contractually fixed payment obligations (e.g. lease rentals plus interest) used in fixed-charge coverage.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("fixed charges",),
))

_register(FieldDefinition(
    field_id="contingent_liabilities",
    display_name="Contingent liabilities",
    accounting_meaning="Possible obligations disclosed but not recognized on the balance sheet (e.g. guarantees, pending litigation).",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=("contingent liabilities",),
))

# --- Cash flow / debt service ------------------------------------------------

_register(FieldDefinition(
    field_id="operating_cash_flow",
    display_name="Operating cash flow",
    accounting_meaning="Cash generated from core operations, available to service debt — distinct from accounting profit.",
    data_type="amount", unit="INR",
    document_types=("financial_statement", "itr"),
    aliases=(
        "operating cash flow", "cash accrual available for debt service",
        "cash accrual", "net cash from operating activities",
    ),
))

_register(FieldDefinition(
    field_id="debt_service",
    display_name="Debt service",
    accounting_meaning="Total principal plus interest due on debt for the period — the denominator for DSCR.",
    data_type="amount", unit="INR",
    document_types=("debt_schedule", "itr"),
    aliases=(
        "debt service", "annual debt service", "total debt service",
        "principal and interest due",
    ),
))

REGISTRY_FIELD_IDS: frozenset[str] = frozenset(REGISTRY.keys())


def is_registered(field_id: str) -> bool:
    return field_id in REGISTRY


def get(field_id: str) -> FieldDefinition | None:
    return REGISTRY.get(field_id)


def all_aliases() -> dict[str, str]:
    """Flat alias -> field_id map, built once from the registry, with every
    alias passed through the same normalization used at match time."""
    flat: dict[str, str] = {}
    for definition in REGISTRY.values():
        for alias in definition.aliases:
            key = _norm_alias(alias)
            if key in flat and flat[key] != definition.field_id:
                raise ValueError(
                    f"Alias collision: '{alias}' maps to both {flat[key]} and {definition.field_id}"
                )
            flat[key] = definition.field_id
        # The canonical field_id itself (with underscores turned to spaces)
        # is always an implicit alias of itself.
        flat.setdefault(_norm_alias(definition.field_id.replace("_", " ")), definition.field_id)
    return flat
