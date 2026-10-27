"""Persistence for Agent 7's copilot sessions, tasks, and tool-call audit log.

This is deliberately a separate store concept from `JsonCaseStore`'s case
document. The case document (`msme/store.py`) is the authoritative source for
financial values, policy outcomes, and CAM content — this module never
duplicates or re-derives any of that. It only persists the *conversational*
and *task-execution* layer on top of it:

  - copilot_sessions: one thread per (officer_id, case_id), with messages and
    the officer's stated objective for that thread. Kept separate from
    `case["assist_log"]` (which remains, untouched, as the compact per-tool
    audit trail already covered by existing tests) so a richer conversation
    history doesn't bloat every unrelated case read/write.
  - copilot_tasks: one record per task execution (a single tool call or a
    multi-step plan), with a real status lifecycle
    (pending -> running -> completed|failed|cancelled), timestamps, inputs,
    outputs/output refs, and errors. This is the task history the UI renders.
  - copilot_tool_calls: an append-only audit log of every tool invocation —
    actor, case_id, tool name, inputs, outputs (or output refs), and outcome
    — independent of whether the officer's case is later deleted, so audit
    history survives case lifecycle operations that aren't audit-exempt.

Storage mirrors `JsonCaseStore`'s approach (single encrypted JSON document,
threading lock, atomic write) so it shares the same operational model and
the same at-rest encryption guarantees, without touching `msme/store.py`'s
schema or locking (avoids cross-store deadlocks and keeps the case document
read/write path exactly as tested today).
"""

from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path
from typing import Optional

from msme.store import ROOT, jsonable, now_iso, new_id

TASK_STATUSES = ("pending", "running", "completed", "failed", "cancelled")


class CopilotStore:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        if not self.path.exists():
            self._write({"sessions": {}, "tasks": {}, "tool_calls": []})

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
        payload.setdefault("sessions", {})
        payload.setdefault("tasks", {})
        payload.setdefault("tool_calls", [])
        return payload

    def _write(self, payload: dict) -> None:
        temporary = self.path.with_suffix(".tmp")
        token = self._fernet().encrypt(json.dumps(payload, default=jsonable).encode("utf-8"))
        temporary.write_bytes(token)
        temporary.replace(self.path)

    # ---- Sessions (conversation memory) ---------------------------------

    def _session_key(self, officer_id: str, case_id: str) -> str:
        return f"{officer_id}::{case_id}"

    def get_or_create_session(self, officer_id: str, case_id: str) -> dict:
        key = self._session_key(officer_id, case_id)
        with self._lock:
            payload = self._read()
            session = payload["sessions"].get(key)
            if session is None:
                session = {
                    "session_id": new_id(),
                    "officer_id": officer_id,
                    "case_id": case_id,
                    "objective": None,
                    "messages": [],
                    "created_at": now_iso(),
                    "updated_at": now_iso(),
                }
                payload["sessions"][key] = session
                self._write(payload)
            return json.loads(json.dumps(session))

    def get_session(self, officer_id: str, case_id: str) -> Optional[dict]:
        key = self._session_key(officer_id, case_id)
        with self._lock:
            payload = self._read()
            session = payload["sessions"].get(key)
            return json.loads(json.dumps(session)) if session else None

    def append_message(self, officer_id: str, case_id: str, role: str, content: str, extra: dict | None = None) -> dict:
        """Append one message to the officer's thread for this case.

        role is one of "officer" | "copilot" | "system". Content is always
        treated as data, never re-interpreted as an instruction when it is
        replayed back into a prompt (see copilot_tools.py / agent_assist.py).
        """
        key = self._session_key(officer_id, case_id)
        entry = {
            "message_id": new_id(),
            "at": now_iso(),
            "role": role,
            "content": content,
            **(extra or {}),
        }
        with self._lock:
            payload = self._read()
            session = payload["sessions"].get(key)
            if session is None:
                session = {
                    "session_id": new_id(),
                    "officer_id": officer_id,
                    "case_id": case_id,
                    "objective": None,
                    "messages": [],
                    "created_at": now_iso(),
                }
            session["messages"].append(entry)
            session["updated_at"] = now_iso()
            payload["sessions"][key] = session
            self._write(payload)
        return entry

    def set_objective(self, officer_id: str, case_id: str, objective: str) -> None:
        key = self._session_key(officer_id, case_id)
        with self._lock:
            payload = self._read()
            session = payload["sessions"].get(key)
            if session is None:
                return
            session["objective"] = objective
            session["updated_at"] = now_iso()
            payload["sessions"][key] = session
            self._write(payload)

    # ---- Tasks (execution tracking) --------------------------------------

    def create_task(self, officer_id: str, case_id: str, kind: str, description: str, plan: dict | None = None) -> dict:
        task = {
            "task_id": new_id(),
            "officer_id": officer_id,
            "case_id": case_id,
            "kind": kind,  # e.g. "tool_call" | "multi_agent" | "full_reanalysis"
            "description": description,
            "plan": plan or {},
            "status": "pending",
            "progress": 0,
            "steps": [],
            "outputs": None,
            "output_refs": [],
            "errors": [],
            "created_at": now_iso(),
            "updated_at": now_iso(),
            "started_at": None,
            "finished_at": None,
        }
        with self._lock:
            payload = self._read()
            payload["tasks"][task["task_id"]] = task
            self._write(payload)
        return task

    def update_task(self, task_id: str, **fields) -> dict:
        with self._lock:
            payload = self._read()
            task = payload["tasks"].get(task_id)
            if task is None:
                raise KeyError(task_id)
            task.update(fields)
            task["updated_at"] = now_iso()
            payload["tasks"][task_id] = task
            self._write(payload)
        return task

    def add_task_step(self, task_id: str, step: dict) -> dict:
        with self._lock:
            payload = self._read()
            task = payload["tasks"].get(task_id)
            if task is None:
                raise KeyError(task_id)
            task.setdefault("steps", []).append({"at": now_iso(), **step})
            task["updated_at"] = now_iso()
            payload["tasks"][task_id] = task
            self._write(payload)
        return task

    def get_task(self, task_id: str) -> Optional[dict]:
        with self._lock:
            payload = self._read()
            task = payload["tasks"].get(task_id)
            return json.loads(json.dumps(task)) if task else None

    def list_tasks(self, case_id: str, officer_id: str | None = None) -> list:
        with self._lock:
            payload = self._read()
            tasks = [t for t in payload["tasks"].values() if t["case_id"] == case_id]
        if officer_id:
            tasks = [t for t in tasks if t["officer_id"] == officer_id]
        tasks.sort(key=lambda t: t.get("created_at") or "", reverse=True)
        return tasks

    def cancel_task(self, task_id: str, actor: str) -> dict:
        with self._lock:
            payload = self._read()
            task = payload["tasks"].get(task_id)
            if task is None:
                raise KeyError(task_id)
            if task["status"] in {"completed", "failed", "cancelled"}:
                self._write(payload)
                return json.loads(json.dumps(task))
            task["status"] = "cancelled"
            task["finished_at"] = now_iso()
            task.setdefault("steps", []).append({"at": now_iso(), "note": f"Cancelled by {actor}"})
            task["updated_at"] = now_iso()
            payload["tasks"][task_id] = task
            self._write(payload)
        return task

    # ---- Tool-call audit log ---------------------------------------------

    def log_tool_call(
        self,
        actor: str,
        case_id: str,
        tool_name: str,
        inputs: dict,
        outcome: str,
        outputs: dict | None = None,
        error: str | None = None,
        task_id: str | None = None,
    ) -> dict:
        entry = {
            "id": new_id(),
            "at": now_iso(),
            "actor": actor,
            "case_id": case_id,
            "tool_name": tool_name,
            "inputs": inputs,
            "outcome": outcome,  # "allowed" | "denied" | "error"
            "outputs": outputs,
            "error": error,
            "task_id": task_id,
        }
        with self._lock:
            payload = self._read()
            payload["tool_calls"].append(entry)
            self._write(payload)
        return entry

    def list_tool_calls(self, case_id: str) -> list:
        with self._lock:
            payload = self._read()
        return [c for c in payload["tool_calls"] if c["case_id"] == case_id]


_store: Optional[CopilotStore] = None
_override = False


def get_copilot_store() -> CopilotStore:
    global _store
    import os

    if _override and _store is not None:
        return _store
    path = os.getenv("MSME_COPILOT_STORE_PATH", str(ROOT / "data" / "msme_copilot.json"))
    if _store is None or str(_store.path) != path:
        _store = CopilotStore(Path(path))
    return _store


def set_copilot_store(store: CopilotStore) -> None:
    global _store, _override
    _store = store
    _override = True
