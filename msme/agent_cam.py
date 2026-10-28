"""Agent 6 — draft a Credit Appraisal Memo from structured agent output."""

import asyncio
from langchain_core.messages import HumanMessage, SystemMessage

from msme.fields import period_label
from msme.store import now_iso
from msme.risk_profile import profile_for_case
from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content


async def _llm_generate_executive_summary(case: dict, financial: dict, policy: dict, cashflow: dict) -> str:
    """Use LLM to generate executive summary for CAM."""
    llm = get_master_llm()
    
    # Extract key metrics
    current_metrics = [
        m for m in (financial.get("metrics") or [])
        if m.get("status") in {"verified", "provisional"} and m.get("value")
    ][:5]
    
    policy_checks = policy.get("checks") or []
    passed = len([c for c in policy_checks if c.get("status") == "pass"])
    total = len(policy_checks)
    
    dscr = cashflow.get("dscr", {}).get("value", "N/A")
    
    prompt = f"""Generate a concise executive summary for this MSME loan appraisal:

Business: {case.get('business_name')}
Requested: ₹{int(case.get('requested_amount', 0) or 0):,} for {case.get('tenure_months', 12)} months
Purpose: {case.get('facility_type', 'working_capital')}

Key Metrics:
{chr(10).join([f"- {m.get('display_name', m['formula_id'])}: {m['value']} {m.get('unit', '')}" for m in current_metrics])}

Policy Compliance: {passed}/{total} checks passed
DSCR: {dscr}

Write 2-3 sentences summarizing the credit risk profile and key considerations."""

    messages = [
        SystemMessage(content="You are writing an executive summary for a credit appraisal memo."),
        HumanMessage(content=prompt)
    ]
    
    try:
        response = await llm_invoke_with_retry(llm, messages)
        return normalize_llm_content(response)
    except Exception as e:
        return f"Executive summary generation unavailable: {str(e)}"


def _line(label: str, result: dict) -> str:
    if not result:
        return f"- {label}: not available"
    value = result.get("value")
    status = result.get("status")
    formula = result.get("formula_id") or result.get("rule_id")
    if value is None:
        return f"- {label}: {status} ({result.get('reason') or 'no value'}). Formula `{formula}`."
    return (
        f"- {label}: {value} {result.get('unit') or ''} [{status}]. "
        f"Formula `{formula}`. Sources: {', '.join(result.get('input_source_refs') or []) or 'case inputs'}."
    )


async def draft_cam(case: dict, note: str | None = None) -> dict:
    """Draft Credit Appraisal Memo with AI-powered executive summary."""
    print(f"  📝 CAM Agent: Drafting appraisal memo for {case.get('business_name')}...")
    await asyncio.sleep(2)  # Simulate processing time
    financial = case.get("financial") or {}
    reconciliation = case.get("reconciliation") or {}
    cashflow = case.get("cashflow") or {}
    policy = case.get("policy_result") or {}
    period = period_label(case)
    current_metrics = [
        item for item in financial.get("metrics") or []
        if item.get("period") == period and item.get("status") in {"verified", "provisional", "extracted_zero"}
    ]
    open_fields = [
        field for field in case.get("fields") or []
        if field.get("status") in {"provisional", "not_readable", "not_available"}
    ]
    lines = [
        f"# Credit Appraisal Memo (draft) — {case['business_name']}",
        "",
        "This memo is a draft for an authorized credit officer. It is not a sanction.",
        "",
    ]
    
    # Generate AI executive summary
    print(f"  🤖 CAM Agent: Generating AI executive summary...")
    executive_summary = await _llm_generate_executive_summary(case, financial, policy, cashflow)
    
    lines += [
        "## Executive Summary",
        executive_summary,
        "",
        "## Facility",
        f"- Business: {case['business_name']} ({case.get('business_identifier') or 'identifier not provided'})",
        f"- Facility: {case['facility_type']}",
        f"- Requested amount: {case['requested_amount']}",
        f"- Tenure (months): {case['tenure_months']}",
        f"- Reporting period: {period}",
        f"- Policy version: {case.get('policy_version')}",
        "",
        "## Documents and coverage",
    ]
    for blocker in (case.get("coverage") or {}).get("blockers") or []:
        lines.append(f"- Open: {blocker}")
    if not (case.get("coverage") or {}).get("blockers"):
        lines.append("- Required documents for this policy version are present.")
    lines += ["", "## Financial metrics"]
    if current_metrics:
        for item in current_metrics:
            lines.append(_line(item.get("display_name") or item["formula_id"], item))
    else:
        lines.append("- No verified metrics for this period.")
    lines += ["", "## Multi-period trends"]
    trends = financial.get("trends") or []
    if trends:
        for trend in trends:
            lines.append(
                f"- {trend['display_name']}: {trend['from_period']} {trend['from_value']} → "
                f"{trend['to_period']} {trend['to_value']} (change {trend['change']}) [{trend['status']}]."
            )
    else:
        lines.append("- No two-period comparison was available.")
    span_metrics = [
        item for item in financial.get("metrics") or []
        if item.get("value") is not None and ".." in str(item.get("period") or "")
    ]
    lines += ["", "## Across reporting periods"]
    if span_metrics:
        for item in span_metrics:
            lines.append(_line(item.get("display_name") or item["formula_id"], item))
    else:
        lines.append("- Average DSCR and revenue growth need two reporting periods.")
    lines += ["", "## Industry benchmark"]
    if financial.get("benchmark"):
        bench = financial["benchmark"]
        lines.append(
            f"- Source {bench.get('source')}; method {bench.get('method')}; "
            f"sector {bench.get('sector')}; period {bench.get('period')}; sample {bench.get('sample_size')}."
        )
        lines.append(f"- {bench.get('limitation')}")
    else:
        lines.append(f"- {financial.get('benchmark_reason') or 'No sourced benchmark is attached to this case.'}")
    not_computed = financial.get("not_computable") or []
    lines += ["", "## Metrics not computed"]
    if not_computed:
        for item in not_computed:
            if item.get("period") == period:
                lines.append(f"- {item['formula_id']}: {item.get('reason') or 'not computable'}.")
    else:
        lines.append("- Every requested metric for this period was computed.")
    lines += ["", "## Reconciliation"]
    for finding in reconciliation.get("findings") or []:
        lines.append(f"- {finding['finding']}.")
        if finding.get("sales") is not None:
            lines.append(f"  - Reported sales {finding['sales']}; bank credits {finding['bank_credits']}; difference {finding['difference']}.")
        if finding.get("unexplained_amount") is not None:
            lines.append(f"  - Unexplained amount {finding['unexplained_amount']} ({finding['evidence_status']}).")
        else:
            lines.append(f"  - Status {finding.get('evidence_status')}.")
        lines.append(f"  - {finding['risk_interpretation']}")
        lines.append(f"  - Next action: {finding['next_action']}")
        for hypothesis in finding.get("hypotheses") or []:
            lines.append(
                f"  - Provisional explanation: {hypothesis['explanation']} {hypothesis['amount']} ({hypothesis['evidence_status']})."
            )
    if not reconciliation.get("findings"):
        lines.append("- No sales-to-bank comparison was published.")
    lines += ["", "## Cash flow"]
    lines.append("- Bank credits are not treated as revenue.")
    for row in cashflow.get("monthly") or []:
        lines.append(f"- {row['month']}: inflow {row['inflow']}, outflow {row['outflow']}.")
    if cashflow.get("inflow_variability"):
        lines.append(f"- Inflow variability {cashflow['inflow_variability']} (observed spread, not a forecast).")
    lines += ["", "## Existing obligations and repayment scenarios"]
    for obligation in cashflow.get("existing_obligations") or []:
        lines.append(f"- Existing debt service {obligation['amount']}. {obligation['note']}")
    lines.append(_line("DSCR", cashflow.get("dscr") or {}))
    for scenario in cashflow.get("scenarios") or []:
        lines.append(_line(scenario.get("label") or "scenario", scenario))
        lines.append(f"  - {scenario.get('assumption')}")
    lines += ["", "## Policy checklist", f"- Policy `{policy.get('policy_version') or case.get('policy_version')}`. The checklist is not a lending decision."]
    for check in policy.get("checks") or []:
        lines.append(
            f"- {check['rule_id']}: {check['status']} (observed {check['observed']}, threshold {check['operator']} {check['threshold']})."
        )
    lines += ["", "## Open questions"]
    if open_fields:
        for field in open_fields:
            lines.append(f"- {field['key']} is {field['status']} (field {field['field_id']}).")
    else:
        lines.append("- No provisional or unreadable material fields.")
    for conflict in case.get("conflicts") or []:
        lines.append(f"- Conflict: {conflict}")

    # Officer-added custom sections — rendered from case["cam_custom_sections"],
    # the current (mutable) list of sections an officer has added, edited, or
    # removed via the copilot. Only "active" sections render. Editing or
    # removing a section changes what renders in THIS and future drafts only;
    # it never rewrites a previously-drafted version's already-stored
    # markdown (that markdown is frozen at draft time, same as every other
    # part of a CAM version). Every such section is labeled with its author
    # and timestamp so it is never mistaken for a system-computed finding.
    active_custom_sections = [
        section for section in case.get("cam_custom_sections") or []
        if section.get("status") == "active"
    ]
    for section in active_custom_sections:
        lines += [
            "",
            f"## {section['title']} (officer-added)",
            f"*Added by {section.get('created_by', 'officer')} on {section.get('updated_at') or section.get('created_at')}. "
            "This section was written by a credit officer, not computed by the system.*",
            "",
            section["content"],
        ]

    if note:
        lines += ["", "## Officer request", note]
    previous = case.get("cam_versions") or []
    if note:
        change_summary = note
    elif previous:
        change_summary = f"Recomputed from current evidence. Previous draft was v{previous[-1]['version']}."
    else:
        change_summary = "Initial draft from the completed analysis."
    lines += ["", "## What changed", change_summary]
    
    # Add Loan Recommendation based on policy and metrics
    lines += ["", "## System Recommendation"]
    
    # Determine recommendation based on policy checks
    policy_checks = policy.get("checks") or []
    failed_critical = [c for c in policy_checks if c.get("status") == "fail" and c.get("severity") == "fail"]
    missing_critical = [c for c in policy_checks if c.get("status") == "missing" and c.get("severity") == "fail"]
    passed_checks = [c for c in policy_checks if c.get("status") == "pass"]
    
    # Calculate recommended amount based on various factors
    requested_amount = int(case.get("requested_amount", 0))
    avg_monthly_credits = 0
    if cashflow.get("average_monthly_credits"):
        try:
            avg_monthly_credits = float(str(cashflow["average_monthly_credits"]).replace(",", ""))
        except:
            pass
    
    # Industry-standard working capital guidelines:
    # - Maximum loan: 20-25% of annual turnover
    # - Or 3-4 months of average monthly credits
    #
    # Both multiples now come from the desk's risk profile instead of being
    # literals here, so a lender can tighten or loosen appetite without a code
    # change. The profile defaults are exactly the previous constants (3.5 and
    # 3.0), and a case that has already been analysed keeps the profile it was
    # stamped with — re-reading an old memo never re-sizes it.
    profile_values = profile_for_case(case)
    clear_multiple = profile_values["wc_multiple_clear"]
    conditional_multiple = profile_values["wc_multiple_conditional"]

    # Working-capital eligibility ceiling: the clean-file multiple of average
    # monthly credits (industry norm for WC facilities).
    eligibility_ceiling = int(avg_monthly_credits * clear_multiple) if avg_monthly_credits > 0 else None

    # Check DSCR if available
    dscr_value = None
    if cashflow.get("dscr") and isinstance(cashflow["dscr"], dict):
        dscr_value = cashflow["dscr"].get("value")
    
    recommended_amount = 0  # the single, authoritative sanctionable amount

    # How the number was arrived at, captured as the branches run rather than
    # re-derived later. The UI explains the amount to the officer, so it needs
    # the multiple that was *actually applied* (3.5x only when every check
    # passes; 3x when some checks need review) and what ended up binding the
    # amount. Without this the screen can only show the 3.5x ceiling, which
    # silently contradicts a 3x-capped recommendation sitting beside it.
    applied_multiple: float | None = None
    applied_cap: int | None = None
    cap_reason: str | None = None  # "requested" | "cashflow" | "blocked"

    if failed_critical:
        lines.append(f"- **RECOMMENDATION: REJECT** - {len(failed_critical)} critical policy check(s) failed")
        for check in failed_critical:
            lines.append(f"  - Failed: {check.get('description')}")
        recommended_amount = 0
        cap_reason = "blocked"
        lines.append(f"- Requested amount: ₹{requested_amount:,}")
        lines.append(f"- Recommended amount: ₹{recommended_amount:,} (rejection recommended)")
    elif missing_critical:
        lines.append(f"- **RECOMMENDATION: FURTHER REVIEW REQUIRED** - {len(missing_critical)} critical metric(s) missing")
        for check in missing_critical:
            lines.append(f"  - Missing: {check.get('description')}")
        recommended_amount = 0
        cap_reason = "blocked"
        lines.append(f"- Requested amount: ₹{requested_amount:,}")
        lines.append(f"- Recommended amount: ₹{recommended_amount:,} (cannot determine loan amount without complete data)")
        lines.append(f"- Action: Complete document collection and re-analyze")
        # Acknowledge what IS known, so a missing critical input doesn't erase
        # otherwise-positive signal already computed. This does not change the
        # amount or the decision - it only makes the memo state the full picture.
        if passed_checks:
            passed_descriptions = [c.get("description") or c.get("rule_id") for c in passed_checks]
            lines.append(
                f"- What is already known: {len(passed_checks)} of {len(policy_checks)} other policy check(s) "
                f"passed on the data available so far ({'; '.join(passed_descriptions)}). "
                f"This does not offset the missing critical metric above, but it means the gap is "
                f"specifically the missing data, not a sign of poor financial health elsewhere."
            )
    elif len(passed_checks) == len(policy_checks):
        # All checks passed. Sanctionable amount is capped at what was requested —
        # we never recommend more than the applicant asked for, only up to it.
        if eligibility_ceiling is not None:
            recommended_amount = min(requested_amount, eligibility_ceiling)
            applied_multiple = clear_multiple
            applied_cap = eligibility_ceiling
            cap_reason = "cashflow" if eligibility_ceiling < requested_amount else "requested"
        else:
            recommended_amount = requested_amount
            cap_reason = "requested"
        lines.append(f"- **RECOMMENDATION: APPROVE** - All policy checks passed")
        lines.append(f"- Requested amount: ₹{requested_amount:,}")
        lines.append(f"- Recommended amount: ₹{recommended_amount:,}")
        if eligibility_ceiling is not None and eligibility_ceiling > requested_amount:
            lines.append(f"- Additional eligibility: Based on cash flow ({clear_multiple:g}x avg monthly credits), the business "
                         f"could be eligible for up to ₹{eligibility_ceiling:,} if a higher amount is requested.")
        elif eligibility_ceiling is not None and recommended_amount < requested_amount:
            lines.append(f"- Note: Recommended amount is capped below the requested amount based on working "
                         f"capital guidelines ({clear_multiple:g}x average monthly credits).")
        lines.append(f"- Interest rate: {float(case.get('interest_rate', 0.14)) * 100:.1f}% per annum")
        lines.append(f"- Tenure: {case.get('tenure_months', 12)} months")

        # Calculate EMI if approved
        if recommended_amount > 0:
            principal = recommended_amount
            rate_monthly = float(case.get('interest_rate', 0.14)) / 12
            tenure = int(case.get('tenure_months', 12))
            if rate_monthly > 0:
                emi = principal * rate_monthly * ((1 + rate_monthly) ** tenure) / (((1 + rate_monthly) ** tenure) - 1)
                lines.append(f"- Estimated EMI: ₹{int(emi):,} per month")
    else:
        # Mix of passed and warnings - approve conservatively, capped at requested amount
        lines.append(f"- **RECOMMENDATION: APPROVE WITH CONDITIONS**")
        lines.append(f"- {len(passed_checks)} checks passed, {len(policy_checks) - len(passed_checks)} require review")
        conservative_ceiling = int(avg_monthly_credits * conditional_multiple) if avg_monthly_credits > 0 else requested_amount
        recommended_amount = min(requested_amount, conservative_ceiling)
        if avg_monthly_credits > 0:
            applied_multiple = conditional_multiple
            applied_cap = conservative_ceiling
            cap_reason = "cashflow" if conservative_ceiling < requested_amount else "requested"
        else:
            cap_reason = "requested"
        lines.append(f"- Requested amount: ₹{requested_amount:,}")
        lines.append(f"- Recommended amount: ₹{recommended_amount:,}")
        lines.append(f"- Conditions: Enhanced monitoring, quarterly financial reviews")
    
    lines += [
        "",
        "## Limitations",
        "- Figures come from extracted fields and versioned formulas.",
        "- Provisional narration matches are hypotheses.",
        "- This draft is not an autonomous sanction.",
        "",
        "## Decision",
        "The system has not approved or rejected this facility.",
        "This recommendation is advisory only. Final decision rests with the authorized credit officer.",
    ]
    
    # Calculate version BEFORE using it
    previous = case.get("cam_versions") or []
    version = len(previous) + 1

    # Determine structured decision outcome for the UI (avoids fragile markdown parsing)
    if failed_critical:
        decision_outcome = "REJECT"
    elif missing_critical:
        decision_outcome = "FURTHER_REVIEW_REQUIRED"
    elif len(passed_checks) == len(policy_checks):
        decision_outcome = "APPROVE"
    else:
        decision_outcome = "APPROVE_WITH_CONDITIONS"

    print(f"  ✅ CAM Agent: Draft v{version} complete")

    return {
        "version": version,
        "created_at": now_iso(),
        "status": "draft",
        "policy_version": case.get("policy_version"),
        "change_summary": change_summary,
        "markdown": "\n".join(lines),
        "review_required": True,
        "recommendation": {
            "decision": decision_outcome,
            "requested_amount": requested_amount,
            "recommended_amount": recommended_amount,
            "eligibility_ceiling": eligibility_ceiling,
            "basis": {
                "average_monthly_credits": int(avg_monthly_credits) if avg_monthly_credits > 0 else None,
                "months_observed": len(cashflow.get("monthly") or []),
                "benchmark_multiple": clear_multiple,
                "risk_profile_template": (case.get("risk_profile") or {}).get("template"),
                "applied_multiple": applied_multiple,
                "applied_cap": applied_cap,
                "cap_reason": cap_reason,
                "checks_passed": len(passed_checks),
                "checks_total": len(policy_checks),
                "checks_failed": len(failed_critical),
                "checks_missing": len(missing_critical),
            },
        },
    }
