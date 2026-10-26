"""Shared field lookup for the analysis agents."""

from __future__ import annotations

USABLE = {"verified", "provisional", "extracted_zero"}


def period_label(case: dict) -> str:
    return f"{case.get('period_start')}/{case.get('period_end')}"


def matching_fields(case: dict, key: str, period: str | None = None) -> list[dict]:
    found = []
    for field in case.get("fields") or []:
        if field.get("key") != key or field.get("status") not in USABLE:
            continue
        if period and field.get("period") not in {period, None, ""}:
            continue
        found.append(field)
    return found


def read_field(case: dict, key: str, period: str | None = None):
    found = matching_fields(case, key, period)
    if not found:
        return None, [], "not_available"
    verified = [field for field in found if field["status"] in {"verified", "extracted_zero"}]
    pool = verified or found
    values = {str(field.get("value")) for field in pool}
    refs = [field["field_id"] for field in pool]
    if len(values) > 1:
        return None, refs, "conflict"
    chosen = pool[-1]
    return chosen.get("value"), [chosen["field_id"]], chosen["status"]


def periods_in(case: dict) -> list[str]:
    seen = []
    for field in case.get("fields") or []:
        period = field.get("period")
        if period and period not in seen:
            seen.append(period)
    if not seen:
        seen.append(period_label(case))
    return seen
