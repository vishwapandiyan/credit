"""Officer tokens for the desk.

Development still accepts the role header so local tests keep working.
Any other environment requires a bearer token from /desk/login.
"""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi import HTTPException, Request

ROOT = Path(__file__).resolve().parents[1]
SECRET_PATH = ROOT / "data" / ".msme_auth_secret"


def _secret() -> str:
    configured = os.getenv("MSME_AUTH_SECRET", "").strip()
    if configured:
        return configured
    if not SECRET_PATH.exists():
        SECRET_PATH.parent.mkdir(parents=True, exist_ok=True)
        SECRET_PATH.write_text(os.urandom(32).hex())
        try:
            SECRET_PATH.chmod(0o600)
        except OSError:
            pass
    return SECRET_PATH.read_text().strip()


def issue_token(officer_id: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": officer_id,
        "role": "officer",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=12)).timestamp()),
    }
    return jwt.encode(payload, _secret(), algorithm="HS256")


def login(officer_id: str, password: str) -> str:
    expected = os.getenv("MSME_OFFICER_PASSWORD", "").strip()
    if not expected and os.getenv("APP_ENV", "development") == "development":
        expected = os.getenv("DEV_OTP", "").strip()
    if not expected or not officer_id.strip():
        raise HTTPException(status_code=503, detail="Officer login is not configured")
    if password != expected:
        raise HTTPException(status_code=401, detail="Officer login failed")
    return issue_token(officer_id.strip())


def officer_from_request(request: Request) -> str:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        token = header.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(token, _secret(), algorithms=["HS256"])
        except jwt.PyJWTError as exc:
            raise HTTPException(status_code=401, detail="Officer token is not valid") from exc
        if payload.get("role") != "officer":
            raise HTTPException(status_code=403, detail="Officer role required")
        return str(payload.get("sub") or "officer")
    role = (request.headers.get("x-officer-role") or "").strip().lower()
    actor = (request.headers.get("x-officer-id") or "officer").strip() or "officer"
    if role in {"customer", "none", "anonymous"}:
        raise HTTPException(status_code=403, detail="Officer role required")
    if os.getenv("APP_ENV", "development") != "development":
        raise HTTPException(status_code=401, detail="Officer token required")
    if not role and os.getenv("APP_ENV", "development") != "development":
        raise HTTPException(status_code=403, detail="Officer role required")
    return actor
