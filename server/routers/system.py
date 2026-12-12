import json
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from actions import action_set_system_mode
from database import get_db, write_transaction
from routers.auth import require_roles
from events_store import (
    append_event,
    build_snapshot,
    get_flag,
    publish_mutation,
    set_flag,
    utcnow_iso,
)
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
from routers.carebridge import handle_carebridge_create
from schemas import CareBridgeCreateRequest, SimulateBacklogRequest, SystemModeRequest
from seed import seed_database
from serial_bridge import gateway_serial
from voice_agent import get_system_capabilities

router = APIRouter(tags=["System"])


@router.get("/api/ping")
def ping():
    return {"server_now": utcnow_iso(), "status": "ok"}


@router.get("/api/system/capabilities")
def system_capabilities():
    return get_system_capabilities()


@router.get("/api/state/snapshot")
def get_snapshot(db: Session = Depends(get_db)):
    return build_snapshot(db)


@router.post("/api/system/mode")
async def set_system_mode(req: SystemModeRequest):
    require_roles(("ADMIN",))
    return await action_set_system_mode(
        None,
        cloud_ai=req.cloud_ai_enabled,
        op_id=req.op_id,
        actor=req.actor,
    )


@router.post("/api/sim/usb-pull")
async def sim_usb_pull(pulled: bool = True):
    gateway_serial.set_usb_pulled(pulled)
    with write_transaction() as db:
        set_flag(db, "esp_now_status", "DEGRADED" if pulled else "UP")
        ev = append_event(
            db,
            actor="HARDWARE_SIM",
            category="DEVICE",
            event_type="device.usb.pulled" if pulled else "device.usb.reconnected",
            entity_type="DEVICE",
            entity_id="Ward_Gateway_01",
            payload={"usb_pulled": pulled},
        )
        db.commit()
        snap = await publish_mutation(db, ev)
        return {"ok": True, "usb_pulled": pulled, "snapshot": snap.model_dump(mode="json")}


@router.post("/api/sim/backlog-flush")
async def sim_backlog_flush(req: SimulateBacklogRequest = SimulateBacklogRequest()):
    # Reconnect USB first if pulled, then replay an offline-buffered packet marked received_late=True
    gateway_serial.set_usb_pulled(False)
    with write_transaction() as db:
        set_flag(db, "esp_now_status", "UP")
        dev = db.query(DeviceBinding).filter(DeviceBinding.device_id == req.device_id).first()
        next_seq = (dev.last_seq + 1) if dev else 99
        db.commit()

    return await handle_carebridge_create(
        CareBridgeCreateRequest(
            op_id=req.op_id,
            request_id=f"cb-late-{uuid.uuid4().hex[:6]}",
            device_id=req.device_id,
            device_seq=next_seq,
            bed_id=req.bed_id,
            request_type=req.request_type,
            source="PHYSICAL_BUTTON",
            received_late=True,
            notes="Flushed from Gateway offline ring-buffer after USB reconnect",
        )
    )


@router.post("/api/sim/gateway-ack")
async def sim_gateway_ack():
    with write_transaction() as db:
        pending = (
            db.query(AssistanceRequest)
            .filter(AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]))
            .order_by(AssistanceRequest.created_at.asc())
            .first()
        )
        if not pending:
            raise HTTPException(status_code=404, detail="No pending CareBridge request to ACK")
        pending.status = "ACKNOWLEDGED"
        pending.acked_at = datetime.now(timezone.utc)
        pending.ack_origin = "gateway button"
        gw = db.query(DeviceBinding).filter(DeviceBinding.device_id == "Ward_Gateway_01").first()
        if gw:
            gw.oled_line3 = f"ACK B{pending.bed_id} GW BTN"
            gw.buzzer_active = False
            gw.packets_tx += 1
        ev = append_event(
            db,
            actor="Ward_Gateway_01",
            category="CAREBRIDGE",
            event_type="carebridge.request.acknowledged",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=pending.id,
            payload={"bed_id": pending.bed_id, "ack_origin": "gateway button"},
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            spark={"from": "Gateway", "via": f"Bed {pending.bed_id}", "to": "Backend", "severity": "OK"},
        )
        return {"ok": True, "id": pending.id, "ack_origin": "gateway button", "snapshot": snap.model_dump(mode="json")}


@router.post("/api/sim/reset")
async def sim_reset():
    with write_transaction() as db:
        db.query(EmergencyCase).delete()
        db.query(PatientNotification).delete()
        db.query(VisitReport).delete()
        db.query(OneVisitException).delete()
        db.query(AssistanceRequest).delete()
        db.query(DeviceBinding).delete()
        db.query(LabOrder).delete()
        db.query(WaitlistEntry).delete()
        db.query(OpdSlot).delete()
        db.query(Doctor).delete()
        db.query(Patient).delete()
        db.query(SystemState).delete()
        db.query(EventLog).delete()
        db.commit()
        seed_database(db)
        latest_ev = db.query(EventLog).order_by(EventLog.seq.desc()).first()
        if latest_ev:
            snap = await publish_mutation(db, latest_ev)
        else:
            snap = build_snapshot(db)
    return {"ok": True, "reset": True, "snapshot": snap.model_dump(mode="json")}
