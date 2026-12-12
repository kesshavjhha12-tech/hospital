import hashlib
import json
from datetime import datetime, timezone
from typing import Any, Optional
from fastapi import WebSocket
from sqlalchemy import func
from sqlalchemy.orm import Session

from ws_hub import ws_hub

from models import (
    AssistanceRequest,
    DeviceBinding,
    Doctor,
    EmergencyCase,
    EventLog,
    LabOrder,
    OneVisitException,
    OpdSlot,
    Patient,
    PatientNotification,
    SystemState,
    VisitReport,
    WaitlistEntry,
)
from schemas import (
    AssistanceRequestOut,
    DeviceOut,
    DoctorOut,
    EmergencyCaseOut,
    EventOut,
    ExceptionOut,
    LabOrderOut,
    OpdSlotOut,
    PatientNotificationOut,
    PatientOut,
    SnapshotOut,
    VisitReportOut,
    WaitlistOut,
)


def resolve_patient(db: Session, key: Any) -> Optional[Patient]:
    """Flexible patient lookup by integer ID, UHID, or case-insensitive name/slug."""
    raw = str(key or "").strip()
    if not raw:
        return None
    if raw.isdigit():
        p = db.query(Patient).filter(Patient.id == int(raw)).first()
        if p:
            return p
    p = db.query(Patient).filter(func.lower(Patient.uhid) == raw.lower()).first()
    if p:
        return p
    clean = raw.lower()
    if clean.startswith("pat-"):
        clean = clean[4:]
    clean = clean.replace("-", " ").strip()
    p = db.query(Patient).filter(func.lower(Patient.name) == clean).first()
    if p:
        return p
    return (
        db.query(Patient)
        .filter(func.lower(Patient.name).like(f"%{clean}%"))
        .order_by(Patient.id.asc())
        .first()
    )


def resolve_doctor(db: Session, key: Any) -> Optional[Doctor]:
    """Flexible doctor lookup by integer ID or case-insensitive name/department/slug."""
    raw = str(key or "").strip()
    if not raw:
        return None
    if raw.isdigit():
        d = db.query(Doctor).filter(Doctor.id == int(raw)).first()
        if d:
            return d
    clean = raw.lower()
    if clean.startswith("doc-"):
        clean = clean[4:]
    clean = clean.replace("-", " ").strip()
    d = db.query(Doctor).filter(func.lower(Doctor.name) == clean).first()
    if d:
        return d
    return (
        db.query(Doctor)
        .filter(
            func.lower(Doctor.name).like(f"%{clean}%")
            | func.lower(Doctor.department).like(f"%{clean}%")
        )
        .order_by(Doctor.id.asc())
        .first()
    )

GENESIS_HASH = "0" * 64


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def compute_row_hash(
    seq: int,
    ts: str,
    actor: str,
    category: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload_json: str,
    prev_hash: str,
) -> str:
    raw = f"{seq}|{ts}|{actor}|{category}|{event_type}|{entity_type}|{entity_id}|{payload_json}|{prev_hash}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def append_event(
    db: Session,
    *,
    actor: str,
    category: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload: dict[str, Any],
    op_id: Optional[str] = None,
    ts_override: Optional[str] = None,
) -> EventLog:
    if op_id:
        existing = db.query(EventLog).filter(EventLog.op_id == op_id).first()
        if existing:
            return existing

    from routers.auth import get_request_actor

    req_actor = get_request_actor()
    enriched_payload = dict(payload)
    effective_actor = actor
    if req_actor:
        enriched_payload.setdefault("actor_role", req_actor["actor_role"])
        enriched_payload.setdefault("actor_name", req_actor["actor_name"])
        if actor in (
            "Nurse_Priya_W2",
            "OPD_Coordinator",
            "OPD_Staff_Override",
            "Ward_Coordinator",
            "ONEVISIT_ENGINE",
            "WAITLIST_SNIPER",
            "CONSOLE",
        ):
            effective_actor = f"{req_actor['actor_role']}:{req_actor['actor_name']}"

    last = db.query(EventLog).order_by(EventLog.seq.desc()).first()
    next_seq = (last.seq + 1) if last else 1
    prev_hash = last.row_hash if last else GENESIS_HASH
    ts = ts_override or utcnow_iso()
    payload_json = json.dumps(enriched_payload, separators=(",", ":"), default=str)
    row_hash = compute_row_hash(
        next_seq,
        ts,
        effective_actor,
        category,
        event_type,
        entity_type,
        str(entity_id),
        payload_json,
        prev_hash,
    )
    ev = EventLog(
        seq=next_seq,
        ts=ts,
        actor=effective_actor,
        category=category,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=str(entity_id),
        op_id=op_id,
        payload_json=payload_json,
        prev_hash=prev_hash,
        row_hash=row_hash,
    )
    db.add(ev)
    db.flush()
    return ev


def verify_hash_chain(db: Session) -> bool:
    rows = db.query(EventLog).order_by(EventLog.seq.asc()).all()
    if not rows:
        return True
    expected_seq = 1
    prev = GENESIS_HASH
    for r in rows:
        if r.seq != expected_seq or r.prev_hash != prev:
            return False
        recomputed = compute_row_hash(
            r.seq,
            r.ts,
            r.actor,
            r.category,
            r.event_type,
            r.entity_type,
            r.entity_id,
            r.payload_json,
            r.prev_hash,
        )
        if recomputed != r.row_hash:
            return False
        expected_seq += 1
        prev = r.row_hash
    return True


def get_flag(db: Session, key: str, default: str = "") -> str:
    row = db.query(SystemState).filter(SystemState.key == key).first()
    return row.value if row else default


def set_flag(db: Session, key: str, value: str) -> None:
    now = datetime.now(timezone.utc)
    row = db.query(SystemState).filter(SystemState.key == key).first()
    if row:
        row.value = value
        row.updated_at = now
    else:
        db.add(SystemState(key=key, value=value, updated_at=now))


def compute_agent_mode(db: Session) -> str:
    cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"
    if not cloud_ai:
        return "KILL_AI_OFFLINE"

    active_urgent = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]))
        .first()
    )
    if active_urgent:
        return "CAREBRIDGE_ALERT"

    explicit = get_flag(db, "agent_mode", "IDLE")
    if explicit in ("LISTENING_MULTILINGUAL", "REPLANNING_QUEUE"):
        return explicit

    delayed_doc = (
        db.query(Doctor)
        .filter(Doctor.status.in_(["DELAYED", "EMERGENCY_HOLD"]))
        .first()
    )
    if delayed_doc:
        return "REPLANNING_QUEUE"

    return "IDLE"


def build_snapshot(db: Session, event_limit: int = 120) -> SnapshotOut:
    patients = db.query(Patient).order_by(Patient.id.asc()).all()
    doctors = db.query(Doctor).order_by(Doctor.id.asc()).all()
    slots = (
        db.query(OpdSlot)
        .order_by(OpdSlot.scheduled_at.asc(), OpdSlot.id.asc())
        .all()
    )
    waitlist = (
        db.query(WaitlistEntry)
        .order_by(WaitlistEntry.priority_score.desc(), WaitlistEntry.id.asc())
        .all()
    )
    labs = db.query(LabOrder).order_by(LabOrder.id.asc()).all()
    exceptions = (
        db.query(OneVisitException)
        .order_by(OneVisitException.created_at.desc())
        .all()
    )
    carebridge = (
        db.query(AssistanceRequest)
        .order_by(AssistanceRequest.created_at.desc())
        .all()
    )
    devices = db.query(DeviceBinding).order_by(DeviceBinding.id.asc()).all()
    visit_reports = (
        db.query(VisitReport)
        .order_by(VisitReport.updated_at.desc())
        .limit(60)
        .all()
    )
    patient_notifications = (
        db.query(PatientNotification)
        .order_by(PatientNotification.created_at.desc())
        .limit(80)
        .all()
    )
    emergency_cases = (
        db.query(EmergencyCase)
        .order_by(EmergencyCase.created_at.desc())
        .limit(30)
        .all()
    )
    events = (
        db.query(EventLog)
        .order_by(EventLog.seq.desc())
        .limit(event_limit)
        .all()
    )

    p_map = {p.id: p for p in patients}
    d_map = {d.id: d for d in doctors}

    slot_outs: list[OpdSlotOut] = []
    for s in slots:
        doc = d_map[s.doctor_id]
        pat = p_map.get(s.patient_id) if s.patient_id else None
        slot_outs.append(
            OpdSlotOut(
                id=s.id,
                doctor_id=s.doctor_id,
                doctor_name=doc.name,
                department=doc.department,
                room_no=doc.room_no,
                patient_id=s.patient_id,
                patient_name=pat.name if pat else None,
                patient_uhid=pat.uhid if pat else None,
                patient_lang=pat.preferred_lang if pat else None,
                patient_care_setting=("INPATIENT" if pat.bed_id else "OUTPATIENT") if pat else None,
                patient_bed_id=pat.bed_id if pat else None,
                scheduled_at=s.scheduled_at.isoformat(),
                slot_time=s.slot_time,
                status=s.status,
                visit_type=s.visit_type,
                version=s.version,
                leave_home_window=s.leave_home_window,
                calc_breakdown=s.calc_breakdown,
                owner=s.owner,
                notes=s.notes,
                called_at=s.called_at.isoformat() if s.called_at else None,
                queue_position=s.queue_position,
                estimated_wait_mins=s.estimated_wait_mins,
                leave_by_ts=s.leave_by_ts.isoformat() if s.leave_by_ts else None,
                journey_status=getattr(s, "journey_status", "AT_HOME") or "AT_HOME",
                prep_checklist=json.loads(getattr(s, "prep_checklist_json", "{}") or "{}"),
                eta_updated_at=s.eta_updated_at.isoformat() if getattr(s, "eta_updated_at", None) else None,
                updated_at=s.updated_at.isoformat(),
            )
        )

    waitlist_outs = [
        WaitlistOut(
            id=w.id,
            patient_id=w.patient_id,
            patient_name=p_map[w.patient_id].name,
            patient_uhid=p_map[w.patient_id].uhid,
            preferred_lang=p_map[w.patient_id].preferred_lang,
            department=w.department,
            travel_time_mins=w.travel_time_mins,
            opted_in=w.opted_in,
            priority_score=w.priority_score,
            status=w.status,
        )
        for w in waitlist
    ]

    lab_outs = [
        LabOrderOut(
            id=l.id,
            encounter_id=l.encounter_id,
            patient_id=l.patient_id,
            patient_name=p_map[l.patient_id].name,
            patient_uhid=p_map[l.patient_id].uhid,
            test_name=l.test_name,
            status=l.status,
            estimated_ready_mins=l.estimated_ready_mins,
            ready_at=l.ready_at.isoformat() if l.ready_at else None,
        )
        for l in labs
    ]

    exc_outs = []
    for e in exceptions:
        pat = p_map.get(e.patient_id) if e.patient_id else None
        exc_outs.append(
            ExceptionOut(
                id=e.id,
                kind=e.kind,
                severity=e.severity,
                title=e.title,
                summary=e.summary,
                calc_breakdown=e.calc_breakdown,
                patient_id=e.patient_id,
                patient_name=pat.name if pat else None,
                patient_uhid=pat.uhid if pat else None,
                doctor_id=e.doctor_id,
                slot_id=e.slot_id,
                lab_order_id=e.lab_order_id,
                status=e.status,
                dismiss_reason=e.dismiss_reason,
                owner=e.owner,
                created_at=e.created_at.isoformat(),
            )
        )

    cb_outs = []
    for r in carebridge:
        pat = p_map.get(r.patient_id) if r.patient_id else None
        cb_outs.append(
            AssistanceRequestOut(
                id=r.id,
                device_id=r.device_id,
                device_seq=r.device_seq,
                patient_id=r.patient_id,
                patient_name=pat.name if pat else None,
                patient_uhid=pat.uhid if pat else None,
                patient_lang=pat.preferred_lang if pat else None,
                fasting_restriction=bool(pat.fasting_restriction) if pat else False,
                bed_id=r.bed_id,
                request_type=r.request_type,
                source=r.source,
                assigned_role=r.assigned_role,
                routed_reason=r.routed_reason,
                status=r.status,
                retry_count=r.retry_count,
                received_late=r.received_late,
                ack_origin=r.ack_origin,
                notes=r.notes,
                clinical_warning=r.clinical_warning,
                dismiss_reason=r.dismiss_reason,
                created_at=r.created_at.isoformat(),
                acked_at=r.acked_at.isoformat() if r.acked_at else None,
                resolved_at=r.resolved_at.isoformat() if r.resolved_at else None,
            )
        )

    dev_outs = [
        DeviceOut(
            id=d.id,
            device_id=d.device_id,
            device_type=d.device_type,
            bed_id=d.bed_id,
            patient_id=d.patient_id,
            patient_name=p_map[d.patient_id].name if d.patient_id and d.patient_id in p_map else None,
            battery_pct=d.battery_pct,
            rssi_dbm=d.rssi_dbm,
            last_seq=d.last_seq,
            firmware_version=d.firmware_version,
            link_status=d.link_status,
            transport=d.transport,
            buzzer_active=d.buzzer_active,
            oled_line1=d.oled_line1,
            oled_line2=d.oled_line2,
            oled_line3=d.oled_line3,
            packets_rx=d.packets_rx,
            packets_tx=d.packets_tx,
            crc_errors=d.crc_errors,
            last_heartbeat=d.last_heartbeat.isoformat(),
        )
        for d in devices
    ]

    latest_seq = db.query(func.max(EventLog.seq)).scalar() or 0
    last_event_ts = events[0].ts if events else None
    cloud_ai_enabled = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"

    return SnapshotOut(
        server_now=utcnow_iso(),
        latest_seq=latest_seq,
        last_event_ts=last_event_ts,
        chain_intact=verify_hash_chain(db),
        build_hash=get_flag(db, "build_hash", "saathi-cr26-9f4a2c"),
        cloud_ai_enabled=cloud_ai_enabled,
        agent_mode=compute_agent_mode(db),
        links={
            "USB": get_flag(db, "serial_status", "UP"),
            "ESP-NOW": get_flag(db, "esp_now_status", "UP"),
            "VOICE": get_flag(db, "voice_status", "UP") if cloud_ai_enabled else "DOWN",
        },
        serial_port=get_flag(db, "serial_port", "") or None,
        patients=[
            PatientOut.model_validate(p).model_copy(
                update={"care_setting": "INPATIENT" if p.bed_id else "OUTPATIENT"}
            )
            for p in patients
        ],
        doctors=[DoctorOut.model_validate(d) for d in doctors],
        opd_slots=slot_outs,
        waitlist=waitlist_outs,
        lab_orders=lab_outs,
        exceptions=exc_outs,
        assistance_requests=cb_outs,
        devices=dev_outs,
        events=[
            EventOut(
                seq=ev.seq,
                ts=ev.ts,
                actor=ev.actor,
                category=ev.category,
                event_type=ev.event_type,
                entity_type=ev.entity_type,
                entity_id=ev.entity_id,
                op_id=ev.op_id,
                payload_json=ev.payload_json,
                prev_hash=ev.prev_hash,
                row_hash=ev.row_hash,
            )
            for ev in events
        ],
        visit_reports=[
            VisitReportOut(
                id=vr.id,
                appointment_id=vr.appointment_id,
                patient_id=vr.patient_id,
                doctor_id=vr.doctor_id,
                doctor_name=vr.doctor_name,
                chief_complaint=vr.chief_complaint,
                clinical_notes=vr.clinical_notes,
                assessment_summary=vr.assessment_summary,
                medications=json.loads(vr.medications_json or "[]"),
                care_instructions=vr.care_instructions,
                follow_up_date=vr.follow_up_date,
                ordered_labs=json.loads(vr.ordered_labs_json or "[]"),
                status=vr.status,
                published_at=vr.published_at.isoformat() if vr.published_at else None,
                updated_at=vr.updated_at.isoformat(),
            )
            for vr in visit_reports
        ],
        patient_notifications=[
            PatientNotificationOut(
                id=n.id,
                patient_id=n.patient_id,
                appointment_id=n.appointment_id,
                severity=n.severity,
                category=n.category,
                title=n.title,
                message=n.message,
                alt_doctor_id=getattr(n, "alt_doctor_id", None),
                alt_doctor_name=getattr(n, "alt_doctor_name", None),
                alt_wait_mins=getattr(n, "alt_wait_mins", None),
                is_read=n.is_read,
                created_at=n.created_at.isoformat(),
            )
            for n in patient_notifications
        ],
        emergency_cases=[
            EmergencyCaseOut(
                id=ec.id,
                case_code=ec.case_code,
                department=ec.department,
                severity=ec.severity,
                er_bay=ec.er_bay,
                brief_note=ec.brief_note,
                assigned_doctor_id=ec.assigned_doctor_id,
                assigned_doctor_name=ec.assigned_doctor_name,
                assignment_reason=ec.assignment_reason,
                status=ec.status,
                created_at=ec.created_at.isoformat(),
                accepted_at=ec.accepted_at.isoformat() if ec.accepted_at else None,
                resolved_at=ec.resolved_at.isoformat() if ec.resolved_at else None,
            )
            for ec in emergency_cases
        ],
    )


CANONICAL_WS_TYPE = {
    "carebridge.request.created": "request.created",
    "carebridge.request.acknowledged": "request.updated",
    "carebridge.request.resolved": "request.updated",
    "carebridge.request.routed": "request.updated",
    "carebridge.request.escalated": "request.updated",
    "carebridge.request.dismissed": "request.updated",
    "carebridge.request.deduplicated": "request.updated",
    "onevisit.slot.booked": "appointment.updated",
    "onevisit.slot.cancelled": "appointment.updated",
    "onevisit.waitlist.sniped": "appointment.updated",
    "onevisit.queue.replanned": "appointment.updated",
    "onevisit.lab.updated": "appointment.updated",
    "onevisit.doctor.delay": "doctor.updated",
    "onevisit.exception.accepted": "exception.updated",
    "onevisit.exception.dismissed": "exception.updated",
    "queue.advanced": "queue.advanced",
    "report.published": "report.published",
    "patient.updated": "patient.updated",
    "notification.created": "notification.created",
    "emergency.dispatched": "emergency.dispatched",
    "emergency.updated": "emergency.updated",
    "checklist.updated": "checklist.updated",
    "device.usb.attached": "link.health",
    "device.usb.pulled": "link.health",
    "device.usb.reconnected": "link.health",
    "device.bed.rebound": "device.heartbeat",
    "safety.urgent_human_bypass": "exception.created",
    "finance.updated": "finance.updated",
    "inventory.updated": "inventory.updated",
    "receptionist.updated": "receptionist.updated",
}


async def publish_mutation(
    db: Session,
    event: EventLog,
    op_id: Optional[str] = None,
    spark: Optional[dict[str, Any]] = None,
    replan: Optional[dict[str, int]] = None,
    extra_ws_types: Optional[list[str]] = None,
) -> SnapshotOut:
    snap = build_snapshot(db)
    canonical_type = CANONICAL_WS_TYPE.get(event.event_type, event.event_type)
    event_dict = {
        "seq": event.seq,
        "ts": event.ts,
        "actor": event.actor,
        "category": event.category,
        "event_type": event.event_type,
        "entity_type": event.entity_type,
        "entity_id": event.entity_id,
        "op_id": event.op_id,
        "payload_json": event.payload_json,
        "prev_hash": event.prev_hash,
        "row_hash": event.row_hash,
    }
    snap_dict = snap.model_dump(mode="json")
    data_body = {
        "event": event_dict,
        "spark": spark,
        "replan": replan,
        "snapshot": snap_dict,
    }
    await ws_hub.emit_envelope(
        event_type=canonical_type,
        seq=event.seq,
        ts=event.ts,
        op_id=op_id or event.op_id,
        data=data_body,
        extras=data_body,
    )
    if extra_ws_types:
        for extra_type in extra_ws_types:
            if extra_type and extra_type != canonical_type:
                await ws_hub.emit_envelope(
                    event_type=extra_type,
                    seq=event.seq,
                    ts=event.ts,
                    op_id=op_id or event.op_id,
                    data=data_body,
                    extras=data_body,
                )
    return snap
