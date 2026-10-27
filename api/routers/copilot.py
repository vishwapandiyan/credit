"""Agent 7 copilot API — persistent, context-aware credit officer assistant.

Mounted under the existing `/cases/{case_id}/copilot/*` and `/desk/copilot/*`
prefixes, reusing `officer_from_request` for authentication/authorization
exactly like every other desk route (see msme/desk_auth.py). No new auth
mechanism is introduced here.

Endpoints added by this module (see docs/copilot.md for the full contract):

  POST   /cases/{case_id}/copilot/message        Send a message, get a reply (JSON)
  POST   /cases/{case_id}/copilot/message/stream  Same, but streamed via SSE
  POST   /cases/{case_id}/copilot/confirm         Execute a previously-proposed
                                                    consequential tool call
  GET    /cases/{case_id}/copilot/history         Conversation history for this
                                                    officer + case
  GET    /cases/{case_id}/copilot/tasks           Task history for this case
  GET    /cases/{case_id}/copilot/tasks/{task_id} One task's status/progress
  POST   /cases/{case_id}/copilot/tasks/{task_id}/cancel
  GET    /cases/{case_id}/copilot/tools           The tool registry the UI can
                                                    render as "quick actions"
  GET    /desk/copilot/preferences                Officer preferences (delegates
                                                    to the existing preferences store)
"""

from __future__ import annotations

import json
import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from msme.copilot_agent import handle_copilot_message, tool_catalog_for_ui
from msme.copilot_store import get_copilot_store
from msme.copilot_tools import ToolError
from msme.desk_auth import officer_from_request
from msme.store import get_store

router = APIRouter(prefix="/cases/{case_id}/copilot", tags=["Copilot"])


def _officer(request: Request) -> str:
    return officer_from_request(request)


def _case_or_404(case_id: str) -> dict:
    case = get_store().get(case_id)
    if not case:
        raise HTTPException(status_code=404, detail="Case not found")
    return case


@router.post("/message")
async def send_message(case_id: str, payload: dict, request: Request):
    actor = _officer(request)
    _case_or_404(case_id)
    message = (payload.get("message") or "").strip()
    if not message:
        raise HTTPException(status_code=422, detail="message is required")
    started = time.perf_counter()
    ok = True
    try:
        result = await handle_copilot_message(case_id, message, actor)
        return result
    except KeyError:
        ok = False
        raise HTTPException(status_code=404, detail="Case not found")
    except ToolError as exc:
        ok = False
        raise HTTPException(status_code=422, detail=str(exc))
    finally:
        get_store().record_metric("copilot_message", int((time.perf_counter() - started) * 1000), ok)


@router.post("/message/stream")
async def send_message_stream(case_id: str, payload: dict, request: Request):
    """Server-Sent Events stream. Emits incremental status events while the
    copilot resolves the request, then a final `result` event with the same
    payload `POST /message` returns. This gives the frontend real
    "running -> completed/failed" state without a new transport dependency
    (the repo has no existing SSE infra, but no WebSocket message-type
    protocol for chat either — SSE is the smaller addition for a
    request/response-shaped chat turn).
    """
    actor = _officer(request)
    _case_or_404(case_id)
    message = (payload.get("message") or "").strip()
    if not message:
        raise HTTPException(status_code=422, detail="message is required")

    async def event_stream():
        def sse(event: str, data: dict) -> str:
            return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"

        yield sse("status", {"state": "running", "detail": "Copilot is working on this request."})
        try:
            result = await handle_copilot_message(case_id, message, actor)
        except KeyError:
            yield sse("status", {"state": "failed", "detail": "Case not found."})
            yield sse("error", {"detail": "Case not found"})
            return
        except ToolError as exc:
            yield sse("status", {"state": "failed", "detail": str(exc)})
            yield sse("error", {"detail": str(exc)})
            return
        except Exception as exc:  # noqa: BLE001
            yield sse("status", {"state": "failed", "detail": f"{exc.__class__.__name__}: {exc}"})
            yield sse("error", {"detail": "The copilot could not complete this request."})
            return
        state = "completed"
        if result.get("requires_confirmation"):
            state = "needs_confirmation"
        yield sse("status", {"state": state})
        yield sse("result", result)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/confirm")
async def confirm_tool(case_id: str, payload: dict, request: Request):
    """Execute a consequential tool call the officer has explicitly
    confirmed (e.g. after seeing the `requires_confirmation` response from
    /message). The tool name and args must match what was proposed — the
    frontend echoes back `pending_tool`/`pending_args` from the prior turn.
    """
    actor = _officer(request)
    _case_or_404(case_id)
    tool_name = payload.get("tool")
    if not tool_name:
        raise HTTPException(status_code=422, detail="tool is required")
    args = payload.get("args") or {}
    message = payload.get("message") or f"Confirmed: {tool_name}"
    try:
        result = await handle_copilot_message(case_id, message, actor, confirmed_tool=tool_name, confirmed_args=args)
        return result
    except KeyError:
        raise HTTPException(status_code=404, detail="Case not found")
    except ToolError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/history")
def get_history(case_id: str, request: Request):
    actor = _officer(request)
    _case_or_404(case_id)
    session = get_copilot_store().get_or_create_session(actor, case_id)
    return {"session_id": session["session_id"], "objective": session.get("objective"), "messages": session.get("messages") or []}


@router.put("/objective")
def set_objective(case_id: str, payload: dict, request: Request):
    actor = _officer(request)
    _case_or_404(case_id)
    objective = (payload.get("objective") or "").strip()
    get_copilot_store().set_objective(actor, case_id, objective)
    return {"objective": objective}


@router.get("/tasks")
def list_tasks(case_id: str, request: Request):
    actor = _officer(request)
    _case_or_404(case_id)
    return {"tasks": get_copilot_store().list_tasks(case_id, actor)}


@router.get("/tasks/{task_id}")
def get_task(case_id: str, task_id: str, request: Request):
    _officer(request)
    _case_or_404(case_id)
    task = get_copilot_store().get_task(task_id)
    if not task or task["case_id"] != case_id:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.post("/tasks/{task_id}/cancel")
def cancel_task(case_id: str, task_id: str, request: Request):
    actor = _officer(request)
    _case_or_404(case_id)
    try:
        task = get_copilot_store().cancel_task(task_id, actor)
    except KeyError:
        raise HTTPException(status_code=404, detail="Task not found")
    if task["case_id"] != case_id:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.get("/tools")
def list_tools(case_id: str, request: Request):
    _officer(request)
    _case_or_404(case_id)
    return {"tools": tool_catalog_for_ui()}


@router.get("/audit")
def list_audit(case_id: str, request: Request):
    """Tool-call audit log for this case — actor, inputs, outcome, outputs
    (summarized), independent of the case document's own audit list.
    """
    _officer(request)
    _case_or_404(case_id)
    return {"tool_calls": get_copilot_store().list_tool_calls(case_id)}
