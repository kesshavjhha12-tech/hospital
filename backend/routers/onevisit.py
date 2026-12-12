from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import update
from sqlalchemy.orm import Session

from database import get_db
from models import Doctor, LabOrder, OpdSlot, Patient, WaitlistEntry
from schemas import (
    BookAtomicRequest,
    CancelAndSnipeRequest,
    DoctorDelayRequest,
    LabUpdateRequest,
)
from state_manager import (
    broadcast_snapshot,
    get_state_flag,
    log_audit,
    set_state_flag,
)

router = APIRouter(prefix="/api/onevisit", tags=["OneVisit"])


def _format_leave_window(
    slot_time: str, delay_mins: int, travel_mins: int, queue_wait_mins: int
) -> str:
    try:
        base = datetime.strptime(slot_time, "%H:%M")
        effective_start = base + timedelta(minutes=delay_mins)
        leave_start = effective_start - timedelta(minutes=travel_mins + 5)
        leave_end = effective_start - timedelta(minutes=max(5, travel_mins - 5))
        return (
            f"{leave_start.strftime('%H:%M')} - {leave_end.strftime('%H:%M')} "
            f"(Travel {travel_mins}m | EWMA {queue_wait_mins}m)"
        )
    except Exception:
        return f"T-{travel_mins}m (Wait ~{queue_wait_mins}m)"


@router.post("/book-atomic")
async def book_atomic(req: BookAtomicRequest, db: Session = Depends(get_db)):
    slot = db.query(OpdSlot).filter(OpdSlot.id == req.slot_id).first()
    if not slot:
        raise HTTPException(status_code=404, detail="OPD slot not found")

    patient = db.query(Patient).filter(Patient.id == req.patient_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    doctor = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")

    target_version = (
        req.expected_version if req.expected_version is not None else slot.version
    )
    if slot.status != "OPEN":
        raise HTTPException(
            status_code=409, detail=f"Slot {slot.id} is {slot.status}, not OPEN"
        )

    queue_ahead = (
        db.query(OpdSlot)
        .filter(
            OpdSlot.doctor_id == doctor.id,
            OpdSlot.status == "BOOKED",
            OpdSlot.slot_time < slot.slot_time,
        )
        .count()
    )
    ewma_wait = round(doctor.ewma_consult_mins * queue_ahead + doctor.delay_mins)
    leave_window = _format_leave_window(
        slot.slot_time, doctor.delay_mins, req.patient_travel_mins, ewma_wait
    )

    stmt = (
        update(OpdSlot)
        .where(
            OpdSlot.id == req.slot_id,
            OpdSlot.status == "OPEN",
            OpdSlot.version == target_version,
        )
        .values(
            patient_id=patient.id,
            status="BOOKED",
            visit_type=req.visit_type,
            leave_home_window=leave_window,
            version=target_version + 1,
            notes=f"Booked via OneVisit atomic lock (v{target_version + 1})",
        )
    )
    result = db.execute(stmt)
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Optimistic lock conflict: slot was modified concurrently",
        )

    log_audit(
        db,
        actor="ONEVISIT_ENGINE",
        category="ONEVISIT",
        action="ATOMIC_SLOT_BOOKED",
        entity_type="OPD_SLOT",
        entity_id=str(slot.id),
        details=(
            f"Booked {doctor.room_no} ({slot.slot_time}) for {patient.name} ({patient.uhid}). "
            f"Leave-Home: {leave_window}"
        ),
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="ATOMIC_BOOK",
        source_node=doctor.room_no,
        target_node="SAATHI_ORB",
        message=f"Atomic lock v{target_version + 1}: {patient.name} booked {doctor.room_no} @ {slot.slot_time}",
        severity="INFO",
    )
    return {
        "status": "BOOKED",
        "slot_id": slot.id,
        "version": target_version + 1,
        "leave_home_window": leave_window,
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/cancel-and-snipe")
async def cancel_and_snipe(
    req: CancelAndSnipeRequest, db: Session = Depends(get_db)
):
    slot = db.query(OpdSlot).filter(OpdSlot.id == req.slot_id).first()
    if not slot:
        raise HTTPException(status_code=404, detail="OPD slot not found")
    if slot.status != "BOOKED":
        raise HTTPException(
            status_code=409,
            detail=f"Slot {slot.id} cannot be cancelled because status is {slot.status}",
        )

    doctor = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
    prev_patient = (
        db.query(Patient).filter(Patient.id == slot.patient_id).first()
        if slot.patient_id
        else None
    )
    current_version = slot.version

    # Atomically release slot to CANCELLED -> OPEN
    stmt_cancel = (
        update(OpdSlot)
        .where(
            OpdSlot.id == slot.id,
            OpdSlot.status == "BOOKED",
            OpdSlot.version == current_version,
        )
        .values(
            status="OPEN",
            patient_id=None,
            version=current_version + 1,
            notes=f"Cancelled: {req.reason}",
        )
    )
    res = db.execute(stmt_cancel)
    if res.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Concurrent slot modification")

    log_audit(
        db,
        actor="ONEVISIT_ENGINE",
        category="ONEVISIT",
        action="SLOT_CANCELLED",
        entity_type="OPD_SLOT",
        entity_id=str(slot.id),
        details=f"Released {doctor.room_no} @ {slot.slot_time} (was {prev_patient.name if prev_patient else 'Unknown'})",
    )

    kill_ai = get_state_flag(db, "kill_ai_mode", "false").lower() == "true"
    sniped_entry = None
    sniped_patient = None

    if not kill_ai:
        sniped_entry = (
            db.query(WaitlistEntry)
            .filter(
                WaitlistEntry.department == doctor.department,
                WaitlistEntry.opted_in.is_(True),
                WaitlistEntry.status == "WAITING",
                WaitlistEntry.travel_time_mins <= req.max_travel_window_mins,
            )
            .order_by(
                WaitlistEntry.priority_score.desc(),
                WaitlistEntry.travel_time_mins.asc(),
            )
            .first()
        )

    if sniped_entry:
        sniped_patient = (
            db.query(Patient).filter(Patient.id == sniped_entry.patient_id).first()
        )
        new_version = current_version + 1
        leave_window = _format_leave_window(
            slot.slot_time,
            doctor.delay_mins,
            sniped_entry.travel_time_mins,
            round(doctor.ewma_consult_mins),
        )
        stmt_snipe = (
            update(OpdSlot)
            .where(
                OpdSlot.id == slot.id,
                OpdSlot.status == "OPEN",
                OpdSlot.version == new_version,
            )
            .values(
                patient_id=sniped_patient.id,
                status="BOOKED",
                visit_type="FOLLOWUP",
                leave_home_window=leave_window,
                version=new_version + 1,
                notes=f"Waitlist Sniper matched (Score {sniped_entry.priority_score}, {sniped_entry.travel_time_mins}m away)",
            )
        )
        snipe_res = db.execute(stmt_snipe)
        if snipe_res.rowcount == 1:
            sniped_entry.status = "CONVERTED"
            set_state_flag(db, "system_mode", "REPLANNING")
            log_audit(
                db,
                actor="WAITLIST_SNIPER",
                category="ONEVISIT",
                action="WAITLIST_SNIPER_CONVERTED",
                entity_type="OPD_SLOT",
                entity_id=str(slot.id),
                details=(
                    f"Sniped {sniped_patient.name} ({sniped_patient.uhid}, travel {sniped_entry.travel_time_mins}m, "
                    f"priority {sniped_entry.priority_score}) into {doctor.room_no} @ {slot.slot_time}"
                ),
            )
            db.commit()
            snapshot = await broadcast_snapshot(
                db,
                event_type="WAITLIST_SNIPER",
                source_node=doctor.room_no,
                target_node="SAATHI_ORB",
                message=(
                    f"Waitlist Sniper: {prev_patient.name if prev_patient else 'Slot'} cancelled -> "
                    f"auto-assigned {sniped_patient.name} ({sniped_entry.travel_time_mins}m away)"
                ),
                severity="REPLAN",
            )
            return {
                "status": "SNIPED",
                "slot_id": slot.id,
                "assigned_patient": sniped_patient.name,
                "travel_time_mins": sniped_entry.travel_time_mins,
                "snapshot": snapshot.model_dump(mode="json"),
            }

    db.commit()
    msg = (
        f"Kill-AI active: {doctor.room_no} @ {slot.slot_time} opened for manual desk booking"
        if kill_ai
        else f"Slot {doctor.room_no} @ {slot.slot_time} cancelled -> OPEN (no eligible waitlist match)"
    )
    snapshot = await broadcast_snapshot(
        db,
        event_type="SLOT_CANCELLED",
        source_node=doctor.room_no,
        target_node="SAATHI_ORB",
        message=msg,
        severity="WARNING" if kill_ai else "INFO",
    )
    return {
        "status": "OPEN",
        "slot_id": slot.id,
        "assigned_patient": None,
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/doctor-delay")
async def trigger_doctor_delay(
    req: DoctorDelayRequest, db: Session = Depends(get_db)
):
    doctor = db.query(Doctor).filter(Doctor.id == req.doctor_id).first()
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")

    doctor.status = req.status
    doctor.delay_mins = req.delay_mins

    # Recompute Smart Leave-Home windows for remaining BOOKED slots
    booked_slots = (
        db.query(OpdSlot)
        .filter(OpdSlot.doctor_id == doctor.id, OpdSlot.status == "BOOKED")
        .order_by(OpdSlot.slot_time.asc())
        .all()
    )
    for idx, s in enumerate(booked_slots):
        ewma_wait = round(doctor.ewma_consult_mins * idx + doctor.delay_mins)
        s.leave_home_window = _format_leave_window(
            s.slot_time, doctor.delay_mins, 20, ewma_wait
        )

    set_state_flag(
        db,
        "system_mode",
        "REPLANNING" if req.status in ("DELAYED", "EMERGENCY_HOLD") else "LISTENING",
    )
    log_audit(
        db,
        actor="ONEVISIT_ENGINE",
        category="ONEVISIT",
        action="DOCTOR_DELAY_PROPAGATED",
        entity_type="DOCTOR",
        entity_id=str(doctor.id),
        details=(
            f"{doctor.name} ({doctor.room_no}) status={req.status}, +{req.delay_mins}m. "
            f"Updated {len(booked_slots)} Smart Leave-Home windows. Reason: {req.reason}"
        ),
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="DOCTOR_DELAY",
        source_node=doctor.room_no,
        target_node="SAATHI_ORB",
        message=(
            f"{doctor.name} (+{req.delay_mins}m {req.status}): "
            f"recalculated {len(booked_slots)} Leave-Home windows"
        ),
        severity="REPLAN",
    )
    return {
        "status": doctor.status,
        "delay_mins": doctor.delay_mins,
        "updated_slots": len(booked_slots),
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/lab-update")
async def lab_update(req: LabUpdateRequest, db: Session = Depends(get_db)):
    lab = db.query(LabOrder).filter(LabOrder.id == req.lab_order_id).first()
    if not lab:
        raise HTTPException(status_code=404, detail="Lab order not found")

    patient = db.query(Patient).filter(Patient.id == lab.patient_id).first()
    lab.status = req.status
    if req.estimated_ready_mins is not None:
        lab.estimated_ready_mins = req.estimated_ready_mins
    elif req.status == "REPORT_READY":
        lab.estimated_ready_mins = 0

    boomerang_slot = None
    kill_ai = get_state_flag(db, "kill_ai_mode", "false").lower() == "true"

    if req.status == "REPORT_READY":
        # Find patient's existing OPD slot or assign target doctor
        existing_slot = (
            db.query(OpdSlot)
            .filter(
                OpdSlot.patient_id == lab.patient_id,
                OpdSlot.status == "BOOKED",
            )
            .first()
        )
        target_doctor = (
            db.query(Doctor).filter(Doctor.id == existing_slot.doctor_id).first()
            if existing_slot
            else db.query(Doctor).filter(Doctor.department == "Cardiology").first()
        )

        if kill_ai:
            log_audit(
                db,
                actor="LAB_GATEWAY",
                category="ONEVISIT",
                action="LAB_BOOMERANG_MANUAL_EXCEPTION",
                entity_type="LAB_ORDER",
                entity_id=str(lab.id),
                details=f"Kill-AI active: {lab.test_name} ready for {patient.name}. Escalated to OPD coordinator.",
            )
        elif target_doctor:
            # Check if an open slot exists for fast-track boomerang or inject one
            open_slot = (
                db.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == target_doctor.id,
                    OpdSlot.status == "OPEN",
                )
                .order_by(OpdSlot.slot_time.asc())
                .first()
            )
            if open_slot:
                open_slot.patient_id = lab.patient_id
                open_slot.status = "BOOKED"
                open_slot.visit_type = "LAB_BOOMERANG"
                open_slot.version += 1
                open_slot.leave_home_window = "IN_HOSPITAL_FAST_TRACK"
                open_slot.notes = f"Lab Boomerang: {lab.test_name} ready"
                boomerang_slot = open_slot
            else:
                boomerang_slot = OpdSlot(
                    doctor_id=target_doctor.id,
                    patient_id=lab.patient_id,
                    slot_time="10:50",
                    status="BOOKED",
                    visit_type="LAB_BOOMERANG",
                    version=1,
                    leave_home_window="IN_HOSPITAL_FAST_TRACK",
                    notes=f"Lab Boomerang: {lab.test_name} ready",
                )
                db.add(boomerang_slot)
                db.flush()

            set_state_flag(db, "system_mode", "REPLANNING")
            log_audit(
                db,
                actor="LAB_BOOMERANG_ENGINE",
                category="ONEVISIT",
                action="LAB_BOOMERANG_INJECTED",
                entity_type="LAB_ORDER",
                entity_id=str(lab.id),
                details=(
                    f"{lab.test_name} REPORT_READY for {patient.name}. "
                    f"Fast-track LAB_BOOMERANG slot #{boomerang_slot.id} in {target_doctor.room_no} ({boomerang_slot.slot_time})."
                ),
            )
    else:
        log_audit(
            db,
            actor="LAB_GATEWAY",
            category="ONEVISIT",
            action="LAB_STATUS_UPDATED",
            entity_type="LAB_ORDER",
            entity_id=str(lab.id),
            details=f"{lab.test_name} -> {lab.status}",
        )

    db.commit()
    snapshot = await broadcast_snapshot(
        db,
        event_type="LAB_BOOMERANG" if req.status == "REPORT_READY" else "LAB_UPDATE",
        source_node="Diagnostics Lab",
        target_node="SAATHI_ORB",
        message=(
            f"Lab Boomerang: {lab.test_name} ready for {patient.name} -> fast-track review scheduled"
            if boomerang_slot
            else f"Lab {lab.test_name} status -> {lab.status}"
        ),
        severity="REPLAN" if req.status == "REPORT_READY" else "INFO",
    )
    return {
        "lab_order_id": lab.id,
        "status": lab.status,
        "boomerang_slot_id": boomerang_slot.id if boomerang_slot else None,
        "snapshot": snapshot.model_dump(mode="json"),
    }
