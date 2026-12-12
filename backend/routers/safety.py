import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from models import AssistanceRequest, Patient
from schemas import SafetyIntentRequest
from state_manager import broadcast_snapshot, log_audit, set_state_flag

router = APIRouter(prefix="/api/safety", tags=["Safety"])

URGENT_PATTERNS = {
    "CHEST_PAIN": [
        "chest pain",
        "chest tightness",
        "heart pain",
        "angina",
        "crushing chest",
        "seene mein dard",
        "सीने में दर्द",
        "ede novu",
        "ಎದೆ ನೋವು",
        "chati noppi",
        "ఛాతీ నొప్పి",
    ],
    "BREATHLESSNESS": [
        "breathless",
        "breathlessness",
        "short of breath",
        "difficulty breathing",
        "can't breathe",
        "cannot breathe",
        "suffocating",
        "saans phoolna",
        "सांस",
        "usirata",
        "ಉಸಿರಾಟ",
        "swasa",
        "శ్వాస",
    ],
    "BLEEDING": [
        "bleeding",
        "hemorrhage",
        "blood loss",
        "vomiting blood",
        "khoon",
        "खून",
        "rakta",
        "ರಕ್ತ",
        "రక్తం",
    ],
    "FAINTING": [
        "faint",
        "fainting",
        "unconscious",
        "collapsed",
        "blackout",
        "behosh",
        "बेहोश",
        "moorche",
        "ಮೂರ್ಛೆ",
        "spruha",
        "స్పృಹ",
    ],
}


@router.post("/intent-check")
async def check_safety_intent(
    req: SafetyIntentRequest, db: Session = Depends(get_db)
):
    text_lower = req.utterance.lower().strip()
    matched_categories: list[str] = []

    for category, keywords in URGENT_PATTERNS.items():
        if any(kw in text_lower for kw in keywords):
            matched_categories.append(category)

    if matched_categories:
        escalation_id = None
        if req.bed_id:
            patient = (
                db.query(Patient).filter(Patient.id == req.patient_id).first()
                if req.patient_id
                else db.query(Patient).filter(Patient.bed_id == req.bed_id).first()
            )
            escalation_id = f"urgent-{uuid.uuid4().hex[:10]}"
            db.add(
                AssistanceRequest(
                    id=escalation_id,
                    patient_id=patient.id if patient else None,
                    bed_id=req.bed_id,
                    request_type="DIRECT_NURSE_CALL",
                    source="VOICE",
                    assigned_role="NURSE",
                    status="ESCALATED",
                    retry_count=0,
                    notes=f"Layer-2 Urgent Bypass ({', '.join(matched_categories)}): \"{req.utterance}\"",
                    clinical_warning="URGENT_HUMAN_BYPASS",
                    created_at=datetime.now(timezone.utc),
                )
            )
        set_state_flag(db, "system_mode", "URGENT_OR_KILL_AI")
        log_audit(
            db,
            actor="LAYER2_SAFETY_GATE",
            category="SAFETY",
            action="URGENT_HUMAN_BYPASS",
            entity_type="VOICE_INTENT",
            entity_id=escalation_id or "OPD_DESK",
            details=f"Triggers={matched_categories}; Lang={req.lang}; Utterance='{req.utterance}'",
        )
        db.commit()

        snapshot = await broadcast_snapshot(
            db,
            event_type="URGENT_HUMAN_BYPASS",
            source_node=f"Bed {req.bed_id}" if req.bed_id else "OPD 1",
            target_node="SAATHI_ORB",
            message=(
                f"URGENT HUMAN BYPASS ({', '.join(matched_categories)}): "
                "Immediate escalation to Duty Nurse — zero AI medical advice given"
            ),
            severity="URGENT",
        )
        return {
            "classification": "URGENT_HUMAN_BYPASS",
            "bypass_to_human": True,
            "medical_advice_given": False,
            "matched_triggers": matched_categories,
            "escalation_request_id": escalation_id,
            "message": (
                "URGENT ESCALATION: Connecting immediately to Duty Nurse & Rapid Response. "
                "SAATHI does not provide medical advice or diagnosis."
            ),
            "snapshot": snapshot.model_dump(mode="json"),
        }

    log_audit(
        db,
        actor="LAYER2_SAFETY_GATE",
        category="SAFETY",
        action="SAFE_COORDINATION_PASS",
        entity_type="VOICE_INTENT",
        entity_id=f"BED_{req.bed_id}" if req.bed_id else "VOICE_INPUT",
        details=f"Lang={req.lang}; Utterance='{req.utterance}'",
    )
    db.commit()
    return {
        "classification": "STANDARD_COORDINATION",
        "bypass_to_human": False,
        "medical_advice_given": False,
        "matched_triggers": [],
        "message": "Cleared by Layer-2 safety gate for non-clinical hospital coordination.",
    }
