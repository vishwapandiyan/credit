"""Agent 3 — explain differences between reported sales and bank credits.

An anomaly is a discrepancy with a status and a next action. It is not a fraud finding.
"""

from decimal import Decimal
import asyncio
from langchain_core.messages import HumanMessage, SystemMessage

from msme.contracts import stamp_result
from msme.fields import period_label, read_field
from msme.store import new_id, now_iso
from config import get_master_llm, llm_invoke_with_retry, normalize_llm_content


def classify_transaction(description: str, credit: str) -> str:
    text = (description or "").upper()
    credit_amount = Decimal(str(credit or "0").replace(",", "") or "0")
    if "OWN ACCOUNT" in text or "SELF TRANSFER" in text or "INTERNAL TRANSFER" in text:
        return "own_account_transfer"
    if "LOAN" in text or "DISBURSEMENT" in text:
        return "loan_proceeds"
    if "REFUND" in text:
        return "refund"
    if "CAPITAL" in text:
        return "capital_injection"
    if "TIMING" in text:
        return "timing_difference"
    if credit_amount > 0 and ("UNMATCHED" in text or "UNEXPLAINED" in text or "CASH DEPOSIT" in text):
        return "unexplained"
    if credit_amount > 0:
        return "operating_receipt"
    return "operating_payment"


def _money(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01")), "f")


def _amount(value) -> Decimal:
    return Decimal(str(value or "0").replace(",", "") or "0")


def _supporting_records(case: dict) -> list[dict]:
    records = []
    for document in case.get("documents") or []:
        if document.get("document_type") not in {"invoice", "receipt"}:
            continue
        for record in document.get("records") or []:
            records.append({
                **record,
                "document_id": document.get("document_id"),
                "document_type": document.get("document_type"),
            })
    return records


def _record_matches(txn: dict, record: dict) -> bool:
    if _amount(txn.get("credit")) <= 0 or _amount(txn.get("credit")) != _amount(record.get("amount")):
        return False
    text = (txn.get("description") or "").upper()
    reference = (record.get("reference") or "").upper()
    party = (record.get("party") or "").upper()
    same_day = (record.get("date") or "")[:10] == (txn.get("date") or "")[:10]
    named = (reference and reference in text) or (party and party in text)
    return same_day or named


def _outside_period(case: dict, record_date: str) -> bool:
    day = (record_date or "")[:10]
    start = (case.get("period_start") or "")[:10]
    end = (case.get("period_end") or "")[:10]
    if len(day) < 10 or len(start) < 10 or len(end) < 10:
        return False
    return day < start or day > end


async def _llm_analyze_discrepancies(sales: Decimal, total_credits: Decimal, unexplained: Decimal, hypotheses: list) -> dict:
    """Use LLM to analyze sales-to-bank discrepancies and provide risk assessment."""
    llm = get_master_llm()
    
    difference = total_credits - sales
    
    prompt = f"""You are a credit analyst reviewing bank statement reconciliation for an MSME loan application.

Reconciliation Summary:
- Reported Sales: ₹{sales:,.2f}
- Bank Credits: ₹{total_credits:,.2f}
- Difference: ₹{difference:,.2f}
- Unexplained Amount: ₹{unexplained:,.2f}

Provisional Explanations Found:
{chr(10).join([f"- {h['explanation']}: ₹{h['amount']}" for h in hypotheses]) if hypotheses else "- None"}

Analyze this discrepancy:
1. Is the unexplained difference material (as % of sales)?
2. What are potential risk indicators?
3. What additional verification is needed?

Provide 2-3 sentences focused on credit risk assessment."""

    messages = [
        SystemMessage(content="You are an expert in MSME credit analysis and fraud detection."),
        HumanMessage(content=prompt)
    ]
    
    try:
        response = await llm_invoke_with_retry(llm, messages)
        analysis = normalize_llm_content(response)
        
        return {
            "llm_interpretation": analysis,
            "materiality_pct": float(unexplained / sales * 100) if sales > 0 else 0.0,
            "llm_used": True
        }
    except Exception as e:
        return {
            "llm_interpretation": f"LLM analysis unavailable: {str(e)}",
            "materiality_pct": float(unexplained / sales * 100) if sales > 0 else 0.0,
            "llm_used": False
        }


async def investigate(case: dict) -> dict:
    """Investigate sales-to-bank reconciliation with AI-powered analysis."""
    print(f"  🔍 Reconciliation Agent: Starting analysis for {case.get('business_name')}...")
    await asyncio.sleep(2)  # Simulate processing time
    sales_value, sales_refs, sales_status = read_field(case, "sales")
    if sales_value is None:
        sales_value, sales_refs, sales_status = read_field(case, "revenue")
    transactions = []
    for document in case.get("documents") or []:
        if document.get("document_type") == "bank_statement":
            transactions.extend(document.get("transactions") or [])

    grouped = {name: Decimal("0") for name in [
        "operating_receipt", "own_account_transfer", "loan_proceeds", "refund",
        "capital_injection", "timing_difference", "unexplained", "operating_payment",
    ]}
    records = _supporting_records(case)
    classified = []
    seen = set()
    duplicate_count = 0
    for txn in transactions:
        kind = classify_transaction(txn.get("description") or "", txn.get("credit") or "0")
        amount = _amount(txn.get("credit"))
        matches = [record for record in records if _record_matches(txn, record)]
        outside = [record for record in matches if _outside_period(case, record.get("date") or "")]
        basis = "narration_hypothesis"
        if outside and kind == "operating_receipt":
            kind = "timing_difference"
            basis = "invoice_or_receipt_match"
        identity = (
            txn.get("date"), txn.get("description"), str(txn.get("credit") or "0"), str(txn.get("debit") or "0")
        )
        duplicate = identity in seen
        if duplicate:
            duplicate_count += 1
        else:
            seen.add(identity)
            grouped[kind] += amount
        classified.append({
            **txn,
            "classification": kind,
            "classification_basis": basis,
            "evidence_status": "provisional",
            "duplicate": duplicate,
            "matched_records": [record.get("record_id") for record in matches],
        })

    total_credits = sum(grouped[name] for name in grouped if name != "operating_payment")
    explained = (
        grouped["own_account_transfer"] + grouped["loan_proceeds"] + grouped["refund"] + grouped["capital_injection"]
    )
    # A timing label is a hypothesis, not proof, so it stays inside the unexplained remainder.
    if sales_value is None:
        debt_findings = _debt_schedule_findings(case)
        return stamp_result({
            "agent_name": "reconciliation",
            "status": "requires_human_review",
            "period": period_label(case),
            "findings": debt_findings,
            "unresolved_amount": None,
            "unresolved_to_sales": None,
            "transactions": classified,
            "review_required": True,
            "reason": "Reported sales were not extracted, so totals were not compared.",
            "errors": ["Reported sales were not extracted"],
        }, case, new_id(), now_iso())

    sales = Decimal(str(sales_value))
    difference = total_credits - sales
    unexplained = difference - explained
    if unexplained < 0:
        unexplained = Decimal("0")
    ratio = None if sales == 0 else unexplained / sales
    hypotheses = []
    if grouped["own_account_transfer"] > 0:
        hypotheses.append({
            "explanation": "apparent own-account transfer",
            "amount": _money(grouped["own_account_transfer"]),
            "evidence_status": "provisional",
            "support": "A matching debit in another account of the same business would support this.",
            "contradict": "No matching debit, or the credit is from a customer.",
        })
    if grouped["loan_proceeds"] > 0:
        hypotheses.append({
            "explanation": "apparent loan proceeds",
            "amount": _money(grouped["loan_proceeds"]),
            "evidence_status": "provisional",
            "support": "A loan agreement or disbursement advice matching the credit.",
            "contradict": "The credit narrative is a customer receipt.",
        })
    if grouped["refund"] > 0:
        hypotheses.append({
            "explanation": "apparent refund",
            "amount": _money(grouped["refund"]),
            "evidence_status": "provisional",
            "support": "A refund advice or reversal matching the credit.",
            "contradict": "The credit is a customer receipt.",
        })
    if grouped["capital_injection"] > 0:
        hypotheses.append({
            "explanation": "apparent capital injection",
            "amount": _money(grouped["capital_injection"]),
            "evidence_status": "provisional",
            "support": "A capital-account record matching the credit.",
            "contradict": "The credit is operating income.",
        })
    if grouped["timing_difference"] > 0:
        matched_ids = [
            record_id
            for txn in classified
            if txn.get("classification") == "timing_difference"
            for record_id in txn.get("matched_records") or []
            if record_id
        ]
        support = "The receipt falls in this bank period and the invoice falls in another period."
        contradict = "No invoice outside the reporting period matches the credit."
        if matched_ids:
            support = "Matching invoice or receipt outside the case period: " + ", ".join(matched_ids) + "."
            contradict = "The amount match is not a full proof of the invoice settlement."
        hypotheses.append({
            "explanation": "possible timing difference",
            "amount": _money(grouped["timing_difference"]),
            "evidence_status": "provisional",
            "support": support,
            "contradict": contradict,
        })
    
    # LLM Analysis
    print(f"  🤖 Reconciliation Agent: Requesting AI risk assessment...")
    llm_analysis = await _llm_analyze_discrepancies(sales, total_credits, unexplained, hypotheses)
    print(f"  ✅ Reconciliation Agent: Materiality {llm_analysis.get('materiality_pct', 0):.1f}%")
    
    finding_status = "unresolved" if unexplained > 0 else "explained_with_evidence"
    if hypotheses and unexplained == 0:
        finding_status = "provisionally_explained"
    finding = {
        "finding": "Bank credits differ from reported sales" if difference != 0 else "Bank credits match reported sales",
        "sales": _money(sales),
        "bank_credits": _money(total_credits),
        "difference": _money(difference),
        "hypotheses": hypotheses,
        "unexplained_amount": _money(unexplained),
        "evidence_status": finding_status,
        "risk_interpretation": (
            "The unresolved difference needs clarification. It is not evidence of fraud by itself."
            if unexplained > 0
            else "Non-sales credits are provisional until the supporting records are matched."
        ),
        "next_action": (
            "Obtain the missing account or loan evidence and verify the unclassified credits."
            if unexplained > 0 or hypotheses
            else "No material bank-to-sales gap remains."
        ),
        "affected_metrics": ["bank-derived turnover", "cash-flow interpretation"],
        "input_source_refs": sales_refs + [txn.get("document_id") for txn in classified if txn.get("document_id")],
        "sales_field_status": sales_status,
        "classification_basis": "Narration can suggest a class. It is not proof.",
        "duplicate_transactions_excluded": duplicate_count,
    }
    findings = [finding] if difference != 0 or transactions else []
    findings.extend(_sales_conflicts(case))
    findings.extend(_debt_schedule_findings(case))
    review = unexplained > 0 or bool(hypotheses) or any(
        item["evidence_status"] in {"unresolved", "data_quality_issue", "requires_human_review"} for item in findings
    )
    result = {
        "agent_name": "reconciliation",
        "status": finding_status if difference != 0 else "verified",
        "period": period_label(case),
        "findings": findings,
        "unresolved_amount": _money(unexplained),
        "unresolved_to_sales": None if ratio is None else format(ratio.quantize(Decimal("0.0001")), "f"),
        "transactions": classified,
        "groups": {key: _money(value) for key, value in grouped.items()},
        "review_required": review,
        "limitations": [
            "Bank credits are not treated as revenue.",
            "Narration classes are provisional hypotheses.",
        ],
        "llm_analysis": llm_analysis,  # Add LLM insights
    }
    return stamp_result(result, case, new_id(), now_iso())


def _debt_schedule_findings(case: dict) -> list[dict]:
    schedules = []
    for document in case.get("documents") or []:
        if document.get("document_type") != "debt_schedule":
            continue
        for row in document.get("obligations") or []:
            if row.get("installment"):
                schedules.append({**row, "document_id": document.get("document_id")})
    if not schedules:
        return []
    field_value, refs, _status = read_field(case, "debt_service")
    findings = []
    for row in schedules:
        installment = _amount(row["installment"])
        common = {
            "hypotheses": [],
            "unexplained_amount": None,
            "affected_metrics": ["dscr_operating_cash_over_debt_service"],
            "input_source_refs": refs + [row.get("document_id")],
        }
        if field_value is None:
            findings.append({
                **common,
                "finding": "Debt schedule installment has no extracted debt-service field to compare",
                "evidence_status": "requires_human_review",
                "next_action": "Confirm which installment is the debt service for this period.",
                "risk_interpretation": "The schedule was not copied into DSCR without a single extracted field.",
            })
        elif _amount(field_value) == installment:
            findings.append({
                **common,
                "finding": "Debt schedule installment matches extracted debt service",
                "evidence_status": "explained_verified",
                "next_action": "No further debt-schedule comparison is required for this installment.",
                "risk_interpretation": "The two extracted amounts agree. The installment is not added a second time.",
            })
        else:
            findings.append({
                **common,
                "finding": "Debt schedule installment differs from extracted debt service",
                "evidence_status": "data_quality_issue",
                "next_action": "Resolve the debt-service field and the schedule before relying on DSCR.",
                "risk_interpretation": "The sources disagree. Neither amount was averaged.",
            })
    return findings


def _sales_conflicts(case: dict) -> list[dict]:
    period = period_label(case)
    by_key: dict[str, list] = {}
    for field in case.get("fields") or []:
        if field.get("key") not in {"sales", "revenue"} or field.get("period") != period:
            continue
        if field.get("status") not in {"verified", "extracted_zero"}:
            continue
        by_key.setdefault(field["key"], []).append(field)
    values = {str(field.get("value")) for fields in by_key.values() for field in fields}
    if len(values) < 2:
        return []
    return [{
        "finding": "Reported sales figures do not match across documents",
        "evidence_status": "data_quality_issue",
        "unexplained_amount": None,
        "hypotheses": [],
        "next_action": "Resolve the conflicting sales or revenue fields before relying on turnover.",
        "risk_interpretation": "The sources disagree. Neither value was averaged.",
        "input_source_refs": [field["field_id"] for fields in by_key.values() for field in fields],
        "affected_metrics": ["gross_margin", "debtor_days", "unresolved_to_sales"],
    }]
