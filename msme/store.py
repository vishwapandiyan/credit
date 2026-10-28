"""Case persistence for the underwriting desk.

JSON is the local store. Set MSME_DATABASE_URL to use PostgreSQL when a
driver and database are available. The case document shape is the same.
"""

from __future__ import annotations

import json
import os
import shutil
import threading
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Optional

from msme.pipeline_status import initial_pipeline


ROOT = Path(__file__).resolve().parents[1]


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def jsonable(value):
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, Path):
        return str(value)
    raise TypeError(f"Cannot serialize {type(value)}")


class JsonCaseStore:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.upload_dir = self.path.parent / "msme_uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        if not self.path.exists():
            self._write({"cases": {}, "metrics": _empty_metrics()})

    def _key_path(self) -> Path:
        return self.path.with_name(self.path.name + ".key")

    def _fernet(self):
        from cryptography.fernet import Fernet

        key_path = self._key_path()
        if not key_path.exists():
            key_path.write_bytes(Fernet.generate_key())
            try:
                key_path.chmod(0o600)
            except OSError:
                pass
        return Fernet(key_path.read_bytes().strip())

    def _read(self) -> dict:
        raw = self.path.read_bytes()
        if raw.lstrip().startswith(b"{") or raw.lstrip().startswith(b"["):
            payload = json.loads(raw)
        else:
            payload = json.loads(self._fernet().decrypt(raw))
        payload.setdefault("cases", {})
        payload.setdefault("metrics", _empty_metrics())
        payload.setdefault("preferences", {})
        payload.setdefault("deletions", [])
        return payload

    def _write(self, payload: dict) -> None:
        temporary = self.path.with_suffix(".tmp")
        token = self._fernet().encrypt(json.dumps(payload, default=jsonable).encode("utf-8"))
        temporary.write_bytes(token)
        temporary.replace(self.path)

    def create(self, fields: dict) -> dict:
        case = {
            "case_id": new_id(),
            "business_name": fields["business_name"],
            "business_identifier": fields.get("business_identifier") or "",
            "facility_type": fields.get("facility_type") or "working_capital",
            "requested_amount": str(fields.get("requested_amount") or "0"),
            "tenure_months": int(fields.get("tenure_months") or 36),
            "purpose": fields.get("purpose") or "",
            "period_start": fields["period_start"],
            "period_end": fields["period_end"],
            "interest_rate": str(fields.get("interest_rate") or "0.14"),
            "policy_version": fields.get("policy_version") or _active_policy_version(),
            "status": "intake",
            "created_at": now_iso(),
            "documents": [],
            "fields": [],
            "coverage": {"missing_months": [], "missing_documents": [], "blockers": []},
            "financial": None,
            "reconciliation": None,
            "cashflow": None,
            "policy_result": None,
            "conflicts": [],
            "field_conflicts": [],
            "validation_findings": [],
            "cam_versions": [],
            "cam_custom_sections": [],
            "decision": None,
            "pipeline": initial_pipeline(),
            "audit": [],
            "access_log": [],
            "assist_log": [],
            "retention": {
                "days": int(os.getenv("MSME_RETAIN_DAYS", "2555")),
                "retain_until": (datetime.now(timezone.utc) + timedelta(days=int(os.getenv("MSME_RETAIN_DAYS", "2555")))).date().isoformat(),
                "legal_hold": False,
            },
            "bureau": {
                "status": "not_available",
                "score": None,
                "reason": "No authorized bureau feed is enabled.",
            },
        }
        self._append_audit(case, fields.get("actor") or "officer", "create_case", {"facility": case["facility_type"]})
        with self._lock:
            payload = self._read()
            payload["cases"][case["case_id"]] = case
            self._write(payload)
        return case

    def get(self, case_id: str) -> Optional[dict]:
        with self._lock:
            payload = self._read()
            case = payload["cases"].get(case_id)
            return json.loads(json.dumps(case)) if case else None

    def save(self, case: dict) -> dict:
        with self._lock:
            payload = self._read()
            if case["case_id"] not in payload["cases"]:
                raise KeyError(case["case_id"])
            payload["cases"][case["case_id"]] = case
            self._write(payload)
        return case

    def list_cases(self) -> list:
        with self._lock:
            payload = self._read()
            cases = list(payload["cases"].values())
        cases.sort(key=lambda item: item.get("created_at") or "", reverse=True)
        return [
            {
                "case_id": item["case_id"],
                "business_name": item["business_name"],
                "business_identifier": item.get("business_identifier") or "",
                "status": item["status"],
                "facility_type": item["facility_type"],
                "requested_amount": item.get("requested_amount"),
                "tenure_months": item.get("tenure_months"),
                "policy_version": item["policy_version"],
                "created_at": item["created_at"],
                "updated_at": _last_activity_at(item),
                "decision": item.get("decision"),
            }
            for item in cases
        ]

    def record_metric(self, name: str, latency_ms: int, ok: bool) -> None:
        with self._lock:
            payload = self._read()
            metrics = payload.setdefault("metrics", _empty_metrics())
            bucket = metrics.setdefault(name, {"count": 0, "failures": 0, "total_latency_ms": 0})
            bucket["count"] += 1
            bucket["total_latency_ms"] += int(latency_ms)
            if not ok:
                bucket["failures"] += 1
            self._write(payload)

    def metrics(self) -> dict:
        with self._lock:
            payload = self._read()
            return payload.get("metrics") or _empty_metrics()

    def log_access(self, case: dict, actor: str, action: str) -> dict:
        case.setdefault("access_log", []).append({"at": now_iso(), "actor": actor, "action": action})
        return self.save(case)

    def get_preferences(self, officer_id: str) -> dict:
        with self._lock:
            payload = self._read()
            saved = (payload.get("preferences") or {}).get(officer_id) or {}
        return {
            "officer_id": officer_id,
            "preferred_metrics": list(saved.get("preferred_metrics") or []),
            "detail_level": saved.get("detail_level") or "standard",
        }

    def save_preferences(self, officer_id: str, preferred_metrics: list, detail_level: str) -> dict:
        record = {
            "preferred_metrics": preferred_metrics,
            "detail_level": detail_level if detail_level in {"brief", "standard"} else "standard",
        }
        with self._lock:
            payload = self._read()
            payload.setdefault("preferences", {})[officer_id] = record
            self._write(payload)
        return self.get_preferences(officer_id)

    def get_policies(self) -> dict | None:
        """
        Uploaded and authored policy documents (see msme/policy_store.py).

        None until a document is saved, which keeps the shipped
        policies/working_capital_v1.yaml in force on a fresh install.
        """
        with self._lock:
            payload = self._read()
            saved = payload.get("policies")
        return dict(saved) if isinstance(saved, dict) else None

    def save_policies(self, record: dict) -> dict:
        with self._lock:
            payload = self._read()
            payload["policies"] = record
            self._write(payload)
        return record

    def get_risk_profile(self) -> dict | None:
        """
        The desk-wide risk appetite (see msme/risk_profile.py). Returns None
        until an officer saves one, which is how the industry-standard
        defaults stay in force on a fresh install.

        Stored desk-wide rather than per officer on purpose: lending appetite
        is the lender's policy, not a personal display preference.
        """
        with self._lock:
            payload = self._read()
            saved = payload.get("risk_profile")
        return dict(saved) if isinstance(saved, dict) else None

    def save_risk_profile(self, record: dict) -> dict:
        with self._lock:
            payload = self._read()
            payload["risk_profile"] = record
            self._write(payload)
        return record

    def delete_case(self, case_id: str, actor: str, reason: str) -> dict:
        with self._lock:
            payload = self._read()
            case = payload["cases"].get(case_id)
            if not case:
                raise KeyError(case_id)
            if (case.get("retention") or {}).get("legal_hold"):
                raise PermissionError("Case is on legal hold")
            payload["cases"].pop(case_id)
            payload.setdefault("deletions", []).append({
                "case_id": case_id,
                "business_name": case.get("business_name"),
                "actor": actor,
                "reason": reason,
                "at": now_iso(),
            })
            self._write(payload)
        folder = self.upload_dir / case_id
        if folder.exists():
            shutil.rmtree(folder)
        return {"deleted": case_id, "reason": reason}

    def set_retention(self, case_id: str, legal_hold: bool, days: int | None = None) -> dict:
        with self._lock:
            payload = self._read()
            case = payload["cases"].get(case_id)
            if not case:
                raise KeyError(case_id)
            retention = case.setdefault("retention", {})
            retention["legal_hold"] = bool(legal_hold)
            if days:
                retention["days"] = int(days)
                retention["retain_until"] = (datetime.now(timezone.utc) + timedelta(days=int(days))).date().isoformat()
            payload["cases"][case_id] = case
            self._write(payload)
        return case["retention"]

    def purge_expired(self, actor: str) -> list:
        today = datetime.now(timezone.utc).date().isoformat()
        removed = []
        with self._lock:
            payload = self._read()
            for case_id, case in list(payload["cases"].items()):
                retention = case.get("retention") or {}
                if retention.get("legal_hold"):
                    continue
                if (retention.get("retain_until") or "9999-12-31") > today:
                    continue
                payload["cases"].pop(case_id)
                payload.setdefault("deletions", []).append({
                    "case_id": case_id,
                    "actor": actor,
                    "reason": "retention expired",
                    "at": now_iso(),
                })
                removed.append(case_id)
            if removed:
                self._write(payload)
        for case_id in removed:
            folder = self.upload_dir / case_id
            if folder.exists():
                shutil.rmtree(folder)
        return removed

    def _append_audit(self, case: dict, actor: str, action: str, detail: dict) -> None:
        case.setdefault("audit", []).append(
            {"at": now_iso(), "actor": actor, "action": action, "detail": detail}
        )


def _empty_metrics() -> dict:
    return {}


def _last_activity_at(case: dict) -> str:
    """Timestamp of the last real change to a case.

    There is no stored `updated_at` on the case document, and stamping one in
    `save()` would be wrong: `GET /cases/{id}` appends to `access_log` and then
    saves, so a mere read would masquerade as a change. Instead this derives
    the value from timestamps the pipeline already maintains for genuine
    mutations:

      * `pipeline.updated_at` — rewritten by msme.pipeline_status whenever a
        stage changes state.
      * the newest `audit[].at` — appended for real actions only
        (create_case, reextract, officer_decision, retention, ...). `access_log`
        is a separate list and deliberately not consulted here.

    Falls back to `created_at` so the key is always a usable ISO timestamp.
    """
    candidates = [case.get("created_at")]

    pipeline_updated = (case.get("pipeline") or {}).get("updated_at")
    if pipeline_updated:
        candidates.append(pipeline_updated)

    audit_entries = case.get("audit") or []
    candidates.extend(entry.get("at") for entry in audit_entries if entry.get("at"))

    # ISO-8601 UTC strings from now_iso() sort lexicographically.
    return max((value for value in candidates if value), default=case.get("created_at") or "")


_store: Optional[JsonCaseStore] = None
_store_key: Optional[str] = None
_override = False


def _active_policy_version() -> str:
    """
    The policy a new case is opened under.

    Imported lazily and defensively: msme.policy_store reads through this same
    store, so a module-scope import would be circular, and a brand-new store
    must still be able to create a case.
    """
    try:
        from msme.policy_store import active_version
        return active_version()
    except Exception:
        return "working_capital_v1"


def get_store() -> JsonCaseStore:
    global _store, _store_key
    if _override and _store is not None:
        return _store
    url = os.getenv("MSME_DATABASE_URL", "").strip()
    if url:
        key = "pg:" + url
        if _store is None or _store_key != key:
            _store = PostgresCaseStore(url)  # type: ignore[assignment]
            _store_key = key
        return _store
    path = os.getenv("MSME_STORE_PATH", str(ROOT / "data" / "msme_cases.json"))
    if _store is None or _store_key != path:
        _store = JsonCaseStore(Path(path))
        _store_key = path
    return _store


def set_store(store: JsonCaseStore) -> None:
    global _store, _store_key, _override
    _store = store
    _store_key = str(store.path)
    _override = True


class PostgresCaseStore(JsonCaseStore):
    """PostgreSQL case store. Used only when MSME_DATABASE_URL is set.

    Cases are stored as JSON documents so the desk schema can evolve without
    a migration for every new agent field. Relational queries can come later.
    """

    def __init__(self, url: str):
        try:
            import psycopg
        except ImportError as exc:
            raise RuntimeError("Install psycopg to use MSME_DATABASE_URL") from exc
        self._psycopg = psycopg
        self.url = url
        self.path = ROOT / "data" / "msme_cases.json"
        self.upload_dir = ROOT / "data" / "msme_uploads"
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS msme_cases (
                    case_id TEXT PRIMARY KEY,
                    document JSONB NOT NULL,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS msme_metrics (
                    name TEXT PRIMARY KEY,
                    document JSONB NOT NULL
                )
                """
            )
            conn.commit()

    def _connect(self):
        return self._psycopg.connect(self.url)

    def _read(self) -> dict:
        with self._connect() as conn:
            rows = conn.execute("SELECT case_id, document FROM msme_cases").fetchall()
            metrics_row = conn.execute("SELECT document FROM msme_metrics WHERE name = %s", ("all",)).fetchone()
        cases = {case_id: document for case_id, document in rows}
        metrics = metrics_row[0] if metrics_row else _empty_metrics()
        return {"cases": cases, "metrics": metrics}

    def _write(self, payload: dict) -> None:
        with self._connect() as conn:
            for case_id, document in payload["cases"].items():
                conn.execute(
                    """
                    INSERT INTO msme_cases (case_id, document, updated_at)
                    VALUES (%s, %s::jsonb, NOW())
                    ON CONFLICT (case_id) DO UPDATE SET document = EXCLUDED.document, updated_at = NOW()
                    """,
                    (case_id, json.dumps(document, default=jsonable)),
                )
            conn.execute(
                """
                INSERT INTO msme_metrics (name, document) VALUES (%s, %s::jsonb)
                ON CONFLICT (name) DO UPDATE SET document = EXCLUDED.document
                """,
                ("all", json.dumps(payload.get("metrics") or {}, default=jsonable)),
            )
            conn.commit()
