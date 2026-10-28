"""Officer-desk API. The customer origination routes stay registered and unused here."""

from __future__ import annotations

import json
import time
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response

from msme.agent_document import apply_correction, ingest_path
from msme.agent_policy import load_policy
from msme.desk_auth import login, officer_from_request
from msme.policy_author import draft_policy, summarise_changes
from msme.policy_store import (
    activation_history as policy_activation_history,
    active_version as policy_active_version,
    available_metrics,
    delete_document as policy_delete,
    diff_against_active as policy_diff,
    get_document as policy_get_document,
    list_documents as list_policies,
    activate as policy_activate,
    save_document as save_policy_document,
    summarise_document as summarise_policy,
    validate_document as validate_policy_document,
)
from msme.risk_profile import (
    GROUP_ORDER,
    TEMPLATE_ORDER,
    TEMPLATES,
    active_policy_version,
    active_profile,
    affected,
    grading_ladder,
    history,
    is_policy_admin,
    knob_catalogue,
    permission_note,
    resolve,
    review_profile,
    save_profile,
    simulate,
    validate,
)
from msme.integrations import benchmark_view, bureau_status
from msme.orchestrator import analyze_case, assist_case
from utils.msme_calculations import FORMULAS
from msme.pipeline_status import mark_decision
from msme.samples import load_sample
from msme.store import get_store, now_iso

router = APIRouter(prefix="/cases", tags=["Underwriting desk"])
desk_router = APIRouter(prefix="/desk", tags=["Underwriting desk"])


def officer_actor(request: Request) -> str:
    return officer_from_request(request)


def _case_or_404(case_id: str) -> tuple:
    store = get_store()
    case = store.get(case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return store, case


@router.get("")
def list_cases(request: Request):
    officer_actor(request)
    return {"cases": get_store().list_cases()}


@router.post("")
def create_case(payload: dict, request: Request):
    actor = officer_actor(request)
    required = ["business_name", "period_start", "period_end"]
    missing = [key for key in required if not payload.get(key)]
    if missing:
        raise HTTPException(status_code=422, detail=f"Missing {', '.join(missing)}")
    payload["actor"] = actor
    case = get_store().create(payload)
    return case


@router.get("/{case_id}")
def get_case(case_id: str, request: Request):
    actor = officer_actor(request)
    store, case = _case_or_404(case_id)
    case.setdefault("access_log", []).append({"at": now_iso(), "actor": actor, "action": "read_case"})
    store.save(case)
    return case


@router.post("/{case_id}/documents")
async def upload_documents(case_id: str, request: Request, files: list[UploadFile] = File(...)):
    actor = officer_actor(request)
    store, case = _case_or_404(case_id)
    started = time.perf_counter()
    ok = True
    try:
        for upload in files:
            destination = store.upload_dir / f"incoming_{upload.filename}"
            destination.write_bytes(await upload.read())
            ingest_path(case, destination, upload.filename or "upload", actor, store.upload_dir)
            destination.unlink(missing_ok=True)
        store.save(case)
        return await analyze_case(case_id)
    except Exception:
        ok = False
        raise
    finally:
        get_store().record_metric("extract", int((time.perf_counter() - started) * 1000), ok)


@router.post("/{case_id}/extract")
async def extract_case(case_id: str, request: Request):
    """Re-read stored originals. Uploads already extract once."""
    officer_actor(request)
    store, case = _case_or_404(case_id)
    from msme.agent_document import extract_file

    case["fields"] = []
    for document in case.get("documents") or []:
        parsed = extract_file(Path(document["path"]), document["document_id"], case["period_start"], case["period_end"])
        document["document_type"] = parsed["document_type"]
        document["readable"] = parsed.get("readable", False)
        document["missing_months"] = parsed.get("missing_months") or []
        document["months_present"] = parsed.get("months_present") or []
        document["transactions"] = parsed.get("transactions") or []
        document["prompt_injection_detected"] = parsed.get("prompt_injection_detected", False)
        case["fields"].extend(parsed.get("fields") or [])
    case["audit"].append({"at": now_iso(), "actor": officer_actor(request), "action": "reextract", "detail": {}})
    store.save(case)
    return await analyze_case(case_id)


@router.get("/{case_id}/fields")
def list_fields(case_id: str, request: Request):
    officer_actor(request)
    _store, case = _case_or_404(case_id)
    review = [
        field for field in case["fields"]
        if field["status"] in {"provisional", "not_readable", "not_available"}
    ]
    return {"fields": case["fields"], "review": review}


@router.post("/{case_id}/fields/{field_id}/correct")
async def correct_field(case_id: str, field_id: str, payload: dict, request: Request):
    actor = officer_actor(request)
    store, case = _case_or_404(case_id)
    if "value" not in payload:
        raise HTTPException(status_code=422, detail="value is required")
    updated = apply_correction(case, field_id, payload["value"], actor, payload.get("reason") or "")
    if not updated:
        raise HTTPException(status_code=404, detail="Field not found")
    store.save(case)
    return await analyze_case(case_id)


@router.post("/{case_id}/analyze")
async def analyze(case_id: str, request: Request):
    officer_actor(request)
    _case_or_404(case_id)
    started = time.perf_counter()
    ok = True
    try:
        return await analyze_case(case_id)
    except Exception:
        ok = False
        raise
    finally:
        get_store().record_metric("analyze", int((time.perf_counter() - started) * 1000), ok)


@router.post("/{case_id}/samples/{scenario}")
async def load_scenario(case_id: str, scenario: str, request: Request):
    actor = officer_actor(request)
    store, case = _case_or_404(case_id)
    try:
        load_sample(case, scenario, actor, store.upload_dir)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    store.save(case)
    return await analyze_case(case_id)


@router.get("/{case_id}/cam")
def get_cam(case_id: str, request: Request):
    officer_actor(request)
    _store, case = _case_or_404(case_id)
    versions = case.get("cam_versions") or []
    return {
        "latest": versions[-1] if versions else None,
        "versions": [{"version": item["version"], "created_at": item["created_at"]} for item in versions],
    }


@router.post("/{case_id}/decision")
def record_decision(case_id: str, payload: dict, request: Request):
    actor = officer_actor(request)
    store, case = _case_or_404(case_id)
    decision = payload.get("decision")
    if decision not in {"approve", "reject", "further_review"}:
        raise HTTPException(status_code=422, detail="decision must be approve, reject, or further_review")
    sanctioned_amount = payload.get("sanctioned_amount")
    if sanctioned_amount is not None:
        try:
            sanctioned_amount = float(sanctioned_amount)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="sanctioned_amount must be a number")
        if sanctioned_amount < 0:
            raise HTTPException(status_code=422, detail="sanctioned_amount cannot be negative")
    case["decision"] = {
        "decision": decision,
        "conditions": payload.get("conditions") or "",
        "reason": payload.get("reason") or "",
        "sanctioned_amount": sanctioned_amount if decision == "approve" else None,
        "officer_id": actor,
        "at": now_iso(),
    }
    case["status"] = "decision_recorded"
    case.setdefault("audit", []).append(
        {"at": case["decision"]["at"], "actor": actor, "action": "officer_decision", "detail": case["decision"]}
    )
    mark_decision(case)
    store.save(case)
    saved = store.get(case_id)
    saved["system_sanction"] = False
    return saved


@router.post("/{case_id}/assist")
async def assist(case_id: str, payload: dict, request: Request):
    actor = officer_actor(request)
    _case_or_404(case_id)
    message = (payload.get("message") or "").strip()
    if not message:
        raise HTTPException(status_code=422, detail="message is required")
    started = time.perf_counter()
    result = await assist_case(case_id, message, actor)
    get_store().record_metric("assist", int((time.perf_counter() - started) * 1000), True)
    return result


@router.get("/{case_id}/bureau")
def bureau(case_id: str, request: Request):
    officer_actor(request)
    _case_or_404(case_id)
    return bureau_status()


def _document(case: dict, document_id: str) -> dict:
    for document in case.get("documents") or []:
        if document.get("document_id") == document_id:
            return document
    raise HTTPException(status_code=404, detail="Document not found")


def _safe_path(store, document: dict) -> Path:
    root = store.upload_dir.resolve()
    target = Path(document["path"]).resolve()
    if root != target and root not in target.parents:
        raise HTTPException(status_code=403, detail="Document path is outside the case store")
    if not target.exists():
        raise HTTPException(status_code=404, detail="Stored file is missing")
    return target


@router.get("/{case_id}/documents/{document_id}/excerpt")
def document_excerpt(case_id: str, document_id: str, request: Request):
    officer_actor(request)
    store, case = _case_or_404(case_id)
    document = _document(case, document_id)
    target = _safe_path(store, document)
    suffix = target.suffix.lower()
    if suffix == ".csv":
        text = target.read_text()
        return {"kind": "table", "file_name": document["file_name"], "page": 1, "text": text[:8000]}
    if suffix == ".json":
        return {"kind": "json", "file_name": document["file_name"], "page": 1, "text": target.read_text()[:8000]}
    if suffix == ".pdf":
        return {"kind": "pdf", "file_name": document["file_name"], "page": 1, "text": ""}
    if suffix in {".png", ".jpg", ".jpeg", ".webp"}:
        return {"kind": "image", "file_name": document["file_name"], "page": 1, "text": ""}
    return {"kind": "other", "file_name": document["file_name"], "page": 1, "text": document.get("unread_reason") or ""}


@router.get("/{case_id}/documents/{document_id}/file")
def document_file(case_id: str, document_id: str, request: Request):
    officer_actor(request)
    store, case = _case_or_404(case_id)
    document = _document(case, document_id)
    target = _safe_path(store, document)
    return FileResponse(target, filename=document["file_name"])


@router.post("/{case_id}/benchmarks/sample")
async def attach_sample_benchmark(case_id: str, request: Request):
    officer_actor(request)
    store, case = _case_or_404(case_id)
    sample = Path(__file__).resolve().parents[2] / "msme" / "fixtures" / "benchmarks" / "trading_fy2024.json"
    case["benchmark_source"] = json.loads(sample.read_text())
    case.setdefault("audit", []).append({
        "at": now_iso(),
        "actor": officer_actor(request),
        "action": "attach_benchmark",
        "detail": {"source": case["benchmark_source"].get("source"), "live_feed": False},
    })
    store.save(case)
    return await analyze_case(case_id)


@router.post("/{case_id}/retention")
def update_retention(case_id: str, payload: dict, request: Request):
    actor = officer_actor(request)
    store, _case = _case_or_404(case_id)
    try:
        retention = store.set_retention(case_id, bool(payload.get("legal_hold")), payload.get("days"))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Case not found") from exc
    case = store.get(case_id)
    case.setdefault("audit", []).append({
        "at": now_iso(),
        "actor": actor,
        "action": "retention",
        "detail": retention,
    })
    store.save(case)
    return case


@router.delete("/{case_id}")
def delete_case(case_id: str, payload: dict, request: Request):
    actor = officer_actor(request)
    reason = (payload.get("reason") or "").strip()
    if not reason:
        raise HTTPException(status_code=422, detail="A deletion reason is required")
    store, _case = _case_or_404(case_id)
    try:
        return store.delete_case(case_id, actor, reason)
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@desk_router.post("/login")
def desk_login(payload: dict):
    token = login(payload.get("officer_id") or "", payload.get("password") or "")
    return {"token": token, "officer_id": payload.get("officer_id"), "role": "officer"}


@desk_router.get("/preferences")
def get_preferences(request: Request):
    actor = officer_actor(request)
    return get_store().get_preferences(actor)


@desk_router.put("/preferences")
def put_preferences(payload: dict, request: Request):
    actor = officer_actor(request)
    metrics = [item for item in (payload.get("preferred_metrics") or []) if item in FORMULAS]
    return get_store().save_preferences(actor, metrics, payload.get("detail_level") or "standard")


@desk_router.post("/retention/purge")
def purge_retention(request: Request):
    actor = officer_actor(request)
    return {"deleted": get_store().purge_expired(actor)}


@desk_router.get("/metrics")
def metrics(request: Request):
    officer_actor(request)
    return get_store().metrics()


# --- Financial agent configuration ----------------------------------------
# The desk's risk appetite. Reads are cheap and deterministic; the only
# model-backed endpoint is /risk-profile/review, and it is never called as a
# side effect of loading or saving.


def _rule_count() -> int:
    try:
        return len(load_policy(None).get("rules") or [])
    except (ValueError, OSError):
        return 0


def policy_admin_actor(request: Request) -> str:
    """Officer identity, further required to be a policy administrator."""
    actor = officer_actor(request)
    if not is_policy_admin(actor):
        raise HTTPException(
            status_code=403,
            detail="Changing lending policy requires a policy administrator.",
        )
    return actor


@desk_router.get("/risk-profile")
def get_risk_profile(request: Request):
    actor = officer_actor(request)
    profile = active_profile()
    return {
        "active": profile,
        "templates": [TEMPLATES[name] for name in TEMPLATE_ORDER],
        "knobs": knob_catalogue(profile["values"]),
        "groups": list(GROUP_ORDER),
        "grading": grading_ladder(profile["values"], _rule_count()),
        "policy_version": active_policy_version(),
        "can_edit": is_policy_admin(actor),
        "permission_note": permission_note(),
        "history": history(),
    }


@desk_router.put("/risk-profile")
def put_risk_profile(payload: dict, request: Request):
    actor = policy_admin_actor(request)
    body = payload or {}
    template = body.get("template") or "custom"
    try:
        saved = save_profile(template, body.get("values"), actor, body.get("note"))
    except ValueError as exc:
        # save_profile serialises field-level errors so the console can mark
        # the offending inputs rather than showing one opaque message.
        try:
            errors = json.loads(str(exc))
        except json.JSONDecodeError:
            errors = [{"field": None, "message": str(exc)}]
        raise HTTPException(status_code=422, detail=errors) from exc
    return {
        "active": saved,
        "knobs": knob_catalogue(saved["values"]),
        "grading": grading_ladder(saved["values"], _rule_count()),
        "policy_version": active_policy_version(),
        "history": history(),
    }


@desk_router.post("/risk-profile/preview")
def preview_risk_profile(payload: dict, request: Request):
    """
    What a candidate profile would change: the policy checks and agents it
    reaches, plus a replay over real stored cases. Deterministic arithmetic —
    no model call. Validation errors come back here too, so the console can
    flag bad input before an administrator tries to save it.
    """
    officer_actor(request)
    supplied = (payload or {}).get("values")
    errors = validate(supplied)
    values = resolve(supplied)
    return {
        "values": values,
        "errors": errors,
        "knobs": knob_catalogue(values),
        "grading": grading_ladder(values, _rule_count()),
        "affected": affected(values),
        "impact": None if errors else simulate(values),
    }


@desk_router.get("/risk-profile/history")
def get_risk_profile_history(request: Request):
    officer_actor(request)
    return {"history": history(), "policy_version": active_policy_version()}


@desk_router.post("/risk-profile/summary")
async def summarise_risk_profile(payload: dict, request: Request):
    """
    Plain-language briefing on a pending threshold change.

    The model phrases consequences this endpoint computes first; it is never
    asked what the impact is. If it is unavailable the computed impact is
    unaffected, which is why this is a separate call rather than part of
    /preview.
    """
    officer_actor(request)
    supplied = (payload or {}).get("values")
    if validate(supplied):
        raise HTTPException(status_code=422, detail="Fix the values before asking for a summary.")
    values = resolve(supplied)
    return await summarise_changes(affected(values), simulate(values))


# --- Policy documents ------------------------------------------------------
# The rule set the credit policy agent executes. Reads are open to any
# officer; writing or activating a document is restricted the same way
# threshold changes are.


@desk_router.get("/policies")
def get_policies(request: Request):
    officer_actor(request)
    active = policy_active_version()
    document = policy_get_document(active)
    return {
        "active": active,
        "active_document": {
            **{k: v for k, v in (document or {}).items() if k != "parsed"},
            "summary": summarise_policy((document or {}).get("parsed") or {}),
        } if document else None,
        "documents": list_policies(),
        "available_metrics": available_metrics(),
        "activation_history": policy_activation_history(),
        "can_edit": is_policy_admin(officer_from_request(request)),
    }


@desk_router.post("/policies/validate")
def validate_policy(payload: dict, request: Request):
    """Check a document without storing it, and show what it would change."""
    officer_actor(request)
    text = (payload or {}).get("yaml_text") or ""
    parsed, errors = validate_policy_document(text)
    return {
        "errors": errors,
        "summary": summarise_policy(parsed) if parsed and not errors else None,
        "diff": policy_diff(parsed) if parsed and not errors else None,
    }


@desk_router.post("/policies")
def create_policy(payload: dict, request: Request):
    actor = policy_admin_actor(request)
    body = payload or {}
    try:
        record = save_policy_document(
            body.get("yaml_text") or "",
            body.get("source") or "uploaded",
            actor,
            body.get("note"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=exc.args[0]) from exc
    return {
        "policy_version": record["policy_version"],
        "summary": record["summary"],
        "status": record["status"],
        "documents": list_policies(),
    }


@desk_router.post("/policies/{version}/activate")
def activate_policy(version: str, request: Request):
    """
    Put a document in force for cases created from now on.

    Deliberately separate from saving: a document that merely parsed, or that
    a model drafted, must not start judging live applications.
    """
    actor = policy_admin_actor(request)
    try:
        result = policy_activate(version, actor)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Policy '{version}' not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=exc.args[0]) from exc
    return {**result, "documents": list_policies(), "activation_history": policy_activation_history()}


@desk_router.delete("/policies/{version}")
def remove_policy(version: str, request: Request):
    actor = policy_admin_actor(request)
    try:
        return {**policy_delete(version, actor), "documents": list_policies()}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Policy '{version}' not found") from exc
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@desk_router.post("/policies/draft")
async def draft_policy_document(payload: dict, request: Request):
    """
    Translate a plain-language lending instruction into a candidate document.

    Returns a draft for review together with its validation result. Nothing is
    stored or activated here, so a hallucinated rule cannot reach a live
    application — it can only fail validation on screen.
    """
    policy_admin_actor(request)
    existing = [doc["policy_version"] for doc in list_policies()]
    drafted = await draft_policy(
        (payload or {}).get("instruction") or "",
        available_metrics(),
        existing,
    )
    text = drafted.get("yaml_text")
    if not text:
        return {**drafted, "errors": [], "summary": None, "diff": None}
    parsed, errors = validate_policy_document(text)
    return {
        **drafted,
        "errors": errors,
        "summary": summarise_policy(parsed) if parsed and not errors else None,
        "diff": policy_diff(parsed) if parsed and not errors else None,
    }


@desk_router.post("/risk-profile/review")
async def review_risk_profile(payload: dict, request: Request):
    """The single LLM-backed endpoint in this feature. Officer-initiated only."""
    officer_actor(request)
    return await review_profile((payload or {}).get("values") or {})


@desk_router.get("/benchmarks")
def benchmarks(request: Request, sector: str = "trading", sourced: bool = False):
    officer_actor(request)
    return benchmark_view(sector, sourced)


@router.get("/{case_id}/cam/pdf")
def get_cam_pdf(case_id: str, request: Request):
    """Generate and download CAM as PDF."""
    officer_actor(request)
    _store, case = _case_or_404(case_id)
    
    from utils.pdf_generator import generate_cam_pdf
    
    try:
        pdf_buffer = generate_cam_pdf(case)
        
        return Response(
            content=pdf_buffer.getvalue(),
            media_type="application/pdf",
            headers={
                "Content-Disposition": f"inline; filename=CAM_{case.get('business_name', 'unknown')}_{case_id[:8]}.pdf"
            }
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"PDF generation failed: {str(e)}")


@router.get("/{case_id}/cam/findings")
def get_cam_findings(case_id: str, request: Request):
    """Return the explainable-findings index for the case's latest CAM.

    Same data the interactive CAM PDF uses for its appendix — financial
    metrics, policy checks, reconciliation findings, and DSCR, each with
    finding/evidence/calculation/derivation/interpretation/policy_connection/
    limitations. Used by the frontend memo viewer's explanation panel so it
    shows the exact same explanation as the PDF, keyed by the same finding_id.
    """
    officer_actor(request)
    _store, case = _case_or_404(case_id)

    from msme.cam_explainability import build_explainable_findings

    try:
        findings = build_explainable_findings(case)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not build explainable findings: {str(e)}")

    return {"case_id": case_id, "findings": findings}
