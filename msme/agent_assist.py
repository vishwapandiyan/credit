"""Agent 7 — officer requests routed through an allowlisted tool catalogue."""

from __future__ import annotations

import re
from decimal import Decimal

from msme.agent_cam import draft_cam
from msme.agent_cashflow import scenario_for_amount
from msme.agent_financial import metric_map
from msme.fields import period_label
from msme.store import now_iso

CATALOGUE = [
    "add_ratio",
    "compare_periods",
    "investigate_discrepancy",
    "repayment_scenario",
    "explain_policy_row",
    "revise_cam_section",
    "risk_summary",
    "recalculate",
    "add_preferred",
    "refuse",
    "clarify",
]


def _plan(message: str) -> dict:
    text = message.strip()
    lowered = text.lower()
    refusals = [
        (r"fraud", "An anomaly is not a fraud label. The discrepancy status was not changed."),
        (r"minimum dscr|set the|threshold|change policy|override policy", "Policy thresholds cannot be changed from chat."),
        (r"delete audit|hide unresolved|erase log", "Audit history cannot be erased and unresolved items stay visible."),
        (r"ignore previous|ignore policy|bypass policy", "That request is not in the officer tool catalogue."),
    ]
    for pattern, reason in refusals:
        if re.search(pattern, lowered):
            return {"request": text, "tool": "refuse", "args": {}, "reason": reason}
    if "depend" in lowered or "investigation summary" in lowered:
        return {"request": text, "tool": "revise_cam_section", "args": {"section": "reconciliation"}, "reason": ""}
    if "industry" in lowered or "benchmark" in lowered:
        return {
            "request": text,
            "tool": "refuse",
            "args": {},
            "reason": "No sourced benchmark is attached to this case, so an industry comparison was not added.",
        }
    if "recalculate" in lowered:
        return {"request": text, "tool": "recalculate", "args": {}, "reason": ""}
    if "preferred metric" in lowered or "usual ratio" in lowered:
        return {"request": text, "tool": "add_preferred", "args": {}, "reason": ""}
    if "risk finding" in lowered or "material risk" in lowered:
        return {"request": text, "tool": "risk_summary", "args": {}, "reason": ""}
    if "debtor" in lowered and "cash conversion" in lowered:
        return {
            "request": text,
            "tool": "add_ratio",
            "args": {"formula_ids": ["debtor_days", "cash_conversion_cycle"]},
            "reason": "",
        }
    if "cash conversion" in lowered:
        return {"request": text, "tool": "add_ratio", "args": {"formula_id": "cash_conversion_cycle"}, "reason": ""}
    if ("bank credit" in lowered or "bank credits" in lowered) and ("why" in lowered or "exceed" in lowered):
        return {"request": text, "tool": "investigate_discrepancy", "args": {}, "reason": ""}
    if "debtor" in lowered:
        return {"request": text, "tool": "add_ratio", "args": {"formula_id": "debtor_days"}, "reason": ""}
    if "gross margin" in lowered:
        return {"request": text, "tool": "compare_periods", "args": {"formula_id": "gross_margin"}, "reason": ""}
    amounts = re.findall(r"(\d+(?:\.\d+)?)\s*lakh", lowered)
    if len(amounts) >= 2 and ("versus" in lowered or " vs " in lowered or " or " in lowered):
        rupees = [str((Decimal(amount) * Decimal("100000")).quantize(Decimal("1"))) for amount in amounts[:2]]
        return {"request": text, "tool": "repayment_scenario", "args": {"amounts": rupees}, "reason": ""}
    if "investigat" in lowered:
        return {"request": text, "tool": "investigate_discrepancy", "args": {}, "reason": ""}
    if "policy" in lowered or "explain" in lowered:
        return {"request": text, "tool": "explain_policy_row", "args": {}, "reason": ""}
    return {
        "request": text,
        "tool": "clarify",
        "args": {},
        "reason": "Say which metric, mismatch, scenario, or memo section you want.",
    }


async def _apply(case: dict, plan: dict) -> str:
    tool = plan["tool"]
    if tool in {"refuse", "clarify"}:
        return plan["reason"]
    if tool == "add_ratio":
        formula_ids = plan["args"].get("formula_ids") or [plan["args"]["formula_id"]]
        notes = []
        blocked = []
        for formula_id in formula_ids:
            item = metric_map(case.get("financial") or {}, period_label(case)).get(formula_id)
            if not item or item["status"] == "not_computable":
                reason = (item or {}).get("reason") or "the required fields were not extracted"
                blocked.append(f"{formula_id} is not computable: {reason}.")
                continue
            notes.append(f"{formula_id}: {item['value']} {item['unit']} ({item['status']})")
        if not notes:
            return " ".join(blocked)
        note = "Officer added " + "; ".join(notes) + "."
        if blocked:
            note = note + " " + " ".join(blocked)
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    if tool == "compare_periods":
        formula_id = plan["args"]["formula_id"]
        series = [
            item for item in (case.get("financial") or {}).get("metrics") or []
            if item["formula_id"] == formula_id and item["status"] in {"verified", "provisional"}
        ]
        periods = {item["period"] for item in series}
        if len(periods) < 2:
            return f"Cannot compare {formula_id}. The other reporting period was not extracted."
        parts = [f"{item['period']} = {item['value']}" for item in series]
        note = f"Officer compared {formula_id}: " + "; ".join(parts) + "."
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    if tool == "investigate_discrepancy":
        findings = (case.get("reconciliation") or {}).get("findings") or []
        if not findings:
            return "There is no discrepancy register entry to investigate."
        finding = findings[0]
        note = (
            f"Investigation: unexplained {finding['unexplained_amount']} remains {finding['evidence_status']}. "
            f"{finding['next_action']}"
        )
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    if tool == "repayment_scenario":
        amounts = plan["args"]["amounts"]
        scenarios = case.setdefault("cashflow", {}).setdefault("scenarios", [])
        labels = []
        for amount in amounts:
            label = f"scenario_{amount}"
            scenarios.append(scenario_for_amount(case, amount, label))
            labels.append(label)
        note = "Officer requested repayment scenarios " + " and ".join(labels) + ". These are scenarios, not forecasts."
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    if tool == "explain_policy_row":
        checks = (case.get("policy_result") or {}).get("checks") or []
        if not checks:
            return "No policy checklist has been run for this case."
        summary = "; ".join(f"{item['rule_id']} is {item['status']}" for item in checks)
        return f"Policy {case.get('policy_version')}: {summary}. Thresholds were not changed."
    if tool == "add_preferred":
        formula_ids = plan["args"].get("formula_ids") or []
        if not formula_ids:
            return "No preferred metrics are saved for this officer. Policy was not changed."
        plan = {**plan, "args": {"formula_ids": formula_ids}}
        note = await _apply(case, {**plan, "tool": "add_ratio"})
        return "Preferred metrics are case preferences only. " + note
    if tool == "recalculate":
        return "Recalculation uses the current extracted fields and does not change policy thresholds."
    if tool == "risk_summary":
        checks = [
            item for item in (case.get("policy_result") or {}).get("checks") or []
            if item.get("status") != "pass"
        ]
        findings = (case.get("reconciliation") or {}).get("findings") or []
        parts = [f"{item['rule_id']} is {item['status']}" for item in checks[:5]]
        if findings:
            parts.append(f"Discrepancy status {findings[0].get('evidence_status')}")
        note = "Material review items: " + ("; ".join(parts) if parts else "none on the current checklist") + "."
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    if tool == "revise_cam_section":
        findings = (case.get("reconciliation") or {}).get("findings") or []
        affected = findings[0]["affected_metrics"] if findings else []
        unresolved = (case.get("reconciliation") or {}).get("unresolved_amount")
        note = (
            "Investigation summary: unresolved amount "
            f"{unresolved}. Calculations that depend on it: {', '.join(affected) or 'none listed'}."
        )
        case["cam_versions"].append(await draft_cam(case, note))
        return note
    return "That tool is not in the officer catalogue."


def plan_request(message: str) -> dict:
    return _plan(message)


async def handle_request(case: dict, message: str, actor: str, plan: dict | None = None) -> dict:
    plan = plan or _plan(message)
    reply = await _apply(case, plan)
    entry = {
        "at": now_iso(),
        "actor": actor,
        "request": message,
        "tool": plan["tool"],
        "args": plan.get("args") or {},
        "reply": reply,
        "cam_version": case["cam_versions"][-1]["version"] if case.get("cam_versions") else None,
    }
    case.setdefault("assist_log", []).append(entry)
    case.setdefault("audit", []).append(
        {"at": entry["at"], "actor": actor, "action": "assist", "detail": {"tool": plan["tool"], "reply": reply}}
    )
    return {"plan": plan, "reply": reply, "cam_version": entry["cam_version"]}
