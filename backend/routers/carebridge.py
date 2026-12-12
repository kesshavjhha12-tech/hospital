import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import AssistanceRequest, Patient
from schemas import CareBridgeActionRequest, CareBridgeCreateRequest
from serial_bridge import serial_bridge
from state_manager import broadcast_snapshot, get_state_flag, log_audit

router = APIRouter(prefix="/api/carebridge", tags=["CareBridge"])


async def process_carebridge_request(
    db: Session, req: CareBridgeCreateRequest
) -> dict:
    req_id = req.request_id or str(uuid.uuid4())

    # Idempotent deduplication by request_id
    existing = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.id == req_id)
        .first()
    )
    if existing:
        existing.retry_count += 1
        if req.notes:
            existing.notes = f"{existing.notes or ''} | Retry #{existing.retry_count}: {req.notes}".strip(" |")
        log_audit(
            db,
            actor="CAREBRIDGE_ROUTER",
            category="CAREBRIDGE",
            action="REQUEST_DEDUPLICATED",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=existing.id,
            details=f"Duplicate request_id pressed for Bed {existing.bed_id}; retry_count={existing.retry_count}",
        )
        db.commit()
        snapshot = await broadcast_snapshot(
            db,
            event_type="CAREBRIDGE_RETRY",
            source_node=f"Bed {existing.bed_id}",
            target_node="SAATHI_ORB",
            message=(
                f"Bed {existing.bed_id} ({existing.request_type}) deduplicated — "
                f"retry #{existing.retry_count}"
            ),
            severity="ALERT",
        )
        return {
            "id": existing.id,
            "deduplicated": True,
            "retry_count": existing.retry_count,
            "assigned_role": existing.assigned_role,
            "clinical_warning": existing.clinical_warning,
            "status": existing.status,
            "snapshot": snapshot.model_dump(mode="json"),
        }

    # Resolve patient from patient_id or bed_id binding
    patient = None
    if req.patient_id is not None:
        patient = db.query(Patient).filter(Patient.id == req.patient_id).first()
    if patient is None:
        patient = db.query(Patient).filter(Patient.bed_id == req.bed_id).first()

    # Clinical safety routing
    clinical_warning = None
    if patient and patient.fasting_restriction and req.request_type == "WATER":
        assigned_role = "NURSE"
        clinical_warning = "FASTING_RESTRICTION_ACTIVE"
    elif req.request_type in ("DIRECT_NURSE_CALL", "DISCOMFORT"):
        assigned_role = "NURSE"
    else:
        assigned_role = "ATTENDANT"

    kill_ai = get_state_flag(db, "kill_ai_mode", "false").lower() == "true"
    notes = req.notes or ""
    if kill_ai:
        notes = f"[LOCAL_WARD_GATEWAY_RESILIENCE] {notes}".strip()

    now = datetime.now(timezone.utc)
    new_req = AssistanceRequest(
        id=req_id,
        patient_id=patient.id if patient else None,
        bed_id=req.bed_id,
        request_type=req.request_type,
        source=req.source,
        assigned_role=assigned_role,
        status="DELIVERED",
        retry_count=0,
        notes=notes or None,
        clinical_warning=clinical_warning,
        created_at=now,
    )
    db.add(new_req)

    log_audit(
        db,
        actor=req.source,
        category="CAREBRIDGE",
        action="REQUEST_CREATED",
        entity_type="ASSISTANCE_REQUEST",
        entity_id=req_id,
        details=(
            f"Bed {req.bed_id} ({patient.name if patient else 'Unbound'}) requested {req.request_type} -> "
            f"routed to {assigned_role}"
            + (f" [WARNING: {clinical_warning}]" if clinical_warning else "")
        ),
    )
    db.commit()

    warning_suffix = f" [{clinical_warning}]" if clinical_warning else ""
    snapshot = await broadcast_snapshot(
        db,
        event_type="CAREBRIDGE_REQUEST",
        source_node=f"Bed {req.bed_id}",
        target_node="SAATHI_ORB",
        message=(
            f"Bed {req.bed_id}: {req.request_type} via {req.source} -> {assigned_role}{warning_suffix}"
        ),
        severity="ALERT",
    )
    return {
        "id": new_req.id,
        "deduplicated": False,
        "retry_count": new_req.retry_count,
        "assigned_role": new_req.assigned_role,
        "clinical_warning": new_req.clinical_warning,
        "status": new_req.status,
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/request")
async def create_carebridge_request(
    req: CareBridgeCreateRequest, db: Session = Depends(get_db)
):
    return await process_carebridge_request(db, req)


@router.post("/{req_id}/acknowledge")
async def acknowledge_request(
    req_id: str,
    body: CareBridgeActionRequest = CareBridgeActionRequest(),
    db: Session = Depends(get_db),
):
    item = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.id == req_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Assistance request not found")

    if item.status not in ("DELIVERED", "ESCALATED"):
        raise HTTPException(
            status_code=409,
            detail=f"Cannot acknowledge request in status {item.status}; must be DELIVERED or ESCALATED",
        )

    item.status = "ACKNOWLEDGED"
    item.acked_at = datetime.now(timezone.utc)
    if body.notes:
        item.notes = f"{item.notes or ''} | ACK: {body.notes}".strip(" |")

    tx_status = serial_bridge.send_ack(req_id)

    log_audit(
        db,
        actor=body.actor,
        category="CAREBRIDGE",
        action="REQUEST_ACKNOWLEDGED",
        entity_type="ASSISTANCE_REQUEST",
        entity_id=req_id,
        details=f"Bed {item.bed_id} acknowledged by {body.actor}. Serial TX: ACK:{req_id} ({tx_status})",
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="CAREBRIDGE_ACK",
        source_node="Ward Gateway",
        target_node=f"Bed {item.bed_id}",
        message=f"ACK:{req_id[:8]} sent to Bed {item.bed_id} ({tx_status})",
        severity="INFO",
    )
    return {
        "id": item.id,
        "status": item.status,
        "serial_tx": f"ACK:{req_id}",
        "tx_mode": tx_status,
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/{req_id}/resolve")
async def resolve_request(
    req_id: str,
    body: CareBridgeActionRequest = CareBridgeActionRequest(),
    db: Session = Depends(get_db),
):
    item = (
        db.query(AssistanceRequest)
        .filter(AssistanceRequest.id == req_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Assistance request not found")

    if item.status != "ACKNOWLEDGED":
        raise HTTPException(
            status_code=409,
            detail=f"Strict 3-step lifecycle violation: request is {item.status}, must be ACKNOWLEDGED before RESOLVED",
        )

    item.status = "RESOLVED"
    item.resolved_at = datetime.now(timezone.utc)
    if body.notes:
        item.notes = f"{item.notes or ''} | RESOLVED: {body.notes}".strip(" |")

    log_audit(
        db,
        actor=body.actor,
        category="CAREBRIDGE",
        action="REQUEST_RESOLVED",
        entity_type="ASSISTANCE_REQUEST",
        entity_id=req_id,
        details=f"Bed {item.bed_id} request resolved by {body.actor}",
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="CAREBRIDGE_RESOLVED",
        source_node=f"Bed {item.bed_id}",
        target_node="SAATHI_ORB",
        message=f"Bed {item.bed_id} request {req_id[:8]} RESOLVED by {body.actor}",
        severity="INFO",
    )
    return {
        "id": item.id,
        "status": item.status,
        "snapshot": snapshot.model_dump(mode="json"),
    }
