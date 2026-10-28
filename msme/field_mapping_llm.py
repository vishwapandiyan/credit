"""LLM-assisted proposal for AMBIGUOUS field labels only.

This module is consulted only after `msme.normalization.map_label_to_field`
has already failed to find a deterministic alias match. It never runs for
a label that already matched — a confident deterministic match can never
be overridden by a model proposal (mirrors the same principle already
enforced in `msme/agent_planner.py::resolve_plan` for officer-chat intent:
a deterministic result wins; the model only fills gaps the deterministic
layer could not resolve).

Every proposal is validated against `msme.field_registry.REGISTRY_FIELD_IDS`
before it is ever used. A proposal naming a field_id that is not in the
registry is rejected outright — the model cannot invent a new canonical
concept, and it cannot merge two registry concepts the registry itself
keeps separate (e.g. it is given the full list of real field_ids and their
accounting meaning, which already documents `is_distinct_from` boundaries
in prose, but the hard enforcement is the registry membership check here,
not the prompt wording).

If no LLM provider is configured, or the call fails, or the response can't
be parsed, or the proposed field_id isn't real: the label stays unmapped.
This module never fabricates a mapping to avoid returning "ambiguous".
"""

from __future__ import annotations

import json
import re

from msme.field_registry import REGISTRY, REGISTRY_FIELD_IDS
from msme.normalization import FieldMapping, validate_field_id

MIN_LLM_PROPOSAL_CONFIDENCE = 0.6


def _registry_catalog_for_prompt() -> str:
    lines = []
    for field_id, definition in sorted(REGISTRY.items()):
        lines.append(f"- {field_id}: {definition.accounting_meaning}")
    return "\n".join(lines)


def propose_field_mapping(
    raw_label: str,
    document_type: str | None = None,
    context_value: str | None = None,
) -> FieldMapping:
    """Ask the LLM to propose ONE canonical field_id for an unmapped raw
    label, or to say it cannot be confidently resolved. The proposal is
    validated against the registry before being returned; an invalid or
    low-confidence proposal is returned as unmapped/ambiguous, never
    silently substituted with a guess.
    """
    try:
        from langchain_core.messages import HumanMessage, SystemMessage
        from config import _get_llm_with_fallback, normalize_llm_content
    except Exception:
        return FieldMapping(None, 0.0, "unmapped", None)

    catalog = _registry_catalog_for_prompt()
    prompt = (
        "A financial document extraction pipeline found a labeled figure it could not match "
        "to any known canonical field using exact alias matching. Decide whether this label "
        "clearly corresponds to EXACTLY ONE of the canonical fields below, or whether it is "
        "ambiguous / a different concept entirely.\n\n"
        f"Raw label: {raw_label!r}\n"
        f"Document type: {document_type or 'unknown'}\n"
        f"Associated value (context only, do not use it to decide the mapping): {context_value!r}\n\n"
        "Canonical fields (field_id: accounting meaning):\n"
        f"{catalog}\n\n"
        "Rules:\n"
        "- Only propose a field_id from the exact list above. Never invent a new one.\n"
        "- Distinct concepts must stay distinct: gross sales, net sales, GST-return taxable "
        "turnover, and bank credits are NEVER the same field even if the label sounds similar. "
        "If you are not highly confident which single canonical field this is, say so.\n"
        "- If the label could plausibly be more than one canonical field, or doesn't match any "
        "of them well, respond with field_id null and a confidence of 0.\n\n"
        'Reply with JSON only, no prose: {"field_id": "<one of the ids above, or null>", '
        '"confidence": <0.0-1.0>, "reason": "<one sentence>"}'
    )
    try:
        llm = _get_llm_with_fallback(temperature=0.0)
        response = llm.invoke([
            SystemMessage(content="You classify financial field labels into a fixed registry. You never invent new field ids."),
            HumanMessage(content=prompt),
        ])
        text = normalize_llm_content(response)
    except Exception:
        return FieldMapping(None, 0.0, "unmapped", None)

    match = re.search(r"\{.*\}", text, re.DOTALL)
    if not match:
        return FieldMapping(None, 0.0, "unmapped", None)
    try:
        payload = json.loads(match.group(0))
    except json.JSONDecodeError:
        return FieldMapping(None, 0.0, "unmapped", None)

    proposed_id = payload.get("field_id")
    try:
        confidence = float(payload.get("confidence") or 0.0)
    except (TypeError, ValueError):
        confidence = 0.0

    if not proposed_id or not validate_field_id(proposed_id):
        # Either the model declined, or it named something outside the
        # registry — both are treated identically: stays unmapped.
        return FieldMapping(None, 0.0, "ambiguous" if proposed_id else "unmapped", None)

    if confidence < MIN_LLM_PROPOSAL_CONFIDENCE:
        return FieldMapping(None, confidence, "ambiguous", None)

    return FieldMapping(proposed_id, confidence, "llm_proposed", raw_label.strip().lower())
