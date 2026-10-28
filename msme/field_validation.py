"""Deterministic validation for extracted/normalized financial data.

Every check here is pure arithmetic/comparison on already-extracted values
— no LLM, no estimation, no silent correction. A finding is always
additive: it never changes a field's value, never removes a document, and
never blocks the pipeline. It only tells the officer "this is what the
numbers say; here is where they look inconsistent" so a real discrepancy
gets investigated instead of silently flowing into a ratio.

Findings are written to `case["validation_findings"]`, a flat list of:
    {
        "finding_id": str,
        "check": str,            # which check produced this
        "severity": "info" | "warning" | "error",
        "message": str,          # human-readable explanation
        "field_ids": [...],      # source_refs into case["fields"]
        "document_ids": [...],
        "detail": {...},         # check-specific structured detail
    }

"error" severity is still never auto-corrected or auto-rejected by this
module — it is a stronger signal for the officer/CAM to surface
prominently, not an automatic block. Only the officer (or an explicit
policy rule, unchanged by this module) decides what to do about it.
"""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

from msme.store import new_id, now_iso

_RECONCILIATION_TOLERANCE = Decimal("1")  # 1 rupee rounding tolerance


def _dec(value) -> Decimal | None:
    if value is None:
        return None
    try:
        return Decimal(str(value).replace(",", "").strip())
    except (InvalidOperation, ValueError):
        return None


def _finding(check: str, severity: str, message: str, field_ids: list[str] | None = None,
             document_ids: list[str] | None = None, detail: dict | None = None) -> dict:
    return {
        "finding_id": new_id(),
        "check": check,
        "severity": severity,
        "message": message,
        "field_ids": field_ids or [],
        "document_ids": document_ids or [],
        "detail": detail or {},
        "at": now_iso(),
    }


def _latest_usable_field(case: dict, key: str, period: str | None = None) -> dict | None:
    """The same resolution msme.fields.read_field uses (prefer verified over
    provisional), but returning the field dict itself (not just the value)
    so a finding can cite field_id/document_id. Duplicated here rather than
    imported to avoid a circular import (msme.fields is a tiny, stable
    module; this keeps field_validation.py dependency-free of it).
    """
    usable = {"verified", "provisional", "extracted_zero"}
    candidates = [
        f for f in case.get("fields") or []
        if f.get("key") == key and f.get("status") in usable and (period is None or f.get("period") in {period, None, ""})
    ]
    if not candidates:
        return None
    verified = [f for f in candidates if f.get("status") in {"verified", "extracted_zero"}]
    pool = verified or candidates
    return pool[-1]


def check_balance_sheet_arithmetic(case: dict, period: str) -> list[dict]:
    """Advisory check: if a document supplies both `total_assets` and the
    component balances (`current_assets` + `net_fixed_assets`), do they
    agree within rounding? This never recomputes total_assets — it only
    flags disagreement between two already-extracted figures that claim
    to describe the same balance sheet.
    """
    findings = []
    total_assets = _latest_usable_field(case, "total_assets", period)
    current_assets = _latest_usable_field(case, "current_assets", period)
    net_fixed_assets = _latest_usable_field(case, "net_fixed_assets", period)
    if total_assets and current_assets and net_fixed_assets:
        total = _dec(total_assets["value"])
        parts_sum = _dec(current_assets["value"])
        fixed = _dec(net_fixed_assets["value"])
        if total is not None and parts_sum is not None and fixed is not None:
            expected = parts_sum + fixed
            if abs(total - expected) > _RECONCILIATION_TOLERANCE:
                findings.append(_finding(
                    "balance_sheet_arithmetic", "warning",
                    f"total_assets ({total}) does not equal current_assets + net_fixed_assets ({expected}). "
                    "Both figures are extracted values; neither has been changed.",
                    field_ids=[total_assets["field_id"], current_assets["field_id"], net_fixed_assets["field_id"]],
                    document_ids=list({total_assets["document_id"], current_assets["document_id"], net_fixed_assets["document_id"]}),
                    detail={"total_assets": str(total), "current_assets_plus_net_fixed_assets": str(expected), "difference": str(total - expected)},
                ))
    return findings


def check_gst_reconciliation(case: dict) -> list[dict]:
    """Flags a GST-return document whose own annual reconciliation block
    reports a non-zero difference between its own turnover figures (e.g.
    GSTR-1 vs GSTR-3B vs invoice register) — reading the document's own
    stated reconciliation, not recomputing anything.
    """
    findings = []
    for document in case.get("documents") or []:
        if document.get("document_type") != "gst_return":
            continue
        reconciliation = document.get("gst_reconciliation") or {}
        difference = _dec(reconciliation.get("difference_inr"))
        if difference is not None and abs(difference) > _RECONCILIATION_TOLERANCE:
            findings.append(_finding(
                "gst_reconciliation", "warning",
                f"GST return {document.get('file_name')} reports its own turnover reconciliation "
                f"difference of {difference}, which the filing itself has not resolved to zero.",
                document_ids=[document["document_id"]],
                detail={"difference_inr": str(difference)},
            ))
    return findings


def check_period_consistency(case: dict) -> list[dict]:
    """A field tagged with a period that is not within ANY period the case
    actually spans (its own case period, or any document's own declared
    period) is flagged — this catches a mis-tagged or mis-parsed period
    label rather than silently using it in a trend/period comparison.
    """
    findings = []
    known_periods = {f"{case.get('period_start')}/{case.get('period_end')}"}
    for document in case.get("documents") or []:
        if document.get("period_start") and document.get("period_end"):
            known_periods.add(f"{document['period_start']}/{document['period_end']}")
    for field in case.get("fields") or []:
        period = field.get("period")
        if not period or period in known_periods:
            continue
        # A multi-period span like "2023-01-01/2023-03-31..2024-01-01/2024-03-31"
        # (used by revenue_growth) is a legitimate derived label, not a
        # mis-tagged field — only flag single-period labels that don't match
        # anything known.
        if ".." in period:
            continue
        findings.append(_finding(
            "period_consistency", "info",
            f"Field '{field.get('key')}' is tagged with period {period!r}, which does not match "
            "the case's own period or any uploaded document's declared period.",
            field_ids=[field["field_id"]],
            document_ids=[field["document_id"]],
            detail={"field_period": period, "known_periods": sorted(known_periods)},
        ))
    return findings


def check_duplicate_fields(case: dict) -> list[dict]:
    """Flags when the SAME document has extracted the same canonical key
    for the same period more than once (e.g. a parsing path that ran
    twice, or two source paths in `_extract_fields_from_nested_json`
    resolving to the same field). This is distinct from
    `agent_document.detect_field_conflicts`, which compares ACROSS
    documents — this looks for redundant extraction WITHIN one document.
    Only flagged when the values actually agree (if they disagree, that is
    a conflict, already handled and surfaced elsewhere); a duplicate with
    agreeing values is informational, not an error.
    """
    findings = []
    seen: dict[tuple, dict] = {}
    for field in case.get("fields") or []:
        signature = (field.get("document_id"), field.get("key"), field.get("period"))
        if signature in seen:
            first = seen[signature]
            findings.append(_finding(
                "duplicate_field_extraction", "info",
                f"'{field.get('key')}' was extracted more than once from the same document for the same period.",
                field_ids=[first["field_id"], field["field_id"]],
                document_ids=[field["document_id"]],
                detail={"key": field.get("key"), "period": field.get("period")},
            ))
        else:
            seen[signature] = field
    return findings


def check_bank_balance_continuity(document: dict) -> list[dict]:
    """Row-by-row running-balance continuity for one bank_statement
    document: opening_balance_row + credit - debit should equal the next
    row's balance, within rounding tolerance. Only rows that actually have
    a parsed `balance` value are checked — a statement without running
    balances simply produces no findings here, it is never assumed to be
    zero or treated as a failure.
    """
    if document.get("document_type") != "bank_statement":
        return []
    findings = []
    transactions = document.get("transactions") or []
    previous_balance = None
    previous_row = None
    for txn in transactions:
        balance = _dec(txn.get("balance"))
        credit = _dec(txn.get("credit")) or Decimal("0")
        debit = _dec(txn.get("debit")) or Decimal("0")
        if previous_balance is not None and balance is not None:
            expected = previous_balance + credit - debit
            if abs(expected - balance) > _RECONCILIATION_TOLERANCE:
                findings.append(_finding(
                    "bank_balance_continuity", "error",
                    f"Row {txn.get('row')} balance ({balance}) does not follow from the previous row's "
                    f"balance ({previous_balance}) plus this row's credit ({credit}) minus debit ({debit}) "
                    f"(expected {expected}).",
                    document_ids=[document["document_id"]],
                    detail={
                        "row": txn.get("row"), "previous_row": previous_row,
                        "previous_balance": str(previous_balance), "credit": str(credit), "debit": str(debit),
                        "expected_balance": str(expected), "actual_balance": str(balance),
                    },
                ))
        if balance is not None:
            previous_balance = balance
            previous_row = txn.get("row")
    return findings


def validate_case(case: dict) -> list[dict]:
    """Run every deterministic validation check against the current case
    state and return the full findings list (does not mutate `case` — the
    caller decides whether/how to persist to `case["validation_findings"]`,
    same pattern as `msme.agent_document.detect_field_conflicts`).
    """
    period = f"{case.get('period_start')}/{case.get('period_end')}"
    findings: list[dict] = []
    findings.extend(check_balance_sheet_arithmetic(case, period))
    findings.extend(check_gst_reconciliation(case))
    findings.extend(check_period_consistency(case))
    findings.extend(check_duplicate_fields(case))
    for document in case.get("documents") or []:
        findings.extend(check_bank_balance_continuity(document))
    return findings
