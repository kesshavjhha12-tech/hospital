from sqlalchemy.orm import Session
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Union
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import update

from actions import action_complete_slot, action_delay_doctor, resolve_slot
from database import write_transaction
from routers.auth import require_roles
from events_store import (
    append_event,
    build_snapshot,
    get_flag,
    publish_mutation,
    set_flag,
)
from models import (
    Doctor,
    EventLog,
    LabOrder,
    OneVisitException,
    OpdSlot,
    Patient,
    PatientNotification,
    WaitlistEntry,
)
from schemas import (
    BookAtomicRequest,
    CancelAndSnipeRequest,
    DoctorDelayRequest,
    ExceptionActionRequest,
    LabUpdateRequest,
)

router = APIRouter(prefix="/api/onevisit", tags=["OneVisit"])
slots_router = APIRouter(prefix="/api/slots", tags=["OneVisit"])

ACTIVE_SLOT_STATUSES = ("BOOKED", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED")


def _resolve_slot(db: Session, slot_key: Union[int, str]) -> Optional[OpdSlot]:
    if isinstance(slot_key, int):
        slot = db.query(OpdSlot).filter(OpdSlot.id == slot_key).first()
        if slot:
            return slot
        return (
            db.query(OpdSlot)
            .filter(
                OpdSlot.queue_position == slot_key,
                OpdSlot.status.in_(("BOOKED", "IN_CONSULTATION", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED")),
            )
            .first()
        )

    raw = str(slot_key or "").strip()
    cleaned = raw.lstrip("#")
    for prefix in ("slot-", "slot_"):
        if cleaned.lower().startswith(prefix):
            cleaned = cleaned[len(prefix):]
    if cleaned.isdigit():
        num = int(cleaned)
        slot = db.query(OpdSlot).filter(OpdSlot.id == num).first()
        if slot:
            return slot
        return (
            db.query(OpdSlot)
            .filter(
                OpdSlot.queue_position == num,
                OpdSlot.status.in_(("BOOKED", "IN_CONSULTATION", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED")),
            )
            .first()
        )
    return None


def _compute_window(
    scheduled_at: datetime,
    ewma_mins: float,
    delay_mins: int,
    ahead: int,
    travel_min: int,
    travel_max: int,
) -> tuple[str, str]:
    est_wait = round(ewma_mins * ahead + delay_mins)
    expected_call = scheduled_at + timedelta(minutes=est_wait)
    win_start = (expected_call - timedelta(minutes=travel_max)).strftime("%H:%M")
    win_end = (expected_call - timedelta(minutes=travel_min)).strftime("%H:%M")
    window = f"{win_start}-{win_end}"
    breakdown = (
        f"pace {ewma_mins:.1f} min/patient, {ahead} ahead -> +{est_wait} min; "
        f"travel {travel_min}-{travel_max} min; window {window}"
    )
    return window, breakdown


@router.post("/book-atomic")
async def book_atomic(req: BookAtomicRequest):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "status": "BOOKED",
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        slot = db.query(OpdSlot).filter(OpdSlot.id == req.slot_id).first()
        if not slot:
            raise HTTPException(status_code=404, detail="OPD slot not found")
        if slot.status != "OPEN":
            raise HTTPException(status_code=409, detail=f"Slot is {slot.status}, not OPEN")

        patient = db.query(Patient).filter(Patient.id == req.patient_id).first()
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")
        doctor = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first()

        target_ver = req.expected_version if req.expected_version is not None else slot.version
        ahead = (
            db.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doctor.id,
                OpdSlot.status == "BOOKED",
                OpdSlot.scheduled_at < slot.scheduled_at,
            )
            .count()
        )
        window, breakdown = _compute_window(
            slot.scheduled_at,
            doctor.ewma_consult_mins,
            doctor.delay_mins,
            ahead,
            req.patient_travel_min,
            req.patient_travel_max,
        )

        now = datetime.now(timezone.utc)
        est_wait = round(doctor.ewma_consult_mins * (ahead + 1) + doctor.delay_mins)
        pat_travel = patient.travel_time_mins or req.patient_travel_min
        leave_by = now + timedelta(minutes=max(0, est_wait - pat_travel))
        res = db.execute(
            update(OpdSlot)
            .where(
                OpdSlot.id == req.slot_id,
                OpdSlot.status == "OPEN",
                OpdSlot.version == target_ver,
            )
            .values(
                patient_id=patient.id,
                status="BOOKED",
                visit_type=req.visit_type,
                leave_home_window=window,
                calc_breakdown=breakdown,
                queue_position=ahead + 1,
                estimated_wait_mins=est_wait,
                leave_by_ts=leave_by,
                journey_status="AT_HOME",
                version=target_ver + 1,
                owner="OneVisit Auto",
                notes=f"Atomic lock v{target_ver + 1}",
                updated_at=now,
            )
        )
        if res.rowcount != 1:
            raise HTTPException(status_code=409, detail="Optimistic version conflict")

        ev = append_event(
            db,
            actor="ONEVISIT_ENGINE",
            category="ONEVISIT",
            event_type="onevisit.slot.booked",
            entity_type="OPD_SLOT",
            entity_id=str(slot.id),
            op_id=req.op_id,
            payload={
                "slot_id": slot.id,
                "patient": patient.name,
                "room": doctor.room_no,
                "window": window,
            },
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            op_id=req.op_id,
            spark={"from": "Reception", "via": doctor.room_no, "to": "Backend", "severity": "OK"},
        )
        return {
            "ok": True,
            "status": "BOOKED",
            "slot_id": slot.id,
            "version": target_ver + 1,
            "leave_home_window": window,
            "snapshot": snap.model_dump(mode="json"),
        }


@router.post("/cancel-and-snipe")
async def cancel_and_snipe(req: CancelAndSnipeRequest):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "status": "SNIPED",
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        slot = db.query(OpdSlot).filter(OpdSlot.id == req.slot_id).first()
        if not slot:
            raise HTTPException(status_code=404, detail="Slot not found")
        if slot.status != "BOOKED":
            raise HTTPException(status_code=409, detail=f"Slot status is {slot.status}")

        doctor = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
        prev_patient = db.query(Patient).filter(Patient.id == slot.patient_id).first()
        ver = slot.version

        res = db.execute(
            update(OpdSlot)
            .where(OpdSlot.id == slot.id, OpdSlot.status == "BOOKED", OpdSlot.version == ver)
            .values(
                status="OPEN",
                patient_id=None,
                version=ver + 1,
                notes=f"Cancelled: {req.reason}",
                updated_at=datetime.now(timezone.utc),
            )
        )
        if res.rowcount != 1:
            raise HTTPException(status_code=409, detail="Concurrent modification")

        cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"
        candidate = (
            db.query(WaitlistEntry)
            .filter(
                WaitlistEntry.department == doctor.department,
                WaitlistEntry.opted_in.is_(True),
                WaitlistEntry.status == "WAITING",
                WaitlistEntry.travel_time_mins <= req.max_travel_window_mins,
            )
            .order_by(WaitlistEntry.priority_score.desc(), WaitlistEntry.travel_time_mins.asc())
            .first()
        )

        if candidate and cloud_ai:
            pat = db.query(Patient).filter(Patient.id == candidate.patient_id).first()
            now = datetime.now(timezone.utc)
            window, breakdown = _compute_window(
                slot.scheduled_at,
                doctor.ewma_consult_mins,
                doctor.delay_mins,
                1,
                max(10, candidate.travel_time_mins - 5),
                candidate.travel_time_mins + 10,
            )
            est_wait = round(doctor.ewma_consult_mins + doctor.delay_mins)
            leave_by = now + timedelta(minutes=max(0, est_wait - candidate.travel_time_mins))
            db.execute(
                update(OpdSlot)
                .where(OpdSlot.id == slot.id, OpdSlot.version == ver + 1)
                .values(
                    patient_id=pat.id,
                    status="BOOKED",
                    visit_type="FOLLOWUP",
                    leave_home_window=window,
                    calc_breakdown=breakdown,
                    queue_position=1,
                    estimated_wait_mins=est_wait,
                    leave_by_ts=leave_by,
                    journey_status="AT_HOME",
                    version=ver + 2,
                    owner="Waitlist Sniper",
                    notes=f"Backfilled from waitlist (travel {candidate.travel_time_mins}m)",
                    updated_at=now,
                )
            )
            candidate.status = "CONVERTED"
            db.add(
                PatientNotification(
                    id=f"notif-snipe-{uuid.uuid4().hex[:8]}",
                    patient_id=pat.id,
                    appointment_id=slot.id,
                    severity="OK",
                    category="QUEUE_MOVED",
                    title=f"Waitlist Spot Confirmed · {doctor.room_no}",
                    message=f"You were promoted from waitlist with {doctor.name} (~{est_wait}m wait).",
                    is_read=False,
                    created_at=now,
                )
            )
            db.add(
                OneVisitException(
                    id=f"exc-snipe-{uuid.uuid4().hex[:6]}",
                    kind="WAITLIST_FILL",
                    severity="OK",
                    title=f"Waitlist fill: {pat.name} -> {doctor.room_no}",
                    summary=(
                        f"Cancelled slot ({prev_patient.name if prev_patient else 'slot'}) "
                        f"backfilled atomically with {pat.name} ({candidate.travel_time_mins}m away)."
                    ),
                    calc_breakdown=breakdown,
                    patient_id=pat.id,
                    doctor_id=doctor.id,
                    slot_id=slot.id,
                    status="OPEN",
                    owner="Waitlist Sniper",
                )
            )
            set_flag(db, "agent_mode", "REPLANNING_QUEUE")
            ev = append_event(
                db,
                actor="WAITLIST_SNIPER",
                category="ONEVISIT",
                event_type="onevisit.waitlist.sniped",
                entity_type="OPD_SLOT",
                entity_id=str(slot.id),
                op_id=req.op_id,
                payload={"doctor": doctor.name, "assigned_patient": pat.name, "uhid": pat.uhid},
            )
            db.commit()
            total_slots = db.query(OpdSlot).count()
            snap = await publish_mutation(
                db,
                ev,
                op_id=req.op_id,
                spark={"from": "Waiting", "via": doctor.room_no, "to": "Backend", "severity": "OK"},
                replan={"moved": 1, "total": total_slots},
            )
            return {
                "ok": True,
                "status": "SNIPED",
                "assigned_patient": pat.name,
                "slot_id": slot.id,
                "snapshot": snap.model_dump(mode="json"),
            }

        ev = append_event(
            db,
            actor="ONEVISIT_ENGINE",
            category="ONEVISIT",
            event_type="onevisit.slot.cancelled",
            entity_type="OPD_SLOT",
            entity_id=str(slot.id),
            op_id=req.op_id,
            payload={"slot_id": slot.id, "cloud_ai": cloud_ai},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=req.op_id)
        return {
            "ok": True,
            "status": "OPEN",
            "assigned_patient": None,
            "slot_id": slot.id,
            "snapshot": snap.model_dump(mode="json"),
        }


@router.post("/doctor-delay")
async def doctor_delay(req: DoctorDelayRequest):
    require_roles(("ADMIN", "DOCTOR"))
    return await action_delay_doctor(
        None,
        doctor_id=req.doctor_id,
        minutes=req.delay_mins,
        status=req.status,
        reason=req.reason,
        op_id=req.op_id,
    )


@router.post("/lab-update")
async def lab_update(req: LabUpdateRequest):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {"status": "OK", "idempotent_replay": True, "snapshot": build_snapshot(db).model_dump(mode="json")}

        lab = db.query(LabOrder).filter(LabOrder.id == req.lab_order_id).first()
        if not lab:
            raise HTTPException(status_code=404, detail="Lab order not found")

        patient = db.query(Patient).filter(Patient.id == lab.patient_id).first()
        lab.status = req.status
        if req.estimated_ready_mins is not None:
            lab.estimated_ready_mins = req.estimated_ready_mins
        elif req.status == "REPORT_READY":
            lab.estimated_ready_mins = 0
            lab.ready_at = datetime.now(timezone.utc)

        boomerang_slot_id = None
        if req.status == "REPORT_READY":
            doctor = (
                db.query(Doctor).filter(Doctor.department == "Cardiology").first()
                or db.query(Doctor).first()
            )
            open_slot = (
                db.query(OpdSlot)
                .filter(OpdSlot.doctor_id == doctor.id, OpdSlot.status == "OPEN")
                .order_by(OpdSlot.scheduled_at.asc())
                .first()
                if doctor
                else None
            )
            now = datetime.now(timezone.utc)
            if open_slot:
                open_slot.patient_id = lab.patient_id
                open_slot.status = "BOOKED"
                open_slot.visit_type = "LAB_BOOMERANG"
                open_slot.version += 1
                open_slot.leave_home_window = "IN_HOSPITAL"
                open_slot.calc_breakdown = f"Lab {lab.test_name} ready -> fast-track slot #{open_slot.id}"
                open_slot.owner = "Lab Boomerang"
                open_slot.notes = f"Lab Boomerang: {lab.test_name} ready"
                boomerang_slot_id = open_slot.id
            else:
                new_slot = OpdSlot(
                    doctor_id=doctor.id,
                    patient_id=lab.patient_id,
                    scheduled_at=now + timedelta(minutes=10),
                    slot_time=(now + timedelta(minutes=10)).strftime("%H:%M"),
                    status="BOOKED",
                    visit_type="LAB_BOOMERANG",
                    version=1,
                    leave_home_window="IN_HOSPITAL",
                    calc_breakdown=f"Lab {lab.test_name} ready -> fast-track slot injected",
                    owner="Lab Boomerang",
                    notes=f"Lab Boomerang: {lab.test_name} ready",
                )
                db.add(new_slot)
                db.flush()
                boomerang_slot_id = new_slot.id

            db.add(
                OneVisitException(
                    id=f"exc-lab-{uuid.uuid4().hex[:6]}",
                    kind="LAB_BOOMERANG",
                    severity="INFO",
                    title=f"Lab Boomerang ready: {lab.test_name}",
                    summary=f"{patient.name if patient else 'Patient'} ({patient.uhid if patient else 'OPD'}) report ready; fast-track Consult 1 review prepared.",
                    calc_breakdown=f"Report ready at {now.strftime('%H:%M:%S')}; fast-track slot #{boomerang_slot_id}",
                    patient_id=patient.id if patient else None,
                    doctor_id=doctor.id if doctor else None,
                    slot_id=boomerang_slot_id,
                    lab_order_id=lab.id,
                    status="OPEN",
                    owner="Lab Boomerang",
                )
            )
            set_flag(db, "agent_mode", "REPLANNING_QUEUE")

        ev = append_event(
            db,
            actor="LAB_GATEWAY",
            category="ONEVISIT",
            event_type="onevisit.lab.updated",
            entity_type="LAB_ORDER",
            entity_id=str(lab.id),
            op_id=req.op_id,
            payload={"test": lab.test_name, "status": lab.status, "boomerang_slot_id": boomerang_slot_id},
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            op_id=req.op_id,
            spark={"from": "Lab", "via": "Consult 1", "to": "Backend", "severity": "INFO"},
        )
        return {
            "ok": True,
            "lab_order_id": lab.id,
            "status": lab.status,
            "boomerang_slot_id": boomerang_slot_id,
            "snapshot": snap.model_dump(mode="json"),
        }


@router.post("/exceptions/{exc_id}/accept")
async def accept_exception(
    exc_id: str, body: ExceptionActionRequest = ExceptionActionRequest()
):
    with write_transaction() as db:
        if body.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == body.op_id).first()
            if dup:
                return {"ok": True, "idempotent_replay": True, "snapshot": build_snapshot(db).model_dump(mode="json")}
        exc = db.query(OneVisitException).filter(OneVisitException.id == exc_id).first()
        if not exc:
            raise HTTPException(status_code=404, detail="Exception not found")
        exc.status = "ACCEPTED"
        exc.owner = body.actor

        # If Lab Boomerang exception, immediately ensure fast-track slot is booked
        if exc.kind == "LAB_BOOMERANG" and exc.lab_order_id:
            lab = db.query(LabOrder).filter(LabOrder.id == exc.lab_order_id).first()
            if lab and lab.status != "REPORT_READY":
                lab.status = "REPORT_READY"
                lab.estimated_ready_mins = 0
                lab.ready_at = datetime.now(timezone.utc)
            if exc.slot_id:
                slot = db.query(OpdSlot).filter(OpdSlot.id == exc.slot_id).first()
                if slot:
                    slot.visit_type = "LAB_BOOMERANG"
                    slot.leave_home_window = "IN_HOSPITAL"
                    slot.notes = "Fast-track Lab Boomerang accepted by coordinator"

        ev = append_event(
            db,
            actor=body.actor,
            category="ONEVISIT",
            event_type="onevisit.exception.accepted",
            entity_type="EXCEPTION",
            entity_id=exc_id,
            op_id=body.op_id,
            payload={"kind": exc.kind, "title": exc.title},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=body.op_id)
        return {"ok": True, "status": "ACCEPTED", "snapshot": snap.model_dump(mode="json")}


@router.post("/exceptions/{exc_id}/dismiss")
async def dismiss_exception(exc_id: str, body: ExceptionActionRequest):
    if not body.reason or not body.reason.strip():
        raise HTTPException(status_code=400, detail="Dismissal reason is required")
    with write_transaction() as db:
        exc = db.query(OneVisitException).filter(OneVisitException.id == exc_id).first()
        if not exc:
            raise HTTPException(status_code=404, detail="Exception not found")
        exc.status = "DISMISSED"
        exc.dismiss_reason = body.reason.strip()
        ev = append_event(
            db,
            actor=body.actor,
            category="ONEVISIT",
            event_type="onevisit.exception.dismissed",
            entity_type="EXCEPTION",
            entity_id=exc_id,
            op_id=body.op_id,
            payload={"reason": exc.dismiss_reason},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=body.op_id)
        return {"ok": True, "status": "DISMISSED", "snapshot": snap.model_dump(mode="json")}


class SlotOverridePayload(BaseModel):
    op_id: Optional[str] = None
    leave_home_window: Optional[str] = None
    reason: str
    actor: str = "OPD_Staff_Override"


@router.post("/slots/{slot_id}/override")
@slots_router.post("/{slot_id}/override")
async def override_slot(slot_id: str, req: SlotOverridePayload):
    require_roles(("ADMIN", "DOCTOR"))
    if not req.reason or not req.reason.strip():
        raise HTTPException(status_code=400, detail="Override reason is required")
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {"idempotent_replay": True, "snapshot": build_snapshot(db).model_dump(mode="json")}

        slot = resolve_slot(db, slot_id)
        if not slot:
            raise HTTPException(status_code=404, detail="Slot not found")

        if req.leave_home_window and req.leave_home_window.strip():
            slot.leave_home_window = req.leave_home_window.strip()
        slot.owner = req.actor
        slot.version += 1
        slot.notes = f"Staff override: {req.reason.strip()}"
        slot.updated_at = datetime.now(timezone.utc)

        ev = append_event(
            db,
            actor=req.actor,
            category="ONEVISIT",
            event_type="onevisit.slot.overridden",
            entity_type="OPD_SLOT",
            entity_id=str(slot.id),
            op_id=req.op_id,
            payload={
                "slot_id": slot.id,
                "leave_home_window": slot.leave_home_window,
                "reason": req.reason.strip(),
            },
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            op_id=req.op_id,
            extra_ws_types=["appointment.updated"],
        )
        return {"ok": True, "status": "OVERRIDDEN", "slot_id": slot.id, "snapshot": snap.model_dump(mode="json")}


class CompleteConsultPayload(BaseModel):
    op_id: Optional[str] = None
    slot_id: Optional[Union[int, str]] = None
    actual_mins: Optional[float] = None
    actor: str = "Doctor_Console"


async def _perform_complete_slot(
    slot_key: Union[int, str], req: CompleteConsultPayload
):
    require_roles(("ADMIN", "DOCTOR"))
    return await action_complete_slot(
        None,
        slot_id=slot_key,
        actual_mins=req.actual_mins,
        op_id=req.op_id,
        actor=req.actor,
    )


@router.post("/complete-consult")
@router.post("/complete-slot")
async def complete_consult(req: CompleteConsultPayload):
    if req.slot_id is None:
        raise HTTPException(status_code=400, detail="slot_id is required")
    return await _perform_complete_slot(req.slot_id, req)


@router.post("/slots/{slot_id}/complete")
@slots_router.post("/{slot_id}/complete")
async def complete_slot_by_path(
    slot_id: str, req: Optional[CompleteConsultPayload] = None
):
    return await _perform_complete_slot(slot_id, req or CompleteConsultPayload(slot_id=slot_id))


class CaregiverVerifyPayload(BaseModel):
    op_id: Optional[str] = None
    patient_id: int
    verified: bool = True


@router.post("/caregiver-verify")
async def verify_caregiver(req: CaregiverVerifyPayload):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {"idempotent_replay": True, "snapshot": build_snapshot(db).model_dump(mode="json")}
        pat = db.query(Patient).filter(Patient.id == req.patient_id).first()
        if not pat:
            raise HTTPException(status_code=404, detail="Patient not found")
        pat.caregiver_verified = req.verified
        ev = append_event(
            db,
            actor="PATIENT_PORTAL",
            category="PRIVACY",
            event_type="patient.caregiver.verified",
            entity_type="PATIENT",
            entity_id=str(pat.id),
            op_id=req.op_id,
            payload={"patient_id": pat.id, "uhid": pat.uhid, "verified": req.verified},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=req.op_id)
        return {"ok": True, "verified": pat.caregiver_verified, "snapshot": snap.model_dump(mode="json")}
