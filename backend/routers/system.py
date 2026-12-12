from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import Base, engine, get_db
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
from schemas import KillAiToggleRequest
from seed import seed_database
from state_manager import (
    broadcast_snapshot,
    build_snapshot,
    log_audit,
    set_state_flag,
)

router = APIRouter(tags=["System"])


@router.get("/api/state/snapshot")
def get_snapshot(db: Session = Depends(get_db)):
    return build_snapshot(db)


@router.post("/api/system/kill-ai")
async def toggle_kill_ai(req: KillAiToggleRequest, db: Session = Depends(get_db)):
    set_state_flag(db, "kill_ai_mode", "true" if req.enabled else "false")
    set_state_flag(
        db,
        "system_mode",
        "URGENT_OR_KILL_AI" if req.enabled else "LISTENING",
    )
    log_audit(
        db,
        actor=req.actor,
        category="SYSTEM",
        action="KILL_AI_ACTIVATED" if req.enabled else "KILL_AI_RESTORED",
        entity_type="SAATHI_KERNEL",
        entity_id="CLOUD_AI_ROUTER",
        details=(
            "Cloud AI routing severed: CareBridge Ward Gateway & Layer-2 Safety Gate running in deterministic local mode."
            if req.enabled
            else "Cloud AI coordination restored; OneVisit dynamic replanning online."
        ),
    )
    db.commit()

    snapshot = await broadcast_snapshot(
        db,
        event_type="KILL_AI_TOGGLE",
        source_node="Ward Gateway",
        target_node="SAATHI_ORB",
        message=(
            "KILL-AI / CLOUD OUTAGE ACTIVE — Local hardware & deterministic safety gate holding ward resilience"
            if req.enabled
            else "AI Coordination Restored — Neural Orb back in LISTENING telemetry"
        ),
        severity="URGENT" if req.enabled else "INFO",
    )
    return {
        "kill_ai_mode": req.enabled,
        "snapshot": snapshot.model_dump(mode="json"),
    }


@router.post("/api/system/reset-demo")
async def reset_demo(db: Session = Depends(get_db)):
    db.query(AuditLog).delete()
    db.query(AssistanceRequest).delete()
    db.query(DeviceBinding).delete()
    db.query(LabOrder).delete()
    db.query(WaitlistEntry).delete()
    db.query(OpdSlot).delete()
    db.query(Doctor).delete()
    db.query(Patient).delete()
    db.query(SystemState).delete()
    db.commit()

    seed_database(db)
    snapshot = await broadcast_snapshot(
        db,
        event_type="DEMO_RESET",
        source_node="Ward Gateway",
        target_node="SAATHI_ORB",
        message="Hospital twin reset to clean CODERED 2026 baseline telemetry",
        severity="INFO",
    )
    return {"reset": True, "snapshot": snapshot.model_dump(mode="json")}
