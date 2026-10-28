"""
The two places a model earns its keep on the configuration screen.

Everything else there is deterministic on purpose: thresholds are arithmetic,
the impact replay is arithmetic over stored cases, and the per-setting
explanations are authored copy that cannot drift from the code. A model is
used here for exactly two jobs it is actually better at than Python:

  1. `summarise_changes` — turning a set of computed consequences into one
     short paragraph an officer can read. The facts are supplied; the model
     only phrases them. It is never asked what the impact is.

  2. `draft_policy` — turning a plain-language lending instruction into a
     structured rule document. This is a genuine translation task with no
     closed-form solution. The output is then validated against the real
     formula registry and lands as a draft that a human must activate, so a
     model hallucinating a rule cannot reach a live application.

Both results are cached by input hash, so re-opening a panel or nudging a
slider back and forth costs nothing.
"""

from __future__ import annotations

import hashlib
import json

from langchain_core.messages import HumanMessage, SystemMessage

from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content

_SUMMARY_CACHE: dict[str, dict] = {}
_DRAFT_CACHE: dict[str, dict] = {}


def _fingerprint(payload) -> str:
    blob = json.dumps(payload, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------------------
# 1. Plain-language summary of a pending threshold change
# ---------------------------------------------------------------------------


async def summarise_changes(affected: dict, impact: dict | None) -> dict:
    """
    Describe, in plain language, what a pending configuration change will do.

    The model receives only facts already computed in Python: which settings
    moved and in which direction, which policy checks were re-thresholded,
    which agents read them, and what the replay over stored cases produced. It
    is explicitly told not to invent figures, because every figure it needs is
    already in the prompt.
    """
    moved = affected.get("changed_knobs") or []
    if not moved:
        return {"summary": None, "source": "none", "cached": False}

    key = _fingerprint({"moved": moved, "impact": impact})
    if key in _SUMMARY_CACHE:
        return {**_SUMMARY_CACHE[key], "cached": True}

    lines = ["Settings changed:"]
    for knob in moved:
        lines.append(
            f"- {knob['label']}: {knob['from']} to {knob['to']} "
            f"({'stricter' if knob.get('stricter') else 'more lenient'})"
        )

    checks = affected.get("checks") or []
    if checks:
        lines.append("\nPolicy checks re-thresholded:")
        for check in checks:
            if check.get("threshold_to"):
                lines.append(
                    f"- {check['rule_id']} ({check.get('severity')}): "
                    f"{check.get('operator')} {check.get('threshold_from')} becomes "
                    f"{check.get('operator')} {check.get('threshold_to')}"
                )
            else:
                lines.append(f"- {check['rule_id']}: may stop being computable")

    agents = affected.get("agents") or []
    if agents:
        lines.append("\nAgents that read these settings: "
                     + ", ".join(a.get("label", a.get("name", "")) for a in agents))

    if impact:
        lines.append(
            f"\nReplay over {impact.get('cases_considered', 0)} already-appraised cases: "
            f"{impact.get('cases_changed', 0)} would come out differently "
            f"({impact['totals'].get('decision_changes', 0)} recommendations, "
            f"{impact['totals'].get('grade_changes', 0)} grades, "
            f"{impact['totals'].get('amount_changes', 0)} amounts). "
            f"Net sanctionable movement: {impact.get('net_amount_change', 0)} rupees."
        )
        for change in (impact.get("changes") or [])[:5]:
            bits = [change.get("business_name") or change.get("case_id")]
            if change.get("decision_to"):
                bits.append(f"{change.get('decision_from')} to {change.get('decision_to')}")
            if change.get("grade_to"):
                bits.append(f"grade {change.get('grade_from')} to {change.get('grade_to')}")
            lines.append(f"- {'; '.join(str(b) for b in bits)}")

    prompt = (
        "An NBFC credit administrator is about to change the lending thresholds the "
        "underwriting agents use. Here is exactly what the system computed:\n\n"
        + "\n".join(lines)
        + "\n\nWrite a short briefing for the credit officer who will live with this change. "
        "Three or four sentences, plain English, no bullet points, no headings. Cover: what "
        "this makes the agents do differently, who it affects in practice (which kind of "
        "applicant gains or loses), and the one risk or trade-off worth watching. "
        "Use only the figures above — do not invent numbers, percentages or case names. "
        "Do not recommend whether to apply the change; the administrator decides. "
        "Do not say 'this change' more than once."
    )

    try:
        response = await llm_invoke_with_retry(get_master_llm(), [
            SystemMessage(content=(
                "You brief credit officers on lending policy changes. You are precise, "
                "concrete and brief. You never invent figures."
            )),
            HumanMessage(content=prompt),
        ])
        result = {"summary": normalize_llm_content(response).strip(), "source": "model"}
        _SUMMARY_CACHE[key] = result
        return {**result, "cached": False}
    except Exception as exc:
        # Not cached, so a retry works once a rate limit clears. The computed
        # impact is already on screen regardless — this is narration, not data.
        return {
            "summary": None,
            "source": "unavailable",
            "error": f"Summary unavailable ({exc.__class__.__name__}). "
                     "The computed impact above is unaffected.",
            "cached": False,
        }


# ---------------------------------------------------------------------------
# 2. Draft a policy document from a plain-language instruction
# ---------------------------------------------------------------------------

_POLICY_SYSTEM = """You write credit policy documents for an Indian NBFC's MSME \
underwriting engine. You emit YAML only — no prose, no markdown fences, no commentary.

The engine executes your document deterministically. It computes financial metrics \
itself and your rules only state the line each metric must clear. You cannot define \
new arithmetic, and you must not invent metric names.

Required shape:

policy_version: <slug, letters/numbers/underscore/dash only, must be new>
facility: <working_capital | term_loan | equipment | invoice_finance>
materiality:
  unresolved_to_sales: "<decimal fraction, e.g. 0.05>"
required_documents:
  - <one or more of: bank_statement, gst_return, itr, financial_statement, debt_schedule, sales_invoice, receipt, bureau_report>
rules:
  - id: <short_snake_case_id>
    description: <one sentence an officer will read on the case file>
    metric: <EXACTLY one of the allowed metric names>
    formula_id: <the same metric name>
    operator: <one of >=, <=, >, <>
    threshold: "<a number as a quoted string>"
    severity: <fail | warning | exception>

severity meanings, which you must respect:
- fail      : a hard gate. Failing it stops any amount being recommended.
- warning   : noted, grades the file down, does not stop sizing.
- exception : flagged for officer attention, typically for reconciliation gaps.

Use `fail` sparingly — only for genuine credit gates such as debt service cover. \
Default to `warning` when unsure."""


async def draft_policy(instruction: str, metrics: list[str], existing_versions: list[str]) -> dict:
    """
    Translate a lending instruction into a candidate policy document.

    The allowed metric names are supplied in the prompt, and the result is
    validated against the same registry afterwards, so a rule naming a metric
    the engine cannot compute is rejected rather than stored. The document is
    returned for review; nothing is saved or activated here.
    """
    instruction = (instruction or "").strip()
    if not instruction:
        return {"yaml_text": None, "source": "none", "error": "Describe the policy you want."}

    key = _fingerprint({"instruction": instruction, "metrics": len(metrics)})
    if key in _DRAFT_CACHE:
        return {**_DRAFT_CACHE[key], "cached": True}

    # The full registry is 64 names and most are irrelevant to a policy gate,
    # but truncating risks the model inventing one. Send them all; it is a few
    # hundred tokens once per draft.
    prompt = (
        f"Allowed metric names (use these exactly, nothing else):\n{', '.join(metrics)}\n\n"
        f"policy_version values already in use (choose something different):\n"
        f"{', '.join(existing_versions) or 'none'}\n\n"
        f"Write the policy document for this instruction:\n\n{instruction}\n\n"
        "Emit YAML only."
    )

    try:
        response = await llm_invoke_with_retry(get_master_llm(), [
            SystemMessage(content=_POLICY_SYSTEM),
            HumanMessage(content=prompt),
        ])
        text = normalize_llm_content(response).strip()

        # Models wrap YAML in fences despite being told not to.
        if text.startswith("```"):
            lines = [ln for ln in text.splitlines() if not ln.strip().startswith("```")]
            text = "\n".join(lines).strip()

        result = {"yaml_text": text, "source": "model"}
        _DRAFT_CACHE[key] = result
        return {**result, "cached": False}
    except Exception as exc:
        return {
            "yaml_text": None,
            "source": "unavailable",
            "error": f"Drafting unavailable ({exc.__class__.__name__}). "
                     "You can still write or upload the document yourself.",
        }
