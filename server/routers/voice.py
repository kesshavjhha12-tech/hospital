import json
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from sqlalchemy import update

from actions import (
    ACTIVE_WAITING_STATUSES,
    ROLE_ALLOWED_ACTIONS,
    action_adjust_stock,
    action_bedside_help,
    action_book_appointment,
    action_call_next,
    action_carebridge_transition,
    action_check_finance_summary,
    action_check_low_stock,
    action_check_status,
    action_complete_slot,
    action_delay_doctor,
    action_patient_journey,
    action_pay_all_pending_salaries,
    action_resolve_emergency,
    action_set_system_mode,
    action_trigger_emergency,
    action_urgent_bypass,
)
from database import SessionLocal, write_transaction
from events_store import (
    append_event,
    build_snapshot,
    get_flag,
    publish_mutation,
    resolve_doctor,
    resolve_patient,
    set_flag,
)
from models import (
    AssistanceRequest,
    Doctor,
    EventLog,
    OneVisitException,
    OpdSlot,
    Patient,
)
from schemas import VoiceExecuteRequest, VoiceIntentRequest, VoiceStateRequest, VoiceTtsRequest
from voice_agent import (
    APPROVED_FEES_INR,
    PREP_INSTRUCTIONS,
    detect_language_tag,
    fast_local_command_match,
    gemini_execute_tool,
    gemini_parse_intent,
    parse_local_intent,
    run_layer2_safety_gate,
    sanitize_tts_output,
    sarvam_speech_to_text,
    sarvam_text_to_speech,
)

router = APIRouter(prefix="/api/voice", tags=["Voice"])

# Session state store for resuming interrupted calls by session_id
VOICE_SESSIONS: dict[str, dict] = {}


@router.post("/state")
async def update_voice_state(req: VoiceStateRequest):
    with write_transaction() as db:
        cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"
        if not cloud_ai:
            target_mode = "KILL_AI_OFFLINE"
        elif req.listening:
            target_mode = "LISTENING_MULTILINGUAL"
        else:
            target_mode = "IDLE"
        set_flag(db, "agent_mode", target_mode)
        ev = append_event(
            db,
            actor="VOICE_CONSOLE",
            category="SYSTEM",
            event_type="voice.state.changed",
            entity_type="VOICE_CONSOLE",
            entity_id=req.lang,
            payload={"listening": req.listening, "lang": req.lang, "agent_mode": target_mode},
        )
        db.commit()
        snap = await publish_mutation(db, ev)
        return {"ok": True, "agent_mode": snap.agent_mode, "snapshot": snap.model_dump(mode="json")}


@router.post("/stt")
async def voice_stt(
    file: Optional[UploadFile] = File(default=None),
    lang: str = Form(default="auto"),
):
    with SessionLocal() as db:
        cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"

    if cloud_ai and file is not None:
        audio_bytes = await file.read()
        stt = await sarvam_speech_to_text(
            audio_bytes,
            filename=file.filename or "audio.webm",
            content_type=file.content_type or "audio/webm",
            lang_hint=lang,
        )
        if stt:
            return {
                "ok": True,
                "provider": "sarvam_saarika_v2.5",
                "transcript": stt["transcript"],
                "language_code": stt["language_code"],
                "fallback": False,
            }

    return {
        "ok": True,
        "provider": "browser_web_speech_fallback",
        "transcript": "",
        "language_code": lang,
        "fallback": True,
    }


@router.post("/tts")
async def voice_tts(req: VoiceTtsRequest):
    with SessionLocal() as db:
        cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"
    safe_text = sanitize_tts_output(req.text)
    audio_b64 = (
        await sarvam_text_to_speech(
            safe_text, base_lang=req.lang, senior_calm=req.senior_calm
        )
        if cloud_ai
        else None
    )
    return {
        "ok": True,
        "provider": "sarvam_bulbul_v2" if audio_b64 else "browser_speech_synthesis",
        "text": safe_text,
        "audio_base64": audio_b64,
    }


@router.post("/intent")
async def voice_intent(req: VoiceIntentRequest):
    with SessionLocal() as ro_db:
        cloud_ai_pre = get_flag(ro_db, "cloud_ai_enabled", "true").lower() == "true"

    # 1. Run deterministic Layer-2 clinical safety gate BEFORE any cloud LLM call
    pre_gate = run_layer2_safety_gate(req.utterance, req.lang)
    gemini_parsed = None
    if (
        cloud_ai_pre
        and not pre_gate.triggered
        and not req.simulate_cloud_error
        and not req.asr_failed
        and req.utterance.strip()
    ):
        gemini_parsed = await gemini_parse_intent(req.utterance, req.lang)

    result_payload: Optional[dict] = None
    tts_base_lang = "en"
    cloud_ai_active = False

    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        session_id = req.session_id or f"vs-{uuid.uuid4().hex[:8]}"
        if req.session_id and req.session_id in VOICE_SESSIONS and not req.utterance.strip():
            prev = VOICE_SESSIONS[req.session_id]
            return {
                "action": "SESSION_RESUMED",
                "classification": prev.get("classification", "SESSION_RESUMED"),
                "session_id": session_id,
                "confirmed_transaction": prev,
                "reply": prev.get("reply", "Resuming your confirmed hospital booking."),
                "message": prev.get("reply", "Session resumed."),
                "snapshot": build_snapshot(db).model_dump(mode="json"),
            }

        # 0. Circuit breaker: auto-trip Cloud AI after 3 failures within 10s
        now_ts = time.time()
        if req.simulate_cloud_error:
            raw_win = get_flag(db, "cloud_failures_window", "[]")
            try:
                failures = [t for t in json.loads(raw_win) if now_ts - float(t) <= 10.0]
            except Exception:
                failures = []
            failures.append(now_ts)
            set_flag(db, "cloud_failures_window", json.dumps(failures))
            tripped = len(failures) >= 3
            if tripped:
                set_flag(db, "cloud_ai_enabled", "false")
                set_flag(db, "agent_mode", "KILL_AI_OFFLINE")
                ev = append_event(
                    db,
                    actor="CIRCUIT_BREAKER",
                    category="SYSTEM",
                    event_type="mode.changed",
                    entity_type="CLOUD_AI",
                    entity_id="CIRCUIT_BREAKER",
                    op_id=req.op_id,
                    payload={"cloud_ai_enabled": False, "reason": "3 cloud failures in 10s"},
                )
            else:
                ev = append_event(
                    db,
                    actor="VOICE_ROUTER",
                    category="SAFETY",
                    event_type="voice.cloud.failure",
                    entity_type="CLOUD_AI",
                    entity_id="VOICE_GATE",
                    op_id=req.op_id,
                    payload={"failures_in_10s": len(failures)},
                )
            db.commit()
            snap = await publish_mutation(db, ev, op_id=req.op_id)
            return {
                "action": "CLOUD_ERROR_FALLBACK",
                "classification": "CLOUD_ERROR_FALLBACK",
                "circuit_tripped": tripped,
                "failures_in_10s": len(failures),
                "session_id": session_id,
                "reply": (
                    "Cloud AI tripped to local fallback mode. Routing to staff desk."
                    if tripped
                    else "Temporary cloud delay; local rule parser active."
                ),
                "message": (
                    "Cloud AI circuit breaker tripped (3 failures in 10s) -> deterministic local mode."
                    if tripped
                    else f"Cloud AI failure {len(failures)}/3 logged; falling back to local parser."
                ),
                "snapshot": snap.model_dump(mode="json"),
            }

        # ASR failure graceful human fallback
        if req.asr_failed:
            ev = append_event(
                db,
                actor="VOICE_ROUTER",
                category="SYSTEM",
                event_type="voice.asr_fallback",
                entity_type="VOICE_INTENT",
                entity_id=session_id,
                op_id=req.op_id,
                payload={"reason": "Low-confidence ASR"},
            )
            db.commit()
            snap = await publish_mutation(db, ev, op_id=req.op_id)
            return {
                "action": "HUMAN_HANDOFF_ASR",
                "classification": "HUMAN_HANDOFF_ASR",
                "session_id": session_id,
                "reply": "I could not hear clearly. Transferring you to the reception coordinator now.",
                "message": "ASR fallback -> reception coordinator.",
                "snapshot": snap.model_dump(mode="json"),
            }

        base_lang, detected_tag = detect_language_tag(req.utterance, req.lang)
        cloud_ai = get_flag(db, "cloud_ai_enabled", "true").lower() == "true"

        # 1. DETERMINISTIC LAYER-2 CLINICAL SAFETY GATE (Runs BEFORE any LLM/tool call)
        gate = run_layer2_safety_gate(req.utterance, req.lang)
        if gate.triggered:
            bed_id = req.bed_id or "104"
            patient = (
                db.query(Patient).filter(Patient.id == req.patient_id).first()
                if req.patient_id
                else db.query(Patient).filter(Patient.bed_id == bed_id).first()
            )
            esc_id = f"cb-urgent-{uuid.uuid4().hex[:6]}"
            exc_id = f"exc-urgent-{uuid.uuid4().hex[:6]}"
            db.add(
                AssistanceRequest(
                    id=esc_id,
                    patient_id=patient.id if patient else None,
                    bed_id=bed_id,
                    request_type="DIRECT_NURSE_CALL",
                    source="VOICE",
                    assigned_role="NURSE",
                    routed_reason="NURSE URGENT",
                    status="ESCALATED",
                    retry_count=0,
                    notes=f"Exact transcript ({detected_tag}): \"{req.utterance}\"",
                    clinical_warning="URGENT_HUMAN_BYPASS",
                    created_at=datetime.now(timezone.utc),
                )
            )
            db.add(
                OneVisitException(
                    id=exc_id,
                    kind="URGENT_BYPASS",
                    severity="CRIT",
                    title=f"Urgent clinical bypass ({', '.join(gate.categories)})",
                    summary=f"Heard ({detected_tag}): \"{req.utterance}\" -> assigned Duty Nurse (no AI advice).",
                    calc_breakdown="Layer-2 deterministic gate; exact transcript recorded; human bypass",
                    patient_id=patient.id if patient else None,
                    status="OPEN",
                    owner="Duty Nurse",
                )
            )
            set_flag(db, "agent_mode", "CAREBRIDGE_ALERT" if cloud_ai else "KILL_AI_OFFLINE")
            ev_req = append_event(
                db,
                actor="LAYER2_SAFETY_GATE",
                category="SAFETY",
                event_type="request.created",
                entity_type="ASSISTANCE_REQUEST",
                entity_id=esc_id,
                op_id=req.op_id,
                payload={
                    "triggers": gate.categories,
                    "transcript": req.utterance,
                    "owner": "Duty Nurse",
                    "bed_id": bed_id,
                },
            )
            ev_exc = append_event(
                db,
                actor="LAYER2_SAFETY_GATE",
                category="SAFETY",
                event_type="exception.created",
                entity_type="EXCEPTION",
                entity_id=exc_id,
                payload={
                    "kind": "URGENT_BYPASS",
                    "severity": "CRIT",
                    "transcript": req.utterance,
                    "owner": "Duty Nurse",
                },
            )
            db.commit()
            snap = await publish_mutation(
                db,
                ev_exc,
                op_id=req.op_id,
                spark={
                    "from": f"Bed {bed_id}" if req.bed_id else "Reception",
                    "via": "Gateway",
                    "to": "Backend",
                    "severity": "CRIT",
                },
            )
            reply = sanitize_tts_output(gate.handoff_reply)
            tts_base_lang = base_lang
            cloud_ai_active = cloud_ai
            result_payload = {
                "ok": True,
                "action": "URGENT_HUMAN_BYPASS",
                "classification": "URGENT_HUMAN_BYPASS",
                "bypass_to_human": True,
                "medical_advice_given": False,
                "matched_triggers": gate.categories,
                "detected_lang": detected_tag,
                "session_id": session_id,
                "seq": ev_req.seq,
                "reply": reply,
                "message": "URGENT HUMAN BYPASS: Escalated immediately to Duty Nurse. Zero medical advice given.",
                "snapshot": snap.model_dump(mode="json"),
            }
        else:
            # 2. INTENT PARSING (Gemini 2.5 Flash NLU when Cloud AI ON + key set; deterministic local fallback otherwise)
            local_parsed = parse_local_intent(req.utterance)
            if cloud_ai and gemini_parsed:
                intent = gemini_parsed["intent"]
                dept = req.target_department or gemini_parsed["department"]
                if gemini_parsed.get("detected_lang"):
                    detected_tag = str(gemini_parsed["detected_lang"])
                parser_mode = "GEMINI_2.5_FLASH"
            else:
                intent = local_parsed["intent"]
                dept = req.target_department or local_parsed["department"]
                parser_mode = "CLOUD_NLU" if cloud_ai else "LOCAL_RULE_FALLBACK"

            tts_base_lang = base_lang
            cloud_ai_active = cloud_ai

            # Journey 1: New Patient Registration & Atomic Booking (no Aadhaar/smartphone lock-in)
            if intent == "NEW_BOOKING":
                doctor = db.query(Doctor).filter(Doctor.department == dept).first()
                open_slot = (
                    db.query(OpdSlot)
                    .filter(OpdSlot.doctor_id == doctor.id, OpdSlot.status == "OPEN")
                    .order_by(OpdSlot.scheduled_at.asc())
                    .first()
                    if doctor
                    else None
                )
                if not doctor or not open_slot:
                    ev = append_event(
                        db,
                        actor="VOICE_AGENT",
                        category="ONEVISIT",
                        event_type="voice.booking.no_slot",
                        entity_type="DOCTOR",
                        entity_id=dept,
                        op_id=req.op_id,
                        payload={"department": dept},
                    )
                    db.commit()
                    snap = await publish_mutation(db, ev, op_id=req.op_id)
                    reply = sanitize_tts_output(
                        f"No open slots are currently available in {dept}. Adding you to the OPD waitlist desk."
                    )
                    result_payload = {
                        "ok": True,
                        "action": "NO_GROUNDED_SLOT",
                        "classification": "NEW_BOOKING_NO_SLOT",
                        "detected_lang": detected_tag,
                        "session_id": session_id,
                        "reply": reply,
                        "message": reply,
                        "snapshot": snap.model_dump(mode="json"),
                    }
                else:
                    pat_name = (req.patient_name or "Walk-in Caller").strip()
                    uhid = req.uhid or f"UHID-BLR-{uuid.uuid4().hex[:4].upper()}"
                    patient = db.query(Patient).filter(Patient.uhid == uhid).first()
                    if not patient:
                        patient = Patient(
                            uhid=uhid,
                            name=pat_name,
                            phone=req.phone or "NO_SMARTPHONE_DESK",
                            shared_phone_flag=False,
                            caregiver_verified=True,
                            abha_id=req.abha_id,
                            preferred_lang=base_lang,
                            mobility_needs=req.mobility_needs,
                            fasting_restriction=False,
                            bed_id=None,
                            care_setting="OUTPATIENT",
                            location_label="Yelahanka New Town",
                            travel_time_mins=24,
                            travel_distance_km=6.2,
                            traffic_level="MODERATE",
                        )
                        db.add(patient)
                        db.flush()

                    ahead = (
                        db.query(OpdSlot)
                        .filter(
                            OpdSlot.doctor_id == doctor.id,
                            OpdSlot.status == "BOOKED",
                            OpdSlot.scheduled_at < open_slot.scheduled_at,
                        )
                        .count()
                    )
                    est_wait = round(doctor.ewma_consult_mins * ahead + doctor.delay_mins)
                    expected_call = open_slot.scheduled_at + timedelta(minutes=est_wait)
                    win = f"{(expected_call - timedelta(minutes=40)).strftime('%H:%M')}-{(expected_call - timedelta(minutes=25)).strftime('%H:%M')}"

                    res = db.execute(
                        update(OpdSlot)
                        .where(
                            OpdSlot.id == open_slot.id,
                            OpdSlot.status == "OPEN",
                            OpdSlot.version == open_slot.version,
                        )
                        .values(
                            patient_id=patient.id,
                            status="BOOKED",
                            visit_type="NEW",
                            leave_home_window=win,
                            calc_breakdown=f"pace {doctor.ewma_consult_mins:.1f}m/pt, {ahead} ahead -> +{est_wait}m; window {win}",
                            queue_position=ahead + 1,
                            estimated_wait_mins=est_wait,
                            leave_by_ts=datetime.now(timezone.utc)
                            + timedelta(minutes=max(0, est_wait - (patient.travel_time_mins or 24))),
                            journey_status="AT_HOME",
                            version=open_slot.version + 1,
                            owner="Voice Agent",
                            notes=f"Voice Journey 1 ({detected_tag}); prep={PREP_INSTRUCTIONS.get(dept, '')}",
                            updated_at=datetime.now(timezone.utc),
                        )
                    )
                    if res.rowcount != 1:
                        raise ValueError("Concurrent slot booking conflict")

                    set_flag(
                        db,
                        "agent_mode",
                        "LISTENING_MULTILINGUAL" if cloud_ai else "KILL_AI_OFFLINE",
                    )
                    ev = append_event(
                        db,
                        actor="VOICE_AGENT",
                        category="ONEVISIT",
                        event_type="onevisit.slot.booked",
                        entity_type="OPD_SLOT",
                        entity_id=str(open_slot.id),
                        op_id=req.op_id,
                        payload={
                            "journey": 1,
                            "uhid": patient.uhid,
                            "slot_time": open_slot.slot_time,
                            "room": doctor.room_no,
                            "fee_inr": APPROVED_FEES_INR.get(dept, 350),
                        },
                    )
                    db.commit()
                    snap = await publish_mutation(
                        db,
                        ev,
                        op_id=req.op_id,
                        spark={
                            "from": "Reception",
                            "via": doctor.room_no,
                            "to": "Backend",
                            "severity": "OK",
                        },
                    )
                    readback = (
                        f"Confirmed {patient.name}, UHID {patient.uhid}, {doctor.name} in {doctor.room_no} "
                        f"at {open_slot.slot_time}. Leave-Home window {win}. Approved fee Rs {APPROVED_FEES_INR.get(dept, 350)}."
                    )
                    reply = sanitize_tts_output(readback)
                    VOICE_SESSIONS[session_id] = {
                        "classification": "NEW_BOOKING_CONFIRMED",
                        "uhid": patient.uhid,
                        "slot_id": open_slot.id,
                        "slot_time": open_slot.slot_time,
                        "reply": reply,
                    }
                    result_payload = {
                        "ok": True,
                        "action": "BOOKED_ATOMIC",
                        "classification": "NEW_BOOKING_CONFIRMED",
                        "parser": parser_mode,
                        "detected_lang": detected_tag,
                        "session_id": session_id,
                        "uhid": patient.uhid,
                        "slot_id": open_slot.id,
                        "readback": readback,
                        "reply": reply,
                        "message": reply,
                        "snapshot": snap.model_dump(mode="json"),
                    }

            # Journey 2: Returning Patient Verification & Rescheduling
            elif intent == "RESCHEDULE":
                patient = None
                if req.patient_id:
                    patient = db.query(Patient).filter(Patient.id == req.patient_id).first()
                elif req.uhid:
                    patient = db.query(Patient).filter(Patient.uhid == req.uhid).first()
                elif req.phone:
                    patient = db.query(Patient).filter(Patient.phone == req.phone).first()
                else:
                    patient = db.query(Patient).filter(Patient.uhid == "UHID-BLR-1009").first()

                if patient and patient.shared_phone_flag and not req.caregiver_verified:
                    ev = append_event(
                        db,
                        actor="VOICE_IDENTITY_GATE",
                        category="SAFETY",
                        event_type="voice.shared_phone_blocked",
                        entity_type="PATIENT",
                        entity_id=patient.uhid,
                        op_id=req.op_id,
                        payload={"shared_phone_flag": True},
                    )
                    db.commit()
                    snap = await publish_mutation(db, ev, op_id=req.op_id)
                    reply = sanitize_tts_output(
                        "This phone is shared across family members. Please verify caregiver name or UHID before accessing appointment details."
                    )
                    result_payload = {
                        "ok": True,
                        "action": "CAREGIVER_VERIFICATION_REQUIRED",
                        "classification": "CAREGIVER_VERIFICATION_REQUIRED",
                        "detected_lang": detected_tag,
                        "session_id": session_id,
                        "reply": reply,
                        "message": reply,
                        "snapshot": snap.model_dump(mode="json"),
                    }
                else:
                    moved = 0
                    total = 0
                    target_slot_time = None
                    if patient:
                        current_slot = (
                            db.query(OpdSlot)
                            .filter(OpdSlot.patient_id == patient.id, OpdSlot.status == "BOOKED")
                            .first()
                        )
                        target_slot = (
                            db.query(OpdSlot)
                            .filter(OpdSlot.status == "OPEN")
                            .order_by(OpdSlot.scheduled_at.asc())
                            .first()
                        )
                        total = db.query(OpdSlot).filter(OpdSlot.status == "BOOKED").count()
                        if current_slot and target_slot:
                            db.execute(
                                update(OpdSlot)
                                .where(
                                    OpdSlot.id == current_slot.id,
                                    OpdSlot.version == current_slot.version,
                                )
                                .values(
                                    status="OPEN",
                                    patient_id=None,
                                    version=current_slot.version + 1,
                                )
                            )
                            db.execute(
                                update(OpdSlot)
                                .where(
                                    OpdSlot.id == target_slot.id,
                                    OpdSlot.version == target_slot.version,
                                )
                                .values(
                                    status="BOOKED",
                                    patient_id=patient.id,
                                    visit_type="FOLLOWUP",
                                    version=target_slot.version + 1,
                                    owner="Voice Reschedule",
                                    notes=f"Rescheduled via voice ({detected_tag})",
                                )
                            )
                            moved = 1
                            target_slot_time = target_slot.slot_time

                    set_flag(
                        db,
                        "agent_mode",
                        "REPLANNING_QUEUE" if cloud_ai else "KILL_AI_OFFLINE",
                    )
                    ev = append_event(
                        db,
                        actor="VOICE_AGENT",
                        category="ONEVISIT",
                        event_type="onevisit.queue.replanned",
                        entity_type="PATIENT",
                        entity_id=patient.uhid if patient else "OPD_DESK",
                        op_id=req.op_id,
                        payload={
                            "moved": moved,
                            "total": total,
                            "new_slot": target_slot_time,
                            "parser": parser_mode,
                        },
                    )
                    db.commit()
                    snap = await publish_mutation(
                        db,
                        ev,
                        op_id=req.op_id,
                        spark={
                            "from": "Reception",
                            "via": "Consult 1",
                            "to": "Backend",
                            "severity": "WARN",
                        },
                    )
                    reply = sanitize_tts_output(
                        f"Rescheduled {patient.name if patient else 'appointment'} to {target_slot_time or 'next open slot'}. "
                        f"Queue updated ({moved} moved of {total} active)."
                    )
                    VOICE_SESSIONS[session_id] = {
                        "classification": "RESCHEDULE_INTENT",
                        "moved": moved,
                        "total": total,
                        "reply": reply,
                    }
                    result_payload = {
                        "ok": True,
                        "action": "RESCHEDULED",
                        "classification": "RESCHEDULE_INTENT",
                        "parser": parser_mode,
                        "detected_lang": detected_tag,
                        "session_id": session_id,
                        "moved": moved,
                        "total": total,
                        "reply": reply,
                        "message": reply,
                        "snapshot": snap.model_dump(mode="json"),
                    }

            else:
                # Grounded info / refusal of ungrounded queries / Gemini localized coordination
                if intent == "INFO_GROUNDED":
                    doctor = db.query(Doctor).filter(Doctor.department == dept).first()
                    open_count = (
                        db.query(OpdSlot)
                        .filter(OpdSlot.doctor_id == doctor.id, OpdSlot.status == "OPEN")
                        .count()
                        if doctor
                        else 0
                    )
                    fee = APPROVED_FEES_INR.get(dept, 350)
                    prep = PREP_INSTRUCTIONS.get(dept, "Carry prior medical records.")
                    reply = sanitize_tts_output(
                        f"{dept} ({doctor.name if doctor else 'OPD'}): approved consult fee Rs {fee}, "
                        f"{open_count} open slots today. Prep: {prep}"
                    )
                    classification = "GROUNDED_INFO"
                elif intent == "UNGROUNDED_REFUSAL":
                    reply = sanitize_tts_output(
                        "I can only confirm doctors, open slots, prep rules, and approved OPD fees stored in the hospital schedule. "
                        "Let me connect you to the reception desk for unscheduled enquiries."
                    )
                    classification = "UNGROUNDED_REFUSAL"
                else:
                    gemini_reply = (
                        gemini_parsed.get("reply")
                        if (cloud_ai and gemini_parsed)
                        else None
                    )
                    reply = sanitize_tts_output(
                        gemini_reply
                        or f"Understood ({detected_tag}) via {parser_mode}. Routing request to OPD coordinator."
                    )
                    classification = "STANDARD_COORDINATION"

                ev = append_event(
                    db,
                    actor="VOICE_ROUTER",
                    category="SYSTEM",
                    event_type="voice.intent.parsed",
                    entity_type="VOICE_INTENT",
                    entity_id=req.bed_id or "OPD_RECEPTION",
                    op_id=req.op_id,
                    payload={
                        "classification": classification,
                        "lang": detected_tag,
                        "parser": parser_mode,
                    },
                )
                db.commit()
                snap = await publish_mutation(
                    db,
                    ev,
                    op_id=req.op_id,
                    spark={
                        "from": "Reception",
                        "via": "Consult 1",
                        "to": "Backend",
                        "severity": "INFO",
                    },
                )
                result_payload = {
                    "ok": True,
                    "action": classification,
                    "classification": classification,
                    "bypass_to_human": False,
                    "medical_advice_given": False,
                    "parser": parser_mode,
                    "detected_lang": detected_tag,
                    "session_id": session_id,
                    "reply": reply,
                    "message": reply,
                    "snapshot": snap.model_dump(mode="json"),
                }

    if result_payload is None:
        return {"ok": False, "reply": "Unable to process voice intent."}

    if cloud_ai_active and result_payload.get("reply"):
        result_payload["audio_base64"] = await sarvam_text_to_speech(
            str(result_payload["reply"]),
            base_lang=tts_base_lang,
            senior_calm=req.senior_calm,
        )
    else:
        result_payload["audio_base64"] = None

    return result_payload


@router.post("/execute")
async def voice_execute(req: VoiceExecuteRequest):
    transcript = (req.transcript or "").strip()
    base_lang, detected_tag = detect_language_tag(transcript, req.lang_hint)

    with SessionLocal() as ro_db:
        cloud_ai = get_flag(ro_db, "cloud_ai_enabled", "true").lower() == "true"
        resolved_pat = resolve_patient(ro_db, req.patient_id) if req.patient_id is not None else None
        resolved_doc = resolve_doctor(ro_db, req.doctor_id) if req.doctor_id is not None else None

        raw_role = (req.actor_role or "ADMIN").strip().upper()
        if raw_role == "PATIENT":
            effective_role = "INPATIENT" if (resolved_pat and resolved_pat.bed_id) else "OUTPATIENT"
        elif raw_role in ROLE_ALLOWED_ACTIONS:
            effective_role = raw_role
        else:
            effective_role = "ADMIN"

        allowed_actions = ROLE_ALLOWED_ACTIONS[effective_role]

        waiting_names = [
            p.name
            for s in ro_db.query(OpdSlot)
            .filter(OpdSlot.status.in_(ACTIVE_WAITING_STATUSES), OpdSlot.patient_id.isnot(None))
            .limit(8)
            .all()
            for p in [ro_db.query(Patient).filter(Patient.id == s.patient_id).first()]
            if p
        ]
        doctor_names = [d.name for d in ro_db.query(Doctor).limit(6).all()]
        open_reqs = [
            {"bed_id": r.bed_id, "type": r.request_type, "status": r.status}
            for r in ro_db.query(AssistanceRequest)
            .filter(AssistanceRequest.status != "RESOLVED")
            .order_by(AssistanceRequest.created_at.desc())
            .limit(5)
            .all()
        ]
        compact_context = {
            "waiting_patients": waiting_names,
            "doctors": doctor_names,
            "open_bed_requests": open_reqs,
        }

    # 1. Layer-2 Deterministic Clinical Safety Gate (<1ms) — ALWAYS first
    gate = run_layer2_safety_gate(transcript, req.lang_hint)
    if gate.triggered:
        res = await action_urgent_bypass(
            None,
            transcript=transcript,
            patient_id=resolved_pat.id if resolved_pat else req.patient_id,
            bed_id=resolved_pat.bed_id if resolved_pat else None,
            lang_hint=req.lang_hint,
            categories=gate.categories,
            op_id=req.op_id,
        )
        audio_b64 = (
            await sarvam_text_to_speech(res["reply"], base_lang=base_lang, timeout=2.5)
            if (cloud_ai and req.speak_reply)
            else None
        )
        return {
            "ok": True,
            "urgent_bypass": True,
            "tier": "FAST_LOCAL",
            "action": "URGENT_HUMAN_BYPASS",
            "detected_lang": detected_tag,
            "summary": res["summary"],
            "reply": res["reply"],
            "data": res.get("data"),
            "audio_base64": audio_b64,
            "snapshot": res.get("snapshot"),
        }

    # 2. Tier-1 Local Fast-Path (<5ms)
    tier = "FAST_LOCAL"
    parsed = fast_local_command_match(transcript, effective_role, allowed_actions, compact_context)

    # 3. Tier-2 Gemini 2.5 Flash Structured Tool-Call (only when Tier-1 misses & Cloud AI is ON)
    if parsed is None and cloud_ai and transcript:
        gem = await gemini_execute_tool(
            transcript,
            effective_role=effective_role,
            allowed_actions=allowed_actions,
            context=compact_context,
            lang_hint=req.lang_hint,
        )
        if gem:
            parsed = gem
            tier = "GEMINI_2_5"

    if parsed is None:
        fallback_reply = (
            f"Local Mode ready ({effective_role}). Try role commands like "
            f"{', '.join(allowed_actions[:3])}."
            if not cloud_ai
            else f"Could not map \"{transcript}\" cleanly. Try a specific {effective_role.lower()} command."
        )
        status_res = await action_check_status(
            None,
            actor_role=effective_role,
            patient_id=resolved_pat.id if resolved_pat else None,
            doctor_id=resolved_doc.id if resolved_doc else None,
        )
        return {
            "ok": True,
            "tier": "FAST_LOCAL",
            "action": "check_status",
            "detected_lang": detected_tag,
            "summary": fallback_reply,
            "reply": fallback_reply,
            "data": status_res.get("data"),
            "audio_base64": None,
            "snapshot": status_res.get("snapshot"),
        }

    if parsed.get("rbac_denied"):
        denied_reply = (
            f"Permission check: {parsed['action']} is not enabled for {effective_role} mode."
        )
        return {
            "ok": False,
            "tier": tier,
            "action": parsed["action"],
            "detected_lang": detected_tag,
            "summary": denied_reply,
            "reply": denied_reply,
            "data": {"allowed_actions": allowed_actions},
            "audio_base64": None,
        }

    action_name = parsed["action"]
    params = parsed.get("params") or {}
    reply_text = sanitize_tts_output(str(parsed.get("reply") or "Done."))

    target_doctor_id = (
        params.get("doctor_id")
        or (resolved_doc.id if resolved_doc else None)
        or req.doctor_id
        or 1
    )
    target_patient_id = (
        params.get("patient_id")
        or (resolved_pat.id if resolved_pat else None)
        or req.patient_id
        or ("UH-2041" if effective_role == "INPATIENT" else "UH-2088")
    )

    # 4. Enforce RBAC + Execute via Unified Action Bus
    if action_name not in allowed_actions:
        return {
            "ok": False,
            "tier": tier,
            "action": action_name,
            "summary": f"Action {action_name} blocked for role {effective_role}",
            "reply": f"Action {action_name} is restricted for your role.",
            "audio_base64": None,
        }

    try:
        if action_name == "call_next":
            exec_res = await action_call_next(
                None,
                doctor_id=target_doctor_id,
                slot_id=params.get("slot_id"),
                patient_query=params.get("patient_query"),
                op_id=req.op_id,
                actor=f"VOICE_{effective_role}",
            )
        elif action_name == "complete_slot":
            exec_res = await action_complete_slot(
                None,
                slot_id=params.get("slot_id"),
                doctor_id=target_doctor_id,
                op_id=req.op_id,
                actor=f"VOICE_{effective_role}",
            )
        elif action_name == "delay_doctor":
            exec_res = await action_delay_doctor(
                None,
                doctor_id=target_doctor_id,
                minutes=int(params.get("minutes") or 15),
                op_id=req.op_id,
                actor=f"VOICE_{effective_role}",
            )
        elif action_name == "bedside_help":
            exec_res = await action_bedside_help(
                None,
                patient_id=target_patient_id,
                request_type=str(params.get("request_type") or "DIRECT_NURSE_CALL"),
                note=str(params.get("note") or transcript),
                bed_id=params.get("bed_id") or (resolved_pat.bed_id if resolved_pat else "102"),
                source="VOICE",
                op_id=req.op_id,
            )
        elif action_name == "carebridge_ack":
            exec_res = await action_carebridge_transition(
                None,
                request_id=params.get("request_id"),
                status="ACKNOWLEDGED",
                bed_id=params.get("bed_id"),
                ack_origin="console",
                actor=req.actor_id or f"VOICE_{effective_role}",
                op_id=req.op_id,
            )
        elif action_name == "carebridge_resolve":
            exec_res = await action_carebridge_transition(
                None,
                request_id=params.get("request_id"),
                status="RESOLVED",
                bed_id=params.get("bed_id"),
                ack_origin="console",
                actor=req.actor_id or f"VOICE_{effective_role}",
                op_id=req.op_id,
            )
        elif action_name == "carebridge_escalate":
            exec_res = await action_carebridge_transition(
                None,
                request_id=params.get("request_id"),
                status="ESCALATED",
                bed_id=params.get("bed_id"),
                reason=transcript,
                actor=req.actor_id or f"VOICE_{effective_role}",
                op_id=req.op_id,
            )
        elif action_name == "patient_journey":
            exec_res = await action_patient_journey(
                None,
                patient_id=target_patient_id,
                action=str(params.get("action") or "ON_MY_WAY"),
                delay_mins=int(params.get("delay_mins") or 15),
                op_id=req.op_id,
            )
        elif action_name == "book_appointment":
            exec_res = await action_book_appointment(
                None,
                patient_id=target_patient_id,
                department=params.get("department"),
                doctor_id=params.get("doctor_id"),
                visit_reason=str(params.get("visit_reason") or transcript),
                op_id=req.op_id,
            )
        elif action_name == "trigger_emergency":
            exec_res = await action_trigger_emergency(
                None,
                department=str(params.get("department") or "Cardiology"),
                er_bay=str(params.get("er_bay") or "ER Bay 1"),
                note=str(params.get("note") or transcript),
                op_id=req.op_id,
            )
        elif action_name == "resolve_emergency":
            exec_res = await action_resolve_emergency(
                None,
                case_id=params.get("case_id"),
                op_id=req.op_id,
            )
        elif action_name == "set_system_mode":
            exec_res = await action_set_system_mode(
                None,
                cloud_ai=bool(params.get("cloud_ai", False)),
                op_id=req.op_id,
                actor=req.actor_id or f"VOICE_{effective_role}",
            )
        elif action_name == "check_low_stock":
            exec_res = await action_check_low_stock(None)
        elif action_name == "adjust_stock":
            exec_res = await action_adjust_stock(
                None,
                item_id=params.get("item_id"),
                item_query=params.get("item_query"),
                delta=int(params.get("delta") or 10),
                reason=str(params.get("reason") or transcript),
                op_id=req.op_id,
                actor=req.actor_id or f"VOICE_{effective_role}",
            )
        elif action_name == "check_finance_summary":
            exec_res = await action_check_finance_summary(None)
        elif action_name == "pay_all_salaries":
            exec_res = await action_pay_all_pending_salaries(
                None, op_id=req.op_id, actor=req.actor_id or f"VOICE_{effective_role}"
            )
        else:
            exec_res = await action_check_status(
                None,
                actor_role=effective_role,
                patient_id=resolved_pat.id if resolved_pat else None,
                doctor_id=resolved_doc.id if resolved_doc else None,
            )
    except HTTPException as exc:
        detail = str(exc.detail or "Action unavailable")
        return {
            "ok": False,
            "tier": tier,
            "action": action_name,
            "detected_lang": detected_tag,
            "summary": detail,
            "reply": detail,
            "data": {"status_code": exc.status_code},
            "audio_base64": None,
        }

    final_reply = sanitize_tts_output(
        exec_res.get("reply") or exec_res.get("summary") or reply_text
    )

    # 5. Optional Sarvam TTS (short 2.5s timeout so execution never stalls)
    audio_b64 = (
        await sarvam_text_to_speech(final_reply, base_lang=base_lang, timeout=2.5)
        if (cloud_ai and req.speak_reply)
        else None
    )

    return {
        "ok": True,
        "tier": tier,
        "action": exec_res.get("action") or action_name,
        "detected_lang": detected_tag,
        "summary": exec_res.get("summary") or final_reply,
        "reply": final_reply,
        "data": exec_res.get("data"),
        "audio_base64": audio_b64,
        "snapshot": exec_res.get("snapshot"),
    }
