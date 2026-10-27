"""Builds the explainable-findings index for a Credit Appraisal Memo.

This module does not compute, re-derive, or alter any financial value, policy
decision, or recommendation. It only reads the already-computed results on a
case (financial metrics, policy checks, reconciliation findings, cashflow/DSCR)
and assembles a flat, stable-keyed index so the CAM PDF and the frontend
explanation panel can both show, for any highlighted finding:

  finding   -> what the highlighted statement means (plain restatement)
  evidence  -> which document(s)/fields were the source
  calculation -> the exact formula + the actual input values
  derivation  -> step-by-step arithmetic using the real input values
  interpretation -> why it matters for MSME credit assessment
  policy    -> the applicable policy rule + threshold, if any
  limitations -> missing inputs / assumptions / uncertainty that apply

Every "finding_id" produced here is stable (deterministic from formula_id /
rule_id / finding index) so the same anchor can be referenced from the PDF's
internal links and from the frontend panel without re-deriving anything.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any

from msme.formula_registry import describe_formula, policy_rule_for_formula

try:
    from msme.agent_policy import load_policy
except Exception:  # pragma: no cover - policy file may be missing in some envs
    load_policy = None  # type: ignore


def _fmt_number(value: Any) -> str:
    """Render a numeric-ish value with thousands separators where sensible,
    without changing its underlying meaning. Leaves non-numeric values as-is.
    """
    if value is None:
        return "not available"
    try:
        dec = Decimal(str(value).replace(",", ""))
    except (InvalidOperation, ValueError):
        return str(value)
    if dec == dec.to_integral_value():
        return f"{int(dec):,}"
    return f"{dec:,}"


def _resolve_source_refs(case: dict, source_refs: list[str] | None) -> list[dict]:
    """Resolve a list of field_id strings to real document provenance.

    Two-hop join, exactly matching the actual data shapes:
      field_id -> case["fields"][i] (has document_id, page, row, value, method)
      document_id -> case["documents"][j] (has file_name, document_type)

    Returns [] if a ref cannot be resolved (never fabricates a source).
    """
    if not source_refs:
        return []
    fields_by_id = {f.get("field_id"): f for f in (case.get("fields") or [])}
    documents_by_id = {d.get("document_id"): d for d in (case.get("documents") or [])}

    resolved = []
    for ref in source_refs:
        if ref == "reconciliation":
            # Special-case used by agent_policy._metric_value for unresolved_to_sales
            resolved.append({
                "field_id": ref,
                "document_name": "Reconciliation analysis",
                "document_type": "derived",
                "value": None,
                "page": None,
                "row": None,
                "method": "sales-vs-bank-credits comparison",
                "confidence": None,
                "original_value": None,
                "corrected": False,
                "corrections": [],
            })
            continue
        field = fields_by_id.get(ref)
        if not field:
            continue
        document = documents_by_id.get(field.get("document_id"))
        resolved.append({
            "field_id": ref,
            "document_name": (document or {}).get("file_name") or "Unknown document",
            "document_type": (document or {}).get("document_type") or "unknown",
            "value": field.get("value"),
            "page": field.get("page"),
            "row": field.get("row"),
            "method": field.get("method"),
            # Additive evidence detail, read directly from the field record
            # already produced by msme/agent_document.py — never computed
            # or inferred here. `confidence` is the extraction confidence
            # recorded at ingestion time. `corrected` / `corrections` surface
            # msme.agent_document.apply_correction()'s append-only
            # `field["versions"]` history, so an officer can see that a
            # figure behind a finding was manually corrected, by whom, when,
            # and from what original value, without this module touching
            # the value or the correction mechanism itself.
            "confidence": field.get("confidence"),
            "original_value": field.get("original_value"),
            "corrected": bool(field.get("versions")),
            "corrections": [
                {
                    "at": version.get("at"),
                    "actor": version.get("actor"),
                    "previous_value": version.get("previous"),
                    "reason": version.get("reason") or "",
                }
                for version in field.get("versions") or []
            ],
        })
    return resolved


def _derivation_steps(formula_text: str, inputs: dict, value: Any, unit: str | None) -> list[str]:
    """Build a step-by-step derivation using the *actual* input values already
    present on the computed result. Never substitutes a missing input with
    zero — if an input is missing the step says so explicitly.
    """
    steps = [f"Formula: {formula_text}"]
    if inputs:
        input_line = ", ".join(
            f"{key} = {_fmt_number(val) if val is not None else 'missing'}"
            for key, val in inputs.items()
        )
        steps.append(f"Inputs used: {input_line}")
    if value is not None:
        unit_suffix = f" {unit}" if unit and unit not in {"ratio"} else ""
        steps.append(f"Result: {_fmt_number(value)}{unit_suffix}")
    else:
        steps.append("Result: not computable with the inputs currently on file.")
    return steps


def _metric_finding(formula_id_counter: dict, metric: dict, policy_rules: list[dict], case: dict) -> dict:
    formula_id = metric.get("formula_id") or "unknown_formula"
    idx = formula_id_counter.get(formula_id, 0)
    formula_id_counter[formula_id] = idx + 1
    finding_id = f"metric-{formula_id}" if idx == 0 else f"metric-{formula_id}-{idx}"

    registry_entry = describe_formula(formula_id, metric.get("unit"))
    rule = policy_rule_for_formula(formula_id, policy_rules)
    source_refs = metric.get("input_source_refs") or []
    evidence = _resolve_source_refs(case, source_refs)

    display_name = metric.get("display_name") or formula_id.replace("_", " ").title()
    value = metric.get("value")
    unit = metric.get("unit") or ""
    status = metric.get("status") or "unknown"

    finding_text = (
        f"{display_name}: {_fmt_number(value)} {unit}".strip()
        if value is not None
        else f"{display_name}: not computable ({metric.get('reason') or 'missing input'})"
    )

    limitations = []
    if status == "provisional":
        limitations.append("One or more input fields are provisional (not yet fully verified).")
    if status == "not_computable":
        limitations.append(f"Not computable: {metric.get('reason') or 'a required input is missing'}.")
    if not evidence:
        limitations.append("No resolvable source document reference was recorded for this figure.")

    policy_connection = None
    if rule:
        policy_connection = {
            "rule_id": rule.get("id"),
            "description": rule.get("description"),
            "operator": rule.get("operator"),
            "threshold": rule.get("threshold"),
            "severity": rule.get("severity"),
        }

    return {
        "finding_id": finding_id,
        "category": "financial_metric",
        "label": display_name,
        "finding": finding_text,
        "evidence": evidence,
        "calculation": {
            "formula_id": formula_id,
            "formula_text": registry_entry["formula_text"],
            "inputs": metric.get("inputs") or {},
            "value": value,
            "unit": unit,
            "status": status,
        },
        "derivation": _derivation_steps(registry_entry["formula_text"], metric.get("inputs") or {}, value, unit),
        "interpretation": registry_entry["plain_explanation"],
        "policy_connection": policy_connection,
        "limitations": limitations,
    }


def _policy_finding(check: dict, case: dict) -> dict:
    finding_id = f"policy-{check.get('rule_id', 'rule')}"
    formula_id = check.get("formula_id")
    registry_entry = describe_formula(formula_id, None) if formula_id else {
        "formula_text": "n/a", "plain_explanation": "Policy rule outcome.",
    }
    evidence = _resolve_source_refs(case, check.get("input_source_refs") or [])

    status = check.get("status")
    observed = check.get("observed")
    threshold = check.get("threshold")
    operator = check.get("operator")

    finding_text = (
        f"{check.get('description') or check.get('rule_id')}: "
        f"{'met' if status == 'pass' else 'not met' if status in {'fail', 'warning', 'exception'} else 'could not be evaluated'} "
        f"(observed {observed if observed is not None else 'missing'}, threshold {operator} {threshold})"
    )

    limitations = []
    if status == "missing":
        limitations.append("The underlying metric was not computed, so this rule could not be evaluated as a pass.")
    if not evidence:
        limitations.append("No resolvable source document reference was recorded for the observed value.")

    return {
        "finding_id": finding_id,
        "category": "policy_check",
        "label": check.get("description") or check.get("rule_id"),
        "finding": finding_text,
        "evidence": evidence,
        "calculation": {
            "formula_id": formula_id,
            "formula_text": registry_entry["formula_text"],
            "inputs": {},
            "value": observed,
            "unit": "",
            "status": status,
        },
        "derivation": [
            f"Rule: {check.get('description') or check.get('rule_id')}",
            f"Observed value: {observed if observed is not None else 'not available'}",
            f"Threshold: {operator} {threshold}",
            f"Outcome: {check.get('explanation') or status}",
        ],
        "interpretation": registry_entry["plain_explanation"],
        "policy_connection": {
            "rule_id": check.get("rule_id"),
            "description": check.get("description"),
            "operator": operator,
            "threshold": threshold,
            "severity": check.get("severity"),
        },
        "limitations": limitations,
    }


def _reconciliation_finding(idx: int, finding: dict, case: dict) -> dict:
    finding_id = f"reconciliation-{idx}"
    evidence = _resolve_source_refs(case, finding.get("input_source_refs") or [])

    limitations = ["Reconciliation narration classes are provisional hypotheses, not proof."]
    unexplained = finding.get("unexplained_amount")
    if unexplained is not None:
        try:
            if Decimal(str(unexplained)) > 0:
                limitations.append(
                    "An unresolved amount remains; this is a discrepancy to investigate, not evidence of fraud by itself."
                )
        except (InvalidOperation, ValueError):
            pass

    derivation = [f"Finding: {finding.get('finding')}"]
    if finding.get("sales") is not None:
        derivation.append(
            f"Reported sales: {_fmt_number(finding.get('sales'))}; "
            f"Bank credits: {_fmt_number(finding.get('bank_credits'))}; "
            f"Difference: {_fmt_number(finding.get('difference'))}"
        )
    if finding.get("unexplained_amount") is not None:
        derivation.append(f"Unexplained amount: {_fmt_number(finding.get('unexplained_amount'))} ({finding.get('evidence_status')})")

    return {
        "finding_id": finding_id,
        "category": "reconciliation",
        "label": finding.get("finding"),
        "finding": finding.get("finding") or "Reconciliation finding",
        "evidence": evidence,
        "calculation": {
            "formula_id": None,
            "formula_text": "Bank credits compared against reported sales for the same period, net of transactions classified as non-sales (own-account transfers, loan proceeds, refunds, capital injections).",
            "inputs": {
                "sales": finding.get("sales"),
                "bank_credits": finding.get("bank_credits"),
            },
            "value": finding.get("difference"),
            "unit": "INR",
            "status": finding.get("evidence_status"),
        },
        "derivation": derivation,
        "interpretation": finding.get("risk_interpretation") or "This reconciliation finding affects confidence in reported turnover.",
        "policy_connection": None,
        "limitations": limitations,
        "next_action": finding.get("next_action"),
    }


def _dscr_finding(cashflow: dict, case: dict) -> dict | None:
    dscr = cashflow.get("dscr")
    if not dscr or not isinstance(dscr, dict):
        return None
    formula_id = dscr.get("formula_id") or "dscr_operating_cash_over_debt_service"
    registry_entry = describe_formula(formula_id, dscr.get("unit"))
    evidence = _resolve_source_refs(case, dscr.get("input_source_refs") or [])
    value = dscr.get("value")
    status = dscr.get("status")

    finding_text = (
        f"DSCR: {_fmt_number(value)}" if value is not None
        else f"DSCR: not computable ({dscr.get('reason') or 'incomplete account coverage'})"
    )

    limitations = []
    if status != "verified":
        limitations.append(f"DSCR status is '{status}': {dscr.get('reason') or 'see cash flow coverage for this period'}.")
    if not evidence:
        limitations.append("No resolvable source document reference was recorded for DSCR inputs.")

    return {
        "finding_id": "metric-dscr",
        "category": "cashflow",
        "label": "DSCR (Debt Service Coverage Ratio)",
        "finding": finding_text,
        "evidence": evidence,
        "calculation": {
            "formula_id": formula_id,
            "formula_text": registry_entry["formula_text"],
            "inputs": dscr.get("inputs") or {},
            "value": value,
            "unit": dscr.get("unit") or "",
            "status": status,
        },
        "derivation": _derivation_steps(registry_entry["formula_text"], dscr.get("inputs") or {}, value, dscr.get("unit")),
        "interpretation": registry_entry["plain_explanation"],
        "policy_connection": None,  # attached separately below if a policy rule references this formula_id
        "limitations": limitations,
    }


def build_explainable_findings(case: dict) -> list[dict]:
    """Assemble the full explainable-findings index for a case.

    Returns a flat list of finding dicts, each with a stable `finding_id`
    that the PDF generator and the frontend panel both use as the anchor key.
    """
    financial = case.get("financial") or {}
    policy_result = case.get("policy_result") or {}
    reconciliation = case.get("reconciliation") or {}
    cashflow = case.get("cashflow") or {}

    policy_rules: list[dict] = []
    policy_version = policy_result.get("policy_version") or case.get("policy_version")
    if load_policy and policy_version:
        try:
            policy_rules = load_policy(policy_version).get("rules") or []
        except Exception:
            policy_rules = []

    findings: list[dict] = []
    formula_id_counter: dict[str, int] = {}

    period = f"{case.get('period_start')}/{case.get('period_end')}"
    current_metrics = [
        m for m in (financial.get("metrics") or [])
        if m.get("period") == period and m.get("status") in {"verified", "provisional", "extracted_zero"}
    ]
    for metric in current_metrics:
        findings.append(_metric_finding(formula_id_counter, metric, policy_rules, case))

    for check in policy_result.get("checks") or []:
        findings.append(_policy_finding(check, case))

    for idx, finding in enumerate(reconciliation.get("findings") or []):
        findings.append(_reconciliation_finding(idx, finding, case))

    dscr_finding = _dscr_finding(cashflow, case)
    if dscr_finding:
        # Attach policy connection if min_dscr rule exists for this formula_id
        rule = policy_rule_for_formula(dscr_finding["calculation"]["formula_id"], policy_rules)
        if rule:
            dscr_finding["policy_connection"] = {
                "rule_id": rule.get("id"),
                "description": rule.get("description"),
                "operator": rule.get("operator"),
                "threshold": rule.get("threshold"),
                "severity": rule.get("severity"),
            }
        findings.append(dscr_finding)

    return findings


def findings_by_id(findings: list[dict]) -> dict[str, dict]:
    return {f["finding_id"]: f for f in findings}
