"""Agent 5 — apply one versioned policy. It does not sanction or reject."""

from decimal import Decimal
from pathlib import Path
import asyncio
from langchain_core.messages import HumanMessage, SystemMessage

import yaml

from msme.agent_financial import metric_map
from msme.contracts import stamp_result
from msme.fields import period_label
from msme.store import new_id, now_iso
from msme.risk_profile import (
    apply_profile_to_policy,
    grade_for_rate,
    profile_for_case,
)
from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content

ROOT = Path(__file__).resolve().parents[1]
POLICY_PATH = ROOT / "policies" / "working_capital_v1.yaml"


def load_policy(version: str | None = None) -> dict:
    """
    Resolve a policy document by version.

    Previously this read one hardcoded file and raised for any other version,
    so a case could only ever be judged by the single policy on disk. It now
    resolves through msme.policy_store, which holds uploaded and authored
    documents alongside the shipped one. Every activated version is retained,
    so an old case still resolves to the exact rules it was judged against.

    The import is local because policy_store imports the formula registry,
    which imports back into this package at module scope.
    """
    from msme.policy_store import get_document

    document = get_document(version)
    if document and document.get("parsed"):
        return document["parsed"]

    # Fall back to the shipped file so a store with no policy records, or a
    # test that writes the YAML directly, behaves exactly as before.
    payload = yaml.safe_load(POLICY_PATH.read_text())
    if version and payload.get("policy_version") != version:
        raise ValueError(f"Policy {version} is not available on this desk")
    return payload


def _compare(operator: str, left: Decimal, right: Decimal) -> bool:
    if operator == ">=":
        return left >= right
    if operator == "<=":
        return left <= right
    if operator == ">":
        return left > right
    if operator == "<":
        return left < right
    raise ValueError(operator)


def _metric_value(case: dict, metric: str):
    if metric == "unresolved_to_sales":
        reconciliation = case.get("reconciliation") or {}
        return reconciliation.get("unresolved_to_sales"), ["reconciliation"]
    financial = metric_map(case.get("financial") or {}, period_label(case))
    item = financial.get(metric)
    if not item:
        return None, []
    if item["status"] not in {"verified", "provisional"}:
        return None, item.get("input_source_refs") or []
    return item.get("value"), item.get("input_source_refs") or []


async def _llm_policy_interpretation(checks: list, case: dict, policy_version: str) -> dict:
    """Use LLM to provide policy interpretation and recommendations."""
    llm = get_master_llm()
    
    passed = [c for c in checks if c.get("status") == "pass"]
    failed = [c for c in checks if c.get("status") == "fail"]
    missing = [c for c in checks if c.get("status") == "missing"]
    
    summary = f"""Policy Compliance Summary for {case.get('business_name')}:
- Passed: {len(passed)}/{len(checks)} checks
- Failed: {len(failed)} checks
- Missing Data: {len(missing)} checks

Policy Version: {policy_version}
Requested Amount: ₹{int(case.get('requested_amount', 0) or 0):,}
"""
    
    if failed:
        summary += "\nFailed Checks:\n" + "\n".join([
            f"- {c.get('description', c['rule_id'])}: observed {c.get('observed', 'N/A')}, threshold {c['operator']} {c['threshold']}"
            for c in failed[:3]
        ])
    
    if missing:
        summary += "\nMissing Data:\n" + "\n".join([
            f"- {c.get('description', c['rule_id'])}"
            for c in missing[:3]
        ])
    
    prompt = f"""{summary}

Based on this policy evaluation:
1. What is the overall risk profile?
2. Are the policy failures material or can they be waived?
3. What additional conditions should be considered?

Provide 2-3 sentences with lending decision guidance."""

    messages = [
        SystemMessage(content="You are an expert NBFC credit policy analyst."),
        HumanMessage(content=prompt)
    ]
    
    try:
        response = await llm_invoke_with_retry(llm, messages)
        interpretation = normalize_llm_content(response)
        
        # Determine recommendation
        if len(failed) == 0 and len(missing) == 0:
            recommendation = "approve_policy_compliant"
        elif len(failed) > 0:
            recommendation = "reject_policy_non_compliant"
        else:
            recommendation = "conditional_approval_data_required"
        
        return {
            "llm_interpretation": interpretation,
            "policy_recommendation": recommendation,
            "llm_used": True
        }
    except Exception as e:
        return {
            "llm_interpretation": f"LLM analysis unavailable: {str(e)}",
            "policy_recommendation": "manual_review_required",
            "llm_used": False
        }


async def apply_policy(case: dict) -> dict:
    """Apply policy rules with AI-powered interpretation."""
    print(f"  📋 Policy Agent: Evaluating compliance for {case.get('business_name')}...")
    await asyncio.sleep(1.5)  # Simulate processing time
    # The YAML owns rule structure — which metric, which operator, which
    # severity. The desk's risk profile owns the thresholds. Overlaying them
    # here (rather than inside load_policy) keeps the loader pure for the
    # orchestrator, which reads the same file only for required_documents.
    profile_values = profile_for_case(case)
    policy = apply_profile_to_policy(load_policy(case.get("policy_version")), profile_values)
    checks = []
    for rule in policy.get("rules") or []:
        raw, refs = _metric_value(case, rule["metric"])
        if raw is None:
            status = "missing"
            passed = False
        else:
            passed = _compare(rule["operator"], Decimal(str(raw)), Decimal(str(rule["threshold"])))
            status = "pass" if passed else rule["severity"]
        if status == "pass":
            explanation = "Observed value meets the threshold."
        elif status == "missing":
            explanation = "The metric was not computed, so the rule was not treated as a pass."
        else:
            explanation = "Observed value does not meet the threshold. This is not a sanction or a rejection."
        checks.append({
            "rule_id": rule["id"],
            "description": rule.get("description") or rule["id"],
            "formula_id": rule["formula_id"],
            "operator": rule["operator"],
            "threshold": str(rule["threshold"]),
            "observed": None if raw is None else str(raw),
            "severity": rule["severity"],
            "status": status,
            "explanation": explanation,
            "missing_information": [] if raw is not None else [rule["metric"]],
            "input_source_refs": refs,
            "policy_version": policy["policy_version"],
        })
    
    # LLM Analysis
    print(f"  🤖 Policy Agent: Requesting AI policy interpretation...")
    llm_analysis = await _llm_policy_interpretation(checks, case, policy["policy_version"])
    print(f"  ✅ Policy Agent: Recommendation {llm_analysis.get('policy_recommendation', 'unknown')}")
    
    review = any(item["status"] in {"fail", "missing", "exception"} for item in checks)

    # Credit grade, computed here rather than in the browser. It used to be
    # derived client-side from live policy_result, which meant an old case
    # silently re-graded itself whenever the bands or the rule count changed,
    # and the grade was never recorded on the file. Deterministic, no LLM.
    passed_count = len([item for item in checks if item["status"] == "pass"])
    pass_rate = (passed_count / len(checks)) if checks else 0.0
    grading = {
        "grade": grade_for_rate(pass_rate, profile_values),
        "checks_passed": passed_count,
        "checks_total": len(checks),
        "pass_rate": round(pass_rate, 4),
        "bands": {
            "A": profile_values["grade_band_a"],
            "B": profile_values["grade_band_b"],
            "C": profile_values["grade_band_c"],
        },
        "basis": "share of policy checks passed",
    }

    return stamp_result({
        "agent_name": "credit_policy",
        "policy_version": policy["policy_version"],
        "status": "requires_human_review" if review else "verified",
        "checks": checks,
        "review_required": review,
        "decision": None,
        "grading": grading,
        "risk_profile_template": (case.get("risk_profile") or {}).get("template"),
        "limitations": ["Policy execution is deterministic. It does not sanction the loan."],
        "llm_analysis": llm_analysis,  # Add LLM insights
    }, case, new_id(), now_iso())
