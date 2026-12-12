import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException

from actions import action_bedside_help, action_carebridge_transition
from database import write_transaction
from routers.auth import require_roles
from events_store import append_event, build_snapshot, publish_mutation
from models import AssistanceRequest
from schemas import (
    CareBridgeActionRequest,
    CareBridgeCreateRequest,
    CareBridgeRouteRequest,
)

router = APIRouter(prefix="/api/carebridge", tags=["CareBridge"])


def _sync_gateway_oled(db, line3: str, buzzer: bool) -> None:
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


async def handle_carebridge_create(req: CareBridgeCreateRequest) -> dict:
    return await action_bedside_help(
        None,
        patient_id=req.patient_id,
        request_type=req.request_type,
        note=req.notes or "",
        bed_id=req.bed_id,
        request_id=req.request_id,
        device_id=req.device_id,
        device_seq=req.device_seq,
        source=req.source,
        received_late=req.received_late,
        op_id=req.op_id,
    )


@router.post("/request")
async def create_request(req: CareBridgeCreateRequest):
    return await handle_carebridge_create(req)


@router.post("/{req_id}/acknowledge")
async def acknowledge_request(
    req_id: str, body: CareBridgeActionRequest = CareBridgeActionRequest()
):
    require_roles(("ADMIN", "NURSE"))
    return await action_carebridge_transition(
        None,
        request_id=req_id,
        status="ACKNOWLEDGED",
        ack_origin=body.ack_origin,
        actor=body.actor,
        op_id=body.op_id,
    )


@router.post("/{req_id}/resolve")
async def resolve_request(
    req_id: str, body: CareBridgeActionRequest = CareBridgeActionRequest()
):
    require_roles(("ADMIN", "NURSE"))
    return await action_carebridge_transition(
        None,
        request_id=req_id,
        status="RESOLVED",
        ack_origin=body.ack_origin,
        actor=body.actor,
        op_id=body.op_id,
    )


@router.post("/{req_id}/route")
async def route_request(req_id: str, body: CareBridgeRouteRequest):
    require_roles(("ADMIN", "NURSE"))
    with write_transaction() as db:
        item = (
            db.query(AssistanceRequest)
            .filter(AssistanceRequest.id == req_id)
            .first()
        )
        if not item:
            raise HTTPException(status_code=404, detail="Assistance request not found")
        item.assigned_role = body.assigned_role
        item.routed_reason = (
            "NURSE TRIAGE" if body.assigned_role == "NURSE" else "ATTENDANT"
        )
        ev = append_event(
            db,
            actor=body.actor,
            category="CAREBRIDGE",
            event_type="carebridge.request.routed",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=req_id,
            op_id=body.op_id,
            payload={"bed_id": item.bed_id, "assigned_role": body.assigned_role, "reason": body.reason},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=body.op_id)
        return {"ok": True, "id": item.id, "assigned_role": item.assigned_role, "snapshot": snap.model_dump(mode="json")}


@router.post("/{req_id}/escalate")
async def escalate_request(
    req_id: str, body: CareBridgeActionRequest = CareBridgeActionRequest()
):
    require_roles(("ADMIN", "NURSE"))
    return await action_carebridge_transition(
        None,
        request_id=req_id,
        status="ESCALATED",
        reason=body.reason,
        actor=body.actor,
        op_id=body.op_id,
    )


@router.post("/{req_id}/dismiss")
async def dismiss_request(req_id: str, body: CareBridgeActionRequest):
    if not body.reason or not body.reason.strip():
        raise HTTPException(status_code=400, detail="Dismissal reason is required")
    with write_transaction() as db:
        item = (
            db.query(AssistanceRequest)
            .filter(AssistanceRequest.id == req_id)
            .first()
        )
        if not item:
            raise HTTPException(status_code=404, detail="Assistance request not found")
        item.status = "RESOLVED"
        item.dismiss_reason = body.reason.strip()
        item.resolved_at = datetime.now(timezone.utc)
        ev = append_event(
            db,
            actor=body.actor,
            category="CAREBRIDGE",
            event_type="carebridge.request.dismissed",
            entity_type="ASSISTANCE_REQUEST",
            entity_id=req_id,
            op_id=body.op_id,
            payload={"bed_id": item.bed_id, "reason": item.dismiss_reason},
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=body.op_id)
        return {"ok": True, "id": item.id, "status": item.status, "snapshot": snap.model_dump(mode="json")}
