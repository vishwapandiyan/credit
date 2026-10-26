"""Shared agent envelope. Business payloads stay on the same object."""

from __future__ import annotations

REQUIRED_ENVELOPE = ("agent_name", "status", "case_id", "task_id", "created_at")


def stamp_result(result: dict, case: dict, task_id: str, created_at: str) -> dict:
    result["case_id"] = case.get("case_id")
    result["task_id"] = task_id
    result["reporting_period"] = f"{case.get('period_start')}/{case.get('period_end')}"
    result["policy_version"] = case.get("policy_version")
    result.setdefault("errors", [])
    result.setdefault("source_refs", [])
    result["requires_human_review"] = bool(result.get("review_required"))
    result["created_at"] = created_at
    return result


def envelope_errors(result: dict) -> list[str]:
    if not isinstance(result, dict):
        return ["Agent result was not an object"]
    return [f"Missing {key}" for key in REQUIRED_ENVELOPE if key not in result]
