"""Agent 2 — financial ratios from validated fields, computed in code."""

from decimal import Decimal
import asyncio
from langchain_core.messages import HumanMessage, SystemMessage

from utils.msme_calculations import METRIC_SPECS, average_dscr, revenue_growth
from msme.contracts import stamp_result
from msme.fields import period_label, periods_in, read_field
from msme.store import new_id, now_iso
from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content


async def _llm_interpret_metrics(metrics: list[dict], case: dict) -> dict:
    """Use LLM to interpret financial metrics and provide insights."""
    llm = get_master_llm()
    
    # Filter to meaningful metrics with values
    key_metrics = [m for m in metrics if m.get('value') and m.get('status') in ['verified', 'provisional']][:10]
    
    if not key_metrics:
        return {"interpretation": "Insufficient data for AI analysis", "risk_level": "unknown"}
    
    metrics_summary = "\n".join([
        f"- {m.get('display_name', m['formula_id'])}: {m['value']} {m.get('unit', '')} ({m['status']})"
        for m in key_metrics
    ])
    
    prompt = f"""You are a credit analyst reviewing MSME loan application for {case.get('business_name')}.

Financial Metrics:
{metrics_summary}

Requested: ₹{int(case.get('requested_amount', 0) or 0):,}
Purpose: {case.get('facility_type', 'working_capital')}

Provide a brief analysis (2-3 sentences):
1. Overall financial health assessment
2. Key strengths or concerns
3. Risk level (Low/Medium/High)

Be concise and professional. Focus on credit risk."""

    messages = [
        SystemMessage(content="You are an expert credit risk analyst for MSME loans."),
        HumanMessage(content=prompt)
    ]
    
    try:
        response = await llm_invoke_with_retry(llm, messages)
        analysis_text = normalize_llm_content(response)
        
        # Extract risk level
        risk_level = "medium"
        if "high risk" in analysis_text.lower() or "significant concern" in analysis_text.lower():
            risk_level = "high"
        elif "low risk" in analysis_text.lower() or "strong" in analysis_text.lower():
            risk_level = "low"
        
        return {
            "interpretation": analysis_text,
            "risk_level": risk_level,
            "llm_used": True
        }
    except Exception as e:
        return {
            "interpretation": f"LLM analysis unavailable: {str(e)}",
            "risk_level": "unknown",
            "llm_used": False
        }


async def _llm_estimate_metric(metric: dict, case: dict) -> dict | None:
    """Last-resort estimate for a ratio the rule engine could not compute
    because a required field was genuinely never extracted from any uploaded
    document (reason starts with "missing input").

    This NEVER replaces the rule-based result and NEVER claims to be
    "verified" or "provisional" — it is a separate, clearly-labeled attempt
    tagged status="llm_estimated". It is only shown to the officer alongside
    the real not_computable result, and downstream policy/CAM logic (which
    only treats "verified"/"provisional" as usable) is untouched by this new
    status by construction, so it can never silently satisfy a policy check
    or an automatic approval.

    The LLM is given ONLY real data already on the case: other extracted
    fields for the same period, and raw bank statement transaction totals.
    It is explicitly instructed to say it cannot estimate rather than invent
    a plausible-sounding number when the available evidence does not
    actually support one.
    """
    reason = metric.get("reason") or ""
    if not reason.startswith("missing input"):
        # Not a data-gap case (e.g. zero/negative denominator, conflicting
        # verified inputs) — an LLM estimate would not be grounded in
        # anything real here, so we don't attempt one.
        return None

    period = metric.get("period")
    available_fields = [
        f for f in (case.get("fields") or [])
        if f.get("status") in {"verified", "provisional", "extracted_zero"}
        and (not period or f.get("period") in {period, None, ""})
    ]
    if not available_fields:
        return None  # nothing at all to ground an estimate in

    fields_summary = "\n".join(
        f"- {f.get('key')}: {f.get('value')}" for f in available_fields[:40]
    )

    # Raw bank statement aggregates, if any — useful for cash-flow-related
    # ratios (operating_cash_flow, debt_service) even when no document ever
    # had a field explicitly labelled with those keys.
    bank_lines = []
    for document in case.get("documents") or []:
        if document.get("document_type") != "bank_statement":
            continue
        txns = document.get("transactions") or []
        if not txns:
            continue
        total_credit = sum(float(t.get("credit") or 0) for t in txns)
        total_debit = sum(float(t.get("debit") or 0) for t in txns)
        bank_lines.append(
            f"- Bank statement ({document.get('file_name') or document.get('document_id')}): "
            f"{len(txns)} transactions, total credits ₹{total_credit:,.2f}, total debits ₹{total_debit:,.2f}"
        )
    bank_summary = "\n".join(bank_lines) if bank_lines else "None available."

    missing_keys = reason.split(":", 1)[1].strip() if ":" in reason else "the required field(s)"
    display_name = metric.get("display_name") or metric.get("formula_id")

    llm = get_master_llm()
    prompt = f"""You are a credit analyst for {case.get('business_name')}. The rule-based system could not compute "{display_name}" because the following field(s) were never extracted from any uploaded document: {missing_keys}.

Fields actually extracted and on file for this period:
{fields_summary}

Raw bank statement data on file:
{bank_summary}

Task: decide whether the missing field(s) above can be reasonably estimated from the data actually on file (e.g. deriving operating cash flow from bank statement credit/debit totals, or inferring a balance-sheet figure from a closely related extracted field). Do NOT invent numbers that are not supported by the data shown above.

Respond in exactly this format, nothing else:
ESTIMATE: <a single numeric value, or NONE if the data on file does not support a reasonable estimate>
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
            **metric,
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
            **metric,
            "status": "llm_estimated",
            "value": None,
            "reason": f"AI reviewed the available evidence and could not support an estimate: {basis}",
        }

    try:
        cleaned = raw_value.replace(",", "").replace("₹", "").strip()
        float(cleaned)  # validate it is actually numeric before trusting it
    except ValueError:
        return {
            **metric,
            "status": "llm_estimated",
            "value": None,
            "reason": f"AI did not return a usable numeric estimate: {basis}",
        }

    return {
        **metric,
        "status": "llm_estimated",
        "value": cleaned,
        "reason": f"AI-estimated from available evidence, not extracted or rule-computed: {basis}",
    }


def _with_lineage(result: dict, statuses: list[str], display_name: str, category: str) -> dict:
    result["display_name"] = display_name
    result["category"] = category
    if "conflict" in statuses:
        result["status"] = "not_computable"
        result["value"] = None
        result["reason"] = "conflicting verified inputs"
        return result
    if "provisional" in statuses and result["status"] in {"verified", "provisional"}:
        note = "one or more inputs are provisional extractions"
        result["status"] = "provisional"
        if note not in (result.get("reason") or ""):
            result["reason"] = f"{result.get('reason') or ''} {note}".strip()
    return result


def _metric(case, period, display_name, category, builder, keys: list[str]) -> dict:
    values = []
    refs = []
    statuses = []
    for key in keys:
        value, field_refs, status = read_field(case, key, period)
        values.append(value)
        refs.extend(field_refs)
        statuses.append(status)
    result = builder(*values, period=period, source_refs=refs)
    return _with_lineage(result, statuses, display_name, category)


def _trends(metrics: list[dict]) -> list[dict]:
    grouped: dict[str, list] = {}
    for item in metrics:
        if item.get("value") is None:
            continue
        if item.get("status") not in {"verified", "provisional"}:
            continue
        grouped.setdefault(item["formula_id"], []).append(item)
    trends = []
    for formula_id, series in grouped.items():
        ordered = sorted(series, key=lambda item: item.get("period") or "")
        if len(ordered) < 2:
            continue
        previous, current = ordered[-2], ordered[-1]
        change = Decimal(current["value"]) - Decimal(previous["value"])
        trends.append({
            "formula_id": formula_id,
            "display_name": current.get("display_name") or formula_id,
            "from_period": previous["period"],
            "to_period": current["period"],
            "from_value": previous["value"],
            "to_value": current["value"],
            "change": format(change, "f"),
            "unit": current.get("unit"),
            "status": "provisional" if "provisional" in {previous["status"], current["status"]} else "verified",
        })
    return trends


def _span(result: dict, display_name: str, category: str) -> dict:
    result["display_name"] = display_name
    result["category"] = category
    return result


def _revenue_growth(case: dict) -> dict:
    points = []
    for period in periods_in(case):
        value, refs, status = read_field(case, "revenue", period)
        if value is None:
            continue
        points.append({"period": period, "value": value, "refs": refs, "status": status})
    points.sort(key=lambda item: item["period"])
    if len(points) < 2:
        result = revenue_growth(None, None, None, [])
    else:
        prior, current = points[-2], points[-1]
        result = revenue_growth(
            prior["value"], current["value"], f"{prior['period']}..{current['period']}", prior["refs"] + current["refs"]
        )
        if result["status"] == "verified" and "provisional" in {prior["status"], current["status"]}:
            result["status"] = "provisional"
            result["reason"] = "one or more inputs are provisional extractions"
    return _span(result, "Revenue growth", "profitability")


async def analyze_financials(case: dict) -> dict:
    """Analyze financials with LLM-powered insights."""
    print(f"  🤖 Financial Agent: Starting analysis for {case.get('business_name')}...")
    await asyncio.sleep(2)  # Simulate processing time
    
    metrics = []
    for period in periods_in(case):
        for _formula_id, display_name, category, function, keys in METRIC_SPECS:
            metrics.append(_metric(case, period, display_name, category, function, keys))
    
    print(f"  📊 Financial Agent: Computed {len(metrics)} metrics")
    
    dscr_rows = [item for item in metrics if item["formula_id"] == "dscr_operating_cash_over_debt_service"]
    dscr_refs = [ref for item in dscr_rows for ref in item.get("input_source_refs") or []]
    metrics.append(_span(average_dscr(dscr_rows, dscr_refs), "Average DSCR", "cash_flow"))
    metrics.append(_revenue_growth(case))

    # LLM estimation fallback: only attempted for metrics in the CURRENT
    # reporting period that are not_computable purely due to missing input
    # (not for every historical period — that would mean dozens of LLM calls
    # per case). This never replaces the rule-based not_computable entry;
    # each estimate is appended as its own separate metric row tagged
    # status="llm_estimated" so the officer sees both side by side.
    #
    # Capped to a small, credit-relevant priority set rather than every
    # not_computable ratio (a case can easily have 40+ of those, which would
    # mean 40+ LLM calls per analysis — slow and heavily rate-limited for no
    # real benefit, since most of those ratios would resolve to the same
    # handful of underlying missing balance-sheet fields anyway). Cash flow,
    # leverage, and liquidity ratios are the categories that most directly
    # inform a lending decision, so those get priority within the cap.
    PRIORITY_CATEGORIES = ("cash_flow", "leverage", "liquidity")
    MAX_LLM_ESTIMATES = 8
    current_period = period_label(case)
    candidates = [
        m for m in metrics
        if m.get("period") == current_period
        and m.get("status") == "not_computable"
        and (m.get("reason") or "").startswith("missing input")
    ]
    candidates.sort(key=lambda m: 0 if m.get("category") in PRIORITY_CATEGORIES else 1)
    llm_candidates = candidates[:MAX_LLM_ESTIMATES]
    if llm_candidates:
        print(f"  🤖 Financial Agent: Attempting AI estimation for {len(llm_candidates)}/{len(candidates)} metrics with missing inputs...")
        estimates = await asyncio.gather(*(_llm_estimate_metric(m, case) for m in llm_candidates))
        for estimate in estimates:
            if estimate is not None:
                metrics.append(estimate)

    # LLM Analysis
    print(f"  🤖 Financial Agent: Requesting AI interpretation...")
    llm_analysis = await _llm_interpret_metrics(metrics, case)
    print(f"  ✅ Financial Agent: AI analysis complete (Risk: {llm_analysis.get('risk_level', 'unknown')})")
    
    review = any(item["status"] in {"provisional", "not_computable", "llm_estimated"} for item in metrics)
    sourced = case.get("benchmark_source") if isinstance(case.get("benchmark_source"), dict) else None
    benchmark = None
    benchmark_reason = "No sourced benchmark is attached to this case."
    if sourced and sourced.get("sourced") is True and sourced.get("source") and sourced.get("method"):
        benchmark = {
            "source": sourced.get("source"),
            "method": sourced.get("method"),
            "sector": sourced.get("sector"),
            "period": sourced.get("period"),
            "sample_size": sourced.get("sample_size"),
            "metrics": sourced.get("metrics") or {},
            "limitation": sourced.get("limitation") or "Attached benchmark metadata. This is not a live market feed.",
        }
        by_id = {
            item["formula_id"]: item
            for item in metrics
            if item.get("period") == period_label(case) and item.get("value") is not None
        }
        comparisons = []
        for key, bench_value in (benchmark["metrics"] or {}).items():
            observed = by_id.get(key)
            if not observed:
                comparisons.append({"formula_id": key, "status": "not_available", "benchmark_value": str(bench_value)})
                continue
            comparisons.append({
                "formula_id": key,
                "case_value": observed["value"],
                "benchmark_value": str(bench_value),
                "status": "compared",
                "limitation": benchmark["limitation"],
            })
        benchmark["comparisons"] = comparisons
        benchmark_reason = ""
    result = {
        "agent_name": "financial_analysis",
        "status": "requires_human_review" if review else "verified",
        "period": period_label(case),
        "metrics": metrics,
        "trends": _trends(metrics),
        "benchmark": benchmark,
        "benchmark_reason": benchmark_reason,
        "formula_version": "v1",
        "not_computable": [
            {"formula_id": item["formula_id"], "period": item.get("period"), "reason": item.get("reason")}
            for item in metrics if item["status"] == "not_computable"
        ],
        "review_required": review,
        "limitations": ["The language model does not calculate these figures."],
        "llm_analysis": llm_analysis,  # Add LLM insights
    }
    return stamp_result(result, case, new_id(), now_iso())


def metric_map(financial: dict, period: str | None = None) -> dict:
    found = {}
    for item in (financial or {}).get("metrics") or []:
        if period and item.get("period") != period:
            continue
        found[item["formula_id"]] = item
    return found
