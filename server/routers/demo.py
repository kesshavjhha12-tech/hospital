import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from database import write_transaction
from events_store import (
    append_event,
    build_snapshot,
    publish_mutation,
    set_flag,
    verify_hash_chain,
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
from routers import carebridge, onevisit
from schemas import (
    CancelAndSnipeRequest,
    CareBridgeCreateRequest,
    DoctorDelayRequest,
    LabUpdateRequest,
)
from seed import seed_database
from serial_bridge import gateway_serial

router = APIRouter(prefix="/api/demo", tags=["Demo"])

# Simulated offline buffer held on the gateway while USB is disconnected
_OFFLINE_USB_BUFFER: list[dict] = []


class Step4OneVisitPayload(BaseModel):
    kind: str = "delay"  # "delay" | "lab" | "snipe"


class Step7UsbPayload(BaseModel):
    action: str = "disconnect"  # "disconnect" | "reconnect"


@router.post("/reset-stage")
async def demo_reset_stage():
    _OFFLINE_USB_BUFFER.clear()
    gateway_serial.set_usb_pulled(False)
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

    await gateway_serial.emit_gateway_state(
        oled_line1="GW-01 RF:OK USB:SIM",
        oled_line2="Q:1 N:3 R:-54",
        oled_line3="BED 102 | WATER",
        buzzer_active=True,
        record_event=False,
    )
    return {
        "ok": True,
        "reset": True,
        "server_now": snap.server_now,
        "snapshot": snap.model_dump(mode="json"),
    }


@router.post("/step2-bed102-water")
async def demo_step2_bed102_water():
    with write_transaction() as db:
        dev = (
            db.query(DeviceBinding)
            .filter(DeviceBinding.device_id == "Patient_Controller_01")
            .first()
        )
        next_seq = (dev.last_seq + 1) if dev else 42
        db.commit()

    res = await carebridge.handle_carebridge_create(
        CareBridgeCreateRequest(
            request_id=f"cb-demo-102-{next_seq}",
            device_id="Patient_Controller_01",
            device_seq=next_seq,
            bed_id="102",
            request_type="WATER",
            source="PHYSICAL_BUTTON",
            notes="Stage Step 2: Bed 102 NPO patient pressed Water button",
        )
    )
    await gateway_serial.emit_gateway_state(
        oled_line3="BED 102 | WATER NPO",
        buzzer_active=True,
        record_event=False,
    )
    return res


@router.post("/step3-gateway-ack")
async def demo_step3_gateway_ack():
    with write_transaction() as db:
        pending = (
            db.query(AssistanceRequest)
            .filter(AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]))
            .order_by(AssistanceRequest.created_at.desc())
            .first()
        )
        if not pending:
            raise HTTPException(status_code=404, detail="No pending CareBridge call to ACK")
        pending.status = "ACKNOWLEDGED"
        pending.acked_at = datetime.now(timezone.utc)
        pending.ack_origin = "gateway button"

        still_pending = (
            db.query(AssistanceRequest)
            .filter(
                AssistanceRequest.id != pending.id,
                AssistanceRequest.status.in_(["DELIVERED", "ESCALATED"]),
            )
            .count()
        )
        gw = (
            db.query(DeviceBinding)
            .filter(DeviceBinding.device_id == "Ward_Gateway_01")
            .first()
        )
        if gw:
            gw.oled_line3 = f"ACK B{pending.bed_id} GW BTN"
            gw.buzzer_active = still_pending > 0
            gw.packets_tx += 1

        if still_pending == 0:
            set_flag(db, "agent_mode", "IDLE")

        ev = append_event(
            db,
            actor="Ward_Gateway_01",
            category="CAREBRIDGE",
            event_type="request.updated",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=pending.id,
            payload={
                "status": "ACKNOWLEDGED",
                "bed_id": pending.bed_id,
                "ack_origin": "gateway button",
            },
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            spark={
                "from": "Gateway",
                "via": f"Bed {pending.bed_id}",
                "to": "Backend",
                "severity": "OK",
            },
        )
    await gateway_serial.emit_gateway_state(
        oled_line3=f"ACK B{pending.bed_id} GW BTN",
        buzzer_active=still_pending > 0,
        record_event=False,
    )
    return {"ok": True, "id": pending.id, "ack_origin": "gateway button", "snapshot": snap.model_dump(mode="json")}


@router.post("/step4-onevisit")
async def demo_step4_onevisit(payload: Step4OneVisitPayload):
    with write_transaction() as db:
        snap = build_snapshot(db)

    if payload.kind == "delay":
        doc = snap.doctors[0]
        res = await onevisit.doctor_delay(
            DoctorDelayRequest(
                doctor_id=doc.id,
                delay_mins=20,
                status="DELAYED",
                reason="Stage Step 4: Cath-lab overrun +20m",
            )
        )
        updated = res.get("updated_slots", 0)
        res["replan"] = {"moved": updated, "total": len(snap.opd_slots)}
        return res

    if payload.kind == "lab":
        lab = next(
            (l for l in snap.lab_orders if l.status != "REPORT_READY"),
            snap.lab_orders[0],
        )
        res = await onevisit.lab_update(
            LabUpdateRequest(lab_order_id=lab.id, status="REPORT_READY")
        )
        res["replan"] = {"moved": 1, "total": len(snap.opd_slots)}
        return res

    target_slot = next(
        (
            s
            for s in snap.opd_slots
            if s.status == "BOOKED" and s.department == "Cardiology"
        ),
        next((s for s in snap.opd_slots if s.status == "BOOKED"), None),
    )
    if not target_slot:
        raise HTTPException(status_code=404, detail="No booked slot available to cancel")
    res = await onevisit.cancel_and_snipe(
        CancelAndSnipeRequest(slot_id=target_slot.id, max_travel_window_mins=35)
    )
    res["replan"] = {"moved": 1, "total": len(snap.opd_slots)}
    return res


@router.post("/step7-usb-fault")
async def demo_step7_usb_fault(payload: Step7UsbPayload):
    if payload.action == "disconnect":
        gateway_serial.set_usb_pulled(True)
        with write_transaction() as db:
            set_flag(db, "esp_now_status", "DEGRADED")
            dev1 = (
                db.query(DeviceBinding)
                .filter(DeviceBinding.device_id == "Patient_Controller_02")
                .first()
            )
            dev2 = (
                db.query(DeviceBinding)
                .filter(DeviceBinding.device_id == "Patient_Controller_03")
                .first()
            )
            seq1 = (dev1.last_seq + 1) if dev1 else 21
            seq2 = (dev2.last_seq + 1) if dev2 else 11

            _OFFLINE_USB_BUFFER.clear()
            _OFFLINE_USB_BUFFER.extend(
                [
                    {
                        "request_id": f"cb-offline-{uuid.uuid4().hex[:6]}",
                        "device_id": "Patient_Controller_02",
                        "device_seq": seq1,
                        "bed_id": "101",
                        "request_type": "POSITION",
                    },
                    {
                        "request_id": f"cb-offline-{uuid.uuid4().hex[:6]}",
                        "device_id": "Patient_Controller_03",
                        "device_seq": seq2,
                        "bed_id": "105",
                        "request_type": "BATHROOM",
                    },
                ]
            )
            ev = append_event(
                db,
                actor="HARDWARE_SIM",
                category="DEVICE",
                event_type="link.health",
                entity_type="DEVICE",
                entity_id="Ward_Gateway_01",
                payload={"USB": "DOWN", "ESP-NOW": "DEGRADED", "buffered": len(_OFFLINE_USB_BUFFER)},
            )
            db.commit()
            snap = await publish_mutation(db, ev)
        return {"ok": True, "usb": "DOWN", "buffered": len(_OFFLINE_USB_BUFFER), "snapshot": snap.model_dump(mode="json")}

    # Reconnect USB and flush buffered NVS packets tagged received_late=True
    gateway_serial.set_usb_pulled(False)
    with write_transaction() as db:
        set_flag(db, "esp_now_status", "UP")
        ev = append_event(
            db,
            actor="HARDWARE_SIM",
            category="DEVICE",
            event_type="link.health",
            entity_type="DEVICE",
            entity_id="Ward_Gateway_01",
            payload={"USB": "UP", "ESP-NOW": "UP", "flushing": len(_OFFLINE_USB_BUFFER)},
        )
        db.commit()
        snap = await publish_mutation(db, ev)

    flushed = 0
    items = list(_OFFLINE_USB_BUFFER)
    _OFFLINE_USB_BUFFER.clear()
    for item in items:
        res = await carebridge.handle_carebridge_create(
            CareBridgeCreateRequest(
                request_id=item["request_id"],
                device_id=item["device_id"],
                device_seq=item["device_seq"],
                bed_id=item["bed_id"],
                request_type=item["request_type"],
                source="PHYSICAL_BUTTON",
                received_late=True,
                notes="Flushed from Gateway NVS offline queue after USB reconnect",
            )
        )
        snap = res["snapshot"]
        flushed += 1

    return {"ok": True, "usb": "UP", "flushed": flushed, "snapshot": snap}


@router.get("/audit-check")
def demo_audit_check():
    with write_transaction() as db:
        rows = db.query(EventLog).order_by(EventLog.seq.asc()).all()
        return {
            "chain_intact": verify_hash_chain(db),
            "verified_count": len(rows),
            "min_seq": rows[0].seq if rows else 0,
            "max_seq": rows[-1].seq if rows else 0,
        }
