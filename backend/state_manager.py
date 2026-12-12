import json
from datetime import datetime, timezone
from typing import Any, Optional
from fastapi import WebSocket
from sqlalchemy.orm import Session

from models import (
    AssistanceRequest,
    AuditLog,
    DeviceBinding,
    Doctor,
    LabOrder,
    OpdSlot,
    Patient,
    SystemState,
    WaitlistEntry,
)
from schemas import (
    AssistanceRequestOut,
    AuditLogOut,
    DeviceBindingOut,
    DoctorOut,
    LabOrderOut,
    OpdSlotOut,
    PatientOut,
    SnapshotResponse,
    WaitlistOut,
)


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        text = json.dumps(payload, default=str)
        for conn in list(self.active_connections):
            try:
                await conn.send_text(text)
            except Exception:
                dead.append(conn)
        for conn in dead:
            self.disconnect(conn)


ws_manager = ConnectionManager()


def get_state_flag(db: Session, key: str, default: str = "") -> str:
    row = db.query(SystemState).filter(SystemState.key == key).first()
    return row.value if row else default


def set_state_flag(db: Session, key: str, value: str) -> None:
    now = datetime.now(timezone.utc)
    row = db.query(SystemState).filter(SystemState.key == key).first()
    if row:
        row.value = value
        row.updated_at = now
    else:
        db.add(SystemState(key=key, value=value, updated_at=now))


def log_audit(
    db: Session,
    actor: str,
    category: str,
    action: str,
    entity_type: str,
    entity_id: str,
    details: Optional[str] = None,
) -> AuditLog:
    entry = AuditLog(
        timestamp=datetime.now(timezone.utc),
        actor=actor,
        category=category,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        details=details,
    )
    db.add(entry)
    return entry


def compute_system_mode(db: Session) -> str:
    kill_ai = get_state_flag(db, "kill_ai_mode", "false").lower() == "true"
    if kill_ai:
        return "URGENT_OR_KILL_AI"

    urgent_req = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.status == "ESCALATED")
        .first()
    )
    if urgent_req:
        return "URGENT_OR_KILL_AI"

    active_carebridge = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.status == "DELIVERED")
        .first()
    )
    if active_carebridge:
        return "CAREBRIDGE_ALERT"

    delayed_doc = (
        db.query(Doctor)
        .filter(Doctor.status.in_(["DELAYED", "EMERGENCY_HOLD"]))
        .first()
    )
    explicit_mode = get_state_flag(db, "system_mode", "LISTENING")
    if delayed_doc or explicit_mode == "REPLANNING":
        return "REPLANNING"

    return "LISTENING"


def build_snapshot(
    db: Session, last_event: Optional[dict[str, Any]] = None
) -> SnapshotResponse:
    patients = db.query(Patient).order_by(Patient.id.asc()).all()
    doctors = db.query(Doctor).order_by(Doctor.id.asc()).all()
    slots = db.query(OpdSlot).order_by(OpdSlot.slot_time.asc(), OpdSlot.id.asc()).all()
    waitlist_rows = (
        db.query(WaitlistEntry)
        .order_by(WaitlistEntry.priority_score.desc(), WaitlistEntry.id.asc())
        .all()
    )
    lab_rows = db.query(LabOrder).order_by(LabOrder.id.asc()).all()
    carebridge_rows = (
        db.query(AssistanceRequest)
        .order_by(AssistanceRequest.created_at.desc())
        .all()
    )
    device_rows = db.query(DeviceBinding).order_by(DeviceBinding.id.asc()).all()
    audit_rows = (
        db.query(AuditLog).order_by(AuditLog.id.desc()).limit(50).all()
    )

    patient_map = {p.id: p for p in patients}
    doctor_map = {d.id: d for d in doctors}

    slot_outs: list[OpdSlotOut] = []
    for s in slots:
        doc = doctor_map.get(s.doctor_id)
        pat = patient_map.get(s.patient_id) if s.patient_id else None
        slot_outs.append(
            OpdSlotOut(
                id=s.id,
                doctor_id=s.doctor_id,
                doctor_name=doc.name if doc else None,
                department=doc.department if doc else None,
                room_no=doc.room_no if doc else None,
                patient_id=s.patient_id,
                patient_name=pat.name if pat else None,
                patient_uhid=pat.uhid if pat else None,
                slot_time=s.slot_time,
                status=s.status,
                visit_type=s.visit_type,
                version=s.version,
                leave_home_window=s.leave_home_window,
                notes=s.notes,
            )
        )

    waitlist_outs: list[WaitlistOut] = []
    for w in waitlist_rows:
        pat = patient_map.get(w.patient_id)
        waitlist_outs.append(
            WaitlistOut(
                id=w.id,
                patient_id=w.patient_id,
                patient_name=pat.name if pat else "Unknown",
                patient_uhid=pat.uhid if pat else "",
                preferred_lang=pat.preferred_lang if pat else "en",
                department=w.department,
                travel_time_mins=w.travel_time_mins,
                opted_in=w.opted_in,
                priority_score=w.priority_score,
                status=w.status,
            )
        )

    lab_outs: list[LabOrderOut] = []
    for lab in lab_rows:
        pat = patient_map.get(lab.patient_id)
        lab_outs.append(
            LabOrderOut(
                id=lab.id,
                encounter_id=lab.encounter_id,
                patient_id=lab.patient_id,
                patient_name=pat.name if pat else "Unknown",
                patient_uhid=pat.uhid if pat else "",
                test_name=lab.test_name,
                status=lab.status,
                estimated_ready_mins=lab.estimated_ready_mins,
            )
        )

    cb_outs: list[AssistanceRequestOut] = []
    for req in carebridge_rows:
        pat = patient_map.get(req.patient_id) if req.patient_id else None
        cb_outs.append(
            AssistanceRequestOut(
                id=req.id,
                patient_id=req.patient_id,
                patient_name=pat.name if pat else None,
                patient_uhid=pat.uhid if pat else None,
                fasting_restriction=bool(pat.fasting_restriction) if pat else False,
                bed_id=req.bed_id,
                request_type=req.request_type,
                source=req.source,
                assigned_role=req.assigned_role,
                status=req.status,
                retry_count=req.retry_count,
                notes=req.notes,
                clinical_warning=req.clinical_warning,
                created_at=req.created_at,
                acked_at=req.acked_at,
                resolved_at=req.resolved_at,
            )
        )

    device_outs: list[DeviceBindingOut] = []
    for dev in device_rows:
        pat = patient_map.get(dev.patient_id) if dev.patient_id else None
        device_outs.append(
            DeviceBindingOut(
                id=dev.id,
                device_id=dev.device_id,
                device_type=dev.device_type,
                bed_id=dev.bed_id,
                patient_id=dev.patient_id,
                patient_name=pat.name if pat else None,
                battery_pct=dev.battery_pct,
                link_status=dev.link_status,
                mode=dev.mode,
                last_heartbeat=dev.last_heartbeat,
            )
        )

    kill_ai_mode = get_state_flag(db, "kill_ai_mode", "false").lower() == "true"
    serial_mode = get_state_flag(db, "serial_mode", "SIMULATED_HARDWARE_MODE")
    serial_port = get_state_flag(db, "serial_port", "") or None

    return SnapshotResponse(
        system_mode=compute_system_mode(db),
        kill_ai_mode=kill_ai_mode,
        serial_mode=serial_mode,
        serial_port=serial_port,
        patients=[PatientOut.model_validate(p) for p in patients],
        doctors=[DoctorOut.model_validate(d) for d in doctors],
        opd_slots=slot_outs,
        waitlist=waitlist_outs,
        lab_orders=lab_outs,
        assistance_requests=cb_outs,
        device_bindings=device_outs,
        audit_logs=[
            AuditLogOut(
                id=a.id,
                timestamp=a.timestamp,
                actor=a.actor,
                category=a.category,
                action=a.action,
                entity_type=a.entity_type,
                entity_id=a.entity_id,
                details=a.details,
            )
            for a in audit_rows
        ],
        last_event=last_event,
    )


async def broadcast_snapshot(
    db: Session,
    event_type: str,
    source_node: str,
    target_node: str,
    message: str,
    severity: str = "INFO",
) -> SnapshotResponse:
    event_payload = {
        "event_type": event_type,
        "source_node": source_node,
        "target_node": target_node,
        "message": message,
        "severity": severity,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    snapshot = build_snapshot(db, last_event=event_payload)
    await ws_manager.broadcast(
        {
            "type": "STATE_UPDATE",
            "event": event_payload,
            "snapshot": snapshot.model_dump(mode="json"),
        }
    )
    return snapshot
