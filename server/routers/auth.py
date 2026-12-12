import base64
import hashlib
import hmac
import json
import os
import time
from contextvars import ContextVar
from typing import Any, Literal, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from database import SessionLocal
from models import Doctor, Patient

router = APIRouter(prefix="/api/auth", tags=["Auth"])

RoleType = Literal[
    "ADMIN",
    "DOCTOR",
    "NURSE",
    "OUTPATIENT",
    "INPATIENT",
    "PATIENT",
    "FINANCE",
    "STOCK",
]

_SECRET = os.getenv("SAATHI_AUTH_SECRET", "saathi-ward2-rbac-2026").encode("utf-8")

# Per-request authenticated actor metadata for cryptographic hash-chain attribution
_actor_ctx: ContextVar[Optional[dict[str, str]]] = ContextVar("_actor_ctx", default=None)


def set_request_actor(actor: Optional[dict[str, str]]) -> Any:
    return _actor_ctx.set(actor)


def reset_request_actor(token: Any) -> None:
    _actor_ctx.reset(token)


def get_request_actor() -> Optional[dict[str, str]]:
    return _actor_ctx.get()


DEMO_ACCOUNTS: list[dict[str, Any]] = [
    {
        "id": "OPS-01",
        "email": "priya.nair@saathi.hospital",
        "password": "saathi2026",
        "role": "ADMIN",
        "name": "Priya Nair",
        "title": "Hospital Command Ops",
        "department": "Operations",
        "doctor_id": None,
        "patient_id": None,
        "uhid": None,
        "bed_id": None,
        "care_setting": None,
        "ward": "Ward 2",
    },
    {
        "id": "DOC-01",
        "email": "kavitha.rao@saathi.hospital",
        "password": "saathi2026",
        "role": "DOCTOR",
        "name": "Dr. Kavitha Rao",
        "title": "Attending Physician · Cardiology",
        "department": "Cardiology",
        "doctor_id": 1,
        "patient_id": None,
        "uhid": None,
        "bed_id": None,
        "care_setting": None,
        "ward": "Consult 1",
    },
    {
        "id": "NUR-02",
        "email": "meera.k@saathi.hospital",
        "password": "saathi2026",
        "role": "NURSE",
        "name": "Nurse Priya Nair",
        "title": "Ward 2 & CareBridge Nurse",
        "department": "Inpatient Nursing",
        "doctor_id": None,
        "patient_id": None,
        "uhid": None,
        "bed_id": None,
        "care_setting": None,
        "ward": "Ward 2",
    },
    {
        "id": "UH-2088",
        "email": "ananya.uh2088@saathi.hospital",
        "password": "saathi2026",
        "role": "PATIENT",
        "inpatient": False,
        "name": "Ananya Sharma",
        "title": "Patient · At Home (OPD)",
        "department": "Cardiology",
        "doctor_id": None,
        "patient_id": 15,
        "uhid": "UH-2088",
        "bed_id": None,
        "care_setting": "OUTPATIENT",
        "ward": None,
    },
    {
        "id": "UH-2041",
        "email": "ramesh.uh2041@saathi.hospital",
        "password": "saathi2026",
        "role": "PATIENT",
        "inpatient": True,
        "name": "Ramesh Kumar",
        "title": "Patient · In Bed 102 (Fasting)",
        "department": "Cardiology",
        "doctor_id": None,
        "patient_id": 2,
        "uhid": "UH-2041",
        "bed_id": "102",
        "care_setting": "INPATIENT",
        "ward": "Ward 2",
    },
    {
        "id": "FIN-01",
        "email": "vikram.finance@saathi.hospital",
        "password": "saathi2026",
        "role": "FINANCE",
        "inpatient": False,
        "name": "Vikram Deshmukh",
        "title": "Finance & Billing Head",
        "department": "Finance & Payroll",
        "doctor_id": None,
        "patient_id": None,
        "uhid": None,
        "bed_id": None,
        "care_setting": None,
        "ward": "Accounts Wing",
    },
    {
        "id": "STK-01",
        "email": "suresh.stock@saathi.hospital",
        "password": "saathi2026",
        "role": "STOCK",
        "inpatient": False,
        "name": "Suresh Nair",
        "title": "In-House Stock & Pharmacy Manager",
        "department": "Pharmacy & Stores",
        "doctor_id": None,
        "patient_id": None,
        "uhid": None,
        "bed_id": None,
        "care_setting": None,
        "ward": "Central Pharmacy",
    },
]


def _public_user(acc: dict[str, Any]) -> dict[str, Any]:
    pub = {k: v for k, v in acc.items() if k != "password"}
    try:
        with SessionLocal() as db:
            if pub.get("role") == "PATIENT" and pub.get("uhid"):
                pat = db.query(Patient).filter(Patient.uhid == pub["uhid"]).first()
                if pat:
                    pub["patient_id"] = pat.id
                    pub["bed_id"] = pat.bed_id
                    pub["inpatient"] = bool(pat.bed_id)
                    pub["care_setting"] = "INPATIENT" if pat.bed_id else "OUTPATIENT"
            elif pub.get("role") == "DOCTOR":
                doc = (
                    db.query(Doctor).filter(Doctor.name == pub.get("name")).first()
                    or db.query(Doctor).filter(Doctor.department == pub.get("department", "Cardiology")).first()
                )
                if doc:
                    pub["doctor_id"] = doc.id
                    pub["ward"] = doc.room_no
    except Exception:
        pass
    return pub


def sign_token(user: dict[str, Any]) -> str:
    payload = {
        "id": user["id"],
        "role": user["role"],
        "name": user["name"],
        "doctor_id": user.get("doctor_id"),
        "patient_id": user.get("patient_id"),
        "bed_id": user.get("bed_id"),
        "care_setting": user.get("care_setting"),
        "uhid": user.get("uhid"),
        "exp": int(time.time()) + 86400 * 7,
    }
    raw = base64.urlsafe_b64encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    sig = hmac.new(_SECRET, raw.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_token(token: str) -> Optional[dict[str, Any]]:
    try:
        raw, sig = token.split(".", 1)
        expected = hmac.new(_SECRET, raw.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(base64.urlsafe_b64decode(raw.encode("ascii")).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        acc = next((a for a in DEMO_ACCOUNTS if a["id"] == data.get("id")), None)
        return _public_user(acc) if acc else data
    except Exception:
        return None


def require_roles(allowed: tuple[str, ...]) -> None:
    """Enforce RBAC when a signed-in user context is attached to the request."""
    ctx = get_request_actor()
    if ctx and ctx.get("actor_role") and ctx["actor_role"] not in allowed:
        raise HTTPException(
            status_code=403,
            detail=f"Role {ctx['actor_role']} is not permitted for this action (requires {', '.join(allowed)})",
        )


class LoginRequest(BaseModel):
    identifier: Optional[str] = None
    password: Optional[str] = None
    quick_role: Optional[RoleType] = None
    account_id: Optional[str] = None


@router.get("/roles")
def list_demo_roles():
    return {"roles": [_public_user(a) for a in DEMO_ACCOUNTS]}


@router.get("/demo-accounts")
@router.get("/demo-users")
def list_demo_accounts():
    accounts = [_public_user(a) for a in DEMO_ACCOUNTS]
    return {"ok": True, "accounts": accounts, "users": accounts, "roles": accounts}


@router.post("/login")
def login(req: LoginRequest):
    match = None
    if req.account_id:
        match = next(
            (a for a in DEMO_ACCOUNTS if a["id"].lower() == req.account_id.strip().lower()),
            None,
        )
    elif req.quick_role:
        if req.quick_role == "OUTPATIENT":
            match = next((a for a in DEMO_ACCOUNTS if a["id"] == "UH-2088"), None)
        elif req.quick_role == "INPATIENT":
            match = next((a for a in DEMO_ACCOUNTS if a["id"] == "UH-2041"), None)
        else:
            match = next((a for a in DEMO_ACCOUNTS if a["role"] == req.quick_role), None)
    elif req.identifier:
        ident = req.identifier.strip().lower()
        match = next(
            (
                a
                for a in DEMO_ACCOUNTS
                if a["email"].lower() == ident or a["id"].lower() == ident
            ),
            None,
        )
        if match and req.password != match["password"]:
            raise HTTPException(status_code=401, detail="Invalid credentials")

    if not match:
        raise HTTPException(status_code=401, detail="Account not found")

    user = _public_user(match)
    return {"token": sign_token(user), "user": user}


@router.get("/me")
def get_me(
    authorization: Optional[str] = Header(default=None),
    x_saathi_token: Optional[str] = Header(default=None),
):
    raw_token = x_saathi_token
    if not raw_token and authorization and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    if not raw_token:
        raise HTTPException(status_code=401, detail="Missing session token")
    user = verify_token(raw_token)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired session token")
    return {"user": user}
