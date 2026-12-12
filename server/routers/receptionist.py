import json
import uuid
from datetime import datetime, timezone
from typing import Literal, Optional, Union

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from actions import (
    action_accept_handoff,
    action_book_appointment,
    action_receptionist_list,
    action_trigger_followup,
    action_urgent_bypass,
)
from database import get_db, write_transaction
from events_store import append_event, publish_mutation, resolve_patient
from models import Doctor, OpdSlot, ReceptionistSession
from routers.auth import require_roles
from voice_agent import (
    APPROVED_FEES_INR,
    PREP_INSTRUCTIONS,
    detect_language_tag,
    parse_local_intent,
    run_layer2_safety_gate,
    sanitize_tts_output,
)

router = APIRouter(prefix="/api/receptionist", tags=["Receptionist"])


class FollowUpRequest(BaseModel):
    patient_id: Union[int, str]
    interval: Literal["48h", "7d"] = "48h"
    op_id: Optional[str] = None


class AcceptHandoffRequest(BaseModel):
    actor: str = "ADMIN_OPS"
    op_id: Optional[str] = None


class ReceptionistChatRequest(BaseModel):
    utterance: str = ""
    patient_id: Optional[Union[int, str]] = None
    lang: str = "auto"
    escalate_human: bool = False
    op_id: Optional[str] = None


# Static routes declared strictly BEFORE dynamic /{session_id} routes
@router.get("/sessions")
def list_receptionist_sessions(db: Session = Depends(get_db)):
    return action_receptionist_list(db)


@router.post("/follow-up")
async def trigger_post_discharge_followup(req: FollowUpRequest):
    require_roles(("ADMIN", "DOCTOR", "NURSE"))
    return await action_trigger_followup(
        None,
        patient_id=req.patient_id,
        interval=req.interval,
        op_id=req.op_id,
    )


@router.post("/chat")
async def receptionist_chat(req: ReceptionistChatRequest):
    utterance = (req.utterance or "").strip()
    base_lang, lang_tag = detect_language_tag(utterance, req.lang)

    # 1. Layer-2 Safety Gate first
    if not req.escalate_human and utterance:
        gate = run_layer2_safety_gate(utterance, req.lang)
        if gate.triggered:
            bypass = await action_urgent_bypass(
                None,
                transcript=utterance,
                patient_id=req.patient_id,
                lang_hint=req.lang,
                categories=gate.categories,
                op_id=req.op_id,
            )
            return {
                "ok": True,
                "step": 3,
                "state": "URGENT_HANDOFF",
                "boundary": "DETERMINISTIC_GATE",
                "reply": bypass["reply"],
                "kb_citations": ["Layer-2 Clinical Safety Gate"],
                "snapshot": bypass.get("snapshot"),
            }

    # 2. Explicit human handoff ("Talk to a person") or booking/KB query
    parsed = parse_local_intent(utterance)
    dept = parsed.get("department", "Cardiology")
    intent = parsed.get("intent", "GENERAL_HANDOFF")

    if not req.escalate_human and intent == "NEW_BOOKING" and req.patient_id is not None:
        booked = await action_book_appointment(
            None,
            patient_id=req.patient_id,
            department=dept,
            visit_reason=utterance,
            op_id=req.op_id,
        )
        return {
            "ok": True,
            "step": 3,
            "state": "CONFIRMED",
            "boundary": "DETERMINISTIC_GATE",
            "reply": booked.get("summary", f"Confirmed {dept} OPD booking."),
            "kb_citations": [f"{dept} OPD Schedule · Fee Rs {APPROVED_FEES_INR.get(dept, 500)}"],
            "snapshot": booked.get("snapshot"),
        }

    with write_transaction() as tx:
        now = datetime.now(timezone.utc)
        pat = resolve_patient(tx, req.patient_id) if req.patient_id is not None else None
        doc = tx.query(Doctor).filter(Doctor.department == dept).first()
        open_slots = (
            tx.query(OpdSlot)
            .filter(OpdSlot.doctor_id == doc.id, OpdSlot.status == "OPEN")
            .count()
            if doc
            else 0
        )
        fee = APPROVED_FEES_INR.get(dept, 500)
        prep = PREP_INSTRUCTIONS.get(dept, "Carry prior clinical records.")
        citations = [
            f"{dept} Fee Schedule: Rs {fee}",
            f"Preparation Policy: {prep}",
        ]

        if req.escalate_human or intent == "GENERAL_HANDOFF":
            state = "NEEDS_HUMAN"
            handoff = True
            step = 2
            reply = sanitize_tts_output(
                f"Connecting you to our Ward & OPD desk coordinator right now. Your {dept} context is attached."
            )
            trace = ["layer2_safety_gate(pass)", "attach_patient_context", "human_handoff_queued"]
        else:
            state = "VERIFYING"
            handoff = False
            step = 2
            reply = sanitize_tts_output(
                f"{dept} ({doc.name if doc else 'OPD'}): Rs {fee} approved fee, {open_slots} open slots today. Prep: {prep}"
            )
            trace = ["layer2_safety_gate(pass)", f"lookup_kb({dept})", "slot_availability_checked"]

        digits = (pat.phone or "0000")[-4:] if pat else "0000"
        sess = ReceptionistSession(
            id=f"REC-{uuid.uuid4().hex[:5].upper()}",
            patient_id=pat.id if pat else None,
            patient_name=pat.name if pat else "Patient Caller",
            masked_phone=f"+91-•••••{digits}",
            lang=lang_tag,
            state=state,
            boundary="DETERMINISTIC_GATE",
            extracted_json=json.dumps({"intent": intent, "department": dept, "utterance": utterance[:120]}),
            tool_trace_json=json.dumps(trace),
            handoff_required=handoff,
            handoff_accepted=False,
            summary=reply[:280],
            updated_at=now,
        )
        tx.add(sess)
        ev = append_event(
            tx,
            actor="VOICE_RECEPTIONIST",
            category="RECEPTIONIST",
            event_type="receptionist.updated",
            entity_type="RECEPTIONIST_SESSION",
            entity_id=sess.id,
            op_id=req.op_id,
            payload={"state": state, "department": dept, "handoff": handoff},
        )
        tx.commit()
        snap = await publish_mutation(tx, ev, op_id=req.op_id)
        return {
            "ok": True,
            "session_id": sess.id,
            "step": step,
            "state": state,
            "boundary": "DETERMINISTIC_GATE",
            "reply": reply,
            "kb_citations": citations,
            "snapshot": snap.model_dump(mode="json"),
        }


@router.post("/sessions/{session_id}/accept-handoff")
async def accept_receptionist_handoff(
    session_id: str,
    req: Optional[AcceptHandoffRequest] = None,
):
    if req is None:
        req = AcceptHandoffRequest()
    require_roles(("ADMIN", "NURSE"))
    return await action_accept_handoff(
        None, session_id=session_id, actor=req.actor, op_id=req.op_id
    )
