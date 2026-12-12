import json
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Optional, Union

from fastapi import HTTPException
from sqlalchemy.orm import Session

from database import write_transaction
from events_store import (
    append_event,
    build_snapshot,
    publish_mutation,
    resolve_doctor,
    resolve_patient,
    set_flag,
)
from models import (
    AssistanceRequest,
    DeviceBinding,
    Doctor,
    EmergencyCase,
    EventLog,
    OneVisitException,
    OpdSlot,
    Patient,
    PatientBill,
    PatientNotification,
    ReceptionistSession,
    StaffSalary,
    StockItem,
)
from serial_bridge import gateway_serial
from voice_agent import detect_language_tag, run_layer2_safety_gate

ACTIVE_WAITING_STATUSES = ("BOOKED", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED")

ROLE_ALLOWED_ACTIONS: dict[str, list[str]] = {
    "INPATIENT": ["bedside_help", "check_status", "book_appointment"],
    "OUTPATIENT": ["patient_journey", "book_appointment", "check_status"],
    "PATIENT": ["bedside_help", "patient_journey", "book_appointment", "check_status"],
    "DOCTOR": [
        "call_next",
        "complete_slot",
        "delay_doctor",
        "resolve_emergency",
        "check_status",
    ],
    "NURSE": [
        "carebridge_ack",
        "carebridge_resolve",
        "carebridge_escalate",
        "check_low_stock",
        "check_status",
    ],
    "FINANCE": [
        "check_finance_summary",
        "pay_all_salaries",
        "check_status",
    ],
    "STOCK": [
        "check_low_stock",
        "adjust_stock",
        "check_status",
    ],
    "ADMIN": [
        "call_next",
        "complete_slot",
        "delay_doctor",
        "bedside_help",
        "carebridge_ack",
        "carebridge_resolve",
        "carebridge_escalate",
        "patient_journey",
        "book_appointment",
        "trigger_emergency",
        "resolve_emergency",
        "set_system_mode",
        "check_low_stock",
        "adjust_stock",
        "check_finance_summary",
        "pay_all_salaries",
        "check_status",
    ],
}


@contextmanager
def _session_scope(db: Optional[Session]) -> Iterator[Session]:
    if db is not None:
        yield db
    else:
        with write_transaction() as tx:
            yield tx


def resolve_slot(db: Session, slot_key: Union[int, str]) -> Optional[OpdSlot]:
    """Resolves an OPD slot by integer ID, string ID (#2 / slot-2), or active queue_position."""
    if isinstance(slot_key, int):
        slot = db.query(OpdSlot).filter(OpdSlot.id == slot_key).first()
        if slot:
            return slot
        return (
            db.query(OpdSlot)
            .filter(
                OpdSlot.queue_position == slot_key,
                OpdSlot.status.in_(("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES)),
            )
            .first()
        )

    raw = str(slot_key or "").strip()
    cleaned = raw.lstrip("#")
    for prefix in ("slot-", "slot_"):
        if cleaned.lower().startswith(prefix):
            cleaned = cleaned[len(prefix) :]
    if cleaned.isdigit():
        num = int(cleaned)
        slot = db.query(OpdSlot).filter(OpdSlot.id == num).first()
        if slot:
            return slot
        return (
            db.query(OpdSlot)
            .filter(
                OpdSlot.queue_position == num,
                OpdSlot.status.in_(("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES)),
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


def _recalculate_doctor_queue(
    db: Session,
    doctor: Doctor,
    now: datetime,
    exclude_slot_id: Optional[int] = None,
    notify: bool = False,
) -> list[OpdSlot]:
    q = db.query(OpdSlot).filter(
        OpdSlot.doctor_id == doctor.id,
        OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
        OpdSlot.patient_id.isnot(None),
        (OpdSlot.journey_status.is_(None) | (OpdSlot.journey_status != "COMPLETED")),
    )
    if exclude_slot_id is not None:
        q = q.filter(OpdSlot.id != exclude_slot_id)
    remaining = sorted(
        q.all(),
        key=lambda s: (
            0
            if (s.journey_status == "ARRIVED" or s.status == "ARRIVED")
            else 1
            if (s.journey_status == "EN_ROUTE" or s.status == "EN_ROUTE")
            else 2,
            s.queue_position if s.queue_position is not None else 999,
            s.slot_time or "",
            s.id,
        ),
    )

    for idx, slot in enumerate(remaining):
        pos = idx + 1
        pat = db.query(Patient).filter(Patient.id == slot.patient_id).first()
        if not pat:
            continue
        est_wait = round(pos * doctor.ewma_consult_mins + doctor.delay_mins)
        travel = pat.travel_time_mins or 24
        lead_mins = max(0, est_wait - travel)
        leave_by = now + timedelta(minutes=lead_mins)
        leave_str = leave_by.strftime("%H:%M")

        slot.queue_position = pos
        slot.estimated_wait_mins = est_wait
        slot.leave_by_ts = leave_by
        slot.leave_home_window = (
            f"{leave_str}-{(leave_by + timedelta(minutes=10)).strftime('%H:%M')}"
        )
        slot.calc_breakdown = (
            f"pace {doctor.ewma_consult_mins:.1f} min/patient, {pos} ahead -> +{est_wait} min; "
            f"travel {travel} min ({pat.location_label}); leave by {leave_str}"
        )
        slot.version += 1
        slot.updated_at = now

        if notify:
            if lead_mins <= 10:
                db.add(
                    PatientNotification(
                        id=f"notif-leave-{uuid.uuid4().hex[:8]}",
                        patient_id=pat.id,
                        appointment_id=slot.id,
                        severity="WARN",
                        category="LEAVE_NOW",
                        title="Queue moved! Leave now",
                        message=(
                            f"Leave now from {pat.location_label} (~{travel}m drive) to reach "
                            f"{doctor.room_no} on time."
                        ),
                        is_read=False,
                        created_at=now,
                    )
                )
            else:
                db.add(
                    PatientNotification(
                        id=f"notif-move-{uuid.uuid4().hex[:8]}",
                        patient_id=pat.id,
                        appointment_id=slot.id,
                        severity="INFO",
                        category="QUEUE_MOVED",
                        title=f"Queue updated · #{pos} in line",
                        message=(
                            f"Queue updated: you are now #{pos} in line (~{est_wait}m wait). "
                            f"Revised leave-by: {leave_str}."
                        ),
                        is_read=False,
                        created_at=now,
                    )
                )
    return remaining


def _sync_gateway_oled(db: Session, line3: str, buzzer: bool) -> None:
    gw = (
        db.query(DeviceBinding)
        .filter(DeviceBinding.device_id == "Ward_Gateway_01")
        .first()
    )
    if gw:
        gw.oled_line3 = line3[:30]
        gw.buzzer_active = buzzer
        gw.packets_rx += 1
        gw.last_heartbeat = datetime.now(timezone.utc)


def _select_best_doctor(
    db: Session,
    department: str,
    preferred_doctor_id: Optional[int] = None,
) -> tuple[Doctor, str]:
    doctors = (
        db.query(Doctor)
        .filter(Doctor.status != "EMERGENCY_HOLD", Doctor.department != "Diagnostics")
        .order_by(Doctor.id.asc())
        .all()
    )
    if not doctors:
        doctors = db.query(Doctor).filter(Doctor.status != "EMERGENCY_HOLD").all()
    if not doctors:
        raise HTTPException(status_code=409, detail="No available doctor to dispatch")

    if preferred_doctor_id is not None:
        explicit = next((d for d in doctors if d.id == preferred_doctor_id), None)
        if explicit:
            return explicit, "Staff-selected emergency dispatch"

    scored: list[tuple[int, float, int, Doctor, str]] = []
    for doc in doctors:
        in_consult = (
            db.query(OpdSlot)
            .filter(OpdSlot.doctor_id == doc.id, OpdSlot.status == "IN_CONSULTATION")
            .count()
        )
        waiting = (
            db.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doc.id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                OpdSlot.patient_id.isnot(None),
            )
            .count()
        )
        load_mins = waiting * doc.ewma_consult_mins + doc.delay_mins
        same_dept = doc.department.lower() == department.lower()

        if same_dept and doc.status == "AVAILABLE" and in_consult == 0:
            tier = 0
            reason = (
                "Free · 0 active consults"
                if waiting == 0
                else f"Available · {round(load_mins)}m queue"
            )
        elif same_dept:
            tier = 1
            reason = f"Lowest queue load · {round(load_mins)}m"
        else:
            tier = 2
            reason = f"Cross-department immediate stabilization ({doc.department})"

        scored.append((tier, load_mins, doc.id, doc, reason))

    scored.sort(key=lambda item: (item[0], item[1], item[2]))
    best = scored[0]
    return best[3], best[4]


async def action_urgent_bypass(
    db: Optional[Session],
    transcript: str,
    patient_id: Optional[Union[int, str]] = None,
    bed_id: Optional[str] = None,
    lang_hint: str = "auto",
    categories: Optional[list[str]] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    gate = run_layer2_safety_gate(transcript, lang_hint)
    _, detected_tag = detect_language_tag(transcript, lang_hint)
    matched_cats = categories or gate.categories or ["URGENT_SYMPTOM"]
    reply = gate.handoff_reply or (
        "Connecting you directly to a duty nurse right now. Please stay on the line."
    )

    with _session_scope(db) as tx:
        patient = resolve_patient(tx, patient_id) if patient_id is not None else None
        resolved_bed = bed_id or (patient.bed_id if patient else None)

        exc = OneVisitException(
            id=f"exc-urgent-{uuid.uuid4().hex[:8]}",
            kind="URGENT_BYPASS",
            severity="CRIT",
            title=f"Urgent clinical bypass ({detected_tag})",
            summary=(
                f"Caller reported {', '.join(matched_cats)}: \"{transcript[:140]}\". "
                "LLM bypassed by Layer-2 gate; escalated straight to duty nurse."
            ),
            calc_breakdown=f"Layer-2 deterministic safety gate; categories={matched_cats}",
            patient_id=patient.id if patient else None,
            status="OPEN",
            owner="Duty Nurse (Immediate)",
        )
        tx.add(exc)

        if resolved_bed:
            cb = AssistanceRequest(
                id=f"cb-urg-{uuid.uuid4().hex[:8]}",
                device_id="Voice_Safety_Gate",
                patient_id=patient.id if patient else None,
                bed_id=resolved_bed,
                request_type="DIRECT_NURSE_CALL",
                source="VOICE",
                assigned_role="NURSE",
                routed_reason="NURSE CLINICAL",
                status="ESCALATED",
                notes=f"Layer-2 Urgent Bypass: {transcript[:120]}",
                clinical_warning="URGENT_HUMAN_BYPASS",
                created_at=datetime.now(timezone.utc),
            )
            tx.add(cb)
            _sync_gateway_oled(tx, f"URGENT B{resolved_bed}!", True)

        set_flag(tx, "agent_mode", "CAREBRIDGE_ALERT")
        ev = append_event(
            tx,
            actor="LAYER2_SAFETY_GATE",
            category="SAFETY",
            event_type="safety.urgent_human_bypass",
            entity_type="EXCEPTION",
            entity_id=exc.id,
            op_id=op_id,
            payload={
                "categories": matched_cats,
                "transcript": transcript,
                "lang": detected_tag,
                "bed_id": resolved_bed,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": f"Bed {resolved_bed}" if resolved_bed else "Reception",
                "via": "Gateway" if resolved_bed else "Consult 1",
                "to": "Backend",
                "severity": "CRIT",
            },
            extra_ws_types=["exception.created", "notification.created"],
        )
        return {
            "ok": True,
            "urgent_bypass": True,
            "action": "URGENT_HUMAN_BYPASS",
            "classification": "URGENT_HUMAN_BYPASS",
            "summary": "Urgent symptom alert sent to duty staff",
            "reply": reply,
            "data": {"exception_id": exc.id, "categories": matched_cats},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_call_next(
    db: Optional[Session],
    doctor_id: Union[int, str],
    slot_id: Optional[Union[int, str]] = None,
    patient_query: Optional[str] = None,
    op_id: Optional[str] = None,
    actor: str = "DOCTOR_CONSOLE",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "called_patient": None,
                    "room_no": "Consult 1",
                    "notified_count": 0,
                    "summary": "Queue action already applied",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        doctor = resolve_doctor(tx, doctor_id) or (
            tx.query(Doctor)
            .filter(Doctor.department != "Diagnostics")
            .order_by(Doctor.id.asc())
            .first()
        )
        if not doctor:
            raise HTTPException(status_code=404, detail="Doctor not found")

        now = datetime.now(timezone.utc)
        target_slot_obj = resolve_slot(tx, slot_id) if slot_id is not None else None
        completed_q = tx.query(OpdSlot).filter(
            OpdSlot.doctor_id == doctor.id,
            OpdSlot.status == "IN_CONSULTATION",
        )
        if target_slot_obj is not None:
            completed_q = completed_q.filter(OpdSlot.id != target_slot_obj.id)
        for completed_slot in completed_q.order_by(OpdSlot.scheduled_at.asc()).all():
            completed_slot.status = "COMPLETED"
            completed_slot.journey_status = "COMPLETED"
            completed_slot.version += 1
            completed_slot.queue_position = None
            completed_slot.estimated_wait_mins = 0
            completed_slot.updated_at = now
            if completed_slot.called_at:
                called_utc = (
                    completed_slot.called_at.replace(tzinfo=timezone.utc)
                    if completed_slot.called_at.tzinfo is None
                    else completed_slot.called_at
                )
                elapsed_mins = max(
                    5.0, min(40.0, (now - called_utc).total_seconds() / 60.0)
                )
                doctor.ewma_consult_mins = round(
                    0.7 * doctor.ewma_consult_mins + 0.3 * elapsed_mins, 1
                )

        raw_waiting = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doctor.id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                OpdSlot.patient_id.isnot(None),
                (
                    OpdSlot.journey_status.is_(None)
                    | (OpdSlot.journey_status != "COMPLETED")
                ),
            )
            .all()
        )

        waiting_slots = sorted(
            raw_waiting,
            key=lambda s: (
                0
                if (s.journey_status == "ARRIVED" or s.status == "ARRIVED")
                else 1
                if (s.journey_status == "EN_ROUTE" or s.status == "EN_ROUTE")
                else 2,
                s.queue_position if s.queue_position is not None else 999,
                s.slot_time or "",
                s.id,
            ),
        )

        called_slot = None
        if target_slot_obj is not None:
            called_slot = next(
                (s for s in waiting_slots if s.id == target_slot_obj.id), None
            )
        if called_slot is None and patient_query:
            q_low = patient_query.strip().lower()
            for s in waiting_slots:
                pat = tx.query(Patient).filter(Patient.id == s.patient_id).first()
                if pat and (
                    q_low in pat.name.lower() or q_low in pat.uhid.lower()
                ):
                    called_slot = s
                    break
        if called_slot is None and waiting_slots:
            called_slot = waiting_slots[0]

        called_patient = (
            tx.query(Patient).filter(Patient.id == called_slot.patient_id).first()
            if called_slot
            else None
        )

        if called_slot and called_patient:
            called_slot.status = "IN_CONSULTATION"
            called_slot.journey_status = "IN_CONSULTATION"
            called_slot.called_at = now
            called_slot.queue_position = 0
            called_slot.estimated_wait_mins = 0
            called_slot.leave_by_ts = now
            called_slot.leave_home_window = "IN_ROOM_NOW"
            called_slot.version += 1
            called_slot.updated_at = now
            tx.add(
                PatientNotification(
                    id=f"notif-turn-{uuid.uuid4().hex[:8]}",
                    patient_id=called_patient.id,
                    appointment_id=called_slot.id,
                    severity="OK",
                    category="YOUR_TURN",
                    title=f"It's your turn! Proceed to {doctor.room_no}",
                    message=f"{doctor.name} is ready for you — please proceed to {doctor.room_no}.",
                    is_read=False,
                    created_at=now,
                )
            )

        remaining = _recalculate_doctor_queue(
            tx,
            doctor,
            now,
            exclude_slot_id=called_slot.id if called_slot else None,
            notify=True,
        )

        set_flag(tx, "agent_mode", "REPLANNING_QUEUE" if remaining else "IDLE")
        ev = append_event(
            tx,
            actor=actor,
            category="ONEVISIT",
            event_type="queue.advanced",
            entity_type="DOCTOR",
            entity_id=str(doctor.id),
            op_id=op_id,
            payload={
                "doctor": doctor.name,
                "room_no": doctor.room_no,
                "called_patient": called_patient.name if called_patient else None,
                "notified_count": len(remaining) + (1 if called_patient else 0),
                "waiting_remaining": len(remaining),
            },
        )
        tx.commit()

        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Waiting",
                "via": doctor.room_no,
                "to": "Backend",
                "severity": "OK",
            },
            replan={"moved": len(remaining), "total": len(waiting_slots)},
            extra_ws_types=[
                "appointment.updated",
                "doctor.updated",
                "notification.created",
            ],
        )
        summary = (
            f"Called {called_patient.name} to {doctor.room_no}"
            if called_patient
            else f"No waiting patients left for {doctor.name}"
        )
        return {
            "ok": True,
            "summary": summary,
            "called_patient": called_patient.name if called_patient else None,
            "room_no": doctor.room_no,
            "notified_count": len(remaining),
            "data": {
                "doctor_id": doctor.id,
                "called_slot_id": called_slot.id if called_slot else None,
                "waiting_remaining": len(remaining),
            },
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_complete_slot(
    db: Optional[Session],
    slot_id: Optional[Union[int, str]] = None,
    doctor_id: Optional[Union[int, str]] = None,
    actual_mins: Optional[float] = None,
    op_id: Optional[str] = None,
    actor: str = "Doctor_Console",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "status": "COMPLETED",
                    "idempotent_replay": True,
                    "summary": "Slot already completed",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        slot = resolve_slot(tx, slot_id) if slot_id is not None else None
        if slot is None and doctor_id is not None:
            doc = resolve_doctor(tx, doctor_id)
            if doc:
                slot = (
                    tx.query(OpdSlot)
                    .filter(
                        OpdSlot.doctor_id == doc.id,
                        OpdSlot.status.in_(("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES)),
                        OpdSlot.patient_id.isnot(None),
                    )
                    .order_by(
                        OpdSlot.status.desc(),
                        OpdSlot.scheduled_at.asc(),
                    )
                    .first()
                )
        if slot is None:
            slot = (
                tx.query(OpdSlot)
                .filter(
                    OpdSlot.status == "IN_CONSULTATION",
                    OpdSlot.patient_id.isnot(None),
                )
                .order_by(OpdSlot.scheduled_at.asc())
                .first()
            )
        if not slot:
            raise HTTPException(
                status_code=404, detail=f"Slot {slot_id or 'active'} not found"
            )
        if slot.status == "COMPLETED":
            return {
                "ok": True,
                "status": "COMPLETED",
                "slot_id": slot.id,
                "summary": f"Slot #{slot.id} already completed",
                "snapshot": build_snapshot(tx).model_dump(mode="json"),
            }
        if slot.status not in ("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES):
            raise HTTPException(
                status_code=409,
                detail=f"Slot status is {slot.status}, cannot complete",
            )

        now = datetime.now(timezone.utc)
        doctor = tx.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
        patient = (
            tx.query(Patient).filter(Patient.id == slot.patient_id).first()
            if slot.patient_id
            else None
        )

        slot.status = "COMPLETED"
        slot.journey_status = "COMPLETED"
        slot.queue_position = None
        slot.estimated_wait_mins = 0
        slot.version += 1
        slot.updated_at = now
        slot.notes = "Consultation completed"
        if doctor:
            sample = (
                actual_mins
                if actual_mins is not None
                else max(8.0, doctor.ewma_consult_mins - 0.5)
            )
            doctor.ewma_consult_mins = round(
                0.7 * doctor.ewma_consult_mins + 0.3 * sample, 1
            )
            _recalculate_doctor_queue(
                tx, doctor, now, exclude_slot_id=slot.id, notify=False
            )

        ev = append_event(
            tx,
            actor=actor,
            category="ONEVISIT",
            event_type="onevisit.slot.completed",
            entity_type="OPD_SLOT",
            entity_id=str(slot.id),
            op_id=op_id,
            payload={
                "slot_id": slot.id,
                "doctor": doctor.name if doctor else None,
                "patient": patient.name if patient else None,
                "ewma_consult_mins": doctor.ewma_consult_mins if doctor else None,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": doctor.room_no if doctor else "Consult 1",
                "via": "Reception",
                "to": "Backend",
                "severity": "OK",
            },
            extra_ws_types=["appointment.updated", "queue.advanced", "doctor.updated"],
        )
        summary = f"Completed {patient.name if patient else f'Slot #{slot.id}'}"
        return {
            "ok": True,
            "status": "COMPLETED",
            "slot_id": slot.id,
            "summary": summary,
            "data": {"slot_id": slot.id, "patient": patient.name if patient else None},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_delay_doctor(
    db: Optional[Session],
    doctor_id: Union[int, str],
    minutes: int = 15,
    status: Optional[str] = None,
    reason: str = "Clinical overrun",
    op_id: Optional[str] = None,
    actor: str = "DOCTOR_CONSOLE",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "status": "OK",
                    "idempotent_replay": True,
                    "summary": "Doctor pace already updated",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        doctor = resolve_doctor(tx, doctor_id) or (
            tx.query(Doctor)
            .filter(Doctor.department != "Diagnostics")
            .order_by(Doctor.id.asc())
            .first()
        )
        if not doctor:
            raise HTTPException(status_code=404, detail="Doctor not found")

        target_status = status or ("DELAYED" if minutes > 0 else "AVAILABLE")
        doctor.status = target_status
        doctor.delay_mins = max(0, minutes)
        if minutes > 0:
            doctor.ewma_consult_mins = round(doctor.ewma_consult_mins + 1.8, 1)
        else:
            doctor.ewma_consult_mins = 11.4

        booked = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doctor.id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
            )
            .order_by(OpdSlot.scheduled_at.asc())
            .all()
        )
        now = datetime.now(timezone.utc)
        for idx, s in enumerate(booked):
            win, bd = _compute_window(
                s.scheduled_at,
                doctor.ewma_consult_mins,
                doctor.delay_mins,
                idx,
                25,
                40,
            )
            s.leave_home_window = win
            s.calc_breakdown = bd
            s.estimated_wait_mins = round(
                (idx + 1) * doctor.ewma_consult_mins + doctor.delay_mins
            )
            s.updated_at = now

        if minutes > 0:
            tx.add(
                OneVisitException(
                    id=f"exc-drift-{uuid.uuid4().hex[:6]}",
                    kind="WINDOW_DRIFT",
                    severity="WARN",
                    title=f"Window drift: {doctor.room_no} +{minutes}m",
                    summary=f"{doctor.name} delayed +{minutes}m; recalculated {len(booked)} Leave-Home windows.",
                    calc_breakdown=f"pace {doctor.ewma_consult_mins:.1f} min/patient, +{minutes}m hold; {len(booked)} slots shifted",
                    doctor_id=doctor.id,
                    status="OPEN",
                    owner="OneVisit Engine",
                )
            )
            set_flag(tx, "agent_mode", "REPLANNING_QUEUE")
        else:
            set_flag(tx, "agent_mode", "IDLE")

        ev = append_event(
            tx,
            actor=actor,
            category="ONEVISIT",
            event_type="onevisit.doctor.delay",
            entity_type="DOCTOR",
            entity_id=str(doctor.id),
            op_id=op_id,
            payload={
                "doctor": doctor.name,
                "delay_mins": minutes,
                "status": target_status,
                "reason": reason,
                "updated_slots": len(booked),
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": doctor.room_no,
                "via": "Reception",
                "to": "Backend",
                "severity": "WARN" if minutes > 0 else "OK",
            },
            replan={"moved": len(booked), "total": len(booked)},
            extra_ws_types=["appointment.updated", "exception.created"],
        )
        summary = (
            f"{doctor.name} delayed +{minutes}m ({len(booked)} slots updated)"
            if minutes > 0
            else f"{doctor.name} restored to on-time pace"
        )
        return {
            "ok": True,
            "summary": summary,
            "data": {"doctor_id": doctor.id, "delay_mins": minutes, "updated_slots": len(booked)},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_bedside_help(
    db: Optional[Session],
    patient_id: Optional[Union[int, str]] = None,
    request_type: str = "DIRECT_NURSE_CALL",
    note: str = "",
    bed_id: Optional[str] = None,
    request_id: Optional[str] = None,
    device_id: Optional[str] = None,
    device_seq: Optional[int] = None,
    source: str = "CONSOLE",
    received_late: bool = False,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    norm_type = request_type.strip().upper()
    if norm_type == "NURSE_CALL":
        norm_type = "DIRECT_NURSE_CALL"
    if norm_type not in (
        "DIRECT_NURSE_CALL",
        "WATER",
        "BATHROOM",
        "POSITION",
        "DISCOMFORT",
    ):
        norm_type = "DIRECT_NURSE_CALL"

    with _session_scope(db) as tx:
        if op_id:
            dup_op = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup_op:
                return {
                    "ok": True,
                    "id": dup_op.entity_id,
                    "op_id": op_id,
                    "idempotent_replay": True,
                    "summary": "Bedside request already queued",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        patient = resolve_patient(tx, patient_id) if patient_id is not None else None
        resolved_bed = str(bed_id or (patient.bed_id if patient else "") or "102")
        if patient is None:
            patient = tx.query(Patient).filter(Patient.bed_id == resolved_bed).first()

        req_id = request_id or f"cb-{uuid.uuid4().hex[:10]}"
        existing = (
            tx.query(AssistanceRequest)
            .filter(AssistanceRequest.id == req_id)
            .first()
        )
        if not existing and device_id and device_seq is not None:
            existing = (
                tx.query(AssistanceRequest)
                .filter(
                    AssistanceRequest.device_id == device_id,
                    AssistanceRequest.device_seq == device_seq,
                )
                .first()
            )

        if existing:
            existing.retry_count += 1
            if received_late:
                existing.received_late = True
            _sync_gateway_oled(
                tx,
                f"B{existing.bed_id}:{existing.request_type[:7]} R{existing.retry_count}",
                existing.status in ("DELIVERED", "ESCALATED"),
            )
            ev = append_event(
                tx,
                actor=device_id or source,
                category="CAREBRIDGE",
                event_type="carebridge.request.deduplicated",
                entity_type="ASSISTANCE_REQUEST",
                entity_id=existing.id,
                op_id=op_id,
                payload={
                    "bed_id": existing.bed_id,
                    "retry_count": existing.retry_count,
                    "received_late": existing.received_late,
                },
            )
            tx.commit()
            snap = await publish_mutation(
                tx,
                ev,
                op_id=op_id,
                spark={
                    "from": f"Bed {existing.bed_id}",
                    "via": "Gateway",
                    "to": "Backend",
                    "severity": "WARN",
                },
            )
            return {
                "ok": True,
                "id": existing.id,
                "deduplicated": True,
                "retry_count": existing.retry_count,
                "assigned_role": existing.assigned_role,
                "routed_reason": existing.routed_reason,
                "clinical_warning": existing.clinical_warning,
                "summary": f"Bed {existing.bed_id} retry #{existing.retry_count} logged",
                "snapshot": snap.model_dump(mode="json"),
            }

        clinical_warning = None
        if patient and patient.fasting_restriction and norm_type == "WATER":
            assigned_role = "NURSE"
            routed_reason = "NURSE NPO"
            clinical_warning = "FASTING_RESTRICTION_ACTIVE"
        elif norm_type in ("DIRECT_NURSE_CALL", "DISCOMFORT"):
            assigned_role = "NURSE"
            routed_reason = "NURSE CLINICAL"
        else:
            assigned_role = "ATTENDANT"
            routed_reason = "ATTENDANT"

        now = datetime.now(timezone.utc)
        new_req = AssistanceRequest(
            id=req_id,
            device_id=device_id,
            device_seq=device_seq,
            patient_id=patient.id if patient else None,
            bed_id=resolved_bed,
            request_type=norm_type,
            source=source,
            assigned_role=assigned_role,
            routed_reason=routed_reason,
            status="DELIVERED",
            retry_count=0,
            received_late=received_late,
            notes=note or None,
            clinical_warning=clinical_warning,
            created_at=now,
        )
        tx.add(new_req)

        if device_id:
            dev = (
                tx.query(DeviceBinding)
                .filter(DeviceBinding.device_id == device_id)
                .first()
            )
            if dev:
                dev.last_seq = device_seq or (dev.last_seq + 1)
                dev.packets_tx += 1
                dev.last_heartbeat = now

        _sync_gateway_oled(
            tx,
            f"B{resolved_bed}: {norm_type[:6]} {routed_reason[:6]}",
            True,
        )
        set_flag(tx, "agent_mode", "CAREBRIDGE_ALERT")
        ev = append_event(
            tx,
            actor=device_id or source,
            category="CAREBRIDGE",
            event_type="carebridge.request.created",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=req_id,
            op_id=op_id,
            payload={
                "bed_id": resolved_bed,
                "request_type": norm_type,
                "assigned_role": assigned_role,
                "routed_reason": routed_reason,
                "received_late": received_late,
                "clinical_warning": clinical_warning,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": f"Bed {resolved_bed}",
                "via": "Gateway",
                "to": "Backend",
                "severity": "CRIT" if clinical_warning else "WARN",
            },
        )
        summary = (
            f"Bed {resolved_bed} {norm_type} routed to {routed_reason}"
        )
        return {
            "ok": True,
            "id": new_req.id,
            "deduplicated": False,
            "retry_count": 0,
            "assigned_role": assigned_role,
            "routed_reason": routed_reason,
            "clinical_warning": clinical_warning,
            "received_late": received_late,
            "summary": summary,
            "data": {"request_id": new_req.id, "bed_id": resolved_bed, "routed_reason": routed_reason},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_carebridge_transition(
    db: Optional[Session],
    request_id: Optional[str] = None,
    status: str = "ACKNOWLEDGED",
    bed_id: Optional[str] = None,
    ack_origin: str = "console",
    reason: Optional[str] = None,
    actor: str = "Nurse_Meera_W2",
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    target_status = status.strip().upper()
    clean_bed = None
    if bed_id:
        digits = "".join(ch for ch in str(bed_id) if ch.isdigit())
        clean_bed = digits or str(bed_id).strip()

    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "id": dup.entity_id,
                    "idempotent_replay": True,
                    "summary": "CareBridge status already updated",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        item = None
        if request_id:
            item = (
                tx.query(AssistanceRequest)
                .filter(AssistanceRequest.id == request_id)
                .first()
            )
        else:
            q = tx.query(AssistanceRequest)
            if clean_bed:
                q = q.filter(AssistanceRequest.bed_id == clean_bed)
            if target_status == "RESOLVED":
                q = q.filter(
                    AssistanceRequest.status.in_(["ACKNOWLEDGED", "DELIVERED", "ESCALATED"])
                )
            elif target_status == "ESCALATED":
                q = q.filter(AssistanceRequest.status.in_(["DELIVERED", "ACKNOWLEDGED"]))
            else:
                q = q.filter(AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]))
            candidates = q.order_by(AssistanceRequest.created_at.desc()).all()
            if candidates:
                candidates.sort(
                    key=lambda r: (
                        0 if r.routed_reason == "NURSE NPO" else 1,
                        0 if r.status == "ACKNOWLEDGED" and target_status == "RESOLVED" else 1,
                        -r.created_at.timestamp(),
                    )
                )
                item = candidates[0]

        if not item:
            raise HTTPException(
                status_code=404,
                detail=f"No matching bedside request{' for Bed ' + clean_bed if clean_bed else ''} found",
            )

        now = datetime.now(timezone.utc)
        if target_status == "ACKNOWLEDGED":
            if item.status not in ("DELIVERED", "ESCALATED"):
                raise HTTPException(
                    status_code=409,
                    detail=f"Cannot acknowledge request in status {item.status}",
                )
            item.status = "ACKNOWLEDGED"
            item.acked_at = now
            item.ack_origin = ack_origin
            tx_mode = gateway_serial.send_ack(
                item.id,
                item.bed_id,
                device_id=item.device_id,
                device_seq=item.device_seq,
            )
            still_pending = (
                tx.query(AssistanceRequest)
                .filter(
                    AssistanceRequest.id != item.id,
                    AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]),
                )
                .count()
            )
            _sync_gateway_oled(
                tx,
                f"ACK B{item.bed_id} ({ack_origin[:3].upper()})",
                still_pending > 0,
            )
            if still_pending == 0:
                set_flag(tx, "agent_mode", "IDLE")
            ev = append_event(
                tx,
                actor=actor,
                category="CAREBRIDGE",
                event_type="carebridge.request.acknowledged",
                entity_type="ASSISTANCE_REQUEST",
                entity_id=item.id,
                op_id=op_id,
                payload={
                    "bed_id": item.bed_id,
                    "ack_origin": ack_origin,
                    "serial_tx": f"ACK:{item.id}",
                    "tx_mode": tx_mode,
                },
            )
            tx.commit()
            snap = await publish_mutation(
                tx,
                ev,
                op_id=op_id,
                spark={
                    "from": "Backend",
                    "via": "Gateway",
                    "to": f"Bed {item.bed_id}",
                    "severity": "OK",
                },
            )
            return {
                "ok": True,
                "id": item.id,
                "status": item.status,
                "ack_origin": item.ack_origin,
                "serial_tx": f"ACK:{item.id}",
                "summary": f"Acknowledged Bed {item.bed_id} {item.request_type}",
                "data": {"id": item.id, "bed_id": item.bed_id, "status": item.status},
                "snapshot": snap.model_dump(mode="json"),
            }

        if target_status == "RESOLVED":
            # Enforce explicit step-order when called directly from button on DELIVERED,
            # while allowing seamless voice resolution when already ACKNOWLEDGED.
            if request_id and item.status != "ACKNOWLEDGED":
                raise HTTPException(
                    status_code=409,
                    detail=f"Step-order violation: status is {item.status}, must be ACKNOWLEDGED before RESOLVED",
                )
            if not item.acked_at:
                item.acked_at = now
                item.ack_origin = item.ack_origin or ack_origin
            item.status = "RESOLVED"
            item.resolved_at = now
            gateway_serial.send_resolve(item.device_id, item.device_seq)
            _sync_gateway_oled(tx, f"RESOLVED B{item.bed_id}", False)
            ev = append_event(
                tx,
                actor=actor,
                category="CAREBRIDGE",
                event_type="carebridge.request.resolved",
                entity_type="ASSISTANCE_REQUEST",
                entity_id=item.id,
                op_id=op_id,
                payload={"bed_id": item.bed_id},
            )
            tx.commit()
            snap = await publish_mutation(tx, ev, op_id=op_id)
            return {
                "ok": True,
                "id": item.id,
                "status": item.status,
                "summary": f"Resolved Bed {item.bed_id} request",
                "data": {"id": item.id, "bed_id": item.bed_id, "status": item.status},
                "snapshot": snap.model_dump(mode="json"),
            }

        item.status = "ESCALATED"
        item.assigned_role = "NURSE"
        item.routed_reason = "NURSE ESCALATED"
        item.clinical_warning = item.clinical_warning or "STAFF_ESCALATED"
        _sync_gateway_oled(tx, f"ESCALATED B{item.bed_id}!", True)
        set_flag(tx, "agent_mode", "CAREBRIDGE_ALERT")
        ev = append_event(
            tx,
            actor=actor,
            category="CAREBRIDGE",
            event_type="carebridge.request.escalated",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=item.id,
            op_id=op_id,
            payload={"bed_id": item.bed_id, "reason": reason or "Staff escalation"},
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": f"Bed {item.bed_id}",
                "via": "Gateway",
                "to": "Backend",
                "severity": "CRIT",
            },
        )
        return {
            "ok": True,
            "id": item.id,
            "status": item.status,
            "summary": f"Escalated Bed {item.bed_id} to Nurse",
            "data": {"id": item.id, "bed_id": item.bed_id, "status": item.status},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_patient_journey(
    db: Optional[Session],
    patient_id: Union[int, str],
    action: str = "ON_MY_WAY",
    delay_mins: int = 15,
    target_doctor_id: Optional[int] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    norm_action = action.strip().upper()
    if norm_action == "EN_ROUTE":
        norm_action = "ON_MY_WAY"

    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "summary": "Journey status already updated",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        patient = resolve_patient(tx, patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")

        slot = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.patient_id == patient.id,
                OpdSlot.status.in_(("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES)),
            )
            .order_by(OpdSlot.scheduled_at.asc())
            .first()
        )
        if not slot:
            raise HTTPException(
                status_code=400,
                detail="No active OPD appointment found — book an appointment first",
            )

        doctor = tx.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
        now = datetime.now(timezone.utc)

        if norm_action in ("ON_MY_WAY", "ARRIVED"):
            next_journey = "ARRIVED" if norm_action == "ARRIVED" else "EN_ROUTE"
            slot.journey_status = next_journey
            slot.eta_updated_at = now
            slot.version += 1
            slot.updated_at = now
            ev = append_event(
                tx,
                actor="PATIENT_PORTAL",
                category="ONEVISIT",
                event_type="patient.updated",
                entity_type="OPD_SLOT",
                entity_id=str(slot.id),
                op_id=op_id,
                payload={
                    "patient_id": patient.id,
                    "patient_name": patient.name,
                    "journey_status": next_journey,
                    "travel_time_mins": patient.travel_time_mins,
                },
            )
            tx.commit()
            snap = await publish_mutation(
                tx,
                ev,
                op_id=op_id,
                spark={
                    "from": "Reception",
                    "via": doctor.room_no if doctor else "Consult 1",
                    "to": "Backend",
                    "severity": "OK",
                },
                extra_ws_types=["appointment.updated"],
            )
            label = "Checked in as Arrived" if norm_action == "ARRIVED" else "Marked En Route to hospital"
            return {
                "ok": True,
                "journey_status": slot.journey_status,
                "summary": f"{patient.name}: {label}",
                "data": {"journey_status": slot.journey_status, "slot_id": slot.id},
                "snapshot": snap.model_dump(mode="json"),
            }

        if norm_action == "RUNNING_LATE":
            peers = (
                tx.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == slot.doctor_id,
                    OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                    OpdSlot.patient_id.isnot(None),
                )
                .order_by(OpdSlot.scheduled_at.asc(), OpdSlot.id.asc())
                .all()
            )
            cur_idx = next((i for i, s in enumerate(peers) if s.id == slot.id), -1)
            if cur_idx != -1 and cur_idx < len(peers) - 1:
                arrived_idx = next(
                    (
                        i
                        for i in range(cur_idx + 1, len(peers))
                        if peers[i].journey_status == "ARRIVED"
                    ),
                    None,
                )
                target_idx = (
                    arrived_idx
                    if arrived_idx is not None
                    else min(len(peers) - 1, cur_idx + 1)
                )
                other = peers[target_idx]
                if other.id != slot.id:
                    other_sched, other_time = other.scheduled_at, other.slot_time
                    other.scheduled_at, other.slot_time = slot.scheduled_at, slot.slot_time
                    slot.scheduled_at, slot.slot_time = other_sched, other_time
                    other.version += 1

            peers_sorted = sorted(peers, key=lambda s: (s.scheduled_at, s.id))
            for idx, s in enumerate(peers_sorted):
                p = tx.query(Patient).filter(Patient.id == s.patient_id).first()
                pos = idx + 1
                est_wait = round(
                    pos * (doctor.ewma_consult_mins if doctor else 11.4)
                    + (doctor.delay_mins if doctor else 0)
                )
                travel = p.travel_time_mins if p else 24
                lb = now + timedelta(minutes=max(0, est_wait - travel))
                s.queue_position = pos
                s.estimated_wait_mins = est_wait
                s.leave_by_ts = lb
                s.leave_home_window = (
                    f"{lb.strftime('%H:%M')}-{(lb + timedelta(minutes=10)).strftime('%H:%M')}"
                )
                s.updated_at = now

            slot.journey_status = "AT_HOME"
            slot.eta_updated_at = now
            slot.version += 1
            tx.add(
                PatientNotification(
                    id=f"notif-late-{uuid.uuid4().hex[:8]}",
                    patient_id=patient.id,
                    appointment_id=slot.id,
                    severity="INFO",
                    category="QUEUE_MOVED",
                    title=f"Slot adjusted for +{delay_mins}m arrival",
                    message=(
                        f"Moved smoothly to #{slot.queue_position} in line "
                        f"(~{slot.estimated_wait_mins}m wait) so you keep your appointment."
                    ),
                    is_read=False,
                    created_at=now,
                )
            )
            ev = append_event(
                tx,
                actor="PATIENT_PORTAL",
                category="ONEVISIT",
                event_type="onevisit.queue.replanned",
                entity_type="OPD_SLOT",
                entity_id=str(slot.id),
                op_id=op_id,
                payload={
                    "patient": patient.name,
                    "new_pos": slot.queue_position,
                    "est_wait": slot.estimated_wait_mins,
                },
            )
            tx.commit()
            snap = await publish_mutation(
                tx,
                ev,
                op_id=op_id,
                replan={"moved": 1, "total": len(peers_sorted)},
                extra_ws_types=["appointment.updated", "notification.created"],
            )
            return {
                "ok": True,
                "journey_status": slot.journey_status,
                "queue_position": slot.queue_position,
                "summary": f"Adjusted {patient.name} to #{slot.queue_position} in queue (~{slot.estimated_wait_mins}m wait)",
                "data": {"queue_position": slot.queue_position, "slot_id": slot.id},
                "snapshot": snap.model_dump(mode="json"),
            }

        if norm_action == "SWAP_DOCTOR":
            target_doc = (
                tx.query(Doctor).filter(Doctor.id == target_doctor_id).first()
                if target_doctor_id
                else tx.query(Doctor)
                .filter(
                    Doctor.department == (doctor.department if doctor else "Cardiology"),
                    Doctor.id != (doctor.id if doctor else -1),
                    Doctor.status != "EMERGENCY_HOLD",
                )
                .order_by(Doctor.ewma_consult_mins.asc())
                .first()
            )
            if not target_doc:
                raise HTTPException(
                    status_code=409,
                    detail="No available peer specialist for immediate swap",
                )
            ahead = (
                tx.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == target_doc.id,
                    OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                    OpdSlot.patient_id.isnot(None),
                )
                .count()
            )
            pos = ahead + 1
            est_wait = round(pos * target_doc.ewma_consult_mins)
            travel = patient.travel_time_mins or 24
            lb = now + timedelta(minutes=max(0, est_wait - travel))
            slot.doctor_id = target_doc.id
            slot.journey_status = "AT_HOME"
            slot.queue_position = pos
            slot.estimated_wait_mins = est_wait
            slot.leave_by_ts = lb
            slot.leave_home_window = (
                f"{lb.strftime('%H:%M')}-{(lb + timedelta(minutes=10)).strftime('%H:%M')}"
            )
            slot.owner = "1-Tap Peer Swap"
            slot.version += 1
            slot.updated_at = now

            tx.add(
                PatientNotification(
                    id=f"notif-swap-{uuid.uuid4().hex[:8]}",
                    patient_id=patient.id,
                    appointment_id=slot.id,
                    severity="OK",
                    category="QUEUE_MOVED",
                    title=f"Swapped to {target_doc.name} ({target_doc.room_no})",
                    message=f"You are #{pos} in line with {target_doc.name} (~{est_wait}m wait).",
                    is_read=False,
                    created_at=now,
                )
            )
            ev = append_event(
                tx,
                actor="PATIENT_PORTAL",
                category="ONEVISIT",
                event_type="onevisit.slot.booked",
                entity_type="OPD_SLOT",
                entity_id=str(slot.id),
                op_id=op_id,
                payload={
                    "patient": patient.name,
                    "swapped_to": target_doc.name,
                    "room_no": target_doc.room_no,
                },
            )
            tx.commit()
            snap = await publish_mutation(
                tx,
                ev,
                op_id=op_id,
                spark={
                    "from": "Reception",
                    "via": target_doc.room_no,
                    "to": "Backend",
                    "severity": "OK",
                },
                replan={"moved": 1, "total": pos},
                extra_ws_types=["appointment.updated", "notification.created"],
            )
            return {
                "ok": True,
                "journey_status": slot.journey_status,
                "swapped_to": target_doc.name,
                "summary": f"Swapped to {target_doc.name} ({target_doc.room_no})",
                "data": {"swapped_to": target_doc.name, "slot_id": slot.id},
                "snapshot": snap.model_dump(mode="json"),
            }

        raise HTTPException(status_code=400, detail=f"Unsupported journey action: {action}")


async def action_book_appointment(
    db: Optional[Session],
    patient_id: Union[int, str],
    department: Optional[str] = None,
    doctor_id: Optional[Union[int, str]] = None,
    visit_reason: str = "",
    slot_id: Optional[int] = None,
    visit_type: str = "FOLLOWUP",
    notes: Optional[str] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    if visit_reason.strip():
        gate = run_layer2_safety_gate(visit_reason)
        if gate.triggered:
            return await action_urgent_bypass(
                db,
                transcript=visit_reason,
                patient_id=patient_id,
                categories=gate.categories,
                op_id=op_id,
            )

    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "summary": "Appointment already booked",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        patient = resolve_patient(tx, patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")

        now = datetime.now(timezone.utc)
        slot = None
        doc = None
        if slot_id is not None:
            slot = (
                tx.query(OpdSlot)
                .filter(OpdSlot.id == slot_id, OpdSlot.status == "OPEN")
                .first()
            )
            if slot:
                doc = tx.query(Doctor).filter(Doctor.id == slot.doctor_id).first()

        if not slot:
            if doctor_id is not None:
                doc = resolve_doctor(tx, doctor_id)
            if not doc:
                doc_q = tx.query(Doctor).filter(Doctor.department != "Diagnostics")
                if department:
                    doc_q = doc_q.filter(Doctor.department.ilike(department))
                doc = doc_q.order_by(Doctor.id.asc()).first()
            if not doc:
                doc = (
                    tx.query(Doctor)
                    .filter(Doctor.department != "Diagnostics")
                    .order_by(Doctor.id.asc())
                    .first()
                )
            if not doc:
                raise HTTPException(
                    status_code=400, detail="No matching OPD doctor available"
                )
            slot = (
                tx.query(OpdSlot)
                .filter(OpdSlot.doctor_id == doc.id, OpdSlot.status == "OPEN")
                .order_by(OpdSlot.scheduled_at.asc())
                .first()
            )
            if not slot:
                sched = now + timedelta(minutes=30)
                slot = OpdSlot(
                    doctor_id=doc.id,
                    patient_id=None,
                    scheduled_at=sched,
                    slot_time=sched.strftime("%H:%M"),
                    status="OPEN",
                    visit_type=visit_type,
                    version=1,
                    owner="Patient Portal",
                    updated_at=now,
                )
                tx.add(slot)
                tx.flush()

        waiting_ahead = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == slot.doctor_id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                OpdSlot.patient_id.isnot(None),
            )
            .count()
        )
        pos = waiting_ahead + 1
        ewma = doc.ewma_consult_mins if doc else 11.4
        delay = doc.delay_mins if doc else 0
        est_wait = round(pos * ewma + delay)
        travel = patient.travel_time_mins or 24
        leave_by = now + timedelta(minutes=max(0, est_wait - travel))
        leave_str = leave_by.strftime("%H:%M")

        slot.patient_id = patient.id
        slot.status = "BOOKED"
        slot.visit_type = visit_type
        slot.journey_status = "AT_HOME"
        slot.queue_position = pos
        slot.estimated_wait_mins = est_wait
        slot.leave_by_ts = leave_by
        slot.leave_home_window = (
            f"{leave_str}-{(leave_by + timedelta(minutes=10)).strftime('%H:%M')}"
        )
        slot.calc_breakdown = (
            f"pace {ewma:.1f}m, {pos} ahead -> +{est_wait}m; "
            f"travel {travel}m ({patient.location_label}); leave by {leave_str}"
        )
        slot.owner = "Patient Portal"
        slot.notes = notes or visit_reason or f"Booked from {patient.location_label}"
        slot.version += 1
        slot.updated_at = now

        tx.add(
            PatientNotification(
                id=f"notif-book-{uuid.uuid4().hex[:8]}",
                patient_id=patient.id,
                appointment_id=slot.id,
                severity="OK",
                category="QUEUE_MOVED",
                title=f"Appointment Confirmed · {doc.name if doc else 'OPD'}",
                message=f"You are #{pos} in line (~{est_wait}m wait) at {doc.room_no if doc else 'OPD'}. Leave by {leave_str}.",
                is_read=False,
                created_at=now,
            )
        )
        ev = append_event(
            tx,
            actor="PATIENT_PORTAL",
            category="ONEVISIT",
            event_type="onevisit.slot.booked",
            entity_type="OPD_SLOT",
            entity_id=str(slot.id),
            op_id=op_id,
            payload={
                "patient_id": patient.id,
                "patient": patient.name,
                "room": doc.room_no if doc else "Consult 1",
                "window": slot.leave_home_window,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Reception",
                "via": doc.room_no if doc else "Consult 1",
                "to": "Backend",
                "severity": "OK",
            },
            extra_ws_types=["appointment.updated", "notification.created"],
        )
        summary = f"Booked {doc.name if doc else 'OPD'} ({slot.slot_time}) · #{pos} in queue"
        return {
            "ok": True,
            "slot_id": slot.id,
            "queue_position": pos,
            "leave_home_window": slot.leave_home_window,
            "summary": summary,
            "data": {"slot_id": slot.id, "queue_position": pos},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_trigger_emergency(
    db: Optional[Session],
    department: str = "Cardiology",
    er_bay: str = "ER Bay 1",
    note: str = "",
    preferred_doctor_id: Optional[int] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    clean_dept = (department or "Cardiology").strip() or "Cardiology"
    clean_bay = (er_bay or "ER Bay 1").strip() or "ER Bay 1"
    clean_note = (note or "Ambulance arrival · acute distress").strip() or "Ambulance arrival · emergency"

    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "summary": "Emergency dispatch already active",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        doc, reason = _select_best_doctor(tx, clean_dept, preferred_doctor_id)
        now = datetime.now(timezone.utc)
        case_num = 104 + tx.query(EmergencyCase).count()
        case_id = f"er-{uuid.uuid4().hex[:8]}"
        case_code = f"ER-{case_num}"

        er_case = EmergencyCase(
            id=case_id,
            case_code=case_code,
            department=clean_dept,
            severity="CRIT",
            er_bay=clean_bay,
            brief_note=clean_note,
            assigned_doctor_id=doc.id,
            assigned_doctor_name=doc.name,
            assignment_reason=reason,
            status="DISPATCHED",
            created_at=now,
        )
        tx.add(er_case)
        doc.status = "EMERGENCY_HOLD"

        peer_doc = (
            tx.query(Doctor)
            .filter(
                Doctor.department == doc.department,
                Doctor.id != doc.id,
                Doctor.status != "EMERGENCY_HOLD",
            )
            .order_by(Doctor.id.asc())
            .first()
        )
        peer_wait = None
        if peer_doc:
            peer_waiting = (
                tx.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == peer_doc.id,
                    OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                    OpdSlot.patient_id.isnot(None),
                )
                .count()
            )
            peer_wait = max(8, round((peer_waiting + 1) * peer_doc.ewma_consult_mins))

        held_slots = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doc.id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                OpdSlot.patient_id.isnot(None),
            )
            .all()
        )
        for slot in held_slots:
            slot.journey_status = "HOLD_EMERGENCY"
            slot.version += 1
            slot.updated_at = now
            swap_hint = (
                f" Or switch to {peer_doc.name} (~{peer_wait}m wait)."
                if peer_doc
                else ""
            )
            tx.add(
                PatientNotification(
                    id=f"notif-er-{uuid.uuid4().hex[:8]}",
                    patient_id=slot.patient_id,
                    appointment_id=slot.id,
                    severity="WARN",
                    category="EMERGENCY_HOLD",
                    title=f"{doc.name} called to an emergency",
                    message=(
                        f"{doc.name} was called to an urgent hospital emergency ({clean_bay}). "
                        f"Please hold at home — your Leave-By timer is paused.{swap_hint}"
                    ),
                    alt_doctor_id=peer_doc.id if peer_doc else None,
                    alt_doctor_name=peer_doc.name if peer_doc else None,
                    alt_wait_mins=peer_wait,
                    is_read=False,
                    created_at=now,
                )
            )

        set_flag(tx, "agent_mode", "CAREBRIDGE_ALERT")
        ev = append_event(
            tx,
            actor="EMERGENCY_DISPATCH",
            category="SYSTEM",
            event_type="emergency.dispatched",
            entity_type="EMERGENCY_CASE",
            entity_id=case_id,
            op_id=op_id,
            payload={
                "case_code": case_code,
                "er_bay": clean_bay,
                "department": clean_dept,
                "assigned_doctor_id": doc.id,
                "assigned_doctor": doc.name,
                "reason": reason,
                "held_patients": len(held_slots),
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Reception",
                "via": doc.room_no,
                "to": "Backend",
                "severity": "CRIT",
            },
            extra_ws_types=[
                "doctor.updated",
                "appointment.updated",
                "notification.created",
            ],
        )
        return {
            "ok": True,
            "id": case_id,
            "case_code": case_code,
            "assigned_doctor_id": doc.id,
            "assigned_doctor_name": doc.name,
            "assignment_reason": reason,
            "held_patients": len(held_slots),
            "summary": f"Dispatched {doc.name} to {clean_bay} ({case_code})",
            "data": {"id": case_id, "case_code": case_code, "doctor": doc.name},
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_accept_emergency(
    db: Optional[Session],
    case_id: Optional[str] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "summary": "Emergency already accepted",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        ec = (
            tx.query(EmergencyCase)
            .filter(
                (EmergencyCase.id == case_id)
                | (EmergencyCase.case_code == case_id.upper())
            )
            .first()
            if case_id
            else tx.query(EmergencyCase)
            .filter(EmergencyCase.status == "DISPATCHED")
            .order_by(EmergencyCase.created_at.desc())
            .first()
        )
        if not ec:
            raise HTTPException(status_code=404, detail="Emergency case not found")

        ec.status = "DOCTOR_ACCEPTED"
        ec.accepted_at = datetime.now(timezone.utc)
        ev = append_event(
            tx,
            actor="DOCTOR_CONSOLE",
            category="SYSTEM",
            event_type="emergency.updated",
            entity_type="EMERGENCY_CASE",
            entity_id=ec.id,
            op_id=op_id,
            payload={
                "case_code": ec.case_code,
                "status": ec.status,
                "er_bay": ec.er_bay,
                "doctor": ec.assigned_doctor_name,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx, ev, op_id=op_id, extra_ws_types=["doctor.updated"]
        )
        return {
            "ok": True,
            "id": ec.id,
            "status": ec.status,
            "summary": f"{ec.assigned_doctor_name} heading to {ec.er_bay}",
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_resolve_emergency(
    db: Optional[Session],
    case_id: Optional[str] = None,
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "summary": "Emergency already resolved",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        ec = (
            tx.query(EmergencyCase)
            .filter(
                (EmergencyCase.id == case_id)
                | (EmergencyCase.case_code == case_id.upper())
            )
            .first()
            if case_id
            else tx.query(EmergencyCase)
            .filter(EmergencyCase.status != "RESOLVED")
            .order_by(EmergencyCase.created_at.desc())
            .first()
        )
        if not ec:
            raise HTTPException(status_code=404, detail="No active emergency case found")

        now = datetime.now(timezone.utc)
        ec.status = "RESOLVED"
        ec.resolved_at = now
        doc = tx.query(Doctor).filter(Doctor.id == ec.assigned_doctor_id).first()
        if doc:
            doc.status = "AVAILABLE"

        held_slots = (
            tx.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == ec.assigned_doctor_id,
                OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                OpdSlot.journey_status == "HOLD_EMERGENCY",
            )
            .order_by(OpdSlot.scheduled_at.asc())
            .all()
        )
        for idx, slot in enumerate(held_slots):
            pat = tx.query(Patient).filter(Patient.id == slot.patient_id).first()
            est_wait = round((idx + 1) * (doc.ewma_consult_mins if doc else 11.4))
            travel = pat.travel_time_mins if pat else 24
            leave_by = now + timedelta(minutes=max(0, est_wait - travel))
            slot.journey_status = "AT_HOME"
            slot.queue_position = idx + 1
            slot.estimated_wait_mins = est_wait
            slot.leave_by_ts = leave_by
            slot.leave_home_window = (
                f"{leave_by.strftime('%H:%M')}-{(leave_by + timedelta(minutes=10)).strftime('%H:%M')}"
            )
            slot.version += 1
            slot.updated_at = now
            if pat:
                tx.add(
                    PatientNotification(
                        id=f"notif-res-{uuid.uuid4().hex[:8]}",
                        patient_id=pat.id,
                        appointment_id=slot.id,
                        severity="OK",
                        category="QUEUE_MOVED",
                        title=f"{ec.assigned_doctor_name} resumed OPD",
                        message=f"Emergency resolved. Revised leave-by: {leave_by.strftime('%H:%M')} (~{est_wait}m wait).",
                        is_read=False,
                        created_at=now,
                    )
                )

        set_flag(tx, "agent_mode", "IDLE")
        ev = append_event(
            tx,
            actor="DOCTOR_CONSOLE",
            category="SYSTEM",
            event_type="emergency.updated",
            entity_type="EMERGENCY_CASE",
            entity_id=ec.id,
            op_id=op_id,
            payload={
                "case_code": ec.case_code,
                "status": ec.status,
                "resumed_patients": len(held_slots),
                "doctor": ec.assigned_doctor_name,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": doc.room_no if doc else "Consult 1",
                "via": "Reception",
                "to": "Backend",
                "severity": "OK",
            },
            extra_ws_types=[
                "doctor.updated",
                "appointment.updated",
                "notification.created",
            ],
        )
        return {
            "ok": True,
            "id": ec.id,
            "status": ec.status,
            "summary": f"Resolved {ec.case_code}; {len(held_slots)} OPD timers resumed",
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_set_system_mode(
    db: Optional[Session],
    cloud_ai: bool,
    op_id: Optional[str] = None,
    actor: str = "Ward_Coordinator",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "cloud_ai_enabled": cloud_ai,
                    "summary": "System mode already active",
                    "snapshot": build_snapshot(tx).model_dump(mode="json"),
                }

        probe_ok = True
        if cloud_ai:
            set_flag(tx, "cloud_failures_window", "[]")
            set_flag(tx, "voice_status", "UP")

        set_flag(tx, "cloud_ai_enabled", "true" if cloud_ai else "false")
        set_flag(tx, "agent_mode", "IDLE" if cloud_ai else "KILL_AI_OFFLINE")

        gw = (
            tx.query(DeviceBinding)
            .filter(DeviceBinding.device_id == "Ward_Gateway_01")
            .first()
        )
        if gw:
            gw.oled_line2 = "USB:SIM ESP:UP" if cloud_ai else "LOCAL SAFETY ONLY"

        ev = append_event(
            tx,
            actor=actor,
            category="SYSTEM",
            event_type="mode.changed",
            entity_type="CLOUD_AI",
            entity_id="SAATHI_KERNEL",
            op_id=op_id,
            payload={"cloud_ai_enabled": cloud_ai, "probe_ok": probe_ok},
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Backend",
                "via": "Gateway",
                "to": "Bed 102",
                "severity": "OK" if cloud_ai else "CRIT",
            },
        )
        return {
            "ok": True,
            "cloud_ai_enabled": cloud_ai,
            "probe_ok": probe_ok,
            "summary": "Cloud AI Online" if cloud_ai else "Local Mode Active (Kill-AI)",
            "snapshot": snap.model_dump(mode="json"),
        }


async def action_check_status(
    db: Optional[Session],
    actor_role: str = "ADMIN",
    patient_id: Optional[Union[int, str]] = None,
    doctor_id: Optional[Union[int, str]] = None,
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        role = actor_role.upper()
        snap = build_snapshot(tx)

        if role in ("PATIENT", "OUTPATIENT", "INPATIENT") and patient_id is not None:
            pat = resolve_patient(tx, patient_id)
            if pat and pat.bed_id:
                open_reqs = (
                    tx.query(AssistanceRequest)
                    .filter(
                        AssistanceRequest.bed_id == pat.bed_id,
                        AssistanceRequest.status != "RESOLVED",
                    )
                    .all()
                )
                msg = (
                    f"Bed {pat.bed_id}: {len(open_reqs)} open request(s). "
                    + (
                        f"Latest is {open_reqs[0].status}."
                        if open_reqs
                        else "No pending bedside calls."
                    )
                )
                return {
                    "ok": True,
                    "summary": msg,
                    "reply": msg,
                    "data": {"bed_id": pat.bed_id, "open_requests": len(open_reqs)},
                    "snapshot": snap.model_dump(mode="json"),
                }
            if pat:
                slot = (
                    tx.query(OpdSlot)
                    .filter(
                        OpdSlot.patient_id == pat.id,
                        OpdSlot.status.in_(("IN_CONSULTATION", *ACTIVE_WAITING_STATUSES)),
                    )
                    .order_by(OpdSlot.scheduled_at.asc())
                    .first()
                )
                if slot:
                    doc = tx.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
                    msg = (
                        f"{doc.name if doc else 'Doctor'} is ready in {doc.room_no if doc else 'Room'} now."
                        if slot.status == "IN_CONSULTATION"
                        else f"You are #{slot.queue_position or 1} in queue with {doc.name if doc else 'OPD'} "
                        f"(~{slot.estimated_wait_mins or 15}m wait)."
                    )
                else:
                    msg = "No active OPD booking found. Say book cardiology to schedule."
                return {
                    "ok": True,
                    "summary": msg,
                    "reply": msg,
                    "data": {"slot_id": slot.id if slot else None},
                    "snapshot": snap.model_dump(mode="json"),
                }

        if role == "DOCTOR":
            doc = resolve_doctor(tx, doctor_id) if doctor_id is not None else snap.doctors[0]
            waiting = (
                tx.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == doc.id,
                    OpdSlot.status.in_(ACTIVE_WAITING_STATUSES),
                    OpdSlot.patient_id.isnot(None),
                )
                .count()
                if doc
                else 0
            )
            msg = f"{doc.name if doc else 'Clinic'}: {waiting} patients waiting, {doc.ewma_consult_mins if doc else 11.4:.1f}m pace."
            return {
                "ok": True,
                "summary": msg,
                "reply": msg,
                "data": {"waiting": waiting},
                "snapshot": snap.model_dump(mode="json"),
            }

        open_cb = (
            tx.query(AssistanceRequest)
            .filter(AssistanceRequest.status != "RESOLVED")
            .count()
        )
        open_er = (
            tx.query(EmergencyCase)
            .filter(EmergencyCase.status != "RESOLVED")
            .count()
        )
        msg = f"{open_cb} open bedside request(s), {open_er} active emergency alert(s)."
        return {
            "ok": True,
            "summary": msg,
            "reply": msg,
            "data": {"open_carebridge": open_cb, "open_emergency": open_er},
            "snapshot": snap.model_dump(mode="json"),
        }


def _compute_stock_status(qty: int, threshold: int) -> str:
    if qty <= 0:
        return "OUT_OF_STOCK"
    if qty <= threshold:
        return "LOW_STOCK"
    return "IN_STOCK"


def _serialize_salary(s: StaffSalary) -> dict[str, Any]:
    return {
        "id": s.id,
        "staff_name": s.staff_name,
        "role": s.role,
        "department": s.department,
        "base_salary_inr": s.base_salary_inr,
        "bonus_inr": s.bonus_inr,
        "pay_period": s.pay_period,
        "status": s.status,
        "paid_at": s.paid_at.isoformat() if s.paid_at else None,
    }


def _serialize_bill(b: PatientBill) -> dict[str, Any]:
    return {
        "id": b.id,
        "patient_id": b.patient_id,
        "patient_name": b.patient_name,
        "uhid": b.uhid,
        "visit_type": b.visit_type,
        "items": json.loads(b.items_json or "[]"),
        "total_inr": b.total_inr,
        "paid_inr": b.paid_inr,
        "balance_inr": max(0, b.total_inr - b.paid_inr),
        "payment_method": b.payment_method,
        "status": b.status,
        "updated_at": b.updated_at.isoformat(),
    }


def _serialize_stock_item(item: StockItem) -> dict[str, Any]:
    return {
        "id": item.id,
        "sku": item.sku,
        "name": item.name,
        "category": item.category,
        "quantity_left": item.quantity_left,
        "unit": item.unit,
        "min_threshold": item.min_threshold,
        "location": item.location,
        "stock_status": _compute_stock_status(item.quantity_left, item.min_threshold),
        "updated_at": item.updated_at.isoformat(),
    }


def action_finance_summary(db: Session) -> dict[str, Any]:
    salaries = db.query(StaffSalary).order_by(StaffSalary.id.asc()).all()
    bills = db.query(PatientBill).order_by(PatientBill.updated_at.desc()).all()

    total_collected = sum(b.paid_inr for b in bills)
    pending_bills = sum(max(0, b.total_inr - b.paid_inr) for b in bills)
    total_payroll = sum(s.base_salary_inr + s.bonus_inr for s in salaries)
    pending_payroll = sum(
        s.base_salary_inr + s.bonus_inr for s in salaries if s.status != "PAID"
    )
    paid_payroll = sum(
        s.base_salary_inr + s.bonus_inr for s in salaries if s.status == "PAID"
    )

    return {
        "ok": True,
        "total_collected_inr": total_collected,
        "pending_bills_inr": pending_bills,
        "total_payroll_inr": total_payroll,
        "pending_payroll_inr": pending_payroll,
        "net_balance_inr": total_collected - paid_payroll,
        "salaries": [_serialize_salary(s) for s in salaries],
        "bills": [_serialize_bill(b) for b in bills],
    }


async def action_pay_salary(
    db: Optional[Session],
    salary_id: int,
    bonus_inr: Optional[int] = None,
    op_id: Optional[str] = None,
    actor: str = "FINANCE_ADMIN",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_finance_summary(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        sal = tx.query(StaffSalary).filter(StaffSalary.id == salary_id).first()
        if not sal:
            raise HTTPException(status_code=404, detail="Salary record not found")

        now = datetime.now(timezone.utc)
        if bonus_inr is not None and bonus_inr >= 0:
            sal.bonus_inr = bonus_inr
        sal.status = "PAID"
        sal.paid_at = now

        ev = append_event(
            tx,
            actor=actor,
            category="FINANCE",
            event_type="finance.updated",
            entity_type="STAFF_SALARY",
            entity_id=str(sal.id),
            op_id=op_id,
            payload={
                "staff_name": sal.staff_name,
                "amount_inr": sal.base_salary_inr + sal.bonus_inr,
                "status": "PAID",
            },
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=op_id)
        summary = action_finance_summary(tx)
        summary["summary"] = f"Paid {sal.staff_name} INR {sal.base_salary_inr + sal.bonus_inr}"
        summary["snapshot"] = snap.model_dump(mode="json")
        return summary


async def action_pay_all_pending_salaries(
    db: Optional[Session],
    op_id: Optional[str] = None,
    actor: str = "FINANCE_ADMIN",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_finance_summary(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        now = datetime.now(timezone.utc)
        pending = (
            tx.query(StaffSalary).filter(StaffSalary.status != "PAID").all()
        )
        total_disbursed = 0
        for sal in pending:
            sal.status = "PAID"
            sal.paid_at = now
            total_disbursed += sal.base_salary_inr + sal.bonus_inr

        ev = append_event(
            tx,
            actor=actor,
            category="FINANCE",
            event_type="finance.updated",
            entity_type="PAYROLL",
            entity_id="ALL_PENDING",
            op_id=op_id,
            payload={"paid_count": len(pending), "amount_inr": total_disbursed},
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=op_id)
        summary = action_finance_summary(tx)
        summary["paid_count"] = len(pending)
        summary["summary"] = f"Disbursed {len(pending)} pending salaries"
        summary["snapshot"] = snap.model_dump(mode="json")
        return summary


async def action_create_bill(
    db: Optional[Session],
    patient_id: Union[int, str],
    items: list[dict[str, Any]],
    visit_type: Optional[str] = None,
    op_id: Optional[str] = None,
    actor: str = "FINANCE_ADMIN",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_finance_summary(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        pat = resolve_patient(tx, patient_id)
        if not pat:
            raise HTTPException(status_code=404, detail="Patient not found")

        clean_items = [
            {
                "label": str(it.get("label") or "Clinical Charge").strip(),
                "amount_inr": max(0, int(it.get("amount_inr") or 0)),
            }
            for it in items
            if str(it.get("label") or "").strip()
        ]
        if not clean_items:
            raise HTTPException(status_code=400, detail="At least one valid bill item is required")

        now = datetime.now(timezone.utc)
        bill = (
            tx.query(PatientBill)
            .filter(PatientBill.patient_id == pat.id, PatientBill.status != "PAID")
            .order_by(PatientBill.updated_at.desc())
            .first()
        )
        if bill:
            existing_items = json.loads(bill.items_json or "[]")
            merged_items = [*existing_items, *clean_items]
            bill.items_json = json.dumps(merged_items)
            bill.total_inr = sum(int(i.get("amount_inr", 0)) for i in merged_items)
            bill.status = (
                "PAID"
                if bill.paid_inr >= bill.total_inr
                else "PARTIAL"
                if bill.paid_inr > 0
                else "PENDING"
            )
            bill.updated_at = now
        else:
            total = sum(i["amount_inr"] for i in clean_items)
            resolved_visit = visit_type or ("INPATIENT" if pat.bed_id else "OPD")
            bill = PatientBill(
                id=f"bill-{uuid.uuid4().hex[:8]}",
                patient_id=pat.id,
                patient_name=pat.name,
                uhid=pat.uhid,
                visit_type=resolved_visit,
                items_json=json.dumps(clean_items),
                total_inr=total,
                paid_inr=0,
                payment_method="UNPAID",
                status="PENDING",
                updated_at=now,
            )
            tx.add(bill)

        ev = append_event(
            tx,
            actor=actor,
            category="FINANCE",
            event_type="finance.updated",
            entity_type="PATIENT_BILL",
            entity_id=bill.id,
            op_id=op_id,
            payload={
                "patient_name": pat.name,
                "uhid": pat.uhid,
                "total_inr": bill.total_inr,
                "added_items": len(clean_items),
            },
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=op_id)
        summary = action_finance_summary(tx)
        summary["bill"] = _serialize_bill(bill)
        summary["summary"] = f"Added charge for {pat.name} (Total INR {bill.total_inr})"
        summary["snapshot"] = snap.model_dump(mode="json")
        return summary


async def action_pay_bill(
    db: Optional[Session],
    bill_id: str,
    amount_inr: Optional[int] = None,
    payment_method: str = "UPI",
    op_id: Optional[str] = None,
    actor: str = "FINANCE_DESK",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_finance_summary(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        bill = tx.query(PatientBill).filter(PatientBill.id == bill_id).first()
        if not bill:
            raise HTTPException(status_code=404, detail="Patient bill not found")

        due = max(0, bill.total_inr - bill.paid_inr)
        pay_amt = due if (amount_inr is None or amount_inr <= 0) else min(due, amount_inr)
        now = datetime.now(timezone.utc)
        bill.paid_inr = min(bill.total_inr, bill.paid_inr + pay_amt)
        bill.payment_method = payment_method.upper()
        bill.status = (
            "PAID"
            if bill.paid_inr >= bill.total_inr
            else "PARTIAL"
            if bill.paid_inr > 0
            else "PENDING"
        )
        bill.updated_at = now

        ev = append_event(
            tx,
            actor=actor,
            category="FINANCE",
            event_type="finance.updated",
            entity_type="PATIENT_BILL",
            entity_id=bill.id,
            op_id=op_id,
            payload={
                "patient_name": bill.patient_name,
                "uhid": bill.uhid,
                "paid_amount_inr": pay_amt,
                "payment_method": bill.payment_method,
                "status": bill.status,
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Reception",
                "via": "Consult 1",
                "to": "Backend",
                "severity": "OK",
            },
        )
        summary = action_finance_summary(tx)
        summary["bill"] = _serialize_bill(bill)
        summary["summary"] = f"Recorded INR {pay_amt} ({bill.payment_method}) for {bill.patient_name}"
        summary["snapshot"] = snap.model_dump(mode="json")
        return summary


def action_inventory_list(db: Session) -> dict[str, Any]:
    items = db.query(StockItem).order_by(StockItem.id.asc()).all()
    serialized = [_serialize_stock_item(i) for i in items]
    return {
        "ok": True,
        "total_skus": len(serialized),
        "in_stock_count": sum(1 for i in serialized if i["stock_status"] == "IN_STOCK"),
        "low_stock_count": sum(1 for i in serialized if i["stock_status"] == "LOW_STOCK"),
        "out_of_stock_count": sum(1 for i in serialized if i["stock_status"] == "OUT_OF_STOCK"),
        "items": serialized,
    }


async def action_add_stock_item(
    db: Optional[Session],
    name: str,
    category: str = "Pharmacy",
    quantity_left: int = 10,
    unit: str = "packs",
    min_threshold: int = 10,
    location: str = "Central Pharmacy",
    sku: Optional[str] = None,
    op_id: Optional[str] = None,
    actor: str = "INVENTORY_DESK",
) -> dict[str, Any]:
    clean_name = name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Item name is required")

    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_inventory_list(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        now = datetime.now(timezone.utc)
        gen_sku = (sku or f"SKU-{uuid.uuid4().hex[:6].upper()}").strip()
        item = StockItem(
            sku=gen_sku,
            name=clean_name,
            category=category,
            quantity_left=max(0, quantity_left),
            unit=unit or "packs",
            min_threshold=max(1, min_threshold),
            location=location or "Central Pharmacy",
            updated_at=now,
        )
        tx.add(item)
        tx.flush()

        ev = append_event(
            tx,
            actor=actor,
            category="INVENTORY",
            event_type="inventory.updated",
            entity_type="STOCK_ITEM",
            entity_id=str(item.id),
            op_id=op_id,
            payload={"sku": item.sku, "name": item.name, "quantity_left": item.quantity_left},
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=op_id)
        listing = action_inventory_list(tx)
        listing["item"] = _serialize_stock_item(item)
        listing["summary"] = f"Added {item.name} ({item.quantity_left} {item.unit})"
        listing["snapshot"] = snap.model_dump(mode="json")
        return listing


async def action_adjust_stock(
    db: Optional[Session],
    item_id: Optional[int] = None,
    item_query: Optional[str] = None,
    delta: int = 0,
    reason: Optional[str] = None,
    op_id: Optional[str] = None,
    actor: str = "INVENTORY_DESK",
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_inventory_list(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        item = None
        if item_id is not None:
            item = tx.query(StockItem).filter(StockItem.id == item_id).first()
        if item is None and item_query:
            q_low = item_query.strip().lower()
            for candidate in tx.query(StockItem).all():
                if (
                    q_low in candidate.name.lower()
                    or q_low == candidate.sku.lower()
                    or any(w in candidate.name.lower() for w in q_low.split() if len(w) >= 3)
                ):
                    item = candidate
                    break
        if not item:
            raise HTTPException(status_code=404, detail="Stock item not found")

        prev_status = _compute_stock_status(item.quantity_left, item.min_threshold)
        item.quantity_left = max(0, item.quantity_left + delta)
        item.updated_at = datetime.now(timezone.utc)
        next_status = _compute_stock_status(item.quantity_left, item.min_threshold)

        extra_types: list[str] = []
        if next_status in ("LOW_STOCK", "OUT_OF_STOCK") and (
            next_status != prev_status or delta < 0
        ):
            extra_types.append("notification.created")
            pat_anchor = tx.query(Patient).order_by(Patient.id.asc()).first()
            if pat_anchor:
                tx.add(
                    PatientNotification(
                        id=f"notif-stk-{uuid.uuid4().hex[:8]}",
                        patient_id=pat_anchor.id,
                        appointment_id=None,
                        severity="CRIT" if next_status == "OUT_OF_STOCK" else "WARN",
                        category="CARE_UPDATE",
                        title=f"{next_status.replace('_', ' ')}: {item.name}",
                        message=(
                            f"{item.name} in {item.location} is at {item.quantity_left} {item.unit} "
                            f"(min {item.min_threshold})."
                        ),
                        is_read=False,
                        created_at=item.updated_at,
                    )
                )

        ev = append_event(
            tx,
            actor=actor,
            category="INVENTORY",
            event_type="inventory.updated",
            entity_type="STOCK_ITEM",
            entity_id=str(item.id),
            op_id=op_id,
            payload={
                "sku": item.sku,
                "name": item.name,
                "delta": delta,
                "quantity_left": item.quantity_left,
                "stock_status": next_status,
                "reason": reason or "Stock adjustment",
            },
        )
        tx.commit()
        snap = await publish_mutation(
            tx,
            ev,
            op_id=op_id,
            spark={
                "from": "Backend",
                "via": "Gateway",
                "to": "Bed 102" if "Ward" in item.location else "Reception",
                "severity": "CRIT"
                if next_status == "OUT_OF_STOCK"
                else "WARN"
                if next_status == "LOW_STOCK"
                else "OK",
            },
            extra_ws_types=extra_types or None,
        )
        listing = action_inventory_list(tx)
        listing["item"] = _serialize_stock_item(item)
        action_verb = "Restocked" if delta > 0 else "Issued"
        listing["summary"] = (
            f"{action_verb} {abs(delta)} {item.unit} of {item.name} -> {item.quantity_left} left"
        )
        listing["snapshot"] = snap.model_dump(mode="json")
        return listing


async def action_check_low_stock(db: Optional[Session]) -> dict[str, Any]:
    with _session_scope(db) as tx:
        listing = action_inventory_list(tx)
        low_items = [
            i for i in listing["items"] if i["stock_status"] in ("LOW_STOCK", "OUT_OF_STOCK")
        ]
        if not low_items:
            msg = f"All {listing['total_skus']} stock items are well-stocked."
        else:
            names = ", ".join(
                f"{i['name']} ({i['quantity_left']} {i['unit']})" for i in low_items[:4]
            )
            msg = (
                f"{listing['out_of_stock_count']} out of stock and "
                f"{listing['low_stock_count']} low stock: {names}."
            )
        listing["summary"] = msg
        listing["reply"] = msg
        listing["snapshot"] = build_snapshot(tx).model_dump(mode="json")
        return listing


async def action_check_finance_summary(db: Optional[Session]) -> dict[str, Any]:
    with _session_scope(db) as tx:
        summary = action_finance_summary(tx)
        msg = (
            f"Collected INR {summary['total_collected_inr']:,}; "
            f"pending patient bills INR {summary['pending_bills_inr']:,}; "
            f"pending payroll INR {summary['pending_payroll_inr']:,}."
        )
        summary["summary"] = msg
        summary["reply"] = msg
        summary["snapshot"] = build_snapshot(tx).model_dump(mode="json")
        return summary


def _serialize_receptionist_session(s: ReceptionistSession) -> dict[str, Any]:
    return {
        "id": s.id,
        "patient_id": s.patient_id,
        "patient_name": s.patient_name,
        "masked_phone": s.masked_phone,
        "lang": s.lang,
        "state": s.state,
        "boundary": s.boundary,
        "extracted": json.loads(s.extracted_json or "{}"),
        "tool_trace": json.loads(s.tool_trace_json or "[]"),
        "handoff_required": bool(s.handoff_required),
        "handoff_accepted": bool(s.handoff_accepted),
        "accepted_by": s.accepted_by,
        "follow_up_interval": s.follow_up_interval,
        "summary": s.summary,
        "updated_at": s.updated_at.isoformat(),
    }


def action_receptionist_list(db: Session) -> dict[str, Any]:
    sessions = (
        db.query(ReceptionistSession)
        .order_by(ReceptionistSession.updated_at.desc())
        .all()
    )
    items = [_serialize_receptionist_session(s) for s in sessions]
    return {
        "ok": True,
        "sessions": items,
        "handoff_count": sum(
            1 for i in items if i["handoff_required"] and not i["handoff_accepted"]
        ),
    }


async def action_accept_handoff(
    db: Optional[Session],
    session_id: str,
    actor: str = "ADMIN_OPS",
    op_id: Optional[str] = None,
) -> dict[str, Any]:
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_receptionist_list(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        sess = (
            tx.query(ReceptionistSession)
            .filter(ReceptionistSession.id == session_id)
            .first()
        )
        if not sess:
            raise HTTPException(status_code=404, detail="Receptionist session not found")

        sess.handoff_accepted = True
        sess.accepted_by = actor
        sess.state = "HANDOFF_ACCEPTED"
        sess.updated_at = datetime.now(timezone.utc)

        ev = append_event(
            tx,
            actor=actor,
            category="RECEPTIONIST",
            event_type="receptionist.updated",
            entity_type="RECEPTIONIST_SESSION",
            entity_id=sess.id,
            op_id=op_id,
            payload={"session_id": sess.id, "patient_name": sess.patient_name, "state": sess.state},
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=op_id)
        listing = action_receptionist_list(tx)
        listing["session"] = _serialize_receptionist_session(sess)
        listing["snapshot"] = snap.model_dump(mode="json")
        return listing


async def action_trigger_followup(
    db: Optional[Session],
    patient_id: Union[int, str],
    interval: str = "48h",
    op_id: Optional[str] = None,
    actor: str = "RECEPTIONIST_DESK",
) -> dict[str, Any]:
    clean_int = "7d" if str(interval).strip().lower() == "7d" else "48h"
    with _session_scope(db) as tx:
        if op_id:
            dup = tx.query(EventLog).filter(EventLog.op_id == op_id).first()
            if dup:
                res = action_receptionist_list(tx)
                res["idempotent_replay"] = True
                res["snapshot"] = build_snapshot(tx).model_dump(mode="json")
                return res

        pat = resolve_patient(tx, patient_id)
        if not pat:
            raise HTTPException(status_code=404, detail="Patient not found")

        now = datetime.now(timezone.utc)
        digits = (pat.phone or "0000")[-4:]
        sess = ReceptionistSession(
            id=f"rec-fup-{uuid.uuid4().hex[:6]}",
            patient_id=pat.id,
            patient_name=pat.name,
            masked_phone=f"+91-•••••{digits}",
            lang=pat.preferred_lang.upper(),
            state="FOLLOWUP_SENT",
            boundary="DETERMINISTIC_GATE",
            extracted_json=json.dumps(
                {"journey": "POST_DISCHARGE_FOLLOWUP", "interval": clean_int, "uhid": pat.uhid}
            ),
            tool_trace_json=json.dumps(["check_discharge_window", "queue_followup_checkin"]),
            handoff_required=False,
            handoff_accepted=False,
            follow_up_interval=clean_int,
            summary=f"Scheduled {clean_int} post-discharge wellness check for {pat.name}.",
            updated_at=now,
        )
        tx.add(sess)
        tx.add(
            PatientNotification(
                id=f"notif-fup-{uuid.uuid4().hex[:8]}",
                patient_id=pat.id,
                appointment_id=None,
                severity="INFO",
                category="CARE_UPDATE",
                title=f"Post-Discharge {clean_int} Follow-Up Check",
                message=f"SAATHI scheduled your {clean_int} recovery check-in. Reply via Voice Assistant anytime if you need help.",
                is_read=False,
                created_at=now,
            )
        )

        ev = append_event(
            tx,
            actor=actor,
            category="RECEPTIONIST",
            event_type="receptionist.updated",
            entity_type="RECEPTIONIST_SESSION",
            entity_id=sess.id,
            op_id=op_id,
            payload={"patient_name": pat.name, "interval": clean_int},
        )
        tx.commit()
        snap = await publish_mutation(
            tx, ev, op_id=op_id, extra_ws_types=["notification.created"]
        )
        listing = action_receptionist_list(tx)
        listing["session"] = _serialize_receptionist_session(sess)
        listing["snapshot"] = snap.model_dump(mode="json")
        return listing
