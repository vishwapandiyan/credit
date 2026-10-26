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


def mark_decision(case: dict) -> None:
    decision = (case.get("decision") or {}).get("decision") or "recorded"
    pipeline = case.setdefault("pipeline", initial_pipeline())
    for stage in pipeline["stages"]:
        if stage["name"] == "officer_decision":
            stage["status"] = "complete"
            stage["detail"] = decision
    pipeline["updated_at"] = now_iso()
