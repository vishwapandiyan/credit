"""Decimal-safe MSME ratio and scenario formulas.

The LLM must not compute these results. Every function returns a formula id,
inputs, unit, period, and either a verified value or not_computable with a reason.
"""

from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Optional


def _decimal(value: Any) -> Optional[Decimal]:
    if value is None:
        return None
    if isinstance(value, str) and value.strip().lower() in {
        "",
        "not_available",
        "not_readable",
        "not_applicable",
        "not_computable",
    }:
        return None
    try:
        return Decimal(str(value).replace(",", "").strip())
    except Exception:
        return None


def _fmt(value: Optional[Decimal], places: str = "0.0001") -> Optional[str]:
    if value is None:
        return None
    return format(value.quantize(Decimal(places), rounding=ROUND_HALF_UP), "f")


def _pack(
    formula_id: str,
    value: Optional[Decimal],
    unit: str,
    inputs: dict,
    period: Optional[str],
    status: str = "verified",
    reason: Optional[str] = None,
    places: str = "0.0001",
    source_refs: Optional[list] = None,
) -> dict:
    packed_inputs = {}
    for key, raw in inputs.items():
        if isinstance(raw, Decimal):
            packed_inputs[key] = format(raw, "f")
        else:
            packed_inputs[key] = raw
    return {
        "formula_id": formula_id,
        "value": _fmt(value, places),
        "unit": unit,
        "inputs": packed_inputs,
        "period": period,
        "status": status,
        "reason": reason,
        "input_source_refs": source_refs or [],
        "formula_version": "v1",
    }


def _missing_input_reason(inputs: dict) -> str:
    """Name exactly which named input(s) are missing, instead of a generic
    'missing input' that forces the officer to guess which field was never
    extracted. `inputs` maps a human-readable key name to its parsed Decimal
    (or None when that key had no usable value) — see each builder's inputs
    dict for the names that appear here.
    """
    missing = [name for name, value in inputs.items() if value is None]
    if not missing:
        return "missing input"
    if len(missing) == 1:
        return f"missing input: {missing[0]}"
    return f"missing inputs: {', '.join(missing)}"


def _divide(
    formula_id: str,
    numerator: Any,
    denominator: Any,
    unit: str,
    period: Optional[str],
    numerator_name: str,
    denominator_name: str,
    source_refs: Optional[list] = None,
    places: str = "0.0001",
    scale: Decimal = Decimal("1"),
) -> dict:
    num = _decimal(numerator)
    den = _decimal(denominator)
    inputs = {numerator_name: num, denominator_name: den}
    if num is None or den is None:
        return _pack(
            formula_id, None, unit, inputs, period, "not_computable", _missing_input_reason(inputs), places, source_refs
        )
    if den == 0:
        return _pack(
            formula_id, None, unit, inputs, period, "not_computable", "zero denominator", places, source_refs
        )
    if den < 0:
        return _pack(
            formula_id, None, unit, inputs, period, "not_computable", "negative denominator", places, source_refs
        )
    return _pack(formula_id, (num / den) * scale, unit, inputs, period, "verified", None, places, source_refs)


def current_ratio(current_assets, current_liabilities, period=None, source_refs=None) -> dict:
    return _divide(
        "current_ratio", current_assets, current_liabilities, "ratio", period,
        "current_assets", "current_liabilities", source_refs,
    )


def quick_ratio(current_assets, inventory, current_liabilities, period=None, source_refs=None) -> dict:
    assets = _decimal(current_assets)
    stock = _decimal(inventory)
    liabilities = _decimal(current_liabilities)
    if assets is None or stock is None:
        numerator = None
    else:
        numerator = assets - stock
    return _divide(
        "quick_ratio", numerator, liabilities, "ratio", period,
        "current_assets_minus_inventory", "current_liabilities", source_refs,
    )


def debt_to_equity(total_debt, equity, period=None, source_refs=None) -> dict:
    return _divide(
        "debt_to_equity", total_debt, equity, "ratio", period, "total_debt", "equity", source_refs
    )


def interest_coverage(ebit, interest_expense, period=None, source_refs=None) -> dict:
    return _divide(
        "interest_coverage", ebit, interest_expense, "ratio", period, "ebit", "interest_expense", source_refs
    )


def gross_margin(gross_profit, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "gross_margin", gross_profit, revenue, "ratio", period, "gross_profit", "revenue", source_refs
    )


def operating_margin(operating_income, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "operating_margin", operating_income, revenue, "ratio", period,
        "operating_income", "revenue", source_refs,
    )


def net_margin(net_income, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "net_margin", net_income, revenue, "ratio", period, "net_income", "revenue", source_refs
    )


def _days(formula_id, balance, flow, balance_name, flow_name, period=None, source_refs=None) -> dict:
    return _divide(
        formula_id, balance, flow, "days", period, balance_name, flow_name, source_refs,
        places="0.01", scale=Decimal("365"),
    )


def debtor_days(receivables, revenue, period=None, source_refs=None) -> dict:
    return _days("debtor_days", receivables, revenue, "receivables", "revenue", period, source_refs)


def inventory_days(inventory, cogs, period=None, source_refs=None) -> dict:
    return _days("inventory_days", inventory, cogs, "inventory", "cogs", period, source_refs)


def payable_days(payables, cogs, period=None, source_refs=None) -> dict:
    return _days("payable_days", payables, cogs, "payables", "cogs", period, source_refs)


def cash_conversion_cycle(inventory, receivables, payables, cogs, revenue, period=None, source_refs=None) -> dict:
    inv = inventory_days(inventory, cogs, period, source_refs)
    deb = debtor_days(receivables, revenue, period, source_refs)
    pay = payable_days(payables, cogs, period, source_refs)
    parts = {"inventory_days": inv, "debtor_days": deb, "payable_days": pay}
    failed = {name: part for name, part in parts.items() if part["status"] != "verified"}
    if failed:
        detail = "; ".join(f"{name} ({part.get('reason') or 'not computable'})" for name, part in failed.items())
        return _pack(
            "cash_conversion_cycle", None, "days",
            {"inventory_days": inv["value"], "debtor_days": deb["value"], "payable_days": pay["value"]},
            period, "not_computable", f"component not computable: {detail}", "0.01", source_refs,
        )
    value = _decimal(inv["value"]) + _decimal(deb["value"]) - _decimal(pay["value"])
    return _pack(
        "cash_conversion_cycle", value, "days",
        {"inventory_days": inv["value"], "debtor_days": deb["value"], "payable_days": pay["value"]},
        period, "verified", None, "0.01", source_refs,
    )


def dscr(operating_cash_flow, debt_service, period=None, source_refs=None) -> dict:
    return _divide(
        "dscr_operating_cash_over_debt_service",
        operating_cash_flow, debt_service, "ratio", period,
        "operating_cash_flow", "debt_service", source_refs,
    )


def emi(principal, annual_rate, tenure_months, period=None, source_refs=None) -> dict:
    """Standard reducing-balance EMI. annual_rate is a decimal, so 12% is 0.12."""
    principal_d = _decimal(principal)
    rate_d = _decimal(annual_rate)
    try:
        months = int(tenure_months)
    except (TypeError, ValueError):
        months = 0
    inputs = {
        "principal": principal_d,
        "annual_rate": rate_d,
        "tenure_months": months,
    }
    if principal_d is None or rate_d is None or months <= 0:
        missing = []
        if principal_d is None:
            missing.append("principal")
        if rate_d is None:
            missing.append("annual_rate")
        if months <= 0:
            missing.append("tenure_months")
        reason = f"missing input: {', '.join(missing)}" if len(missing) == 1 else f"missing inputs: {', '.join(missing)}"
        return _pack(
            "emi_reducing_balance", None, "INR_per_month", inputs, period,
            "not_computable", reason, "0.01", source_refs,
        )
    if rate_d < 0:
        return _pack(
            "emi_reducing_balance", None, "INR_per_month", inputs, period,
            "not_computable", "negative interest rate", "0.01", source_refs,
        )
    if rate_d == 0:
        return _pack(
            "emi_reducing_balance", principal_d / Decimal(months), "INR_per_month", inputs, period,
            "verified", None, "0.01", source_refs,
        )
    monthly = rate_d / Decimal("12")
    factor = (Decimal("1") + monthly) ** months
    payment = principal_d * monthly * factor / (factor - Decimal("1"))
    return _pack(
        "emi_reducing_balance", payment, "INR_per_month", inputs, period,
        "verified", None, "0.01", source_refs,
    )


def working_capital(current_assets, current_liabilities, period=None, source_refs=None) -> dict:
    assets = _decimal(current_assets)
    liabilities = _decimal(current_liabilities)
    inputs = {"current_assets": assets, "current_liabilities": liabilities}
    if assets is None or liabilities is None:
        return _pack(
            "working_capital", None, "INR", inputs, period, "not_computable", _missing_input_reason(inputs), "0.01", source_refs
        )
    return _pack(
        "working_capital", assets - liabilities, "INR", inputs, period, "verified", None, "0.01", source_refs
    )


def cash_ratio(cash, current_liabilities, period=None, source_refs=None) -> dict:
    return _divide("cash_ratio", cash, current_liabilities, "ratio", period, "cash", "current_liabilities", source_refs)


def debt_ratio(total_debt, total_assets, period=None, source_refs=None) -> dict:
    return _divide("debt_ratio", total_debt, total_assets, "ratio", period, "total_debt", "total_assets", source_refs)


def equity_ratio(equity, total_assets, period=None, source_refs=None) -> dict:
    return _divide("equity_ratio", equity, total_assets, "ratio", period, "equity", "total_assets", source_refs)


def return_on_equity(net_income, equity, period=None, source_refs=None) -> dict:
    return _divide("return_on_equity", net_income, equity, "ratio", period, "net_income", "equity", source_refs)


def return_on_assets(net_income, total_assets, period=None, source_refs=None) -> dict:
    return _divide("return_on_assets", net_income, total_assets, "ratio", period, "net_income", "total_assets", source_refs)


def asset_turnover(revenue, total_assets, period=None, source_refs=None) -> dict:
    return _divide("asset_turnover", revenue, total_assets, "times", period, "revenue", "total_assets", source_refs)


def receivables_turnover(revenue, receivables, period=None, source_refs=None) -> dict:
    return _divide(
        "receivables_turnover", revenue, receivables, "times", period, "revenue", "receivables", source_refs
    )


def inventory_turnover(cogs, inventory, period=None, source_refs=None) -> dict:
    return _divide("inventory_turnover", cogs, inventory, "times", period, "cogs", "inventory", source_refs)


def payables_turnover(cogs, payables, period=None, source_refs=None) -> dict:
    return _divide("payables_turnover", cogs, payables, "times", period, "cogs", "payables", source_refs)


def operating_cash_flow_ratio(operating_cash_flow, current_liabilities, period=None, source_refs=None) -> dict:
    return _divide(
        "operating_cash_flow_ratio", operating_cash_flow, current_liabilities, "ratio", period,
        "operating_cash_flow", "current_liabilities", source_refs,
    )


def operating_cash_flow_margin(operating_cash_flow, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "operating_cash_flow_margin", operating_cash_flow, revenue, "ratio", period,
        "operating_cash_flow", "revenue", source_refs,
    )


def debt_to_capital(total_debt, equity, period=None, source_refs=None) -> dict:
    debt = _decimal(total_debt)
    equity_value = _decimal(equity)
    if debt is None or equity_value is None:
        capital = None
    else:
        capital = debt + equity_value
    return _divide(
        "debt_to_capital", debt, capital, "ratio", period, "total_debt", "debt_plus_equity", source_refs
    )


def ebit_margin(ebit, revenue, period=None, source_refs=None) -> dict:
    return _divide("ebit_margin", ebit, revenue, "ratio", period, "ebit", "revenue", source_refs)


def cogs_ratio(cogs, revenue, period=None, source_refs=None) -> dict:
    return _divide("cogs_ratio", cogs, revenue, "ratio", period, "cogs", "revenue", source_refs)


def interest_to_sales(interest_expense, revenue, period=None, source_refs=None) -> dict:
    return _divide("interest_to_sales", interest_expense, revenue, "ratio", period, "interest_expense", "revenue", source_refs)


def cash_interest_coverage(operating_cash_flow, interest_expense, period=None, source_refs=None) -> dict:
    return _divide(
        "cash_interest_coverage", operating_cash_flow, interest_expense, "ratio", period,
        "operating_cash_flow", "interest_expense", source_refs,
    )


def cash_flow_to_debt(operating_cash_flow, total_debt, period=None, source_refs=None) -> dict:
    return _divide(
        "cash_flow_to_debt", operating_cash_flow, total_debt, "ratio", period,
        "operating_cash_flow", "total_debt", source_refs,
    )


def debt_payback_years(total_debt, operating_cash_flow, period=None, source_refs=None) -> dict:
    return _divide(
        "debt_payback_years", total_debt, operating_cash_flow, "years", period,
        "total_debt", "operating_cash_flow", source_refs, places="0.01",
    )


def equity_turnover(revenue, equity, period=None, source_refs=None) -> dict:
    return _divide("equity_turnover", revenue, equity, "times", period, "revenue", "equity", source_refs)


def receivables_to_current_assets(receivables, current_assets, period=None, source_refs=None) -> dict:
    return _divide(
        "receivables_to_current_assets", receivables, current_assets, "ratio", period,
        "receivables", "current_assets", source_refs,
    )


def inventory_to_current_assets(inventory, current_assets, period=None, source_refs=None) -> dict:
    return _divide(
        "inventory_to_current_assets", inventory, current_assets, "ratio", period,
        "inventory", "current_assets", source_refs,
    )


def payables_to_sales(payables, revenue, period=None, source_refs=None) -> dict:
    return _divide("payables_to_sales", payables, revenue, "ratio", period, "payables", "revenue", source_refs)


def working_capital_turnover(revenue, current_assets, current_liabilities, period=None, source_refs=None) -> dict:
    capital = working_capital(current_assets, current_liabilities, period, source_refs)
    return _divide(
        "working_capital_turnover", revenue, capital.get("value"), "times", period,
        "revenue", "working_capital", source_refs,
    )


def capital_employed(equity, total_debt, period=None, source_refs=None) -> dict:
    equity_value = _decimal(equity)
    debt = _decimal(total_debt)
    inputs = {"equity": equity_value, "total_debt": debt}
    if equity_value is None or debt is None:
        return _pack("capital_employed", None, "INR", inputs, period, "not_computable", _missing_input_reason(inputs), "0.01", source_refs)
    return _pack("capital_employed", equity_value + debt, "INR", inputs, period, "verified", None, "0.01", source_refs)


def return_on_capital_employed(ebit, equity, total_debt, period=None, source_refs=None) -> dict:
    capital = capital_employed(equity, total_debt, period, source_refs)
    return _divide(
        "return_on_capital_employed", ebit, capital.get("value"), "ratio", period,
        "ebit", "capital_employed", source_refs,
    )


def net_debt(total_debt, cash, period=None, source_refs=None) -> dict:
    debt = _decimal(total_debt)
    cash_value = _decimal(cash)
    inputs = {"total_debt": debt, "cash": cash_value}
    if debt is None or cash_value is None:
        return _pack("net_debt", None, "INR", inputs, period, "not_computable", _missing_input_reason(inputs), "0.01", source_refs)
    return _pack("net_debt", debt - cash_value, "INR", inputs, period, "verified", None, "0.01", source_refs)


def net_debt_to_equity(total_debt, cash, equity, period=None, source_refs=None) -> dict:
    debt = net_debt(total_debt, cash, period, source_refs)
    return _divide(
        "net_debt_to_equity", debt.get("value"), equity, "ratio", period, "net_debt", "equity", source_refs
    )


def cash_to_debt(cash, total_debt, period=None, source_refs=None) -> dict:
    return _divide("cash_to_debt", cash, total_debt, "ratio", period, "cash", "total_debt", source_refs)


def fixed_asset_turnover(revenue, net_fixed_assets, period=None, source_refs=None) -> dict:
    return _divide(
        "fixed_asset_turnover", revenue, net_fixed_assets, "times", period, "revenue", "net_fixed_assets", source_refs
    )


def long_term_debt_to_equity(long_term_debt, equity, period=None, source_refs=None) -> dict:
    return _divide(
        "long_term_debt_to_equity", long_term_debt, equity, "ratio", period, "long_term_debt", "equity", source_refs
    )


def depreciation_to_sales(depreciation, revenue, period=None, source_refs=None) -> dict:
    return _divide("depreciation_to_sales", depreciation, revenue, "ratio", period, "depreciation", "revenue", source_refs)


def operating_expense_ratio(operating_expenses, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "operating_expense_ratio", operating_expenses, revenue, "ratio", period,
        "operating_expenses", "revenue", source_refs,
    )


def tax_burden(tax_expense, profit_before_tax, period=None, source_refs=None) -> dict:
    return _divide(
        "tax_burden", tax_expense, profit_before_tax, "ratio", period, "tax_expense", "profit_before_tax", source_refs
    )


def fixed_charge_coverage(ebit, fixed_charges, period=None, source_refs=None) -> dict:
    return _divide("fixed_charge_coverage", ebit, fixed_charges, "ratio", period, "ebit", "fixed_charges", source_refs)


def current_assets_to_total_assets(current_assets, total_assets, period=None, source_refs=None) -> dict:
    return _divide(
        "current_assets_to_total_assets", current_assets, total_assets, "ratio", period,
        "current_assets", "total_assets", source_refs,
    )


def equity_multiplier(total_assets, equity, period=None, source_refs=None) -> dict:
    return _divide("equity_multiplier", total_assets, equity, "times", period, "total_assets", "equity", source_refs)


def gross_profit_to_assets(gross_profit, total_assets, period=None, source_refs=None) -> dict:
    return _divide(
        "gross_profit_to_assets", gross_profit, total_assets, "ratio", period, "gross_profit", "total_assets", source_refs
    )


def operating_cycle(inventory, receivables, cogs, revenue, period=None, source_refs=None) -> dict:
    stock = inventory_days(inventory, cogs, period, source_refs)
    debtors = debtor_days(receivables, revenue, period, source_refs)
    parts = {"inventory_days": stock, "debtor_days": debtors}
    failed = {name: part for name, part in parts.items() if part["status"] != "verified"}
    if failed:
        detail = "; ".join(f"{name} ({part.get('reason') or 'not computable'})" for name, part in failed.items())
        return _pack(
            "operating_cycle", None, "days",
            {"inventory_days": stock["value"], "debtor_days": debtors["value"]},
            period, "not_computable", f"component not computable: {detail}", "0.01", source_refs,
        )
    value = _decimal(stock["value"]) + _decimal(debtors["value"])
    return _pack(
        "operating_cycle", value, "days",
        {"inventory_days": stock["value"], "debtor_days": debtors["value"]},
        period, "verified", None, "0.01", source_refs,
    )


def ebitda(ebit, depreciation, amortisation=None, period=None, source_refs=None) -> dict:
    """EBIT plus depreciation. Add amortisation only when that field was extracted."""
    earnings = _decimal(ebit)
    worn = _decimal(depreciation)
    amort = _decimal(amortisation)
    inputs = {"ebit": earnings, "depreciation": worn, "amortisation": amort}
    if earnings is None or worn is None:
        # amortisation is optional (handled separately below as "provisional"),
        # so only ebit/depreciation should ever be named as truly missing here.
        required = {"ebit": earnings, "depreciation": worn}
        return _pack("ebitda", None, "INR", inputs, period, "not_computable", _missing_input_reason(required), "0.01", source_refs)
    if amort is None:
        return _pack(
            "ebitda", earnings + worn, "INR", inputs, period, "provisional",
            "Amortisation was not extracted. EBITDA is EBIT plus depreciation.",
            "0.01", source_refs,
        )
    return _pack("ebitda", earnings + worn + amort, "INR", inputs, period, "verified", None, "0.01", source_refs)


def _net_working_capital(current_assets, current_liabilities):
    assets = _decimal(current_assets)
    liabilities = _decimal(current_liabilities)
    if assets is None or liabilities is None:
        return None, assets, liabilities
    return assets - liabilities, assets, liabilities


def net_working_capital_to_total_assets(current_assets, current_liabilities, total_assets, period=None, source_refs=None) -> dict:
    capital, assets, liabilities = _net_working_capital(current_assets, current_liabilities)
    total = _decimal(total_assets)
    if capital is None or total is None:
        inputs = {"current_assets": assets, "current_liabilities": liabilities, "total_assets": total}
        return _pack(
            "net_working_capital_to_total_assets", None, "ratio", inputs,
            period, "not_computable", _missing_input_reason(inputs), "0.0001", source_refs,
        )
    return _divide(
        "net_working_capital_to_total_assets", capital, total, "ratio", period,
        "net_working_capital", "total_assets", source_refs,
    )


def working_capital_to_sales(current_assets, current_liabilities, revenue, period=None, source_refs=None) -> dict:
    capital, assets, liabilities = _net_working_capital(current_assets, current_liabilities)
    sales = _decimal(revenue)
    if capital is None or sales is None:
        inputs = {"current_assets": assets, "current_liabilities": liabilities, "revenue": sales}
        return _pack(
            "working_capital_to_sales", None, "ratio", inputs,
            period, "not_computable", _missing_input_reason(inputs), "0.0001", source_refs,
        )
    return _divide(
        "working_capital_to_sales", capital, sales, "ratio", period,
        "net_working_capital", "revenue", source_refs,
    )


def fixed_asset_coverage(net_fixed_assets, long_term_debt, period=None, source_refs=None) -> dict:
    return _divide(
        "fixed_asset_coverage", net_fixed_assets, long_term_debt, "ratio", period,
        "net_fixed_assets", "long_term_debt", source_refs,
    )


def liabilities_to_net_worth(total_liabilities, net_worth, period=None, source_refs=None) -> dict:
    return _divide(
        "liabilities_to_net_worth", total_liabilities, net_worth, "ratio", period,
        "total_liabilities", "net_worth", source_refs,
    )


def outside_liabilities_to_tangible_net_worth(outside_liabilities, tangible_net_worth, period=None, source_refs=None) -> dict:
    return _divide(
        "outside_liabilities_to_tangible_net_worth", outside_liabilities, tangible_net_worth, "ratio", period,
        "outside_liabilities", "tangible_net_worth", source_refs,
    )


def short_term_debt_to_total_debt(short_term_debt, total_debt, period=None, source_refs=None) -> dict:
    return _divide(
        "short_term_debt_to_total_debt", short_term_debt, total_debt, "ratio", period,
        "short_term_debt", "total_debt", source_refs,
    )


def related_party_receivables_to_sales(related_party_receivables, sales, period=None, source_refs=None) -> dict:
    return _divide(
        "related_party_receivables_to_sales", related_party_receivables, sales, "ratio", period,
        "related_party_receivables", "sales", source_refs,
    )


def receivables_to_sales(receivables, revenue, period=None, source_refs=None) -> dict:
    return _divide(
        "receivables_to_sales", receivables, revenue, "ratio", period, "receivables", "revenue", source_refs
    )


def cash_accruals_to_debt(net_income, depreciation, total_debt, period=None, source_refs=None) -> dict:
    income = _decimal(net_income)
    worn = _decimal(depreciation)
    debt = _decimal(total_debt)
    if income is None or worn is None or debt is None:
        accrual = None
    else:
        accrual = income + worn
    return _divide(
        "cash_accruals_to_debt", accrual, debt, "ratio", period,
        "net_income_plus_depreciation", "total_debt", source_refs,
    )


def contingent_liabilities_to_net_worth(contingent_liabilities, net_worth, period=None, source_refs=None) -> dict:
    return _divide(
        "contingent_liabilities_to_net_worth", contingent_liabilities, net_worth, "ratio", period,
        "contingent_liabilities", "net_worth", source_refs,
    )


def revenue_growth(prior_revenue, current_revenue, period=None, source_refs=None) -> dict:
    prior = _decimal(prior_revenue)
    current = _decimal(current_revenue)
    change = None if prior is None or current is None else current - prior
    result = _divide(
        "revenue_growth", change, prior, "ratio", period, "revenue_change", "prior_revenue", source_refs
    )
    if prior is None or current is None:
        result["reason"] = "missing period"
    return result


def average_dscr(period_results: list, source_refs=None) -> dict:
    usable = [
        item for item in period_results
        if item.get("value") is not None and item.get("status") in {"verified", "provisional"}
    ]
    usable = sorted(usable, key=lambda item: item.get("period") or "")
    described = "; ".join(f"{item.get('period')}={item.get('value')}" for item in usable)
    if len(usable) < 2:
        return _pack(
            "average_dscr", None, "ratio", {"period_values": described, "period_count": len(usable)},
            None, "not_computable", "missing period", "0.0001", source_refs,
        )
    total = sum(Decimal(str(item["value"])) for item in usable)
    status = "provisional" if any(item.get("status") == "provisional" for item in usable) else "verified"
    reason = "one or more period DSCRs are provisional" if status == "provisional" else None
    span = f"{usable[0].get('period')}..{usable[-1].get('period')}"
    return _pack(
        "average_dscr", total / Decimal(len(usable)), "ratio",
        {"period_values": described, "period_count": len(usable)},
        span, status, reason, "0.0001", source_refs,
    )


def emi_to_average_monthly_credits(emi_amount, average_credits, period=None, source_refs=None) -> dict:
    return _divide(
        "emi_to_average_monthly_credits", emi_amount, average_credits, "ratio", period,
        "requested_facility_emi", "average_monthly_credits", source_refs,
    )


# Implemented metrics. Each entry names the inputs a case must already have.
# A missing input stays not_computable. It is not replaced with zero.
METRIC_SPECS = [
    ("current_ratio", "Current ratio", "liquidity", current_ratio, ["current_assets", "current_liabilities"]),
    ("quick_ratio", "Quick ratio", "liquidity", quick_ratio, ["current_assets", "inventory", "current_liabilities"]),
    ("cash_ratio", "Cash ratio", "liquidity", cash_ratio, ["cash", "current_liabilities"]),
    ("working_capital", "Working capital", "liquidity", working_capital, ["current_assets", "current_liabilities"]),
    ("debt_to_equity", "Debt to equity", "leverage", debt_to_equity, ["total_debt", "equity"]),
    ("debt_ratio", "Debt ratio", "leverage", debt_ratio, ["total_debt", "total_assets"]),
    ("debt_to_capital", "Debt to capital", "leverage", debt_to_capital, ["total_debt", "equity"]),
    ("equity_ratio", "Equity ratio", "leverage", equity_ratio, ["equity", "total_assets"]),
    ("interest_coverage", "Interest coverage", "leverage", interest_coverage, ["ebit", "interest_expense"]),
    ("gross_margin", "Gross margin", "profitability", gross_margin, ["gross_profit", "revenue"]),
    ("operating_margin", "Operating margin", "profitability", operating_margin, ["operating_income", "revenue"]),
    ("net_margin", "Net margin", "profitability", net_margin, ["net_income", "revenue"]),
    ("return_on_equity", "Return on equity", "profitability", return_on_equity, ["net_income", "equity"]),
    ("return_on_assets", "Return on assets", "profitability", return_on_assets, ["net_income", "total_assets"]),
    ("asset_turnover", "Asset turnover", "efficiency", asset_turnover, ["revenue", "total_assets"]),
    ("receivables_turnover", "Receivables turnover", "efficiency", receivables_turnover, ["revenue", "receivables"]),
    ("inventory_turnover", "Inventory turnover", "efficiency", inventory_turnover, ["cogs", "inventory"]),
    ("payables_turnover", "Payables turnover", "efficiency", payables_turnover, ["cogs", "payables"]),
    ("debtor_days", "Debtor days", "working_capital", debtor_days, ["receivables", "revenue"]),
    ("inventory_days", "Inventory days", "working_capital", inventory_days, ["inventory", "cogs"]),
    ("payable_days", "Payable days", "working_capital", payable_days, ["payables", "cogs"]),
    ("cash_conversion_cycle", "Cash conversion cycle", "working_capital", cash_conversion_cycle, ["inventory", "receivables", "payables", "cogs", "revenue"]),
    ("operating_cash_flow_ratio", "Operating cash flow ratio", "cash_flow", operating_cash_flow_ratio, ["operating_cash_flow", "current_liabilities"]),
    ("operating_cash_flow_margin", "Operating cash flow margin", "cash_flow", operating_cash_flow_margin, ["operating_cash_flow", "revenue"]),
    ("dscr_operating_cash_over_debt_service", "DSCR", "cash_flow", dscr, ["operating_cash_flow", "debt_service"]),
    ("ebit_margin", "EBIT margin", "profitability", ebit_margin, ["ebit", "revenue"]),
    ("cogs_ratio", "COGS ratio", "profitability", cogs_ratio, ["cogs", "revenue"]),
    ("interest_to_sales", "Interest to sales", "profitability", interest_to_sales, ["interest_expense", "revenue"]),
    ("gross_profit_to_assets", "Gross profit to assets", "profitability", gross_profit_to_assets, ["gross_profit", "total_assets"]),
    ("cash_interest_coverage", "Cash interest coverage", "cash_flow", cash_interest_coverage, ["operating_cash_flow", "interest_expense"]),
    ("cash_flow_to_debt", "Cash flow to debt", "cash_flow", cash_flow_to_debt, ["operating_cash_flow", "total_debt"]),
    ("debt_payback_years", "Debt payback years", "cash_flow", debt_payback_years, ["total_debt", "operating_cash_flow"]),
    ("equity_turnover", "Equity turnover", "efficiency", equity_turnover, ["revenue", "equity"]),
    ("fixed_asset_turnover", "Fixed asset turnover", "efficiency", fixed_asset_turnover, ["revenue", "net_fixed_assets"]),
    ("equity_multiplier", "Equity multiplier", "leverage", equity_multiplier, ["total_assets", "equity"]),
    ("receivables_to_current_assets", "Receivables to current assets", "working_capital", receivables_to_current_assets, ["receivables", "current_assets"]),
    ("inventory_to_current_assets", "Inventory to current assets", "working_capital", inventory_to_current_assets, ["inventory", "current_assets"]),
    ("payables_to_sales", "Payables to sales", "working_capital", payables_to_sales, ["payables", "revenue"]),
    ("working_capital_turnover", "Working capital turnover", "working_capital", working_capital_turnover, ["revenue", "current_assets", "current_liabilities"]),
    ("operating_cycle", "Operating cycle", "working_capital", operating_cycle, ["inventory", "receivables", "cogs", "revenue"]),
    ("capital_employed", "Capital employed", "leverage", capital_employed, ["equity", "total_debt"]),
    ("return_on_capital_employed", "Return on capital employed", "profitability", return_on_capital_employed, ["ebit", "equity", "total_debt"]),
    ("net_debt", "Net debt", "leverage", net_debt, ["total_debt", "cash"]),
    ("net_debt_to_equity", "Net debt to equity", "leverage", net_debt_to_equity, ["total_debt", "cash", "equity"]),
    ("cash_to_debt", "Cash to debt", "liquidity", cash_to_debt, ["cash", "total_debt"]),
    ("long_term_debt_to_equity", "Long-term debt to equity", "leverage", long_term_debt_to_equity, ["long_term_debt", "equity"]),
    ("depreciation_to_sales", "Depreciation to sales", "efficiency", depreciation_to_sales, ["depreciation", "revenue"]),
    ("operating_expense_ratio", "Operating expense ratio", "profitability", operating_expense_ratio, ["operating_expenses", "revenue"]),
    ("tax_burden", "Tax burden", "profitability", tax_burden, ["tax_expense", "profit_before_tax"]),
    ("fixed_charge_coverage", "Fixed charge coverage", "leverage", fixed_charge_coverage, ["ebit", "fixed_charges"]),
    ("current_assets_to_total_assets", "Current assets to total assets", "liquidity", current_assets_to_total_assets, ["current_assets", "total_assets"]),
    ("ebitda", "EBITDA", "profitability", ebitda, ["ebit", "depreciation", "amortisation"]),
    ("net_working_capital_to_total_assets", "Net working capital to total assets", "liquidity", net_working_capital_to_total_assets, ["current_assets", "current_liabilities", "total_assets"]),
    ("working_capital_to_sales", "Working capital to sales", "liquidity", working_capital_to_sales, ["current_assets", "current_liabilities", "revenue"]),
    ("fixed_asset_coverage", "Fixed asset coverage", "leverage", fixed_asset_coverage, ["net_fixed_assets", "long_term_debt"]),
    ("liabilities_to_net_worth", "Liabilities to net worth", "leverage", liabilities_to_net_worth, ["total_liabilities", "net_worth"]),
    ("outside_liabilities_to_tangible_net_worth", "Outside liabilities to tangible net worth", "leverage", outside_liabilities_to_tangible_net_worth, ["outside_liabilities", "tangible_net_worth"]),
    ("short_term_debt_to_total_debt", "Short-term debt to total debt", "leverage", short_term_debt_to_total_debt, ["short_term_debt", "total_debt"]),
    ("related_party_receivables_to_sales", "Related-party receivables to sales", "working_capital", related_party_receivables_to_sales, ["related_party_receivables", "sales"]),
    ("receivables_to_sales", "Receivables to sales", "working_capital", receivables_to_sales, ["receivables", "revenue"]),
    ("cash_accruals_to_debt", "Cash accruals to debt", "cash_flow", cash_accruals_to_debt, ["net_income", "depreciation", "total_debt"]),
    ("contingent_liabilities_to_net_worth", "Contingent liabilities to net worth", "leverage", contingent_liabilities_to_net_worth, ["contingent_liabilities", "net_worth"]),
]


FORMULAS = {spec[0]: spec[3] for spec in METRIC_SPECS}
FORMULAS["emi_reducing_balance"] = emi
