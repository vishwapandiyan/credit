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
import os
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
    # --- Real wiring, for the impact preview -------------------------------
    # These are not descriptive copy. They name the policy rules this knob
    # actually re-thresholds, the pipeline stages that read it, and the
    # formulas whose *acceptability* it judges. The formula itself is never
    # altered by a profile — utils/msme_calculations.py stays pure arithmetic
    # with no pass/fail anywhere in it — so a threshold change can move a
    # verdict but can never change a computed ratio.
    #: policy rule ids in policies/*.yaml that this knob re-thresholds.
    rules: tuple[str, ...] = ()
    #: pipeline stage names that read this knob. Matches the case pipeline.
    agents: tuple[str, ...] = ()
    #: formula_ids whose acceptability this knob decides.
    formulas: tuple[str, ...] = ()
    #: True when the knob gates whether a figure is computed at all, rather
    #: than whether a computed figure is acceptable.
    gates_computation: bool = False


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
        rules=("min_dscr",),
        agents=("credit_policy", "cashflow_repayment", "appraisal"),
        formulas=("dscr_operating_cash_over_debt_service",),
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
        rules=("min_current_ratio",),
        agents=("credit_policy", "appraisal"),
        formulas=("current_ratio",),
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
        rules=("unresolved_mismatch",),
        agents=("credit_policy", "reconciliation", "appraisal"),
        formulas=("unresolved_ratio",),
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
        agents=("appraisal",),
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
        agents=("appraisal",),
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
        rules=("min_dscr",),
        agents=("cashflow_repayment", "credit_policy", "appraisal"),
        formulas=("dscr_operating_cash_over_debt_service",),
        gates_computation=True,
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
        agents=("credit_policy",),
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
        agents=("credit_policy",),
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
        agents=("credit_policy",),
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
        "summary": "Lends less. Demands more evidence before sizing a facility.",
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
        "summary": "Industry-standard on every number. The baseline.",
        "posture": "The baseline. Nothing is loosened or tightened against convention.",
        "values": dict(DEFAULTS),
    },
    "growth": {
        "id": "growth",
        "name": "Growth",
        "summary": "Lends more against the same cash flow. Accepts thinner records.",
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


def validate(values: dict | None) -> list[dict]:
    """
    Reject bad input rather than quietly clamping it.

    `resolve` clamps, which is right when *reading* a stored profile — a knob
    whose permitted range narrowed in a later release should still produce a
    usable number rather than an exception. But on write, silently turning an
    administrator's 99 into 2.0 and reporting success is indefensible on a
    lending console: they would leave believing the floor is 99.

    Returns a list of {field, message}. Empty means the input is acceptable.
    Cross-field rules are checked here too, because a profile can be
    in-range on every individual knob and still be incoherent.
    """
    supplied = values or {}
    errors: list[dict] = []

    for knob in KNOBS:
        if knob.key not in supplied:
            continue  # absent means "leave at current/default", not invalid
        raw = supplied[knob.key]
        try:
            value = float(raw)
        except (TypeError, ValueError):
            errors.append({"field": knob.key, "message": f"{knob.label} must be a number."})
            continue
        if value != value or value in (float("inf"), float("-inf")):
            errors.append({"field": knob.key, "message": f"{knob.label} must be a real number."})
            continue
        if value < knob.minimum or value > knob.maximum:
            errors.append({
                "field": knob.key,
                "message": (
                    f"{knob.label} must be between {knob.minimum:g} and {knob.maximum:g}. "
                    f"You entered {value:g}."
                ),
            })

    if errors:
        # Cross-field checks on out-of-range numbers would produce confusing
        # secondary messages, so stop here.
        return errors

    merged = {knob.key: float(supplied.get(knob.key, knob.default)) for knob in KNOBS}

    # A flagged file must never be sized more generously than a clean one.
    if merged["wc_multiple_conditional"] > merged["wc_multiple_clear"]:
        errors.append({
            "field": "wc_multiple_conditional",
            "message": (
                "The with-conditions multiple cannot exceed the all-clear multiple. "
                "That would size a file carrying unresolved warnings more generously "
                "than a clean one."
            ),
        })

    # Grade bands have to descend, or a pass rate falls into two bands at once.
    if merged["grade_band_a"] <= merged["grade_band_b"]:
        errors.append({
            "field": "grade_band_a",
            "message": "The grade A threshold must sit above the grade B threshold.",
        })
    if merged["grade_band_b"] <= merged["grade_band_c"]:
        errors.append({
            "field": "grade_band_b",
            "message": "The grade B threshold must sit above the grade C threshold.",
        })

    return errors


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
        "version": 0,
        "updated_at": None,
        "updated_by": None,
        "note": None,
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
        # Version 0 is "never configured", i.e. shipped defaults. Profiles
        # saved before versioning existed read as 1.
        "version": int(saved.get("version") or 1),
        "updated_at": saved.get("updated_at"),
        "updated_by": saved.get("updated_by"),
        "note": saved.get("note"),
    }


#: History is capped. This is an operator audit trail for a settings screen,
#: not the statutory record — that lives on each case, which carries its own
#: immutable snapshot of the numbers it was judged against.
HISTORY_LIMIT = 50


def save_profile(template: str, values: dict | None, actor: str, note: str | None = None) -> dict:
    """
    Persist the desk's choice as a new configuration version.

    A named template always stores that template's canonical numbers, so
    selecting "Conservative" can never drift from what the card describes.
    Only "custom" carries hand-entered values.

    Raises ValueError when the input is invalid; callers surface that as 422
    rather than saving a clamped approximation.
    """
    if template in TEMPLATES:
        resolved = resolve(TEMPLATES[template]["values"])
        label = template
    else:
        errors = validate(values)
        if errors:
            raise ValueError(json.dumps(errors))
        resolved = resolve(values)
        # Hand-entered values that happen to land exactly on a template are
        # recorded as that template rather than as a custom profile.
        label = matching_template(resolved) or "custom"

    previous = active_profile()
    changed = sorted(
        knob.key for knob in KNOBS
        if abs(resolved[knob.key] - previous["values"][knob.key]) > 1e-9
    )

    store = get_store()
    saved = store.get_risk_profile() or {}
    history = list(saved.get("history") or [])
    version = int(previous["version"]) + 1

    history.append({
        "version": version,
        "template": label,
        "values": resolved,
        "changed": changed,
        "changed_from": {key: previous["values"][key] for key in changed},
        "previous_template": previous["template"],
        "previous_version": previous["version"],
        "at": now_iso(),
        "by": actor,
        "note": (note or "").strip() or None,
    })

    record = {
        "template": label,
        "values": resolved,
        "version": version,
        "updated_at": now_iso(),
        "updated_by": actor,
        "note": (note or "").strip() or None,
        "history": history[-HISTORY_LIMIT:],
    }
    store.save_risk_profile(record)
    return active_profile()


def history() -> list[dict]:
    """Newest first. Who changed what, when, and from what."""
    saved = get_store().get_risk_profile() or {}
    entries = list(saved.get("history") or [])
    return list(reversed(entries))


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
        # The configuration version is what makes an old appraisal auditable:
        # it ties the case back to a specific entry in the change history.
        "config_version": profile["version"],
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


# ---------------------------------------------------------------------------
# Who may change this
# ---------------------------------------------------------------------------
#
# The desk's token hardcodes role "officer" (msme/desk_auth.py::issue_token),
# so there is no administrator role to check. Rather than pretend one exists,
# permission is an explicit allowlist of officer ids in MSME_POLICY_ADMINS.
#
# Unset in development means everyone may edit, so local work and the existing
# tests keep running. Unset in any other environment means nobody may edit —
# failing closed, because an unconfigured allowlist on a deployed lending
# console must not grant the whole desk the ability to re-price risk.


def policy_admins() -> list[str]:
    raw = os.getenv("MSME_POLICY_ADMINS", "")
    return [item.strip() for item in raw.split(",") if item.strip()]


def is_policy_admin(actor: str) -> bool:
    allowlist = policy_admins()
    if allowlist:
        return actor in allowlist
    return os.getenv("APP_ENV", "development") == "development"


def permission_note() -> str:
    allowlist = policy_admins()
    if allowlist:
        return "Changes are restricted to named policy administrators."
    if os.getenv("APP_ENV", "development") == "development":
        return "Development environment: any signed-in officer may change these settings."
    return (
        "No policy administrators are configured, so these settings are locked. "
        "Set MSME_POLICY_ADMINS to enable editing."
    )


# ---------------------------------------------------------------------------
# Which checks and agents a change actually touches
# ---------------------------------------------------------------------------


def active_policy_version() -> str | None:
    """The rule document currently in force."""
    try:
        from msme.agent_policy import load_policy
        return load_policy(None).get("policy_version")
    except Exception:
        return None


def _rule_index() -> dict[str, dict]:
    try:
        from msme.agent_policy import load_policy
        rules = load_policy(None).get("rules") or []
    except Exception:
        return {}
    return {rule.get("id"): rule for rule in rules if rule.get("id")}


#: Officer-facing names for the pipeline stages, matching the case page.
AGENT_LABEL: dict[str, str] = {
    "document_intelligence": "Document intelligence",
    "financial_analysis": "Financial analysis",
    "reconciliation": "Reconciliation",
    "cashflow_repayment": "Cash flow and repayment",
    "credit_policy": "Credit policy",
    "appraisal": "Appraisal memo",
}


def affected(candidate: dict | None, baseline: dict | None = None) -> dict:
    """
    The policy checks, agents and formulas that a pending change reaches.

    Derived from the knob registry's real wiring plus the live rule document,
    so a check appears here only because a changed knob genuinely
    re-thresholds it. Nothing is invented for display.
    """
    after = resolve(candidate)
    before = resolve(baseline) if baseline is not None else active_profile()["values"]
    rules = _rule_index()

    moved = [knob for knob in KNOBS if abs(after[knob.key] - before[knob.key]) > 1e-9]

    checks: dict[str, dict] = {}
    agents: set[str] = set()
    formulas: set[str] = set()

    for knob in moved:
        agents.update(knob.agents)
        formulas.update(knob.formulas)
        for rule_id in knob.rules:
            rule = rules.get(rule_id) or {}
            entry = checks.setdefault(rule_id, {
                "rule_id": rule_id,
                # The YAML description embeds the baseline number in prose
                # ("...at least 1.25 times"), so it goes stale the moment a
                # threshold moves. `metric` is the stable part; the console
                # shows the real from/to beside it rather than this sentence.
                "metric": rule.get("metric") or rule.get("formula_id") or rule_id,
                "description": rule.get("description") or rule_id,
                "operator": rule.get("operator"),
                "severity": rule.get("severity"),
                "formula_id": rule.get("formula_id"),
                "threshold_from": None,
                "threshold_to": None,
                "via": [],
                "gated": False,
            })
            entry["via"].append(knob.label)
            if knob.key in RULE_KNOB.values() and RULE_KNOB.get(rule_id) == knob.key:
                entry["threshold_from"] = _format_threshold(knob.key, before[knob.key])
                entry["threshold_to"] = _format_threshold(knob.key, after[knob.key])
            if knob.gates_computation:
                entry["gated"] = True

    return {
        "changed_knobs": [
            {
                "key": knob.key,
                "label": knob.label,
                "group": knob.group,
                "from": before[knob.key],
                "to": after[knob.key],
                "unit": knob.unit,
                "stricter": (knob.stricter == "up") == (after[knob.key] > before[knob.key]),
            }
            for knob in moved
        ],
        "checks": list(checks.values()),
        "agents": [
            {"name": name, "label": AGENT_LABEL.get(name, name)}
            for name in sorted(agents, key=lambda n: list(AGENT_LABEL).index(n) if n in AGENT_LABEL else 99)
        ],
        "formulas": sorted(formulas),
        # Stated explicitly because it is the single most important property of
        # this screen: a profile moves thresholds, never arithmetic.
        "formulas_unchanged": True,
    }


def adopt_policy_thresholds(parsed: dict, actor: str) -> dict:
    """
    Pull a newly activated policy document's thresholds into the profile.

    Without this the two layers contradict each other. `apply_profile_to_policy`
    overlays the profile's number onto every rule it maps, so an administrator
    who uploads a document stating a 1.40 debt-service floor would silently get
    whatever the slider was left on — 1.25 by default — and the console would
    show 1.25 while their document said 1.40.

    Adopting on activation gives one source of truth: the document's thresholds
    become the profile's, the sliders move to match, and the agent uses the
    number the administrator actually wrote. From then on the sliders tune it.

    A document threshold outside a knob's permitted range is clamped and
    reported, rather than silently widening the range.
    """
    rules = {r.get("id"): r for r in (parsed.get("rules") or []) if isinstance(r, dict)}
    current = active_profile()
    proposed = dict(current["values"])
    adopted: list[dict] = []
    clamped: list[dict] = []

    for rule_id, knob_key in RULE_KNOB.items():
        rule = rules.get(rule_id)
        if not rule:
            continue
        knob = KNOB_BY_KEY[knob_key]
        try:
            wanted = float(str(rule.get("threshold")))
        except (TypeError, ValueError):
            continue
        landed = _clamp(knob, wanted)
        if abs(landed - proposed[knob_key]) < 1e-9:
            continue
        proposed[knob_key] = landed
        adopted.append({"knob": knob_key, "label": knob.label,
                        "from": current["values"][knob_key], "to": landed})
        if abs(landed - wanted) > 1e-9:
            clamped.append({
                "knob": knob_key,
                "label": knob.label,
                "requested": wanted,
                "applied": landed,
                "message": (
                    f"{knob.label} in the document is {wanted:g}, outside the permitted "
                    f"{knob.minimum:g}-{knob.maximum:g} range. Applied {landed:g}."
                ),
            })

    # Materiality lives outside `rules` in the document.
    materiality = (parsed.get("materiality") or {}).get("unresolved_to_sales")
    if materiality is not None:
        knob = KNOB_BY_KEY["unresolved_tolerance"]
        try:
            wanted = float(str(materiality))
        except (TypeError, ValueError):
            wanted = None
        if wanted is not None:
            landed = _clamp(knob, wanted)
            if abs(landed - proposed["unresolved_tolerance"]) > 1e-9:
                adopted.append({"knob": knob.key, "label": knob.label,
                                "from": proposed["unresolved_tolerance"], "to": landed})
                proposed["unresolved_tolerance"] = landed

    if not adopted:
        return {"adopted": [], "clamped": [], "version": current["version"]}

    saved = save_profile(
        "custom",
        proposed,
        actor,
        f"Adopted from policy {parsed.get('policy_version')}",
    )
    return {"adopted": adopted, "clamped": clamped, "version": saved["version"]}
