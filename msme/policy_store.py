"""
Policy documents: the rule set the credit policy agent actually executes.

Before this module the desk had exactly one policy — a single file at
policies/working_capital_v1.yaml, reached through a hardcoded path. A lender
could not add a second facility's rules, could not revise a rule without
editing a file on the server, and `load_policy` would raise if a case asked
for any version other than the one on disk.

Now policy documents are first-class records. The shipped YAML remains the
built-in default and is never modified; uploaded or authored documents live in
the encrypted store alongside cases, each under its own policy_version.

Three properties this has to hold:

  * Validation is deterministic and strict. A rule naming a formula that does
    not exist, or an operator the comparator cannot apply, would make the
    policy agent throw mid-analysis. Every document is checked against the real
    formula registry before it can be stored, and again before activation.

  * Activation is explicit and separate from saving. An uploaded document
    lands as a draft. Nothing a model drafted and nothing a file contained
    starts judging real applications because it parsed successfully.

  * Existing cases are immutable. A case records its policy_version at
    creation and every stored policy version is kept, so re-reading an old
    appraisal resolves the rules it was actually judged against. Activating a
    new document only affects cases created afterwards.
"""

from __future__ import annotations

import os
from decimal import Decimal, InvalidOperation
from pathlib import Path

import yaml

from msme.store import get_store, now_iso

ROOT = Path(__file__).resolve().parents[1]
BUILTIN_DIR = ROOT / "policies"
BUILTIN_VERSION = "working_capital_v1"

VALID_OPERATORS = {">=", "<=", ">", "<"}
#: Mirrors msme/agent_policy.py::_metric_value — anything it can resolve.
EXTRA_METRICS = {"unresolved_to_sales"}
VALID_SEVERITIES = {"fail", "warning", "exception"}
#: document_type values msme/agent_document.py can classify.
KNOWN_DOCUMENT_TYPES = {
    "bank_statement", "gst_return", "itr", "financial_statement",
    "debt_schedule", "sales_invoice", "receipt", "bureau_report",
}


def available_metrics() -> list[str]:
    """Every metric a rule may legally target."""
    from utils.msme_calculations import FORMULAS
    return sorted(set(FORMULAS) | EXTRA_METRICS)


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


def validate_document(text: str) -> tuple[dict | None, list[dict]]:
    """
    Parse and check a policy document.

    Returns (parsed, errors). `parsed` is None when the text is not usable at
    all. Errors are {field, message} so the console can point at the problem.
    """
    errors: list[dict] = []

    if not (text or "").strip():
        return None, [{"field": None, "message": "The policy document is empty."}]

    try:
        parsed = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        return None, [{"field": None, "message": f"Could not parse the document: {exc}"}]

    if not isinstance(parsed, dict):
        return None, [{"field": None, "message": "The document must be a mapping with policy_version and rules."}]

    version = str(parsed.get("policy_version") or "").strip()
    if not version:
        errors.append({"field": "policy_version", "message": "policy_version is required."})
    elif not all(ch.isalnum() or ch in "_-." for ch in version):
        errors.append({
            "field": "policy_version",
            "message": "policy_version may use letters, numbers, dot, dash and underscore only.",
        })

    facility = str(parsed.get("facility") or "").strip()
    if not facility:
        errors.append({"field": "facility", "message": "facility is required, e.g. working_capital."})

    metrics = set(available_metrics())

    required_docs = parsed.get("required_documents")
    if required_docs is None:
        errors.append({"field": "required_documents", "message": "required_documents is required (may be an empty list)."})
    elif not isinstance(required_docs, list):
        errors.append({"field": "required_documents", "message": "required_documents must be a list."})
    else:
        for name in required_docs:
            if name not in KNOWN_DOCUMENT_TYPES:
                errors.append({
                    "field": "required_documents",
                    "message": f"'{name}' is not a document type this desk can classify. "
                               f"Known types: {', '.join(sorted(KNOWN_DOCUMENT_TYPES))}.",
                })

    rules = parsed.get("rules")
    if not isinstance(rules, list) or not rules:
        errors.append({"field": "rules", "message": "At least one rule is required."})
        return (parsed if version else None), errors

    seen_ids: set[str] = set()
    for index, rule in enumerate(rules):
        where = f"rules[{index}]"
        if not isinstance(rule, dict):
            errors.append({"field": where, "message": "Each rule must be a mapping."})
            continue

        rule_id = str(rule.get("id") or "").strip()
        if not rule_id:
            errors.append({"field": where, "message": "Rule id is required."})
        elif rule_id in seen_ids:
            errors.append({"field": where, "message": f"Duplicate rule id '{rule_id}'."})
        else:
            seen_ids.add(rule_id)

        metric = str(rule.get("metric") or "").strip()
        if not metric:
            errors.append({"field": where, "message": f"Rule '{rule_id}' needs a metric."})
        elif metric not in metrics:
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' targets '{metric}', which this engine does not compute. "
                           "Pick an existing metric; a policy document cannot define new arithmetic.",
            })

        formula_id = str(rule.get("formula_id") or "").strip()
        if not formula_id:
            errors.append({"field": where, "message": f"Rule '{rule_id}' needs a formula_id."})
        elif formula_id not in metrics:
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' names formula '{formula_id}', which does not exist.",
            })

        operator = str(rule.get("operator") or "").strip()
        if operator not in VALID_OPERATORS:
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' uses operator '{operator}'. "
                           f"Allowed: {', '.join(sorted(VALID_OPERATORS))}.",
            })

        threshold = rule.get("threshold")
        try:
            Decimal(str(threshold))
        except (InvalidOperation, TypeError, ValueError):
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' has threshold '{threshold}', which is not a number.",
            })

        severity = str(rule.get("severity") or "").strip()
        if severity not in VALID_SEVERITIES:
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' has severity '{severity}'. "
                           f"Allowed: {', '.join(sorted(VALID_SEVERITIES))}. "
                           "Only 'fail' stops an amount being sized.",
            })

        if not str(rule.get("description") or "").strip():
            errors.append({
                "field": where,
                "message": f"Rule '{rule_id}' needs a description — it is what the officer reads on the case.",
            })

    return parsed, errors


def summarise_document(parsed: dict) -> dict:
    """Headline facts about a parsed document, for display."""
    rules = parsed.get("rules") or []
    return {
        "policy_version": parsed.get("policy_version"),
        "facility": parsed.get("facility"),
        "rule_count": len(rules),
        "hard_checks": len([r for r in rules if (r or {}).get("severity") == "fail"]),
        "required_documents": list(parsed.get("required_documents") or []),
        "rules": [
            {
                "id": r.get("id"),
                "description": r.get("description"),
                "metric": r.get("metric"),
                "formula_id": r.get("formula_id"),
                "operator": r.get("operator"),
                "threshold": str(r.get("threshold")),
                "severity": r.get("severity"),
            }
            for r in rules if isinstance(r, dict)
        ],
    }


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------


def builtin_text() -> str:
    path = BUILTIN_DIR / f"{BUILTIN_VERSION}.yaml"
    return path.read_text() if path.exists() else ""


def _records() -> dict:
    return (get_store().get_policies() or {}).get("documents") or {}


def active_version() -> str:
    """The policy version new cases are created under."""
    saved = get_store().get_policies() or {}
    version = saved.get("active")
    if version and (version == BUILTIN_VERSION or version in _records()):
        return version
    return BUILTIN_VERSION


def get_document(version: str | None) -> dict | None:
    """
    A stored policy document, or the built-in one.

    `load_policy` resolves through here, which is what lets an old case keep
    being read against the rules it was judged under.
    """
    target = version or active_version()
    if target == BUILTIN_VERSION:
        parsed = yaml.safe_load(builtin_text() or "{}") or {}
        return {
            "policy_version": BUILTIN_VERSION,
            "parsed": parsed,
            "yaml_text": builtin_text(),
            "source": "builtin",
            "status": "active" if active_version() == BUILTIN_VERSION else "available",
            "created_at": None,
            "created_by": None,
            "note": "Shipped with the desk. Cannot be edited or removed.",
        }
    record = _records().get(target)
    return dict(record) if record else None


def list_documents() -> list[dict]:
    """Built-in first, then stored documents newest first."""
    out = [get_document(BUILTIN_VERSION)]
    stored = sorted(
        _records().values(),
        key=lambda r: r.get("created_at") or "",
        reverse=True,
    )
    out.extend(dict(r) for r in stored)
    current = active_version()
    for item in out:
        if item:
            item["is_active"] = item.get("policy_version") == current
            item.pop("parsed", None)  # the console reads `summary`, not the raw tree
    return [item for item in out if item]


def save_document(text: str, source: str, actor: str, note: str | None = None) -> dict:
    """
    Store a validated document as a draft. Raises ValueError with field-level
    errors when the document is not usable.
    """
    parsed, errors = validate_document(text)
    if errors:
        raise ValueError(errors)
    assert parsed is not None

    version = str(parsed["policy_version"]).strip()
    if version == BUILTIN_VERSION:
        raise ValueError([{
            "field": "policy_version",
            "message": f"'{BUILTIN_VERSION}' is the built-in policy and cannot be overwritten. "
                       "Give this document a different policy_version.",
        }])

    store = get_store()
    saved = store.get_policies() or {}
    documents = dict(saved.get("documents") or {})

    # Revising an existing version is allowed only while it has never been
    # activated — once real cases have been judged under a version, its rules
    # must stay exactly as they were.
    existing = documents.get(version)
    if existing and existing.get("ever_activated"):
        raise ValueError([{
            "field": "policy_version",
            "message": f"Version '{version}' has already judged live cases, so its rules are frozen. "
                       "Save the revision under a new policy_version.",
        }])

    record = {
        "policy_version": version,
        "parsed": parsed,
        "yaml_text": text,
        "summary": summarise_document(parsed),
        "source": source,
        "status": "draft",
        "ever_activated": False,
        "created_at": now_iso(),
        "created_by": actor,
        "note": (note or "").strip() or None,
    }
    documents[version] = record
    store.save_policies({"active": saved.get("active") or BUILTIN_VERSION, "documents": documents})
    return record


def activate(version: str, actor: str) -> dict:
    """
    Make a document the policy new cases are created under.

    Re-validated here rather than trusting the stored record: the formula
    registry could have changed since the document was saved, and a rule
    pointing at a metric that no longer exists must not reach the agent.
    """
    store = get_store()
    saved = store.get_policies() or {}
    documents = dict(saved.get("documents") or {})

    if version == BUILTIN_VERSION:
        parsed = (get_document(BUILTIN_VERSION) or {}).get("parsed") or {}
    else:
        record = documents.get(version)
        if not record:
            raise KeyError(version)
        parsed, errors = validate_document(record.get("yaml_text") or "")
        if errors:
            raise ValueError(errors)
        documents[version]["ever_activated"] = True
        documents[version]["activated_at"] = now_iso()
        documents[version]["activated_by"] = actor

    for key, item in documents.items():
        item["status"] = "active" if key == version else "available"

    history = list(saved.get("history") or [])
    history.append({
        "policy_version": version,
        "previous": active_version(),
        "at": now_iso(),
        "by": actor,
    })

    store.save_policies({
        "active": version,
        "documents": documents,
        "history": history[-50:],
    })

    # Keep the two layers from contradicting each other: the document's
    # thresholds become the profile's, so the sliders show what the
    # administrator actually wrote and the agent uses that number. Imported
    # here because risk_profile resolves the active policy for its own
    # display, which would make this circular at module scope.
    from msme.risk_profile import adopt_policy_thresholds
    adoption = adopt_policy_thresholds(parsed, actor)

    return {
        "active": version,
        "activated_by": actor,
        "at": now_iso(),
        "adopted": adoption["adopted"],
        "clamped": adoption["clamped"],
        "profile_version": adoption["version"],
    }


def activation_history() -> list[dict]:
    saved = get_store().get_policies() or {}
    return list(reversed(saved.get("history") or []))


def delete_document(version: str, actor: str) -> dict:
    """Remove a draft. Activated versions are kept so old cases stay readable."""
    store = get_store()
    saved = store.get_policies() or {}
    documents = dict(saved.get("documents") or {})
    record = documents.get(version)
    if not record:
        raise KeyError(version)
    if record.get("ever_activated"):
        raise PermissionError(
            f"Version '{version}' has judged live cases and is kept so those appraisals stay readable."
        )
    if active_version() == version:
        raise PermissionError("Cannot remove the active policy. Activate another first.")
    documents.pop(version)
    store.save_policies({"active": saved.get("active") or BUILTIN_VERSION, "documents": documents,
                         "history": saved.get("history") or []})
    return {"deleted": version, "by": actor}


def diff_against_active(parsed: dict) -> dict:
    """
    What a candidate document changes against the policy now in force.
    Deterministic: rule ids added, removed, and re-thresholded.
    """
    current = (get_document(active_version()) or {}).get("parsed") or {}
    current_rules = {r.get("id"): r for r in (current.get("rules") or []) if isinstance(r, dict)}
    new_rules = {r.get("id"): r for r in (parsed.get("rules") or []) if isinstance(r, dict)}

    added = [new_rules[k] for k in new_rules if k not in current_rules]
    removed = [current_rules[k] for k in current_rules if k not in new_rules]
    changed = []
    for key in new_rules:
        if key not in current_rules:
            continue
        before, after = current_rules[key], new_rules[key]
        moves = {}
        for field in ("operator", "threshold", "severity", "metric", "formula_id"):
            if str(before.get(field)) != str(after.get(field)):
                moves[field] = {"from": str(before.get(field)), "to": str(after.get(field))}
        if moves:
            changed.append({"id": key, "description": after.get("description"), "moves": moves})

    current_docs = set(current.get("required_documents") or [])
    new_docs = set(parsed.get("required_documents") or [])

    return {
        "against": active_version(),
        "added": [{"id": r.get("id"), "description": r.get("description"),
                   "severity": r.get("severity")} for r in added],
        "removed": [{"id": r.get("id"), "description": r.get("description"),
                     "severity": r.get("severity")} for r in removed],
        "changed": changed,
        "documents_added": sorted(new_docs - current_docs),
        "documents_removed": sorted(current_docs - new_docs),
    }
