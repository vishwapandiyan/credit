"""Visible stage list for one underwriting case."""

from datetime import datetime, timezone


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()

STEPS = [
    ("intake", "Intake"),
    ("document_intelligence", "Documents"),
    ("financial_analysis", "Financials"),
    ("reconciliation", "Reconciliation"),
    ("cashflow_repayment", "Cash flow"),
    ("credit_policy", "Policy"),
    ("appraisal", "Memo"),
    ("officer_decision", "Decision"),
]


def _stage(name: str, label: str, status: str, detail: str = "") -> dict:
    return {"name": name, "label": label, "status": status, "detail": detail}


def initial_pipeline() -> dict:
    stages = [_stage("intake", "Intake", "complete", "Case opened")]
    for name, label in STEPS[1:]:
        detail = "Upload bank statement, GST return, and ITR" if name == "document_intelligence" else ""
        stages.append(_stage(name, label, "waiting", detail))
    return {"updated_at": now_iso(), "stages": stages}


def stamp_pipeline(case: dict, halted: bool, stopped_at: str | None = None) -> dict:
    document_count = len(case.get("documents") or [])
    if halted and stopped_at == "analysis":
        reason = (case.get("errors") or ["Analysis failed"])[-1]
        stages = [
            _stage("intake", "Intake", "complete", "Case opened"),
            _stage("document_intelligence", "Documents", "complete", f"{document_count} documents extracted"),
            _stage("financial_analysis", "Financials", "blocked", reason),
            _stage("reconciliation", "Reconciliation", "blocked", reason),
            _stage("cashflow_repayment", "Cash flow", "blocked", reason),
            _stage("credit_policy", "Policy", "blocked", "Waiting for analysis"),
            _stage("appraisal", "Memo", "blocked", "No memo until analysis finishes"),
            _stage("officer_decision", "Decision", "waiting", "The officer has not recorded a decision"),
        ]
    elif halted and stopped_at == "policy":
        metrics = ((case.get("financial") or {}).get("metrics") or [])
        findings = ((case.get("reconciliation") or {}).get("findings") or [])
        reason = ((case.get("policy_result") or {}).get("errors") or ["Policy is unavailable"])[0]
        stages = [
            _stage("intake", "Intake", "complete", "Case opened"),
            _stage("document_intelligence", "Documents", "complete", f"{document_count} documents extracted"),
            _stage("financial_analysis", "Financials", "complete", f"{len(metrics)} metrics"),
            _stage("reconciliation", "Reconciliation", "complete", findings[0]["evidence_status"] if findings else "No material gap"),
            _stage("cashflow_repayment", "Cash flow", "complete", "DSCR and repayment scenarios are ready"),
            _stage("credit_policy", "Policy", "blocked", reason),
            _stage("appraisal", "Memo", "blocked", "No memo until the policy version can be applied"),
            _stage("officer_decision", "Decision", "waiting", "The officer has not recorded a decision"),
        ]
    elif halted:
        blockers = (case.get("coverage") or {}).get("blockers") or []
        warnings = (case.get("coverage") or {}).get("warnings") or []
        completeness = (case.get("coverage") or {}).get("completeness_score", 0.0)
        flag = (case.get("coverage") or {}).get("completeness_flag", "incomplete")
        
        reason = blockers[0] if blockers else warnings[0] if warnings else "Required documents are incomplete"
        detail_msg = f"⚠️ {flag.replace('_', ' ').title()} ({int(completeness * 100)}% complete)"
        
        stages = [
            _stage("intake", "Intake", "complete", "Case opened"),
            _stage("document_intelligence", "Documents", "complete" if document_count else "waiting", detail_msg),
            _stage("financial_analysis", "Financials", "blocked", "Waiting for critical documents"),
            _stage("reconciliation", "Reconciliation", "blocked", "Waiting for critical documents"),
            _stage("cashflow_repayment", "Cash flow", "blocked", "DSCR requires minimum document coverage"),
            _stage("credit_policy", "Policy", "blocked", ""),
            _stage("appraisal", "Memo", "blocked", "No memo until critical documents are provided"),
            _stage("officer_decision", "Decision", "waiting", "Add critical documents or proceed with partial analysis"),
        ]
    else:
        metrics = ((case.get("financial") or {}).get("metrics") or [])
        findings = ((case.get("reconciliation") or {}).get("findings") or [])
        version = (case.get("cam_versions") or [{}])[-1].get("version")
        decision = (case.get("decision") or {}).get("decision")
        stages = [
            _stage("intake", "Intake", "complete", "Case opened"),
            _stage("document_intelligence", "Documents", "complete", f"{document_count} documents extracted"),
            _stage("financial_analysis", "Financials", "complete", f"{len(metrics)} metrics"),
            _stage("reconciliation", "Reconciliation", "complete", findings[0]["evidence_status"] if findings else "No material gap"),
            _stage("cashflow_repayment", "Cash flow", "complete", "DSCR and repayment scenarios are ready"),
            _stage("credit_policy", "Policy", "complete", case.get("policy_version") or ""),
            _stage("appraisal", "Memo", "complete", f"Draft CAM v{version}"),
            _stage(
                "officer_decision",
                "Decision",
                "complete" if decision else "waiting",
                decision or "The officer has not recorded a decision",
            ),
        ]
    case["pipeline"] = {"updated_at": now_iso(), "stages": stages}
    return case["pipeline"]


def mark_stage_in_progress(case: dict, stage_name: str | list[str], detail: str = "") -> dict:
    """Mark one or more stages as 'in_progress' and persist the pipeline
    immediately, BEFORE the slow work for those stages (an LLM call,
    possibly with retries) actually runs. This is what lets a concurrent
    GET /cases/{id} poll — made while the triggering POST /analyze request
    is still in flight on the server — see real, live progress instead of
    only a final snapshot once the whole run completes.

    Accepts a list when several stages genuinely run at once (financial
    analysis, reconciliation, and cash flow all execute concurrently via
    asyncio.gather in msme.orchestrator._parallel_node) — marking all
    three in_progress together matches what is actually happening, rather
    than fabricating a false sequential order between them.

    Every stage BEFORE the earliest given stage_name is marked complete
    (they already finished, since nodes run in order); every stage AFTER
    the latest given stage_name stays "waiting". This never fabricates a
    result for an in-progress stage itself — only its status (not its
    data) is written early.
    """
    stage_names = [stage_name] if isinstance(stage_name, str) else list(stage_name)
    document_count = len(case.get("documents") or [])
    names_in_order = [name for name, _label in STEPS]
    target_indices = {names_in_order.index(name) for name in stage_names}
    earliest, latest = min(target_indices), max(target_indices)
    stages = []
    for index, (name, label) in enumerate(STEPS):
        if index < earliest:
            stages.append(_stage(name, label, "complete", _completed_detail(case, name, document_count)))
        elif index in target_indices:
            stages.append(_stage(name, label, "in_progress", detail or "Running now"))
        elif earliest <= index <= latest:
            # A stage strictly between two concurrently-running stages
            # that was not itself listed (shouldn't normally happen given
            # today's graph, but kept honest rather than assumed complete).
            stages.append(_stage(name, label, "in_progress", detail or "Running now"))
        else:
            stages.append(_stage(name, label, "waiting", ""))
    case["pipeline"] = {"updated_at": now_iso(), "stages": stages}
    return case["pipeline"]


def _completed_detail(case: dict, stage_name: str, document_count: int) -> str:
    """Best-effort real detail text for a stage already known to be
    complete when stamping an in-progress marker for a LATER stage.
    Reuses whatever the case already has recorded; never invents a count
    or figure that hasn't actually been computed yet.
    """
    if stage_name == "intake":
        return "Case opened"
    if stage_name == "document_intelligence":
        return f"{document_count} documents extracted"
    if stage_name == "financial_analysis":
        metrics = ((case.get("financial") or {}).get("metrics") or [])
        return f"{len(metrics)} metrics" if metrics else "Complete"
    if stage_name == "reconciliation":
        findings = ((case.get("reconciliation") or {}).get("findings") or [])
        return findings[0]["evidence_status"] if findings else "Complete"
    if stage_name == "cashflow_repayment":
        return "DSCR and repayment scenarios are ready"
    if stage_name == "credit_policy":
        return case.get("policy_version") or "Complete"
    if stage_name == "appraisal":
        version = (case.get("cam_versions") or [{}])[-1].get("version")
        return f"Draft CAM v{version}" if version else "Complete"
    return ""


def mark_decision(case: dict) -> None:
    decision = (case.get("decision") or {}).get("decision") or "recorded"
    pipeline = case.setdefault("pipeline", initial_pipeline())
    for stage in pipeline["stages"]:
        if stage["name"] == "officer_decision":
            stage["status"] = "complete"
            stage["detail"] = decision
    pipeline["updated_at"] = now_iso()
