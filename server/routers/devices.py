from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException

from database import write_transaction
from routers.auth import require_roles
from events_store import append_event, build_snapshot, publish_mutation
from models import DeviceBinding, EventLog, Patient
from schemas import RebindBedRequest
from serial_bridge import gateway_serial

router = APIRouter(prefix="/api/devices", tags=["Devices"])


@router.post("/rebind-bed")
async def rebind_bed(req: RebindBedRequest):
    require_roles(("ADMIN",))
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {"idempotent_replay": True, "snapshot": build_snapshot(db).model_dump(mode="json")}

        device = db.query(DeviceBinding).filter(DeviceBinding.device_id == req.device_id).first()
        if not device:
            raise HTTPException(status_code=404, detail=f"Device {req.device_id} not found")

        new_patient = None
        if req.new_patient_id is not None:
            new_patient = db.query(Patient).filter(Patient.id == req.new_patient_id).first()
            if not new_patient:
                raise HTTPException(status_code=404, detail="Target patient not found")

        old_bed = device.bed_id
        for occ in db.query(Patient).filter(Patient.bed_id == req.bed_id).all():
            if not new_patient or occ.id != new_patient.id:
                occ.bed_id = None
                occ.care_setting = "OUTPATIENT"

        if new_patient:
            new_patient.bed_id = req.bed_id
            new_patient.care_setting = "INPATIENT" if req.bed_id else "OUTPATIENT"

        device.bed_id = req.bed_id
        device.patient_id = new_patient.id if new_patient else None
        device.last_heartbeat = datetime.now(timezone.utc)
        device.oled_line1 = f"BED {req.bed_id}"
        device.oled_line2 = new_patient.name[:14].upper() if new_patient else "UNBOUND"
        device.oled_line3 = "REBOUND OK"
        gateway_serial.send_rebind(device.device_id, req.bed_id)

        ev = append_event(
            db,
            actor=req.actor,
            category="DEVICE",
            event_type="device.bed.rebound",
            entity_type="DEVICE",
            entity_id=device.device_id,
            op_id=req.op_id,
            payload={
                "old_bed": old_bed,
                "new_bed": req.bed_id,
                "patient": new_patient.name if new_patient else None,
                "care_setting": new_patient.care_setting if new_patient else "OUTPATIENT",
            },
        )
        ev_pat = append_event(
            db,
            actor=req.actor,
            category="CLINICAL",
            event_type="patient.updated",
            entity_type="PATIENT",
            entity_id=str(new_patient.id if new_patient else 0),
            payload={
                "bed_id": req.bed_id,
                "patient_id": new_patient.id if new_patient else None,
                "care_setting": new_patient.care_setting if new_patient else "OUTPATIENT",
            },
        )
        db.commit()
        await publish_mutation(db, ev, op_id=req.op_id)
        snap = await publish_mutation(
            db,
            ev_pat,
            spark={"from": "Gateway", "via": f"Bed {req.bed_id}", "to": "Backend", "severity": "INFO"},
        )
        return {
            "ok": True,
            "device_id": device.device_id,
            "bed_id": device.bed_id,
            "patient_id": device.patient_id,
            "care_setting": new_patient.care_setting if new_patient else "OUTPATIENT",
            "snapshot": snap.model_dump(mode="json"),
        }
