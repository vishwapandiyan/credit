"""
The lender's risk appetite, as data.

Every number that decides an outcome on this desk used to be a literal buried
in an agent module: the 1.25 debt-service floor in a YAML rule, the 3.5x and 3x
working-capital multiples inside agent_cam's branches, the 70% bank-statement
coverage gate inside agent_cashflow, and the A/B/C/D grade bands which existed
only in the React component that drew them. Changing the lender's appetite
meant editing five files, and nothing recorded which numbers a given case had
actually been judged against.

This module turns those into one registry with three named templates plus a
custom slot, persists the active choice, and — importantly — snapshots the
resolved values onto each case when its analysis starts. A case appraised in
March under a conservative profile keeps those numbers forever, even after the
desk moves to a growth profile in April.

Two design rules hold this together:

1. `balanced` is bit-identical to the behaviour that existed before this module.
   Every default below was read off the previous hardcoded literal. A desk that
   never opens the configuration screen sees no change whatsoever.

2. Nothing here is an LLM call. The effect of raising a debt-service floor is
   arithmetic, not an opinion, so the impact copy is authored and the impact
   *preview* is a real recomputation against stored cases. The single place a
   model earns its keep is reviewing a hand-built custom profile for internal
   contradictions, because that combination is novel by definition and cannot
   be pre-written. That is `review_profile`, and it runs only when asked.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, asdict
from decimal import Decimal

from msme.store import get_store, now_iso


# ---------------------------------------------------------------------------
# The knobs
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class Knob:
    key: str
    label: str
    group: str
    #: "ratio" renders as 1.25, "multiple" as 3.5x, "percent" as 5%
    unit: str
    default: float
    minimum: float
    maximum: float
    step: float
    #: Which way strictness moves. "up" = raising this tightens lending.
    stricter: str
    #: Plain-language consequence of moving it. Authored, not generated.
    raising: str
    lowering: str
    #: What downstream the officer will see move.
    affects: tuple[str, ...]
    #: One line on why the default is the default.
    rationale: str


KNOBS: tuple[Knob, ...] = (
    Knob(
        key="min_dscr",
        label="Debt service cover floor",
        group="Repayment capacity",
        unit="ratio",
        default=1.25,
        minimum=1.00,
        maximum=2.00,
        step=0.05,
        stricter="up",
        raising="Fewer cases clear. A business needs more surplus cash above its "
                "existing repayments before this desk will size a facility at all.",
        lowering="More cases clear, including businesses whose cash only just covers "
                 "what they already owe. Default risk rises with it.",
        affects=("The hard policy check", "Whether an amount is sized at all", "Credit grade"),
        rationale="1.25 means operating cash covers debt service 1.25 times over, "
                  "the common floor for working-capital facilities.",
    ),
    Knob(
        key="min_current_ratio",
        label="Current ratio floor",
        group="Balance sheet",
        unit="ratio",
        default=1.20,
        minimum=0.80,
        maximum=2.50,
        step=0.05,
        stricter="up",
        raising="More cases pick up a warning. Short-term assets must cover "
                "short-term dues by a wider margin.",
        lowering="Fewer warnings raised on thin working capital, so more cases reach "
                 "a clean recommendation.",
        affects=("A warning-level check", "Credit grade", "Whether the full lending multiple applies"),
        rationale="1.20 leaves a fifth of headroom over current liabilities.",
    ),
    Knob(
        key="unresolved_tolerance",
        label="Unexplained credit tolerance",
        group="Reconciliation",
        unit="percent",
        default=0.05,
        minimum=0.01,
        maximum=0.25,
        step=0.01,
        stricter="down",
        raising="More unexplained bank credits are accepted without an exception. "
                "Cash sales and informal receipts stop being flagged.",
        lowering="Tighter audit trail demanded. Any meaningful gap between banked "
                 "money and reported sales raises an exception.",
        affects=("The reconciliation exception", "Credit grade"),
        rationale="5% of reported sales is the usual materiality line for "
                  "unreconciled credits.",
    ),
    Knob(
        key="wc_multiple_clear",
        label="Lending multiple, all checks clear",
        group="Loan sizing",
        unit="multiple",
        default=3.5,
        minimum=2.0,
        maximum=6.0,
        step=0.1,
        stricter="down",
        raising="Larger facilities offered against the same cash flow. More requests "
                "are met in full instead of being capped.",
        lowering="Smaller facilities. More requests get capped below what was asked.",
        affects=("Sanctionable amount", "Eligibility ceiling", "Estimated EMI"),
        rationale="3.5 months of banked credits sits mid-band in the three-to-four "
                  "month working-capital convention.",
    ),
    Knob(
        key="wc_multiple_conditional",
        label="Lending multiple, with conditions",
        group="Loan sizing",
        unit="multiple",
        default=3.0,
        minimum=1.5,
        maximum=5.0,
        step=0.1,
        stricter="down",
        raising="A case carrying unresolved warnings is sized closer to a clean one, "
                "narrowing the penalty for an imperfect file.",
        lowering="Warnings cost the borrower more. The gap between a clean file and a "
                 "flagged one widens.",
        affects=("Sanctionable amount on approve-with-conditions", "Estimated EMI"),
        rationale="3.0 applies a half-month haircut against the clean multiple.",
    ),
    Knob(
        key="min_statement_coverage",
        label="Bank statement months needed",
        group="Data sufficiency",
        unit="percent",
        default=0.70,
        minimum=0.50,
        maximum=1.00,
        step=0.05,
        stricter="up",
        raising="More cases stall for documents. Debt service cover is not computed "
                "from a patchy statement, so the file returns for more months.",
        lowering="Thinner statements accepted. Debt service cover gets computed from "
                 "fewer months, which makes it less reliable.",
        affects=("Whether debt service cover is computable", "Document requests", "Case status"),
        rationale="70% of the expected months is enough to compute debt service with "
                  "reasonable confidence.",
    ),
    Knob(
        key="grade_band_a",
        label="Grade A threshold",
        group="Grading",
        unit="percent",
        default=0.90,
        minimum=0.60,
        maximum=1.00,
        step=0.05,
        stricter="up",
        raising="Grade A becomes rarer.",
        lowering="More files reach grade A.",
        affects=("Credit grade",),
        rationale="90% of policy checks passing.",
    ),
    Knob(
        key="grade_band_b",
        label="Grade B threshold",
        group="Grading",
        unit="percent",
        default=0.70,
        minimum=0.40,
        maximum=0.95,
        step=0.05,
        stricter="up",
        raising="Grade B becomes rarer; more files fall to C.",
        lowering="More files reach grade B.",
        affects=("Credit grade",),
        rationale="70% of policy checks passing.",
    ),
    Knob(
        key="grade_band_c",
        label="Grade C threshold",
        group="Grading",
        unit="percent",
        default=0.50,
        minimum=0.20,
        maximum=0.90,
        step=0.05,
        stricter="up",
        raising="More files fall to grade D.",
        lowering="Grade D becomes rarer.",
        affects=("Credit grade",),
        rationale="50% of policy checks passing.",
    ),
)

KNOB_BY_KEY: dict[str, Knob] = {knob.key: knob for knob in KNOBS}

#: Which policy rule in the YAML each threshold knob drives.
RULE_KNOB: dict[str, str] = {
    "min_dscr": "min_dscr",
    "min_current_ratio": "min_current_ratio",
    "unresolved_mismatch": "unresolved_tolerance",
}

GROUP_ORDER: tuple[str, ...] = (
    "Repayment capacity",
    "Balance sheet",
    "Reconciliation",
    "Loan sizing",
    "Data sufficiency",
    "Grading",
)


# ---------------------------------------------------------------------------
# Templates
# ---------------------------------------------------------------------------

DEFAULTS: dict[str, float] = {knob.key: knob.default for knob in KNOBS}

TEMPLATES: dict[str, dict] = {
    "conservative": {
        "id": "conservative",
        "name": "Conservative",
        "summary": "Protects the book. Lends less, asks for more evidence, and "
                   "treats any unresolved figure as a reason to pause.",
        "posture": "Expect a lower approval rate and smaller facilities. Suited to a "
                   "tightening cycle or an unseasoned portfolio.",
        "values": {
            "min_dscr": 1.50,
            "min_current_ratio": 1.40,
            "unresolved_tolerance": 0.03,
            "wc_multiple_clear": 3.0,
            "wc_multiple_conditional": 2.5,
            "min_statement_coverage": 0.85,
            "grade_band_a": 0.95,
            "grade_band_b": 0.80,
            "grade_band_c": 0.60,
        },
    },
    "balanced": {
        "id": "balanced",
        "name": "Balanced",
        "summary": "The standard working-capital settings this desk has been running. "
                   "Industry-conventional on every number.",
        "posture": "The baseline. Nothing is loosened or tightened against convention.",
        "values": dict(DEFAULTS),
    },
    "growth": {
        "id": "growth",
        "name": "Growth",
        "summary": "Chases volume. Lends more against the same cash flow and tolerates "
                   "a thinner paper trail.",
        "posture": "Expect a higher approval rate, larger facilities, and more cases "
                   "carrying conditions. Only viable with active monitoring.",
        "values": {
            "min_dscr": 1.10,
            "min_current_ratio": 1.00,
            "unresolved_tolerance": 0.10,
            "wc_multiple_clear": 4.5,
            "wc_multiple_conditional": 3.75,
            "min_statement_coverage": 0.60,
            "grade_band_a": 0.85,
            "grade_band_b": 0.60,
            "grade_band_c": 0.40,
        },
    },
}

TEMPLATE_ORDER: tuple[str, ...] = ("conservative", "balanced", "growth")


# ---------------------------------------------------------------------------
# Resolution and persistence
# ---------------------------------------------------------------------------


def _clamp(knob: Knob, raw) -> float:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return knob.default
    return max(knob.minimum, min(knob.maximum, value))


def resolve(values: dict | None) -> dict[str, float]:
    """Fill a partial set of knob values out to a complete, in-range profile."""
    supplied = values or {}
    return {knob.key: _clamp(knob, supplied.get(knob.key, knob.default)) for knob in KNOBS}


def matching_template(values: dict) -> str | None:
    """Which template a set of values corresponds to, if any."""
    resolved = resolve(values)
    for template_id in TEMPLATE_ORDER:
        candidate = resolve(TEMPLATES[template_id]["values"])
        if all(abs(resolved[key] - candidate[key]) < 1e-9 for key in DEFAULTS):
            return template_id
    return None


def default_profile() -> dict:
    return {
        "template": "balanced",
        "values": resolve(TEMPLATES["balanced"]["values"]),
        "updated_at": None,
        "updated_by": None,
    }


def active_profile() -> dict:
    """The profile new analyses will run under."""
    saved = get_store().get_risk_profile()
    if not saved:
        return default_profile()
    values = resolve(saved.get("values"))
    return {
        "template": saved.get("template") or matching_template(values) or "custom",
        "values": values,
        "updated_at": saved.get("updated_at"),
        "updated_by": saved.get("updated_by"),
    }


def save_profile(template: str, values: dict | None, actor: str) -> dict:
    """
    Persist the desk's choice.

    A named template always stores that template's canonical numbers, so
    selecting "Conservative" can never drift from what the card describes.
    Only "custom" carries hand-entered values.
    """
    if template in TEMPLATES:
        resolved = resolve(TEMPLATES[template]["values"])
        label = template
    else:
        resolved = resolve(values)
        # Hand-entered values that happen to land exactly on a template are
        # recorded as that template rather than as a custom profile.
        label = matching_template(resolved) or "custom"
    record = {
        "template": label,
        "values": resolved,
        "updated_at": now_iso(),
        "updated_by": actor,
    }
    get_store().save_risk_profile(record)
    return active_profile()


def profile_for_case(case: dict) -> dict[str, float]:
    """
    The numbers this case is judged against.

    A case that already carries a snapshot keeps it, so re-reading an old
    appraisal never silently re-scores it under today's appetite. Only a case
    that has never been analysed picks up the live profile.
    """
    snapshot = (case or {}).get("risk_profile")
    if isinstance(snapshot, dict) and snapshot.get("values"):
        return resolve(snapshot["values"])
    return active_profile()["values"]


def snapshot_onto_case(case: dict) -> dict:
    """Stamp the live profile onto a case at the start of its analysis."""
    profile = active_profile()
    case["risk_profile"] = {
        "template": profile["template"],
        "values": profile["values"],
        "stamped_at": now_iso(),
    }
    return case["risk_profile"]


def apply_profile_to_policy(policy: dict, values: dict[str, float]) -> dict:
    """
    Overlay the profile's thresholds onto a loaded policy document.

    The YAML stays the source of truth for rule *structure* — which metric,
    which operator, which severity. Only the threshold moves, so a profile can
    never invent or silence a rule.
    """
    adjusted = json.loads(json.dumps(policy, default=str))
    for rule in adjusted.get("rules") or []:
        knob_key = RULE_KNOB.get(rule.get("id"))
        if not knob_key:
            continue
        rule["threshold"] = _format_threshold(knob_key, values[knob_key])
    materiality = adjusted.setdefault("materiality", {})
    materiality["unresolved_to_sales"] = _format_threshold(
        "unresolved_tolerance", values["unresolved_tolerance"]
    )
    return adjusted


def _format_threshold(knob_key: str, value: float) -> str:
    """Thresholds are compared as Decimal, so keep them as exact strings."""
    knob = KNOB_BY_KEY[knob_key]
    places = 2 if knob.unit in {"ratio", "percent"} else 2
    return str(Decimal(str(round(value, places))))


def profile_fingerprint(values: dict) -> str:
    resolved = resolve(values)
    blob = json.dumps({k: round(v, 6) for k, v in sorted(resolved.items())})
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------------------
# Description for the UI
# ---------------------------------------------------------------------------


def knob_catalogue(values: dict[str, float]) -> list[dict]:
    """
    The knobs, each with its current value and what moving it does.

    All copy here is authored in this module. Nothing is model-generated, so
    the screen cannot drift from what the code actually does.
    """
    out = []
    for knob in KNOBS:
        current = values[knob.key]
        out.append({
            **{k: v for k, v in asdict(knob).items() if k != "affects"},
            "affects": list(knob.affects),
            "value": current,
            "is_default": abs(current - knob.default) < 1e-9,
            "deviation": _deviation_label(knob, current),
        })
    return out


def _deviation_label(knob: Knob, value: float) -> str | None:
    """How this value sits against the industry baseline."""
    if abs(value - knob.default) < 1e-9:
        return None
    higher = value > knob.default
    tighter = (knob.stricter == "up") == higher
    return "stricter than baseline" if tighter else "more lenient than baseline"


def grading_ladder(values: dict[str, float], rule_count: int) -> dict:
    """
    How the grade falls out of the policy checks — and, candidly, which grades
    a given rule count can actually reach.

    With three rules a pass rate can only be 0, 1/3, 2/3 or 1, so a 0.70 B
    threshold makes grade B unreachable: 2/3 is 0.667. That was true of the
    old frontend-only grading too, silently. The desk should see it.
    """
    bands = [
        ("A", values["grade_band_a"]),
        ("B", values["grade_band_b"]),
        ("C", values["grade_band_c"]),
    ]
    attainable = []
    if rule_count > 0:
        for passed in range(rule_count, -1, -1):
            rate = passed / rule_count
            attainable.append({
                "passed": passed,
                "of": rule_count,
                "rate": round(rate, 4),
                "grade": grade_for_rate(rate, values),
            })
    reachable = {row["grade"] for row in attainable}
    return {
        "bands": [{"grade": grade, "min_pass_rate": round(threshold, 4)} for grade, threshold in bands],
        "outcomes": attainable,
        "unreachable_grades": [g for g in ("A", "B", "C", "D") if g not in reachable],
        "rule_count": rule_count,
    }


def grade_for_rate(pass_rate: float, values: dict[str, float]) -> str:
    if pass_rate >= values["grade_band_a"]:
        return "A"
    if pass_rate >= values["grade_band_b"]:
        return "B"
    if pass_rate >= values["grade_band_c"]:
        return "C"
    return "D"


# ---------------------------------------------------------------------------
# Impact preview
# ---------------------------------------------------------------------------
#
# "What will be affected if I change this" is answered by replaying the cases
# already on the desk against the candidate numbers — not by asking a model to
# speculate. Every observed figure needed for the replay is already stored on
# each case (each policy check carries its own `observed` value, and cash flow
# carries average monthly credits and statement coverage), so the recomputation
# is exact arithmetic over real files.
#
# The replay deliberately mirrors the branch logic in msme/agent_cam.py. If
# that logic changes, this must change with it; the alternative — re-running
# the whole agent graph per case per slider move — would mean minutes of LLM
# calls to answer a question that is pure arithmetic.


def _recompute_checks(case: dict, values: dict[str, float]) -> list[dict] | None:
    """Re-evaluate a case's stored policy checks under candidate thresholds."""
    policy_result = case.get("policy_result") or {}
    checks = policy_result.get("checks") or []
    if not checks:
        return None

    coverage = ((case.get("cashflow") or {}).get("account_coverage") or {})
    coverage_ratio = coverage.get("coverage_ratio")
    statement_bar = values["min_statement_coverage"]

    replayed = []
    for check in checks:
        rule_id = check.get("rule_id")
        knob_key = RULE_KNOB.get(rule_id)
        operator = check.get("operator")
        severity = check.get("severity") or "fail"
        observed = check.get("observed")

        # Raising the statement bar can take debt service cover out of reach,
        # because the agent refuses to compute it from a patchy statement.
        starved = (
            check.get("formula_id") == "dscr_operating_cash_over_debt_service"
            and isinstance(coverage_ratio, (int, float))
            and coverage_ratio < statement_bar
        )

        if starved or observed in (None, "", "None"):
            status = "missing"
        elif knob_key is None:
            status = check.get("status") or "missing"
        else:
            try:
                passed = _compare(operator, Decimal(str(observed)), Decimal(str(values[knob_key])))
            except Exception:
                status = check.get("status") or "missing"
            else:
                status = "pass" if passed else severity
        replayed.append({"rule_id": rule_id, "status": status, "severity": severity})
    return replayed


def _compare(operator: str, left: Decimal, right: Decimal) -> bool:
    if operator == ">=":
        return left >= right
    if operator == "<=":
        return left <= right
    if operator == ">":
        return left > right
    if operator == "<":
        return left < right
    raise ValueError(operator)


def _outcome_and_amount(case: dict, checks: list[dict], values: dict[str, float]) -> tuple[str, int]:
    """
    Mirror of agent_cam's sizing branches. Returns (decision, amount).
    """
    failed_critical = [c for c in checks if c["status"] == "fail" and c["severity"] == "fail"]
    missing_critical = [c for c in checks if c["status"] == "missing" and c["severity"] == "fail"]
    passed = [c for c in checks if c["status"] == "pass"]

    requested = int(case.get("requested_amount") or 0)
    raw_avg = ((case.get("cashflow") or {}).get("average_monthly_credits"))
    try:
        avg = float(str(raw_avg).replace(",", "")) if raw_avg else 0.0
    except (TypeError, ValueError):
        avg = 0.0

    if failed_critical:
        return "REJECT", 0
    if missing_critical:
        return "FURTHER_REVIEW_REQUIRED", 0
    if len(passed) == len(checks):
        ceiling = int(avg * values["wc_multiple_clear"]) if avg > 0 else None
        return "APPROVE", min(requested, ceiling) if ceiling is not None else requested
    conservative = int(avg * values["wc_multiple_conditional"]) if avg > 0 else requested
    return "APPROVE_WITH_CONDITIONS", min(requested, conservative)


def simulate(values: dict | None) -> dict:
    """
    Replay every analysed case on the desk against a candidate profile.

    Reports only *changes*, because an officer deciding whether to tighten
    appetite needs to know what moves, not to re-read a list of what stays the
    same.
    """
    candidate = resolve(values)
    baseline = active_profile()["values"]
    cases = get_store().list_cases() or []
    store = get_store()

    considered = 0
    changed: list[dict] = []
    totals = {"decision_changes": 0, "grade_changes": 0, "amount_changes": 0}
    amount_delta = 0

    for summary in cases:
        case = store.get(summary.get("case_id"))
        if not case:
            continue
        replayed_new = _recompute_checks(case, candidate)
        replayed_old = _recompute_checks(case, baseline)
        if replayed_new is None or replayed_old is None:
            continue
        considered += 1

        new_decision, new_amount = _outcome_and_amount(case, replayed_new, candidate)
        old_decision, old_amount = _outcome_and_amount(case, replayed_old, baseline)

        new_rate = len([c for c in replayed_new if c["status"] == "pass"]) / len(replayed_new)
        old_rate = len([c for c in replayed_old if c["status"] == "pass"]) / len(replayed_old)
        new_grade = grade_for_rate(new_rate, candidate)
        old_grade = grade_for_rate(old_rate, baseline)

        decision_moved = new_decision != old_decision
        grade_moved = new_grade != old_grade
        amount_moved = new_amount != old_amount

        if decision_moved:
            totals["decision_changes"] += 1
        if grade_moved:
            totals["grade_changes"] += 1
        if amount_moved:
            totals["amount_changes"] += 1
            amount_delta += new_amount - old_amount

        if decision_moved or grade_moved or amount_moved:
            changed.append({
                "case_id": case.get("case_id"),
                "business_name": case.get("business_name"),
                "decision_from": old_decision if decision_moved else None,
                "decision_to": new_decision if decision_moved else None,
                "grade_from": old_grade if grade_moved else None,
                "grade_to": new_grade if grade_moved else None,
                "amount_from": old_amount if amount_moved else None,
                "amount_to": new_amount if amount_moved else None,
            })

    return {
        "cases_considered": considered,
        "cases_changed": len(changed),
        "totals": totals,
        "net_amount_change": amount_delta,
        "changes": changed[:12],
        "direction": _direction(candidate, baseline),
        "limitations": [
            "Replayed from each case's stored figures, not by re-running the agents.",
            "Lowering the statement-coverage bar cannot recover a debt service ratio "
            "that was never computed, so those cases show no change here even though "
            "a fresh analysis might compute one.",
            "Cases that were never analysed are excluded.",
        ],
    }


def _direction(candidate: dict[str, float], baseline: dict[str, float]) -> dict:
    """Net strictness movement, knob by knob."""
    stricter, looser = [], []
    for knob in KNOBS:
        delta = candidate[knob.key] - baseline[knob.key]
        if abs(delta) < 1e-9:
            continue
        tighter = (knob.stricter == "up") == (delta > 0)
        (stricter if tighter else looser).append(knob.label)
    if stricter and looser:
        summary = "mixed"
    elif stricter:
        summary = "stricter"
    elif looser:
        summary = "more lenient"
    else:
        summary = "unchanged"
    return {"summary": summary, "stricter": stricter, "looser": looser}


# ---------------------------------------------------------------------------
# The one place a model is warranted
# ---------------------------------------------------------------------------

_REVIEW_CACHE: dict[str, dict] = {}


async def review_profile(values: dict) -> dict:
    """
    Ask the model to sanity-check a hand-built profile for self-contradiction.

    Everything else in this module is deterministic on purpose. This is not:
    a custom profile is an arbitrary combination of nine numbers, and whether
    those numbers pull against each other ("you raised the debt service floor
    but also raised the lending multiple") cannot be pre-authored for every
    combination the way the per-knob copy can.

    It runs only when an officer asks, only for profiles that deviate from a
    template, and the answer is cached by profile fingerprint so dragging a
    slider back and forth costs nothing.
    """
    resolved = resolve(values)
    fingerprint = profile_fingerprint(resolved)
    if fingerprint in _REVIEW_CACHE:
        return {**_REVIEW_CACHE[fingerprint], "cached": True}

    template = matching_template(resolved)
    if template:
        # Not a custom profile at all — the authored template copy is better
        # than anything a model would say, and costs nothing.
        result = {
            "review": TEMPLATES[template]["posture"],
            "source": "authored",
            "fingerprint": fingerprint,
        }
        _REVIEW_CACHE[fingerprint] = result
        return {**result, "cached": False}

    deviations = []
    for knob in KNOBS:
        delta = resolved[knob.key] - knob.default
        if abs(delta) < 1e-9:
            continue
        tighter = (knob.stricter == "up") == (delta > 0)
        deviations.append(
            f"- {knob.label}: {knob.default:g} -> {resolved[knob.key]:g} "
            f"({'tighter' if tighter else 'looser'} than the industry baseline)"
        )

    if not deviations:
        result = {"review": "This profile matches the industry baseline on every setting.",
                  "source": "authored", "fingerprint": fingerprint}
        _REVIEW_CACHE[fingerprint] = result
        return {**result, "cached": False}

    from langchain_core.messages import HumanMessage, SystemMessage
    from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content

    prompt = (
        "An NBFC credit desk has hand-configured its MSME working-capital risk "
        "appetite. These settings deviate from the industry baseline:\n\n"
        + "\n".join(deviations)
        + "\n\nIn at most three sentences, say whether these settings are internally "
        "coherent or pull against each other, and name the single biggest exposure "
        "this combination creates. Do not restate the numbers. Do not give a "
        "lending decision or recommend an approval."
    )

    try:
        llm = get_master_llm()
        response = await llm_invoke_with_retry(llm, [
            SystemMessage(content="You are a credit risk policy reviewer. Be terse and concrete."),
            HumanMessage(content=prompt),
        ])
        review = normalize_llm_content(response).strip()
        result = {"review": review, "source": "model", "fingerprint": fingerprint}
        _REVIEW_CACHE[fingerprint] = result
        return {**result, "cached": False}
    except Exception as exc:
        # No cache on failure, so a retry is possible once the limit clears.
        return {
            "review": None,
            "error": f"Review unavailable ({exc.__class__.__name__}). "
                     "The settings above are already in force regardless.",
            "source": "unavailable",
            "fingerprint": fingerprint,
        }
