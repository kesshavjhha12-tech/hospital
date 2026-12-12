from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import DeviceBinding, Patient
from schemas import RebindBedRequest
from state_manager import broadcast_snapshot, log_audit

router = APIRouter(prefix="/api/devices", tags=["Devices"])


@router.post("/rebind-bed")
async def rebind_bed(req: RebindBedRequest, db: Session = Depends(get_db)):
    device = (
        db.query(DeviceBinding)
        .filter(DeviceBinding.device_id == req.device_id)
        .first()
    )
    if not device:
        raise HTTPException(status_code=404, detail=f"Device {req.device_id} not found")

    new_patient = None
    if req.new_patient_id is not None:
        new_patient = (
            db.query(Patient).filter(Patient.id == req.new_patient_id).first()
        )
        if not new_patient:
            raise HTTPException(status_code=404, detail="Target patient not found")
    elif req.uhid:
        new_patient = db.query(Patient).filter(Patient.uhid == req.uhid).first()
        if not new_patient:
            raise HTTPException(
                status_code=404, detail=f"Patient with UHID {req.uhid} not found"
            )

    old_bed = device.bed_id
    old_patient = (
        db.query(Patient).filter(Patient.id == device.patient_id).first()
        if device.patient_id
        else None
    )

    # Clear previous patient occupying target bed_id if transferring
    existing_bed_occupants = (
        db.query(Patient).filter(Patient.bed_id == req.bed_id).all()
    )
    for occ in existing_bed_occupants:
        if not new_patient or occ.id != new_patient.id:
            occ.bed_id = None

    if new_patient:
        new_patient.bed_id = req.bed_id

    device.bed_id = req.bed_id
    device.patient_id = new_patient.id if new_patient else None
    device.last_heartbeat = datetime.now(timezone.utc)
    device.link_status = "ONLINE"

    log_audit(
        db,
        actor=req.actor,
        category="DEVICE",
        action="DEVICE_BED_REBOUND",
        entity_type="DEVICE",
        entity_id=device.device_id,
        details=(
            f"Rebound {device.device_id}: cleared ({old_bed}, {old_patient.name if old_patient else 'None'}) -> "
            f"bound (Bed {req.bed_id}, {new_patient.name if new_patient else 'Unassigned'})"
        ),
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="DEVICE_REBIND",
        source_node="Ward Gateway",
        target_node=f"Bed {req.bed_id}",
        message=(
            f"{device.device_id} rebound to Bed {req.bed_id} "
            f"({new_patient.name if new_patient else 'Unassigned'})"
        ),
        severity="INFO",
    )
    return {
        "device_id": device.device_id,
        "bed_id": device.bed_id,
        "patient_id": device.patient_id,
        "snapshot": snapshot.model_dump(mode="json"),
    }
