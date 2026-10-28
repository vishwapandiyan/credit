"""Agent 4 — cash coverage, DSCR, and repayment scenarios.

Scenarios are calculated assumptions. They are not forecasts and not a sanction.
"""

from decimal import Decimal
import asyncio
from langchain_core.messages import HumanMessage, SystemMessage

from utils.msme_calculations import dscr, emi, emi_to_average_monthly_credits
from msme.contracts import stamp_result
from msme.fields import period_label, read_field
from msme.risk_profile import profile_for_case
from msme.store import new_id, now_iso
from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content


async def _llm_estimate_dscr(dscr_result: dict, case: dict) -> dict | None:
    """Last-resort DSCR estimate when the rule-based calculation could not
    run because operating_cash_flow and/or debt_service were never extracted
    from any document — NOT when bank statement coverage itself is
    incomplete (that is a real data-quality gap an LLM cannot responsibly
    paper over, since the underlying transaction history is known to be
    partial).

    This never replaces the rule-based not_computable DSCR. It is returned
    as a separate dict tagged status="llm_estimated" for the caller to
    attach alongside the real result, so the officer always sees both the
    honest "not computable" outcome and, where the evidence supports it, a
    clearly-labeled AI estimate with its reasoning.
    """
    reason = dscr_result.get("reason") or ""
    if not reason.startswith("missing input"):
        return None

    available_fields = [
        f for f in (case.get("fields") or [])
        if f.get("status") in {"verified", "provisional", "extracted_zero"}
    ]
    bank_lines = []
    for document in case.get("documents") or []:
        if document.get("document_type") != "bank_statement":
            continue
        txns = document.get("transactions") or []
        if not txns:
            continue
        total_credit = sum(float(t.get("credit") or 0) for t in txns)
        total_debit = sum(float(t.get("debit") or 0) for t in txns)
        months = len(document.get("months_present") or []) or 1
        bank_lines.append(
            f"- Bank statement ({document.get('file_name') or document.get('document_id')}): "
            f"{len(txns)} transactions across {months} months, total credits ₹{total_credit:,.2f}, "
            f"total debits ₹{total_debit:,.2f}"
        )
    if not available_fields and not bank_lines:
        return None  # nothing real to ground an estimate in

    fields_summary = "\n".join(f"- {f.get('key')}: {f.get('value')}" for f in available_fields[:40]) or "None."
    bank_summary = "\n".join(bank_lines) or "None available."
    missing_keys = reason.split(":", 1)[1].strip() if ":" in reason else "operating_cash_flow and/or debt_service"

    llm = get_master_llm()
    prompt = f"""You are a credit analyst for {case.get('business_name')}. DSCR (Debt Service Coverage Ratio = operating cash flow / debt service) could not be rule-computed because this field was never extracted from any document: {missing_keys}.

Extracted fields on file:
{fields_summary}

Raw bank statement data on file:
{bank_summary}

Task: decide whether operating cash flow and/or debt service can be reasonably estimated from the data actually shown above (e.g. net bank credits/debits as a proxy for operating cash flow, or an EMI/loan installment visible elsewhere as a proxy for debt service). Do NOT invent figures unsupported by the data above.

Respond in exactly this format, nothing else:
ESTIMATE: <a single numeric DSCR value, or NONE if the data on file does not support a reasonable estimate>
BASIS: <one sentence explaining exactly which figures above you used and how, or why no estimate is possible>"""

    messages = [
        SystemMessage(content="You are a careful credit analyst. You never report a number you cannot trace to real data you were given."),
        HumanMessage(content=prompt),
    ]
    try:
        response = await llm_invoke_with_retry(llm, messages)
        text = normalize_llm_content(response)
    except Exception as exc:
        return {
            **dscr_result,
            "status": "llm_estimated",
            "value": None,
            "reason": f"LLM estimate unavailable: {exc.__class__.__name__}",
        }

    estimate_line = next((line for line in text.splitlines() if line.strip().upper().startswith("ESTIMATE:")), "")
    basis_line = next((line for line in text.splitlines() if line.strip().upper().startswith("BASIS:")), "")
    raw_value = estimate_line.split(":", 1)[1].strip() if ":" in estimate_line else ""
    basis = basis_line.split(":", 1)[1].strip() if ":" in basis_line else text.strip()[:300]

    if not raw_value or raw_value.upper() == "NONE":
        return {
            **dscr_result,
            "status": "llm_estimated",
            "value": None,
            "reason": f"AI reviewed the available evidence and could not support a DSCR estimate: {basis}",
        }
    try:
        cleaned = raw_value.replace(",", "").replace("₹", "").strip()
        float(cleaned)
    except ValueError:
        return {
            **dscr_result,
            "status": "llm_estimated",
            "value": None,
            "reason": f"AI did not return a usable numeric estimate: {basis}",
        }
    return {
        **dscr_result,
        "status": "llm_estimated",
        "value": cleaned,
        "reason": f"AI-estimated DSCR from available evidence, not extracted or rule-computed: {basis}",
    }


def _coverage(case: dict) -> dict:
    """Assess how much of the expected bank-statement period is actually covered.

    Coverage is never silently hidden: `missing_months` always lists every gap
    from the best available bank statement document. But DSCR should not be
    zeroed out just because one or two months are missing when most of the
    period is genuinely covered by real transactions - and it should not be
    zeroed out because a *separate*, badly-parsed bank statement upload exists
    alongside a good one (e.g. a duplicate upload with unreadable dates).

    Each bank_statement document's own coverage is evaluated independently;
    the best one (highest coverage_ratio) determines `complete`/`missing_months`
    for the case, rather than pooling months across documents, which would let
    one broken upload drag down a document that is actually fully covered.
    `complete` means "enough months present on at least one bank statement to
    compute DSCR with reasonable confidence" (>= 70% of its expected months),
    not "zero gaps". This mirrors the same leniency the orchestrator already
    applies to document coverage generally (see msme/orchestrator.py's
    "proceed with warnings" path) instead of an all-or-nothing gate.
    """
    # The sufficiency bar comes from the desk's risk profile. Its default is
    # 0.70, which is exactly the literal this used to carry.
    minimum_coverage = profile_for_case(case)["min_statement_coverage"]

    bank_statements = [
        document for document in case.get("documents") or []
        if document.get("document_type") == "bank_statement"
    ]
    if not bank_statements:
        return {"missing_months": [], "complete": False, "coverage_ratio": 0.0, "required_ratio": minimum_coverage}

    best: dict | None = None
    best_ratio = -1.0
    for document in bank_statements:
        present = document.get("months_present") or []
        missing = document.get("missing_months") or []
        expected_total = len(present) + len(missing)
        ratio = (len(present) / expected_total) if expected_total else 0.0
        if ratio > best_ratio:
            best_ratio = ratio
            best = {"missing_months": sorted(missing), "coverage_ratio": round(ratio, 2)}

    complete = best_ratio >= minimum_coverage and best_ratio > 0.0
    return {
        "missing_months": best["missing_months"] if best else [],
        "complete": complete,
        "coverage_ratio": best["coverage_ratio"] if best else 0.0,
        "required_ratio": minimum_coverage,
    }


async def _llm_assess_repayment_capacity(dscr_result: dict, avg_monthly_credits, variability, case: dict) -> dict:
    """Use LLM to assess repayment capacity and cash flow adequacy."""
    llm = get_master_llm()
    
    dscr_value = dscr_result.get("value", "not computed")
    dscr_status = dscr_result.get("status", "unknown")
    
    prompt = f"""You are analyzing repayment capacity for an MSME loan application.

Business: {case.get('business_name')}
Requested Amount: ₹{int(case.get('requested_amount', 0) or 0):,}
Tenure: {case.get('tenure_months', 12)} months

Cash Flow Metrics:
- DSCR (Debt Service Coverage Ratio): {dscr_value} ({dscr_status})
- Average Monthly Credits: ₹{avg_monthly_credits or 'N/A'}
- Inflow Variability: {variability or 'N/A'}

Assess:
1. Is the repayment capacity adequate for the requested loan?
2. What are the cash flow risks?
3. What is the recommended loan-to-monthly-income ratio?

Provide 2-3 sentences with actionable insights."""

    messages = [
        SystemMessage(content="You are an expert in MSME cash flow analysis and loan structuring."),
        HumanMessage(content=prompt)
    ]
    
    try:
        response = await llm_invoke_with_retry(llm, messages)
        analysis = normalize_llm_content(response)
        
        # Assess adequacy. The band edges track the desk's configured debt
        # service floor rather than duplicating 1.25 as a second, independent
        # literal that could silently disagree with the policy rule. Below 1.0
        # is arithmetic, not policy: cash does not cover debt service at all.
        # Defaults reproduce the previous 1.0 / 1.25 / 1.5 bands exactly.
        floor = profile_for_case(case)["min_dscr"]
        adequacy = "adequate"
        if dscr_value and isinstance(dscr_value, str) and dscr_value != "not computed":
            try:
                dscr_num = float(dscr_value)
                if dscr_num < 1.0:
                    adequacy = "inadequate"
                elif dscr_num < floor:
                    adequacy = "marginal"
                elif dscr_num >= floor + 0.25:
                    adequacy = "strong"
            except:
                pass
        
        return {
            "llm_interpretation": analysis,
            "repayment_adequacy": adequacy,
            "llm_used": True
        }
    except Exception as e:
        return {
            "llm_interpretation": f"LLM analysis unavailable: {str(e)}",
            "repayment_adequacy": "unknown",
            "llm_used": False
        }


async def assess_cashflow(case: dict) -> dict:
    """Assess cash flow and repayment capacity with AI-powered insights."""
    print(f"  💰 Cash Flow Agent: Starting analysis for {case.get('business_name')}...")
    await asyncio.sleep(2)  # Simulate processing time
    coverage = _coverage(case)
    period = period_label(case)
    cash_value, cash_refs, _cash_status = read_field(case, "operating_cash_flow")
    debt_value, debt_refs, _debt_status = read_field(case, "debt_service")
    if not coverage["complete"]:
        coverage_pct = int(round(coverage.get("coverage_ratio", 0.0) * 100))
        required_pct = int(round(coverage.get("required_ratio", 0.70) * 100))
        dscr_result = {
            "formula_id": "dscr_operating_cash_over_debt_service",
            "value": None,
            "unit": "ratio",
            "inputs": {},
            "period": period,
            "status": "not_computable",
            "reason": f"incomplete account coverage ({coverage_pct}% of expected bank statement months present, need at least {required_pct}%)",
            "input_source_refs": [],
        }
    else:
        dscr_result = dscr(cash_value, debt_value, period, cash_refs + debt_refs)

    # LLM estimation fallback — only attempted when DSCR is not_computable
    # purely due to missing input (operating_cash_flow/debt_service never
    # extracted), never when bank statement coverage itself is incomplete.
    # Kept as a separate field so the rule-based `dscr` result is never
    # overwritten or confused with an AI estimate.
    dscr_llm_estimate = None
    if dscr_result.get("status") == "not_computable":
        print(f"  🤖 Cash Flow Agent: DSCR not rule-computable, attempting AI estimation...")
        dscr_llm_estimate = await _llm_estimate_dscr(dscr_result, case)

    monthly: dict[str, dict] = {}
    credits = []
    balances = []
    for document in case.get("documents") or []:
        for txn in document.get("transactions") or []:
            month = (txn.get("date") or "")[:7]
            if len(month) < 7:
                continue
            bucket = monthly.setdefault(month, {"inflow": Decimal("0"), "outflow": Decimal("0"), "balances": []})
            credit = Decimal(str(txn.get("credit") or "0").replace(",", "") or "0")
            debit = Decimal(str(txn.get("debit") or "0").replace(",", "") or "0")
            bucket["inflow"] += credit
            bucket["outflow"] += debit
            if txn.get("balance") not in {None, ""}:
                bucket["balances"].append(Decimal(str(txn["balance"]).replace(",", "")))
            if credit > 0:
                credits.append(credit)
            if txn.get("balance") not in {None, ""}:
                balances.append(Decimal(str(txn["balance"]).replace(",", "")))
    months = set(monthly) or set()
    for document in case.get("documents") or []:
        months.update(document.get("months_present") or [])
    average = None
    if credits and months:
        average = format((sum(credits) / Decimal(len(months))).quantize(Decimal("0.01")), "f")
    inflow_values = [bucket["inflow"] for bucket in monthly.values()]
    variability = None
    if len(inflow_values) >= 2 and sum(inflow_values) > 0:
        spread = (max(inflow_values) - min(inflow_values)) / (sum(inflow_values) / Decimal(len(inflow_values)))
        variability = format(spread.quantize(Decimal("0.0001")), "f")
    monthly_rows = []
    for month in sorted(monthly):
        bucket = monthly[month]
        closing = bucket["balances"][-1] if bucket["balances"] else None
        monthly_rows.append({
            "month": month,
            "inflow": format(bucket["inflow"].quantize(Decimal("0.01")), "f"),
            "outflow": format(bucket["outflow"].quantize(Decimal("0.01")), "f"),
            "closing_balance": None if closing is None else format(closing.quantize(Decimal("0.01")), "f"),
        })

    requested = emi(
        case.get("requested_amount"),
        case.get("interest_rate"),
        case.get("tenure_months"),
        period,
    )
    requested["label"] = "requested_facility"
    requested["payment_frequency"] = "monthly"
    requested["method"] = "emi_reducing_balance"
    requested["assumption"] = "Scenario only. This is not a forecast and not a lending decision."
    obligations = []
    if debt_value is not None:
        obligations.append({
            "source": "debt_service field",
            "amount": str(debt_value),
            "field_ids": debt_refs,
            "note": "Existing debt service used in DSCR. It is not added again to the new-facility EMI.",
        })
    limitations = [
        "Bank credits are not treated as revenue.",
        "Inflow variability describes the observed months. It is not a forecast.",
    ]
    for document in case.get("documents") or []:
        if document.get("document_type") != "debt_schedule":
            continue
        for row in document.get("obligations") or []:
            installment = str(row.get("installment") or "")
            if not installment:
                continue
            same = debt_value is not None and Decimal(installment) == Decimal(str(debt_value))
            if same and obligations:
                obligations[0]["note"] += " The debt schedule installment matches this amount and is not added again."
                obligations[0]["field_ids"] = list(dict.fromkeys(obligations[0]["field_ids"] + [document.get("document_id")]))
            else:
                limitations.append(
                    f"Debt schedule installment {installment} was not added to DSCR."
                )
    
    # LLM Analysis
    print(f"  🤖 Cash Flow Agent: Requesting AI repayment assessment...")
    llm_analysis = await _llm_assess_repayment_capacity(dscr_result, average, variability, case)
    print(f"  ✅ Cash Flow Agent: Repayment capacity {llm_analysis.get('repayment_adequacy', 'unknown')}")
    
    result = {
        "agent_name": "cashflow_repayment",
        "status": "requires_human_review" if not coverage["complete"] or dscr_result["status"] != "verified" else "verified",
        "period": period,
        "account_coverage": coverage,
        "average_monthly_credits": average,
        "monthly": monthly_rows,
        "inflow_variability": variability,
        "existing_obligations": obligations,
        "dscr": dscr_result,
        "dscr_llm_estimate": dscr_llm_estimate,
        "scenarios": [requested] if coverage["complete"] else [],
        "emi_to_average_monthly_credits": _emi_comparison(requested, average, period, coverage["complete"]),
        "review_required": not coverage["complete"] or dscr_result["status"] != "verified",
        "limitations": limitations,
        "llm_analysis": llm_analysis,  # Add LLM insights
    }
    return stamp_result(result, case, new_id(), now_iso())


def _emi_comparison(requested: dict, average, period: str, coverage_complete: bool) -> dict:
    if not coverage_complete:
        return {
            "formula_id": "emi_to_average_monthly_credits",
            "value": None,
            "unit": "ratio",
            "status": "not_computable",
            "reason": "incomplete account coverage",
            "inputs": {},
            "period": period,
            "input_source_refs": [],
            "formula_version": "v1",
        }
    result = emi_to_average_monthly_credits(
        requested.get("value") if requested.get("status") == "verified" else None,
        average,
        period,
        requested.get("input_source_refs"),
    )
    result["assumption"] = (
        "Scenario only. Requested-facility EMI divided by average monthly credits. This is not a forecast."
    )
    return result


def scenario_for_amount(case: dict, amount: str, label: str) -> dict:
    result = emi(amount, case.get("interest_rate"), case.get("tenure_months"), period_label(case))
    result["label"] = label
    result["assumption"] = "Scenario only. This is not a forecast and not a lending decision."
    return result
