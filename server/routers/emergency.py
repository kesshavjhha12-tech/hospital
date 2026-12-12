import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from actions import (
    _select_best_doctor,
    action_accept_emergency,
    action_resolve_emergency,
    action_trigger_emergency,
)
from database import get_db
from routers.auth import require_roles

router = APIRouter(prefix="/api/emergency", tags=["Emergency"])
plural_router = APIRouter(prefix="/api/emergencies", tags=["Emergency"])

WAITING_QUEUE_STATUSES = ["BOOKED", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED"]


class TriggerEmergencyRequest(BaseModel):
    op_id: Optional[str] = None
    department: Optional[str] = "Cardiology"
    er_bay: Optional[str] = "ER Bay 1"
    brief_note: Optional[str] = None
    notes: Optional[str] = None
    preferred_doctor_id: Optional[int] = None


class EmergencyActionRequest(BaseModel):
    op_id: Optional[str] = None


@router.get("/preview")
@plural_router.get("/preview")
def preview_emergency_match(
    department: str = Query(default="Cardiology"),
    db: Session = Depends(get_db),
):
    doc, reason = _select_best_doctor(db, department)
    return {
        "doctor_id": doc.id,
        "doctor_name": doc.name,
        "department": doc.department,
        "room_no": doc.room_no,
        "assignment_reason": reason,
    }


@router.post("/trigger")
@plural_router.post("/trigger")
async def trigger_emergency(req: Optional[TriggerEmergencyRequest] = None):
    if req is None:
        req = TriggerEmergencyRequest()
    require_roles(("ADMIN", "NURSE", "DOCTOR"))
    return await action_trigger_emergency(
        None,
        department=req.department or "Cardiology",
        er_bay=req.er_bay or "ER Bay 1",
        note=req.brief_note or req.notes or "",
        preferred_doctor_id=req.preferred_doctor_id,
        op_id=req.op_id,
    )


@router.post("/{case_id}/accept")
@plural_router.post("/{case_id}/accept")
async def accept_emergency(
    case_id: str, req: Optional[EmergencyActionRequest] = None
):
    if req is None:
        req = EmergencyActionRequest()
    require_roles(("ADMIN", "DOCTOR"))
    return await action_accept_emergency(None, case_id=case_id, op_id=req.op_id)


@router.post("/{case_id}/resolve")
@plural_router.post("/{case_id}/resolve")
async def resolve_emergency(
    case_id: str, req: Optional[EmergencyActionRequest] = None
):
    if req is None:
        req = EmergencyActionRequest()
    require_roles(("ADMIN", "DOCTOR"))
    return await action_resolve_emergency(None, case_id=case_id, op_id=req.op_id)
