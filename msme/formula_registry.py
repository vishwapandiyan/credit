"""Human-readable explanations for every formula_id computed in utils/msme_calculations.py.

This module does not compute anything and does not change any value. It only
describes, in plain language, what each formula_id means and how it is derived,
so the Credit Appraisal Memo and its explanation panel can show a real derivation
instead of a bare number. Every description is derived directly from the actual
function signatures in METRIC_SPECS (formula_id, display_name, category, fn,
input_field_keys) plus the handful of formulas with non-ratio shapes, which are
described by hand below to match their real implementation exactly.

If a formula_id appears in METRIC_SPECS but has no hand-written entry here, a
generic description is derived at lookup time from its category and inputs —
nothing is invented, only phrased.
"""

from __future__ import annotations

from utils.msme_calculations import METRIC_SPECS

# formula_id -> (unit_kind, scale) description helpers, mirroring the real
# _divide()/_days() calls in msme_calculations.py. "ratio"/"times" => x/y,
# "days" => (x/y) * 365.
_DAYS_FORMULAS = {"debtor_days", "inventory_days", "payable_days"}

# Hand-written overrides for formulas whose shape is not a simple x/y ratio,
# written to match their exact implementation in utils/msme_calculations.py.
_OVERRIDES: dict[str, dict] = {
    "working_capital": {
        "formula_text": "Working capital = Current assets - Current liabilities",
        "plain_explanation": (
            "The surplus (or shortfall) of short-term assets over short-term liabilities. "
            "A positive number means the business has more current assets than current "
            "liabilities and some cushion to fund day-to-day operations."
        ),
    },
    "cash_conversion_cycle": {
        "formula_text": "Cash conversion cycle = Inventory days + Debtor days - Payable days",
        "plain_explanation": (
            "The number of days cash is tied up in the operating cycle: how long inventory "
            "sits before sale, plus how long it takes to collect from customers, minus how "
            "long the business takes to pay its own suppliers. A longer cycle means more "
            "working capital is needed to run the business."
        ),
    },
    "dscr_operating_cash_over_debt_service": {
        "formula_text": "DSCR = Operating cash flow ÷ Debt service (principal + interest due)",
        "plain_explanation": (
            "Debt Service Coverage Ratio measures how many times the business's operating "
            "cash flow covers its scheduled debt repayments (principal + interest) for the "
            "period. A DSCR below 1.0 means cash flow is insufficient to cover debt service "
            "from operations alone."
        ),
    },
    "emi_reducing_balance": {
        "formula_text": (
            "EMI = P x r x (1+r)^n / ((1+r)^n - 1), where P = principal, "
            "r = monthly interest rate (annual rate / 12), n = tenure in months"
        ),
        "plain_explanation": (
            "The standard reducing-balance (amortizing) monthly installment for the "
            "requested facility, principal and interest included, computed from the "
            "requested amount, the applicable annual interest rate, and the tenure in months."
        ),
    },
    "average_dscr": {
        "formula_text": "Average DSCR = mean of verified/provisional DSCR values across available periods",
        "plain_explanation": (
            "The arithmetic mean of DSCR across all reporting periods for which DSCR could "
            "be computed. Requires at least two periods; with fewer, it is not computable."
        ),
    },
    "revenue_growth": {
        "formula_text": "Revenue growth = (Current period revenue - Prior period revenue) / Prior period revenue",
        "plain_explanation": (
            "The period-over-period change in reported revenue, expressed as a ratio of the "
            "prior period's revenue. Requires two periods of verified revenue."
        ),
    },
}

_CATEGORY_INTERPRETATION = {
    "liquidity": "Measures the business's ability to meet short-term obligations as they fall due.",
    "leverage": "Measures how much the business relies on debt relative to its own capital or assets.",
    "profitability": "Measures how efficiently the business converts revenue into profit.",
    "efficiency": "Measures how effectively the business uses its assets or working capital to generate revenue.",
    "working_capital": "Measures how working capital is tied up across receivables, inventory, and payables.",
    "cash_flow": "Measures the adequacy of operating cash flow relative to obligations or revenue.",
}

_UNIT_LABEL = {
    "ratio": "a ratio",
    "times": "a multiple (times)",
    "days": "a number of days",
    "INR": "an amount in INR",
    "INR_per_month": "a monthly amount in INR",
}


def _default_names_from_spec(formula_id: str) -> tuple[str, str, str, list[str]] | None:
    """Look up (display_name, category, unit, input_keys) from METRIC_SPECS, if present."""
    for spec_formula_id, display_name, category, _fn, input_keys in METRIC_SPECS:
        if spec_formula_id == formula_id:
            return display_name, category, input_keys
    return None


def describe_formula(formula_id: str, unit: str | None = None) -> dict:
    """Return {formula_text, plain_explanation} for a formula_id.

    Falls back to a generic, still-accurate description derived from the
    metric's real input field keys and category when no hand-written
    override exists. Never invents a formula that doesn't match the actual
    implementation in utils/msme_calculations.py.
    """
    if formula_id in _OVERRIDES:
        return dict(_OVERRIDES[formula_id])

    spec = _default_names_from_spec(formula_id)
    if spec is None:
        return {
            "formula_text": f"Formula `{formula_id}` (see utils/msme_calculations.py for the exact computation).",
            "plain_explanation": "This figure is computed deterministically by the underwriting engine.",
        }

    display_name, category, input_keys = spec

    if formula_id in _DAYS_FORMULAS and len(input_keys) == 2:
        balance_name, flow_name = input_keys
        formula_text = f"{display_name} = ({balance_name} ÷ {flow_name}) × 365"
    elif len(input_keys) == 2:
        numerator_name, denominator_name = input_keys
        formula_text = f"{display_name} = {numerator_name} ÷ {denominator_name}"
    else:
        formula_text = f"{display_name} = computed from {', '.join(input_keys)} (see utils/msme_calculations.py::{formula_id})"

    category_sentence = _CATEGORY_INTERPRETATION.get(category, "A financial metric used in MSME credit assessment.")
    return {
        "formula_text": formula_text,
        "plain_explanation": category_sentence,
    }


def policy_rule_for_formula(formula_id: str, policy_rules: list[dict]) -> dict | None:
    """Find the policy rule (if any) that references this formula_id, from the
    already-loaded policy rules list (policy.get('rules') from working_capital_v1.yaml).
    """
    for rule in policy_rules or []:
        if rule.get("formula_id") == formula_id:
            return rule
    return None
