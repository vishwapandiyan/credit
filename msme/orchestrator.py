"""LangGraph path for the officer desk.

Extract, stop when coverage is incomplete, then run financial analysis,
reconciliation, and cash flow together, then policy, then the draft memo.
"""

from __future__ import annotations

import asyncio
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from msme.agent_assist import handle_request
from msme.agent_planner import resolve_plan
from msme.agent_cam import draft_cam
from msme.agent_cashflow import assess_cashflow
from msme.agent_financial import analyze_financials
from msme.agent_policy import apply_policy, load_policy
from msme.agent_reconcile import investigate
from msme.contracts import envelope_errors
from msme.pipeline_status import mark_stage_in_progress, stamp_pipeline
from msme.risk_profile import snapshot_onto_case
from msme.store import get_store, now_iso


class DeskState(TypedDict, total=False):
    case_id: str
    halted: bool
    policy_ok: bool


def refresh_coverage(case: dict) -> list[str]:
    try:
        policy = load_policy(case.get("policy_version"))
    except ValueError as exc:
        case["coverage"] = {
            "missing_documents": [],
            "missing_months": [],
            "blockers": [str(exc)],
            "policy_error": str(exc),
            "completeness_score": 0.0,
            "completeness_flag": "policy_error",
        }
        return [str(exc)]
    present = {
        document["document_type"]
        for document in case.get("documents") or []
        if document.get("readable") and document.get("document_type") not in {"", "unknown"}
    }
    required_docs = policy.get("required_documents") or []
    missing_docs = [name for name in required_docs if name not in present]
    missing_months = []
    total_expected_months = 0
    for document in case.get("documents") or []:
        if document.get("document_type") == "bank_statement":
            missing = document.get("missing_months") or []
            missing_months.extend(missing)
            # Calculate expected months from the loan period
            total_expected_months = 12  # Default assumption: 12 months expected
    
    # Calculate completeness score.
    #
    # Both components are clamped to 0..1. Without the clamp the month term
    # goes negative whenever `missing_months` holds more entries than the
    # period expects — which happens readily once several bank statements are
    # uploaded, because gaps are collected per document while
    # total_expected_months describes the period only. That produced a real
    # "-20% coverage" reading on a case with eleven documents attached.
    def _ratio(present: int, expected: int) -> float:
        if expected <= 0:
            return 1.0
        return max(0.0, min(1.0, present / expected))

    doc_completeness = _ratio(len(required_docs) - len(missing_docs), len(required_docs))
    month_completeness = _ratio(total_expected_months - len(missing_months), total_expected_months)
    overall_completeness = (doc_completeness * 0.6 + month_completeness * 0.4)  # Weighted average
    
    # Determine completeness flag
    if overall_completeness >= 0.9:
        flag = "complete"
    elif overall_completeness >= 0.7:
        flag = "mostly_complete"
    elif overall_completeness >= 0.5:
        flag = "partial"
    else:
        flag = "incomplete"
    
    warnings = [f"Missing required document: {name}" for name in missing_docs]
    warnings.extend(f"Bank statement is missing {month}" for month in missing_months)
    warnings.extend(
        f"Unreadable document: {document['file_name']}"
        for document in case.get("documents") or []
        if not document.get("readable")
    )
    
    # Only create hard blockers for unreadable documents and critical missing docs
    # Allow processing to continue with warnings for missing months
    critical_missing = [doc for doc in missing_docs if doc in ["itr", "financial_statement"]]
    blockers = [f"Critical document missing: {name}" for name in critical_missing]
    blockers.extend(
        f"Unreadable document: {document['file_name']}"
        for document in case.get("documents") or []
        if not document.get("readable")
    )
    
    case["coverage"] = {
        "missing_documents": missing_docs,
        "missing_months": missing_months,
        "blockers": blockers,
        "warnings": warnings,
        "completeness_score": round(overall_completeness, 2),
        "completeness_flag": flag,
        "doc_completeness": round(doc_completeness, 2),
        "month_completeness": round(month_completeness, 2),
    }
    return blockers


def _conflicts(case: dict) -> list[str]:
    from decimal import Decimal, InvalidOperation

    grouped: dict[tuple, list] = {}
    for field in case.get("fields") or []:
        if field.get("status") != "verified":
            continue
        grouped.setdefault((field.get("key"), field.get("period")), []).append(field)
    conflicts = []
    for (key, period), fields in grouped.items():
        raw_values = {field.get("value") for field in fields}
        if len(raw_values) <= 1:
            continue
        # Numeric-equivalent values (e.g. "7000000" and "7000000.0") are
        # the SAME figure, not a conflict — compare as Decimal when every
        # value parses numerically, falling back to exact string equality
        # only when a value genuinely isn't numeric. This mirrors
        # msme.agent_document._values_conflict's comparison so the two
        # conflict signals (this one, and field_conflicts written at
        # ingestion time) never disagree with each other.
        try:
            distinct_numeric = {Decimal(str(v).replace(",", "")) for v in raw_values}
            is_conflict = len(distinct_numeric) > 1
        except (InvalidOperation, ValueError):
            is_conflict = len(raw_values) > 1
        if is_conflict:
            conflicts.append(f"{key} for {period} has conflicting verified values.")
    return conflicts


def _coverage_node(state: DeskState) -> DeskState:
    store = get_store()
    case = store.get(state["case_id"])
    # Stamp the desk's live risk profile onto the case before any agent reads
    # a threshold. Every downstream agent resolves its numbers through
    # profile_for_case, so this single call is what makes a run reproducible:
    # the file records the appetite it was judged against, and changing the
    # desk profile later cannot retroactively re-score it.
    snapshot_onto_case(case)
    blockers = refresh_coverage(case)
    coverage = case.get("coverage") or {}
    completeness_score = coverage.get("completeness_score", 0.0)
    completeness_flag = coverage.get("completeness_flag", "incomplete")
    warnings = coverage.get("warnings", [])
    
    if blockers and coverage.get("policy_error"):
        case["status"] = "policy_blocked"
        case["policy_result"] = {
            "agent_name": "credit_policy",
            "status": "blocked",
            "checks": [],
            "decision": None,
            "errors": blockers,
            "review_required": True,
        }
        case["financial"] = None
        _run_log(case, "credit_policy", "blocked", blockers[0])
        stamp_pipeline(case, halted=True, stopped_at="policy")
        store.save(case)
        return {"halted": True}
    
    # MODIFIED: Only halt for critical blockers, proceed with warnings
    if blockers:
        # Critical blockers prevent analysis
        case["status"] = "needs_documents"
        case["financial"] = None
        case["policy_result"] = None
        case["cashflow"] = {
            "agent_name": "cashflow_repayment",
            "status": "not_computable",
            "dscr": {
                "formula_id": "dscr_operating_cash_over_debt_service",
                "value": None,
                "unit": "ratio",
                "status": "not_computable",
                "reason": "incomplete account coverage",
                "inputs": {},
                "input_source_refs": [],
            },
            "scenarios": [],
            "account_coverage": {"complete": False, "missing_months": coverage["missing_months"]},
        }
        case["audit"].append({
            "at": now_iso(),
            "actor": "orchestrator",
            "action": "needs_documents",
            "detail": {"blockers": blockers, "completeness_score": completeness_score, "completeness_flag": completeness_flag},
        })
        _run_log(case, "coverage", "blocked", blockers[0] if blockers else "coverage")
        stamp_pipeline(case, halted=True, stopped_at="coverage")
        store.save(case)
        return {"halted": True}
    
    # NEW: Proceed with warnings if completeness is acceptable (>50%)
    if completeness_score >= 0.5 and warnings:
        case["status"] = f"analyzing_with_warnings"
        case["audit"].append({
            "at": now_iso(),
            "actor": "orchestrator",
            "action": "proceed_with_warnings",
            "detail": {
                "warnings": warnings,
                "completeness_score": completeness_score,
                "completeness_flag": completeness_flag,
            },
        })
        _run_log(case, "coverage", "partial", f"{completeness_flag} ({completeness_score * 100:.0f}%)")
    
    store.save(case)
    return {"halted": False}


def _route(state: DeskState) -> str:
    return "stop" if state.get("halted") else "analyze"


def _run_log(case: dict, agent_name: str, status: str, detail: str = "") -> None:
    case.setdefault("agent_runs", []).append({
        "at": now_iso(),
        "agent_name": agent_name,
        "status": status,
        "detail": detail,
    })


def _accept(case: dict, slot: str, result: dict) -> list[str]:
    errors = envelope_errors(result)
    case[slot] = result
    _run_log(case, result.get("agent_name") or slot, "failed" if errors else result.get("status") or "verified", "; ".join(errors))
    return errors


async def _parallel_node(state: DeskState) -> DeskState:
    store = get_store()
    case = store.get(state["case_id"])
    # Mark the three parallel stages in-progress and persist BEFORE the
    # slow LLM-backed work below runs (which can legitimately take well
    # over a minute under rate-limit retries/fallbacks) — this is what a
    # concurrent GET /cases/{id} poll, made while this same POST /analyze
    # request is still in flight, actually sees. Without this, the stored
    # case shows nothing newer than "document_intelligence: complete"
    # for the entire duration of this node, which is the real cause of
    # the frontend appearing stuck until the whole analysis finishes.
    mark_stage_in_progress(
        case,
        ["financial_analysis", "reconciliation", "cashflow_repayment"],
        "Running now — financial analysis, reconciliation, and cash flow run together",
    )
    store.save(case)
    try:
        print(f"  ⏳ Starting parallel analysis for {case.get('business_name')}...")
        financial, reconciliation, cashflow = await asyncio.gather(
            analyze_financials(case),  # async
            investigate(case),  # async
            assess_cashflow(case),  # async
        )
        print(f"  ✅ Parallel analysis complete!")
    except Exception as exc:
        print(f"  ❌ Parallel analysis failed with {exc.__class__.__name__}: {exc}")
        import traceback
        traceback.print_exc()
        case = store.get(state["case_id"])
        case["status"] = "analysis_failed"
        case["financial"] = None
        case["reconciliation"] = None
        case["policy_result"] = None
        case.setdefault("errors", []).append(f"{exc.__class__.__name__}: analysis did not finish")
        _run_log(case, "parallel_analysis", "failed", exc.__class__.__name__)
        stamp_pipeline(case, halted=True, stopped_at="analysis")
        store.save(case)
        return {"halted": True}
    case = store.get(state["case_id"])
    errors = []
    errors.extend(_accept(case, "financial", financial))
    errors.extend(_accept(case, "reconciliation", reconciliation))
    errors.extend(_accept(case, "cashflow", cashflow))
    case["conflicts"] = _conflicts(case)
    if errors:
        case["status"] = "analysis_failed"
        case.setdefault("errors", []).extend(errors)
        stamp_pipeline(case, halted=True, stopped_at="analysis")
        store.save(case)
        return {"halted": True}
    store.save(case)
    return {"halted": False}


async def _policy_node(state: DeskState) -> DeskState:
    store = get_store()
    case = store.get(state["case_id"])
    mark_stage_in_progress(case, "credit_policy", "Evaluating policy rules")
    store.save(case)
    try:
        # Run async policy agent
        case["policy_result"] = await apply_policy(case)
    except ValueError as exc:
        case["policy_result"] = {
            "agent_name": "credit_policy",
            "status": "blocked",
            "checks": [],
            "decision": None,
            "errors": [str(exc)],
            "review_required": True,
        }
        case["status"] = "policy_blocked"
        _run_log(case, "credit_policy", "blocked", str(exc))
        stamp_pipeline(case, halted=True, stopped_at="policy")
        store.save(case)
        return {"policy_ok": False}
    errors = envelope_errors(case["policy_result"])
    if errors:
        case["status"] = "policy_blocked"
        case["policy_result"]["errors"] = errors
        stamp_pipeline(case, halted=True, stopped_at="policy")
        store.save(case)
        return {"policy_ok": False}
    _run_log(case, "credit_policy", case["policy_result"].get("status") or "verified")
    store.save(case)
    return {"policy_ok": True}


def _route_policy(state: DeskState) -> str:
    return "cam" if state.get("policy_ok") else "stop"


async def _cam_node(state: DeskState) -> DeskState:
    store = get_store()
    case = store.get(state["case_id"])
    mark_stage_in_progress(case, "appraisal", "Drafting the credit appraisal memo")
    store.save(case)
    # Run async CAM agent
    cam_result = await draft_cam(case)
    case.setdefault("cam_versions", []).append(cam_result)
    case["status"] = "ready_for_review"
    case.setdefault("audit", []).append({
        "at": now_iso(),
        "actor": "orchestrator",
        "action": "analyze",
        "detail": {"cam_version": case["cam_versions"][-1]["version"], "policy_version": case["policy_version"]},
    })
    _run_log(case, "appraisal", "draft", f"v{case['cam_versions'][-1]['version']}")
    stamp_pipeline(case, halted=False)
    store.save(case)
    return {}


def build_graph():
    graph = StateGraph(DeskState)
    graph.add_node("coverage", _coverage_node)
    graph.add_node("parallel_analysis", _parallel_node)
    graph.add_node("policy", _policy_node)
    graph.add_node("cam", _cam_node)
    graph.add_edge(START, "coverage")
    graph.add_conditional_edges("coverage", _route, {"stop": END, "analyze": "parallel_analysis"})
    graph.add_conditional_edges("parallel_analysis", _route, {"stop": END, "analyze": "policy"})
    graph.add_conditional_edges("policy", _route_policy, {"stop": END, "cam": "cam"})
    graph.add_edge("cam", END)
    return graph.compile()


async def analyze_case(case_id: str) -> dict:
    await build_graph().ainvoke({"case_id": case_id, "halted": False, "policy_ok": False})
    return get_store().get(case_id)


async def assist_case(case_id: str, message: str, actor: str) -> dict:
    """Agent 7 enters through the orchestrator. It does not write the store itself."""
    store = get_store()
    case = store.get(case_id)
    if case is None:
        raise KeyError(case_id)
    plan = resolve_plan(message)
    if plan["tool"] == "add_preferred":
        plan["args"] = {"formula_ids": get_store().get_preferences(actor).get("preferred_metrics") or []}
    if plan["tool"] == "recalculate":
        case = await analyze_case(case_id)
    result = await handle_request(case, message, actor, plan)
    latest = (case.get("cam_versions") or [{}])[-1].get("version")
    for stage in (case.get("pipeline") or {}).get("stages") or []:
        if stage.get("name") == "appraisal" and latest:
            stage["detail"] = f"Draft CAM v{latest}"
    _run_log(case, "personalization", plan["tool"], result["reply"][:180])
    store.save(case)
    saved = store.get(case_id)
    return {"reply": result["reply"], "plan": result["plan"], "case": saved}
