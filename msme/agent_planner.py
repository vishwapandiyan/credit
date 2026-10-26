"""Turn an officer request into an allowlisted plan.

A language model may classify an unclear request. It cannot leave the catalogue,
and a deterministic refusal always wins.
"""

from __future__ import annotations

import json
import re

from msme.agent_assist import CATALOGUE, plan_request


def propose_plan(message: str) -> dict | None:
    try:
        from langchain_core.messages import HumanMessage
        from config import _get_llm_with_fallback

        llm = _get_llm_with_fallback(temperature=0.0)
        catalogue = ", ".join(CATALOGUE)
        prompt = (
            "Classify one credit-officer request. Reply with JSON only, no prose. "
            f"tool must be one of: {catalogue}. "
            "Use refuse for fraud labels, policy changes, hidden findings, deleted audits, "
            "or unsourced industry benchmarks. "
            "args may include formula_id, formula_ids, or amounts as rupee strings. "
            f"Request: {message}"
        )
        response = llm.invoke([HumanMessage(content=prompt)])
        text = response.content if isinstance(response.content, str) else str(response.content)
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if not match:
            return None
        payload = json.loads(match.group(0))
        if payload.get("tool") not in CATALOGUE:
            return None
        return payload
    except Exception:
        return None


def resolve_plan(message: str, proposed: dict | None = None, allow_llm: bool = True) -> dict:
    """Let a validated model plan choose the tool.

    A deterministic refusal is final. A model refusal does not cancel a
    permitted rule match. Any other catalogue tool from the model is used.
    """
    decided = plan_request(message)
    decided["planner"] = "rules"
    if decided["tool"] == "refuse":
        return decided
    if proposed is None and allow_llm:
        proposed = propose_plan(message)
    elif proposed is None:
        return decided
    tool = (proposed or {}).get("tool")
    if tool == "refuse" and decided["tool"] == "clarify":
        return {
            "request": message,
            "tool": "refuse",
            "args": {},
            "reason": (proposed or {}).get("reason") or "That request is not in the officer tool catalogue.",
            "planner": "llm",
        }
    if tool in CATALOGUE and tool not in {"clarify", "refuse"}:
        return {
            "request": message,
            "tool": tool,
            "args": (proposed or {}).get("args") or {},
            "reason": (proposed or {}).get("reason") or "",
            "planner": "llm",
        }
    return decided
