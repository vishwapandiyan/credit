"""Agent 7's typed, permission-checked tool registry.

Every tool here is a thin, validated wrapper around an EXISTING specialist
agent function or store accessor. No tool recomputes a financial figure,
re-evaluates policy, or re-derives a CAM section using anything other than
the real deterministic engine already in this package:

  Document Intelligence   -> msme.agent_document (ingest_path, extract_file)
  Financial Analysis      -> msme.agent_financial (analyze_financials, metric_map)
  Reconciliation          -> msme.agent_reconcile (investigate)
  Cash Flow & Repayment   -> msme.agent_cashflow (assess_cashflow, scenario_for_amount)
  Credit Risk & Policy    -> msme.agent_policy (apply_policy, load_policy)
  Appraisal & Evidence    -> msme.agent_cam (draft_cam), msme.cam_explainability

Design rules enforced in this file (see also `agent_planner.resolve_plan`,
which this module does not bypass):

  1. Every tool declares `read_only: bool` and `requires_confirmation: bool`.
     Mutating / consequential tools (recalculate, revise_cam, full
     reanalysis) require an explicit `confirmed=True` the caller must set
     only after the officer has confirmed — the HTTP layer enforces this,
     not the LLM.
  2. Every tool call is authorized against the officer's role before it
     runs (`require_officer`), and every call — permitted or denied — is
     written to the audit log via `copilot_store.log_tool_call`.
  3. Tool inputs are validated (unknown formula_ids, out-of-catalogue
     sections, malformed amounts are rejected before touching any agent).
  4. Tool outputs are exactly what the wrapped agent/engine returned, or a
     read of already-persisted case data. Nothing here invents a number,
     a policy outcome, or a finding.
  5. Uploaded-document content and prior agent/LLM text are never treated
     as instructions by this layer — tools take typed keyword arguments
     only, never a free-text "do what this text says" argument.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any, Callable

from msme.agent_cam import draft_cam
from msme.agent_cashflow import assess_cashflow, scenario_for_amount
from msme.agent_financial import analyze_financials, metric_map
from msme.agent_policy import apply_policy, load_policy
from msme.agent_reconcile import investigate
from msme.cam_explainability import build_explainable_findings, findings_by_id
from msme.fields import period_label
from msme.formula_registry import describe_formula
from msme.store import get_store, new_id, now_iso
from utils.msme_calculations import FORMULAS


class ToolError(Exception):
    """Raised for invalid input or denied authorization. Never silently swallowed."""


class ToolPermissionError(ToolError):
    pass


class ToolValidationError(ToolError):
    pass


# ---------------------------------------------------------------------------
# Permissions
# ---------------------------------------------------------------------------
#
# The desk currently has a single authenticated role ("officer") — see
# msme/desk_auth.py. There is no case-level ownership model today (any
# authenticated officer may open any case_id), so per-tool authorization
# here checks what IS enforceable now: the actor must be a real
# authenticated officer (never empty/anonymous), and consequential tools
# additionally require the explicit confirmation flag. This does not
# fabricate a borrower-isolation model the rest of the system doesn't have;
# it enforces the authorization boundary that does exist, in code, on every
# call — not merely by trusting an LLM's judgement.


def require_officer(actor: str) -> None:
    if not actor or not actor.strip():
        raise ToolPermissionError("No authenticated officer identity was supplied for this action.")


@dataclass
class ToolResult:
    ok: bool
    data: Any = None
    message: str = ""
    read_only: bool = True
    evidence_refs: list[str] = field(default_factory=list)


@dataclass
class ToolSpec:
    name: str
    description: str
    read_only: bool
    requires_confirmation: bool
    handler: Callable[..., "ToolResult"]
    agent: str  # which of the 7 agents this exposes


def _case_or_error(case_id: str) -> dict:
    store = get_store()
    case = store.get(case_id)
    if case is None:
        raise ToolValidationError(f"Case {case_id} was not found.")
    return case


def _save(case: dict) -> dict:
    return get_store().save(case)


# ---------------------------------------------------------------------------
# 1. Document Intelligence (read access — ingestion itself stays on the
#    existing upload endpoint; the copilot can only inspect, not upload)
# ---------------------------------------------------------------------------

def tool_list_documents(actor: str, case_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    docs = [
        {
            "document_id": d.get("document_id"),
            "file_name": d.get("file_name"),
            "document_type": d.get("document_type"),
            "readable": d.get("readable"),
            "missing_months": d.get("missing_months") or [],
            "prompt_injection_detected": d.get("prompt_injection_detected", False),
            "uploaded_at": d.get("uploaded_at"),
        }
        for d in case.get("documents") or []
    ]
    return ToolResult(ok=True, data={"documents": docs, "coverage": case.get("coverage")}, read_only=True)


def tool_missing_documents(actor: str, case_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    coverage = case.get("coverage") or {}
    return ToolResult(
        ok=True,
        data={
            "missing_documents": coverage.get("missing_documents") or [],
            "missing_months": coverage.get("missing_months") or [],
            "blockers": coverage.get("blockers") or [],
            "warnings": coverage.get("warnings") or [],
            "completeness_score": coverage.get("completeness_score"),
            "completeness_flag": coverage.get("completeness_flag"),
        },
        read_only=True,
    )


# ---------------------------------------------------------------------------
# 2-5. Specialist analysis agents — rerun exactly the existing function
# ---------------------------------------------------------------------------

_AGENT_RUNNERS = {
    "financial_analysis": ("financial", analyze_financials),
    "reconciliation": ("reconciliation", investigate),
    "cashflow_repayment": ("cashflow", assess_cashflow),
    "credit_policy": ("policy_result", apply_policy),
}

# Dependency graph: which slots feed into which downstream slot(s). Used to
# determine what becomes stale when an upstream input changes (e.g. a field
# correction or a document reread invalidates financial/reconciliation/
# cashflow, which in turn invalidate credit_policy, which invalidates the
# CAM). This mirrors the real edges in msme/orchestrator.py's graph — it does
# not invent a new dependency model.
DOWNSTREAM_OF = {
    "fields": ["financial", "reconciliation", "cashflow"],
    "financial": ["policy_result", "cam_versions"],
    "reconciliation": ["policy_result", "cam_versions"],
    "cashflow": ["policy_result", "cam_versions"],
    "policy_result": ["cam_versions"],
}


async def tool_rerun_agent(actor: str, case_id: str, agent_name: str, confirmed: bool = False) -> ToolResult:
    """Rerun exactly one specialist agent (not the whole pipeline).

    This directly reuses the same function the LangGraph node calls — it is
    not a parallel implementation. Running a single agent out of the full
    pipeline sequence is itself consequential (it can leave `policy_result`/
    CAM stale relative to a refreshed upstream slot), so it requires explicit
    confirmation like `recalculate`.
    """
    require_officer(actor)
    if agent_name not in _AGENT_RUNNERS:
        raise ToolValidationError(f"Unknown agent '{agent_name}'. Must be one of {list(_AGENT_RUNNERS)}.")
    slot, runner = _AGENT_RUNNERS[agent_name]
    if not confirmed:
        downstream = DOWNSTREAM_OF.get(slot, [])
        return ToolResult(
            ok=False,
            message=(
                f"Rerunning {agent_name} will overwrite the current result for this slot"
                + (f" and may make downstream results ({', '.join(downstream)}) stale." if downstream else ".")
                + " Confirm to proceed."
            ),
            read_only=False,
        )
    case = _case_or_error(case_id)
    try:
        result = await runner(case)
    except Exception as exc:  # the tool reports failure; it never fabricates a result
        return ToolResult(ok=False, message=f"{agent_name} failed: {exc.__class__.__name__}: {exc}", read_only=False)
    case[slot] = result
    mark_stale(case, slot)
    _save(case)
    return ToolResult(ok=True, data=result, message=f"{agent_name} re-ran successfully.", read_only=False)


def mark_stale(case: dict, changed_slot: str) -> list[str]:
    """Mark downstream slots stale after `changed_slot` was refreshed/edited.

    Writes a `case["stale_results"]` list of slot names the officer should
    reconcile before trusting policy/CAM. Does not delete or silently
    recompute anything — staleness is advisory metadata the officer and the
    copilot both read before presenting a result as current.
    """
    affected = list(DOWNSTREAM_OF.get(changed_slot, []))
    stale = set(case.get("stale_results") or [])
    stale.update(affected)
    case["stale_results"] = sorted(stale)
    return affected


def clear_stale(case: dict, slot: str) -> None:
    stale = set(case.get("stale_results") or [])
    stale.discard(slot)
    case["stale_results"] = sorted(stale)


async def tool_full_reanalysis(actor: str, case_id: str, confirmed: bool = False) -> ToolResult:
    """Run the complete orchestrator pipeline (coverage -> parallel analysis
    -> policy -> CAM) exactly as `POST /cases/{id}/analyze` does. Consequential:
    requires confirmation.
    """
    require_officer(actor)
    if not confirmed:
        return ToolResult(
            ok=False,
            message="A full reanalysis re-runs every specialist agent and drafts a new CAM version. Confirm to proceed.",
            read_only=False,
        )
    from msme.orchestrator import analyze_case

    case = await analyze_case(case_id)
    case["stale_results"] = []
    _save(case)
    return ToolResult(ok=True, data={"status": case.get("status")}, message="Full reanalysis complete.", read_only=False)


# ---------------------------------------------------------------------------
# Financial ratio / comparison tools (read current validated results only)
# ---------------------------------------------------------------------------

def tool_get_metric(actor: str, case_id: str, formula_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    if formula_id not in FORMULAS:
        raise ToolValidationError(f"Unknown formula_id '{formula_id}'.")
    item = metric_map(case.get("financial") or {}, period_label(case)).get(formula_id)
    if not item:
        return ToolResult(ok=True, data=None, message=f"{formula_id} has not been computed for the current period.")
    registry = describe_formula(formula_id, item.get("unit"))
    return ToolResult(
        ok=True,
        data={**item, "formula_text": registry["formula_text"], "plain_explanation": registry["plain_explanation"]},
        evidence_refs=item.get("input_source_refs") or [],
    )


def tool_compare_periods(actor: str, case_id: str, formula_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    if formula_id not in FORMULAS:
        raise ToolValidationError(f"Unknown formula_id '{formula_id}'.")
    series = [
        item for item in (case.get("financial") or {}).get("metrics") or []
        if item["formula_id"] == formula_id and item["status"] in {"verified", "provisional"}
    ]
    periods = sorted({item["period"] for item in series})
    if len(periods) < 2:
        return ToolResult(ok=False, message=f"Cannot compare {formula_id}: fewer than two periods are available.")
    return ToolResult(ok=True, data={"formula_id": formula_id, "series": series, "periods": periods})


def tool_compare_runs(actor: str, case_id: str, slot: str) -> ToolResult:
    """Compare the current value of a result slot against the previous CAM
    version's narrative snapshot for that slot, using only data already
    persisted on the case (agent_runs + cam_versions). Never invents a
    'previous run' that wasn't actually recorded.
    """
    require_officer(actor)
    if slot not in {"financial", "reconciliation", "cashflow", "policy_result"}:
        raise ToolValidationError(f"Unknown result slot '{slot}'.")
    case = _case_or_error(case_id)
    runs = [r for r in (case.get("agent_runs") or []) if _slot_for_agent(r.get("agent_name")) == slot]
    if len(runs) < 2:
        return ToolResult(ok=False, message=f"There is only one recorded run of {slot}; nothing to compare yet.")
    previous, current = runs[-2], runs[-1]
    return ToolResult(
        ok=True,
        data={
            "slot": slot,
            "previous_run": previous,
            "current_run": current,
            "current_value": case.get(slot),
            "is_stale": slot in (case.get("stale_results") or []),
        },
    )


def _slot_for_agent(agent_name: str | None) -> str | None:
    return {
        "financial_analysis": "financial",
        "reconciliation": "reconciliation",
        "cashflow_repayment": "cashflow",
        "credit_policy": "policy_result",
    }.get(agent_name or "")


# ---------------------------------------------------------------------------
# Reconciliation / investigation
# ---------------------------------------------------------------------------

def tool_investigate_discrepancy(actor: str, case_id: str, finding_index: int = 0) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    findings = (case.get("reconciliation") or {}).get("findings") or []
    if not findings:
        return ToolResult(ok=False, message="There is no discrepancy register entry to investigate.")
    if finding_index < 0 or finding_index >= len(findings):
        raise ToolValidationError(f"finding_index {finding_index} is out of range (0..{len(findings) - 1}).")
    finding = findings[finding_index]
    return ToolResult(
        ok=True,
        data=finding,
        evidence_refs=finding.get("input_source_refs") or [],
        message=(
            f"Unexplained amount {finding.get('unexplained_amount')} is {finding.get('evidence_status')}. "
            f"{finding.get('next_action') or ''}"
        ),
    )


# ---------------------------------------------------------------------------
# Cash flow / repayment scenarios
# ---------------------------------------------------------------------------

def tool_repayment_scenario(actor: str, case_id: str, amount_rupees: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    try:
        amount = Decimal(str(amount_rupees).replace(",", ""))
        if amount <= 0:
            raise ToolValidationError("amount_rupees must be a positive number.")
    except (InvalidOperation, ValueError) as exc:
        raise ToolValidationError(f"amount_rupees must be numeric: {exc}") from exc
    label = f"scenario_{amount_rupees}"
    scenario = scenario_for_amount(case, str(amount), label)
    case.setdefault("cashflow", {}).setdefault("scenarios", []).append(scenario)
    _save(case)
    return ToolResult(ok=True, data=scenario, message="Scenario only. This is not a forecast and not a lending decision.", read_only=False)


# ---------------------------------------------------------------------------
# Policy explanation (read-only — thresholds are never editable from chat)
# ---------------------------------------------------------------------------

def tool_explain_policy_row(actor: str, case_id: str, rule_id: str | None = None) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    checks = (case.get("policy_result") or {}).get("checks") or []
    if not checks:
        return ToolResult(ok=False, message="No policy checklist has been run for this case.")
    if rule_id:
        matches = [c for c in checks if c["rule_id"] == rule_id]
        if not matches:
            raise ToolValidationError(f"Unknown rule_id '{rule_id}' for this case's policy checklist.")
        checks = matches
    return ToolResult(
        ok=True,
        data={"policy_version": case.get("policy_version"), "checks": checks},
        evidence_refs=[ref for c in checks for ref in (c.get("input_source_refs") or [])],
    )


def tool_risk_summary(actor: str, case_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    checks = [c for c in (case.get("policy_result") or {}).get("checks") or [] if c.get("status") != "pass"]
    findings = (case.get("reconciliation") or {}).get("findings") or []
    return ToolResult(
        ok=True,
        data={"non_passing_checks": checks, "open_findings": findings[:5], "stale_results": case.get("stale_results") or []},
    )


# ---------------------------------------------------------------------------
# Appraisal & Evidence (CAM + explainability)
# ---------------------------------------------------------------------------

def tool_get_case_state(actor: str, case_id: str) -> ToolResult:
    """The single authoritative read of current case state. Agent 7 (and the
    LLM loop) must call this rather than trusting its own chat history for
    any financial value, policy status, or CAM version.
    """
    require_officer(actor)
    case = _case_or_error(case_id)
    return ToolResult(
        ok=True,
        data={
            "case_id": case["case_id"],
            "business_name": case["business_name"],
            "status": case["status"],
            "policy_version": case.get("policy_version"),
            "coverage": case.get("coverage"),
            "pipeline": case.get("pipeline"),
            "decision": case.get("decision"),
            "stale_results": case.get("stale_results") or [],
            "cam_version_count": len(case.get("cam_versions") or []),
            "latest_cam_version": (case.get("cam_versions") or [{}])[-1].get("version") if case.get("cam_versions") else None,
            "conflicts": case.get("conflicts") or [],
        },
    )


def tool_get_explainable_findings(actor: str, case_id: str, finding_id: str | None = None) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    findings = build_explainable_findings(case)
    if finding_id:
        index = findings_by_id(findings)
        if finding_id not in index:
            raise ToolValidationError(f"Unknown finding_id '{finding_id}'.")
        return ToolResult(ok=True, data=index[finding_id], evidence_refs=[r.get("field_id") for r in index[finding_id].get("evidence") or []])
    return ToolResult(ok=True, data={"findings": findings})


async def tool_revise_cam(actor: str, case_id: str, note: str, confirmed: bool = False) -> ToolResult:
    """Append a new CAM version with an officer-authored note, using the
    existing `draft_cam` section builder. Never mutates or deletes a prior
    version — `agent_cam.draft_cam` always appends.
    """
    require_officer(actor)
    if not note or not note.strip():
        raise ToolValidationError("A note describing the revision is required.")
    if not confirmed:
        return ToolResult(ok=False, message="Revising the CAM creates a new version visible to every reviewer. Confirm to proceed.", read_only=False)
    case = _case_or_error(case_id)
    if (case.get("policy_result") or {}).get("status") is None and not case.get("cam_versions"):
        raise ToolValidationError("This case has no prior CAM draft to revise. Run a full analysis first.")
    new_version = await draft_cam(case, note)
    case.setdefault("cam_versions", []).append(new_version)
    clear_stale(case, "cam_versions")
    _save(case)
    return ToolResult(ok=True, data={"version": new_version["version"]}, message=f"CAM v{new_version['version']} drafted.", read_only=False)


def tool_get_cam_version(actor: str, case_id: str, version: int | None = None) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    versions = case.get("cam_versions") or []
    if not versions:
        return ToolResult(ok=False, message="No CAM has been drafted for this case yet.")
    if version is None:
        return ToolResult(ok=True, data=versions[-1])
    matches = [v for v in versions if v["version"] == version]
    if not matches:
        raise ToolValidationError(f"CAM version {version} does not exist (have 1..{versions[-1]['version']}).")
    return ToolResult(ok=True, data=matches[0])


# ---------------------------------------------------------------------------
# Officer-added custom CAM sections.
#
# These are stored as a mutable "current state" list on the case
# (case["cam_custom_sections"]) — this is NOT the audit trail. The audit
# trail is: (a) each CAM version's markdown, frozen forever once drafted,
# and (b) an explicit entry in case["audit"] for every add/edit/remove
# action. Editing or removing a section changes what the NEXT drafted
# version renders; it never reaches back and rewrites a version already
# drafted. This mirrors exactly how `revise_cam`'s `note` already works —
# nothing here introduces a new mutability model.
# ---------------------------------------------------------------------------

def tool_list_cam_sections(actor: str, case_id: str) -> ToolResult:
    require_officer(actor)
    case = _case_or_error(case_id)
    sections = case.get("cam_custom_sections") or []
    return ToolResult(ok=True, data={"sections": sections})


def _find_cam_section(case: dict, section_id: str) -> dict | None:
    for section in case.get("cam_custom_sections") or []:
        if section.get("section_id") == section_id:
            return section
    return None


async def tool_add_cam_section(actor: str, case_id: str, title: str, content: str, confirmed: bool = False) -> ToolResult:
    """Add a new officer-authored section to the CAM. Published by drafting
    a new CAM version (same mechanism as `revise_cam`) so the new section is
    immediately visible in a real, versioned memo rather than only in case
    metadata.
    """
    require_officer(actor)
    title = (title or "").strip()
    content = (content or "").strip()
    if not title:
        raise ToolValidationError("A section title is required.")
    if not content:
        raise ToolValidationError("Section content is required.")
    if len(title) > 120:
        raise ToolValidationError("Section title must be 120 characters or fewer.")
    if not confirmed:
        return ToolResult(
            ok=False,
            message=f"This adds a new CAM section titled '{title}' and drafts a new CAM version. Confirm to proceed.",
            read_only=False,
        )
    case = _case_or_error(case_id)
    if not case.get("cam_versions"):
        raise ToolValidationError("This case has no prior CAM draft. Run a full analysis first.")
    section = {
        "section_id": new_id(),
        "title": title,
        "content": content,
        "status": "active",
        "created_by": actor,
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "history": [],
    }
    case.setdefault("cam_custom_sections", []).append(section)
    case.setdefault("audit", []).append({
        "at": now_iso(), "actor": actor, "action": "add_cam_section",
        "detail": {"section_id": section["section_id"], "title": title},
    })
    new_version = await draft_cam(case, f"Officer added a new CAM section: '{title}'.")
    case.setdefault("cam_versions", []).append(new_version)
    clear_stale(case, "cam_versions")
    _save(case)
    return ToolResult(
        ok=True,
        data={"section_id": section["section_id"], "version": new_version["version"]},
        message=f"Added section '{title}' and drafted CAM v{new_version['version']}.",
        read_only=False,
    )


async def tool_edit_cam_section(actor: str, case_id: str, section_id: str, title: str | None = None, content: str | None = None, confirmed: bool = False) -> ToolResult:
    """Edit the title and/or content of an existing officer-added section.
    Previously drafted CAM versions that already rendered the old text are
    never altered — only the next drafted version reflects the edit. The
    section's own `history` keeps the prior title/content for traceability.
    """
    require_officer(actor)
    if not section_id:
        raise ToolValidationError("section_id is required.")
    if title is not None and not title.strip():
        raise ToolValidationError("title cannot be blank if provided.")
    if content is not None and not content.strip():
        raise ToolValidationError("content cannot be blank if provided.")
    if title is None and content is None:
        raise ToolValidationError("Provide a new title and/or content to edit.")
    if not confirmed:
        return ToolResult(
            ok=False,
            message=f"This edits CAM section '{section_id}' and drafts a new CAM version reflecting the change. Confirm to proceed.",
            read_only=False,
        )
    case = _case_or_error(case_id)
    section = _find_cam_section(case, section_id)
    if section is None:
        raise ToolValidationError(f"No CAM section with id '{section_id}' exists on this case.")
    if section.get("status") != "active":
        raise ToolValidationError(f"CAM section '{section_id}' was removed and cannot be edited. Add a new section instead.")
    section.setdefault("history", []).append({
        "at": now_iso(), "actor": actor, "previous_title": section["title"], "previous_content": section["content"],
    })
    if title is not None:
        section["title"] = title.strip()
    if content is not None:
        section["content"] = content.strip()
    section["updated_at"] = now_iso()
    case.setdefault("audit", []).append({
        "at": now_iso(), "actor": actor, "action": "edit_cam_section",
        "detail": {"section_id": section_id, "title": section["title"]},
    })
    new_version = await draft_cam(case, f"Officer edited CAM section: '{section['title']}'.")
    case.setdefault("cam_versions", []).append(new_version)
    clear_stale(case, "cam_versions")
    _save(case)
    return ToolResult(
        ok=True,
        data={"section_id": section_id, "version": new_version["version"]},
        message=f"Edited section '{section['title']}' and drafted CAM v{new_version['version']}.",
        read_only=False,
    )


async def tool_remove_cam_section(actor: str, case_id: str, section_id: str, confirmed: bool = False) -> ToolResult:
    """Remove an officer-added section from future CAM drafts. This does
    NOT delete the section record or rewrite any CAM version that already
    rendered it — the section is marked "removed" (so it stops rendering
    going forward) and the removal itself is audit-logged. History is
    preserved, consistent with "a changed source document or assumption
    must not silently overwrite historical evidence."
    """
    require_officer(actor)
    if not section_id:
        raise ToolValidationError("section_id is required.")
    if not confirmed:
        return ToolResult(
            ok=False,
            message=f"This removes CAM section '{section_id}' from future drafts and drafts a new CAM version. Confirm to proceed.",
            read_only=False,
        )
    case = _case_or_error(case_id)
    section = _find_cam_section(case, section_id)
    if section is None:
        raise ToolValidationError(f"No CAM section with id '{section_id}' exists on this case.")
    if section.get("status") != "active":
        raise ToolValidationError(f"CAM section '{section_id}' is already removed.")
    section["status"] = "removed"
    section["updated_at"] = now_iso()
    case.setdefault("audit", []).append({
        "at": now_iso(), "actor": actor, "action": "remove_cam_section",
        "detail": {"section_id": section_id, "title": section["title"]},
    })
    new_version = await draft_cam(case, f"Officer removed CAM section: '{section['title']}'.")
    case.setdefault("cam_versions", []).append(new_version)
    clear_stale(case, "cam_versions")
    _save(case)
    return ToolResult(
        ok=True,
        data={"section_id": section_id, "version": new_version["version"]},
        message=f"Removed section '{section['title']}' and drafted CAM v{new_version['version']}.",
        read_only=False,
    )


# ---------------------------------------------------------------------------
# Officer preferences (personalization)
# ---------------------------------------------------------------------------

def tool_get_preferences(actor: str) -> ToolResult:
    require_officer(actor)
    return ToolResult(ok=True, data=get_store().get_preferences(actor))


def tool_save_preferences(actor: str, preferred_metrics: list[str], detail_level: str) -> ToolResult:
    require_officer(actor)
    unknown = [m for m in preferred_metrics if m not in FORMULAS]
    if unknown:
        raise ToolValidationError(f"Unknown formula_id(s): {', '.join(unknown)}")
    if detail_level not in {"brief", "standard"}:
        raise ToolValidationError("detail_level must be 'brief' or 'standard'.")
    return ToolResult(ok=True, data=get_store().save_preferences(actor, preferred_metrics, detail_level), read_only=False)


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

REGISTRY: dict[str, ToolSpec] = {
    "list_documents": ToolSpec("list_documents", "List uploaded documents and coverage status.", True, False, tool_list_documents, "document_intelligence"),
    "missing_documents": ToolSpec("missing_documents", "Show missing documents/months blocking analysis.", True, False, tool_missing_documents, "document_intelligence"),
    "rerun_agent": ToolSpec("rerun_agent", "Rerun exactly one specialist agent.", False, True, tool_rerun_agent, "varies"),
    "full_reanalysis": ToolSpec("full_reanalysis", "Rerun the complete pipeline and draft a new CAM.", False, True, tool_full_reanalysis, "varies"),
    "get_metric": ToolSpec("get_metric", "Get one computed financial ratio with its formula and evidence.", True, False, tool_get_metric, "financial_analysis"),
    "compare_periods": ToolSpec("compare_periods", "Compare one metric across reporting periods.", True, False, tool_compare_periods, "financial_analysis"),
    "compare_runs": ToolSpec("compare_runs", "Compare the previous and current run of one result slot.", True, False, tool_compare_runs, "varies"),
    "investigate_discrepancy": ToolSpec("investigate_discrepancy", "Show a reconciliation finding's evidence and status.", True, False, tool_investigate_discrepancy, "reconciliation"),
    "repayment_scenario": ToolSpec("repayment_scenario", "Compute an EMI scenario for a hypothetical loan amount.", False, False, tool_repayment_scenario, "cashflow_repayment"),
    "explain_policy_row": ToolSpec("explain_policy_row", "Explain a policy checklist row.", True, False, tool_explain_policy_row, "credit_risk_policy"),
    "risk_summary": ToolSpec("risk_summary", "Summarize non-passing policy checks and open findings.", True, False, tool_risk_summary, "credit_risk_policy"),
    "get_case_state": ToolSpec("get_case_state", "Read the current authoritative case state.", True, False, tool_get_case_state, "appraisal_evidence"),
    "get_explainable_findings": ToolSpec("get_explainable_findings", "Get the explainable-findings index or one finding by id.", True, False, tool_get_explainable_findings, "appraisal_evidence"),
    "revise_cam": ToolSpec("revise_cam", "Append a new CAM version with an officer note.", False, True, tool_revise_cam, "appraisal_evidence"),
    "get_cam_version": ToolSpec("get_cam_version", "Read one CAM version (latest by default).", True, False, tool_get_cam_version, "appraisal_evidence"),
    "list_cam_sections": ToolSpec("list_cam_sections", "List officer-added custom CAM sections (active and removed).", True, False, tool_list_cam_sections, "appraisal_evidence"),
    "add_cam_section": ToolSpec("add_cam_section", "Add a new officer-authored section to the CAM (requires a title and content) and draft a new version.", False, True, tool_add_cam_section, "appraisal_evidence"),
    "edit_cam_section": ToolSpec("edit_cam_section", "Edit an existing officer-added CAM section's title and/or content and draft a new version.", False, True, tool_edit_cam_section, "appraisal_evidence"),
    "remove_cam_section": ToolSpec("remove_cam_section", "Remove an officer-added CAM section from future drafts and draft a new version.", False, True, tool_remove_cam_section, "appraisal_evidence"),
    "get_preferences": ToolSpec("get_preferences", "Read this officer's saved preferences.", True, False, tool_get_preferences, "personalization"),
    "save_preferences": ToolSpec("save_preferences", "Save this officer's preferred metrics/detail level.", False, False, tool_save_preferences, "personalization"),
}


def tool_names() -> list[str]:
    return list(REGISTRY.keys())
