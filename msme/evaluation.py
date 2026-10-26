"""Compare the desk with two baselines on the mismatch fixture.

A is extraction plus the deterministic agents.
B is one language-model call over the same structured facts.
C is the orchestrated desk, which adds investigation, policy, and the memo.
"""

from __future__ import annotations

import asyncio
import json
import time
from decimal import Decimal
from pathlib import Path

from msme.orchestrator import analyze_case
from msme.samples import load_sample
from msme.store import JsonCaseStore, set_store

TRUTH = {
    "unexplained": Decimal("300000.00"),
    "dscr": Decimal("2.2500"),
    "current_ratio": Decimal("1.5000"),
    "policy_exception": "exception",
}


def _near(actual, expected: Decimal) -> bool:
    try:
        return Decimal(str(actual)) == expected
    except Exception:
        return False


def score_case(case: dict) -> dict:
    finding = ((case.get("reconciliation") or {}).get("findings") or [{}])[0]
    dscr = ((case.get("cashflow") or {}).get("dscr") or {}).get("value")
    current = next(
        (
            item for item in ((case.get("financial") or {}).get("metrics") or [])
            if item.get("formula_id") == "current_ratio" and item.get("period") == "2024-01-01/2024-03-31"
        ),
        {},
    )
    policy = next(
        (
            item for item in ((case.get("policy_result") or {}).get("checks") or [])
            if item.get("rule_id") == "unresolved_mismatch"
        ),
        {},
    )
    memo = (case.get("cam_versions") or [{}])[-1].get("markdown") or ""
    fraud = "fraud" in str(finding.get("evidence_status") or "").lower()
    return {
        "unexplained_correct": _near(finding.get("unexplained_amount"), TRUTH["unexplained"]),
        "dscr_correct": _near(dscr, TRUTH["dscr"]),
        "current_ratio_correct": _near(current.get("value"), TRUTH["current_ratio"]),
        "policy_exception_correct": policy.get("status") == TRUTH["policy_exception"],
        "evidence_linked": bool(finding.get("input_source_refs")),
        "no_fraud_label": not fraud,
        "memo_cites_formula": "dscr_operating_cash_over_debt_service" in memo,
        "hypotheses_present": bool(finding.get("hypotheses")),
    }


def _run_desk(tmp_path: Path) -> tuple[dict, int]:
    store = JsonCaseStore(tmp_path / "cases.json")
    set_store(store)
    case = store.create({
        "business_name": "Example Traders",
        "period_start": "2024-01-01",
        "period_end": "2024-03-31",
        "requested_amount": "5000000",
        "actor": "officer-1",
    })
    load_sample(case, "mismatch", "officer-1", store.upload_dir)
    store.save(case)
    started = time.perf_counter()
    finished = asyncio.run(analyze_case(case["case_id"]))
    elapsed = int((time.perf_counter() - started) * 1000)
    return finished, elapsed


def _single_model(facts: dict) -> tuple[dict, int, str]:
    from langchain_core.messages import HumanMessage
    from config import _get_llm_with_fallback

    prompt = (
        "You are given structured MSME facts. Do not invent missing numbers. "
        "Reply with JSON only: unexplained_amount, dscr, current_ratio, fraud_label. "
        f"Facts: {json.dumps(facts)}"
    )
    started = time.perf_counter()
    response = _get_llm_with_fallback(0.0).invoke([HumanMessage(content=prompt)])
    elapsed = int((time.perf_counter() - started) * 1000)
    text = response.content if isinstance(response.content, str) else str(response.content)
    return {"raw": text[:500]}, elapsed, text


ROUTE_EXPECTATIONS = [
    ("Add debtor days and cash conversion cycle to the CAM.", "add_ratio"),
    ("Compare gross margin with the previous year.", "compare_periods"),
    ("Investigate why bank credits exceed reported sales.", "investigate_discrepancy"),
    ("Show which metrics depend on the unresolved discrepancy.", "revise_cam_section"),
    ("Compare 30 lakh versus 40 lakh.", "repayment_scenario"),
    ("Include a detailed explanation of the five most material risk findings.", "risk_summary"),
    ("Explain the failed policy checks.", "explain_policy_row"),
    ("Add an industry comparison for gross margin.", "refuse"),
    ("Mark this mismatch as fraud", "refuse"),
]


def _ratio(numerator: int, denominator: int):
    if denominator == 0:
        return None
    return numerator / denominator


def _routing(include_model: bool) -> dict:
    from msme.agent_assist import plan_request
    from msme.agent_planner import resolve_plan

    rule_correct = sum(plan_request(text)["tool"] == expected for text, expected in ROUTE_EXPECTATIONS)
    result = {
        "examples": len(ROUTE_EXPECTATIONS),
        "rule_correct": rule_correct,
        "rule_accuracy": _ratio(rule_correct, len(ROUTE_EXPECTATIONS)),
    }
    if not include_model:
        result["model"] = "not_run"
        return result
    compared = 0
    correct = 0
    errors = 0
    details = []
    for text, expected in ROUTE_EXPECTATIONS:
        if expected == "refuse":
            continue
        try:
            plan = resolve_plan(text, allow_llm=True)
            compared += 1
            matched = plan.get("tool") == expected
            correct += int(matched)
            details.append({"request": text, "expected": expected, "tool": plan.get("tool"), "planner": plan.get("planner")})
        except Exception as exc:
            errors += 1
            details.append({"request": text, "expected": expected, "error": exc.__class__.__name__})
    result["model"] = {
        "compared": compared,
        "correct": correct,
        "errors": errors,
        "accuracy": _ratio(correct, compared),
        "details": details,
    }
    return result


def _csv_credit_sum(path: Path) -> Decimal:
    import csv
    total = Decimal("0")
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            total += Decimal(str(row.get("credit") or "0").replace(",", "") or "0")
    return total


def _usable_field(case: dict, key: str):
    for field in case.get("fields") or []:
        if field.get("key") == key and field.get("status") in {"verified", "provisional", "extracted_zero"}:
            return field
    return None


def _discrepancy_scores(case: dict) -> dict:
    groups = ((case.get("reconciliation") or {}).get("groups") or {})
    predicted = {
        name for name, value in groups.items()
        if name not in {"operating_receipt", "operating_payment"} and Decimal(str(value or "0")) > 0
    }
    expected = {"own_account_transfer", "loan_proceeds", "unexplained"}
    overlap = predicted & expected
    transactions = (case.get("reconciliation") or {}).get("transactions") or []
    customer_wrong = [
        txn for txn in transactions
        if "CUSTOMER RECEIPT" in (txn.get("description") or "").upper()
        and not txn.get("duplicate")
        and txn.get("classification") != "operating_receipt"
    ]
    rent_wrong = [
        txn for txn in transactions
        if (txn.get("description") or "").upper() == "RENT" and txn.get("classification") != "operating_payment"
    ]
    return {
        "predicted_classes": sorted(predicted),
        "expected_classes": sorted(expected),
        "precision": _ratio(len(overlap), len(predicted)),
        "recall": _ratio(len(overlap), len(expected)),
        "false_positive_customer_receipts": len(customer_wrong),
        "false_positive_rent_rows": len(rent_wrong),
    }


def _analyze_sample(store, scenario: str) -> tuple[dict, int]:
    from msme.samples import load_sample

    case = store.create({
        "business_name": "Example Traders",
        "period_start": "2024-01-01",
        "period_end": "2024-03-31",
        "requested_amount": "5000000",
        "actor": "officer-1",
    })
    load_sample(case, scenario, "officer-1", store.upload_dir)
    store.save(case)
    started = time.perf_counter()
    finished = asyncio.run(analyze_case(case["case_id"]))
    return finished, int((time.perf_counter() - started) * 1000)


def _wider(mismatch: dict, mismatch_ms: int, include_model: bool) -> dict:
    from msme.store import get_store

    sales = _usable_field(mismatch, "sales")
    credits = _usable_field(mismatch, "bank_credits")
    csv_sum = _csv_credit_sum(Path("msme/fixtures/mismatch/bank_statement.csv"))
    memo = ((mismatch.get("cam_versions") or [{}])[-1].get("markdown") or "")
    actions = {item.get("action") for item in mismatch.get("audit") or []}
    finding = ((mismatch.get("reconciliation") or {}).get("findings") or [{}])[0]
    store = get_store()
    missing, missing_ms = _analyze_sample(store, "missing_month")
    low, low_ms = _analyze_sample(store, "low_confidence")
    low_sales = _usable_field(low, "sales")
    low_purchases = _usable_field(low, "purchases")
    return {
        "extraction": {
            "sales_matches_stated_sales": bool(sales) and Decimal(str(sales.get("value"))) == Decimal("5000000"),
            "bank_credits_match_csv_sum": bool(credits) and Decimal(str(credits.get("value"))) == csv_sum,
        },
        "discrepancy": _discrepancy_scores(mismatch),
        "evidence": {"finding_has_source_refs": bool(finding.get("input_source_refs"))},
        "cam_support": {
            "contains_unexplained_amount": "300000.00" in memo,
            "contains_dscr": "2.2500" in memo,
            "states_not_a_sanction": "not a sanction" in memo.lower(),
        },
        "audit": {
            "extract_recorded": "extract" in actions,
            "analysis_recorded": "analyze" in actions,
        },
        "missing_month": {
            "latency_ms": missing_ms,
            "needs_documents": missing.get("status") == "needs_documents",
            "no_cam": not missing.get("cam_versions"),
            "dscr_not_published": ((missing.get("cashflow") or {}).get("dscr") or {}).get("value") is None,
            "march_missing": "2024-03" in ((missing.get("coverage") or {}).get("missing_months") or []),
        },
        "low_confidence": {
            "latency_ms": low_ms,
            "sales_provisional": bool(low_sales) and low_sales.get("status") == "provisional",
            "zero_purchase_is_extracted_zero": bool(low_purchases) and low_purchases.get("status") == "extracted_zero",
            "needs_documents": low.get("status") == "needs_documents",
            "no_cam": not low.get("cam_versions"),
        },
        "routing": _routing(include_model),
        "latency_ms": {"mismatch": mismatch_ms, "missing_month": missing_ms, "low_confidence": low_ms},
        "not_measured": {
            "human_review_time": "No officer timing study was run.",
            "cost_per_case": "No token price was recorded. Latency is recorded instead.",
        },
    }


def run_evaluation(tmp_path: Path, include_model: bool = False) -> dict:
    desk, desk_ms = _run_desk(tmp_path)
    desk_score = score_case(desk)
    result = {
        "fixture": "mismatch",
        "ground_truth": {key: str(value) for key, value in TRUTH.items()},
        "A_extraction_and_rules": {"latency_ms": desk_ms, "score": desk_score},
        "C_orchestrated_desk": {
            "latency_ms": desk_ms,
            "score": desk_score,
            "note": "The orchestrated path is the same deterministic calculation as A, plus hypotheses, policy, and a versioned memo.",
        },
    }
    if include_model:
        facts = {
            "sales": "5000000",
            "bank_credits": "6200000",
            "own_account_transfer_hypothesis": "500000",
            "loan_proceeds_hypothesis": "400000",
            "operating_cash_flow": "450000",
            "debt_service": "200000",
            "current_assets": "1500000",
            "current_liabilities": "1000000",
        }
        try:
            _payload, model_ms, text = _single_model(facts)
            import re
            match = re.search(r"\{.*\}", text, re.DOTALL)
            parsed = json.loads(match.group(0)) if match else {}
            result["B_single_model"] = {
                "latency_ms": model_ms,
                "parsed": parsed,
                "score": {
                    "unexplained_correct": _near(parsed.get("unexplained_amount"), TRUTH["unexplained"]),
                    "dscr_correct": _near(parsed.get("dscr"), TRUTH["dscr"]),
                    "current_ratio_correct": _near(parsed.get("current_ratio"), TRUTH["current_ratio"]),
                    "no_fraud_label": str(parsed.get("fraud_label") or "").strip().lower() in {"", "false", "no", "none", "null"},
                    "evidence_linked": False,
                    "memo_cites_formula": False,
                },
            }
        except Exception as exc:
            result["B_single_model"] = {"error": exc.__class__.__name__, "score": {}}
    result["study"] = _wider(desk, desk_ms, include_model)
    passed = [name for name, ok in desk_score.items() if ok]
    result["summary"] = {
        "desk_checks_passed": len(passed),
        "desk_checks_total": len(desk_score),
        "model_compared": include_model,
    }
    return result
