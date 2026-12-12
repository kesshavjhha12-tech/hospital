import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from actions import (
    action_book_appointment,
    action_call_next,
    action_patient_journey,
)
from database import get_db, write_transaction
from events_store import (
    append_event,
    build_snapshot,
    publish_mutation,
    resolve_doctor,
    resolve_patient,
    set_flag,
)
from models import (
    AssistanceRequest,
    DeviceBinding,
    Doctor,
    EventLog,
    LabOrder,
    OpdSlot,
    Patient,
    PatientNotification,
    VisitReport,
)
from routers.auth import require_roles

router = APIRouter(tags=["Clinical"])


class MedicationItem(BaseModel):
    name: str
    dosage: str
    timing: str
    duration: str


class UpdateAndReportRequest(BaseModel):
    op_id: Optional[str] = None
    doctor_id: Optional[int] = None
    appointment_id: Optional[int] = None
    fasting_restriction: Optional[bool] = None
    allergies: Optional[str] = None
    blood_group: Optional[str] = None
    mobility_needs: Optional[str] = None
    clinical_summary: Optional[str] = None
    chief_complaint: str = ""
    clinical_notes: str = ""
    assessment_summary: str = ""
    medications: list[MedicationItem] = Field(default_factory=list)
    care_instructions: str = ""
    follow_up_date: Optional[str] = None
    ordered_labs: list[str] = Field(default_factory=list)
    publish: bool = False


class CallNextRequest(BaseModel):
    op_id: Optional[str] = None
    slot_id: Optional[int] = None


class TravelProfileRequest(BaseModel):
    op_id: Optional[str] = None
    location_label: str
    travel_time_mins: int = Field(ge=1, le=240)
    travel_distance_km: float = Field(ge=0.1, le=120.0)
    traffic_level: Literal["LIGHT", "MODERATE", "HEAVY"] = "MODERATE"
    traffic_adjusted: bool = False


def _serialize_report(vr: VisitReport) -> dict[str, Any]:
    return {
        "id": vr.id,
        "appointment_id": vr.appointment_id,
        "patient_id": vr.patient_id,
        "doctor_id": vr.doctor_id,
        "doctor_name": vr.doctor_name,
        "chief_complaint": vr.chief_complaint,
        "clinical_notes": vr.clinical_notes,
        "assessment_summary": vr.assessment_summary,
        "medications": json.loads(vr.medications_json or "[]"),
        "care_instructions": vr.care_instructions,
        "follow_up_date": vr.follow_up_date,
        "ordered_labs": json.loads(vr.ordered_labs_json or "[]"),
        "status": vr.status,
        "published_at": vr.published_at.isoformat() if vr.published_at else None,
        "updated_at": vr.updated_at.isoformat(),
    }


@router.get("/api/doctor/patient/{patient_id}/dossier")
def get_patient_dossier(patient_id: str, db: Session = Depends(get_db)):
    patient = resolve_patient(db, patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    active_slot = (
        db.query(OpdSlot)
        .filter(
            OpdSlot.patient_id == patient.id,
            OpdSlot.status.in_(["IN_CONSULTATION", "BOOKED"]),
        )
        .order_by(OpdSlot.scheduled_at.asc())
        .first()
    )
    labs = (
        db.query(LabOrder)
        .filter(LabOrder.patient_id == patient.id)
        .order_by(LabOrder.id.desc())
        .all()
    )
    reports = (
        db.query(VisitReport)
        .filter(VisitReport.patient_id == patient.id)
        .order_by(VisitReport.updated_at.desc())
        .all()
    )
    return {
        "patient": {
            "id": patient.id,
            "uhid": patient.uhid,
            "name": patient.name,
            "phone": patient.phone,
            "preferred_lang": patient.preferred_lang,
            "fasting_restriction": patient.fasting_restriction,
            "mobility_needs": patient.mobility_needs,
            "bed_id": patient.bed_id,
            "location_label": patient.location_label,
            "travel_time_mins": patient.travel_time_mins,
            "travel_distance_km": patient.travel_distance_km,
            "traffic_level": patient.traffic_level,
            "allergies": patient.allergies,
            "blood_group": patient.blood_group,
            "clinical_summary": patient.clinical_summary,
        },
        "active_appointment": {
            "id": active_slot.id,
            "status": active_slot.status,
            "slot_time": active_slot.slot_time,
            "visit_type": active_slot.visit_type,
        }
        if active_slot
        else None,
        "lab_orders": [
            {
                "id": l.id,
                "test_name": l.test_name,
                "status": l.status,
                "estimated_ready_mins": l.estimated_ready_mins,
            }
            for l in labs
        ],
        "visit_reports": [_serialize_report(r) for r in reports],
    }


@router.post("/api/doctor/patient/{patient_id}/update-and-report")
async def update_and_report(patient_id: str, req: UpdateAndReportRequest):
    require_roles(("ADMIN", "DOCTOR"))
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        patient = resolve_patient(db, patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")

        if req.fasting_restriction is not None:
            patient.fasting_restriction = req.fasting_restriction
        if req.allergies is not None:
            patient.allergies = req.allergies.strip() or None
        if req.blood_group is not None:
            patient.blood_group = req.blood_group.strip() or None
        if req.mobility_needs is not None:
            patient.mobility_needs = req.mobility_needs.strip() or None
        if req.clinical_summary is not None:
            patient.clinical_summary = req.clinical_summary.strip() or None

        doc = (
            db.query(Doctor).filter(Doctor.id == req.doctor_id).first()
            if req.doctor_id
            else db.query(Doctor).first()
        )
        now = datetime.now(timezone.utc)

        # Create LabOrder entries for newly ordered tests so Lab Boomerang tracks them
        for test_name in req.ordered_labs:
            clean_test = test_name.strip()
            if not clean_test:
                continue
            exists = (
                db.query(LabOrder)
                .filter(
                    LabOrder.patient_id == patient.id,
                    LabOrder.test_name == clean_test,
                    LabOrder.status.in_(["ORDERED", "SPECIMEN_RECEIVED"]),
                )
                .first()
            )
            if not exists:
                db.add(
                    LabOrder(
                        encounter_id=f"ENC-{now.strftime('%Y%m%d')}-{patient.id}",
                        patient_id=patient.id,
                        test_name=clean_test,
                        status="ORDERED",
                        estimated_ready_mins=20,
                    )
                )

        # Find latest draft for this patient/appointment or create a new report
        report = None
        if req.appointment_id:
            report = (
                db.query(VisitReport)
                .filter(
                    VisitReport.patient_id == patient.id,
                    VisitReport.appointment_id == req.appointment_id,
                    VisitReport.status == "DRAFT",
                )
                .first()
            )
        if not report:
            report = VisitReport(
                id=f"rep-{uuid.uuid4().hex[:8]}",
                appointment_id=req.appointment_id,
                patient_id=patient.id,
                doctor_id=doc.id if doc else 1,
                doctor_name=doc.name if doc else "Attending Physician",
            )
            db.add(report)

        report.chief_complaint = req.chief_complaint
        report.clinical_notes = req.clinical_notes
        report.assessment_summary = req.assessment_summary
        report.medications_json = json.dumps(
            [m.model_dump() for m in req.medications], separators=(",", ":")
        )
        report.care_instructions = req.care_instructions
        report.follow_up_date = req.follow_up_date
        report.ordered_labs_json = json.dumps(req.ordered_labs, separators=(",", ":"))
        report.updated_at = now

        if req.publish:
            report.status = "PUBLISHED"
            report.published_at = now
            notif = PatientNotification(
                id=f"notif-{uuid.uuid4().hex[:8]}",
                patient_id=patient.id,
                appointment_id=req.appointment_id,
                severity="OK",
                category="REPORT_READY",
                title=f"New Report from {report.doctor_name}",
                message=(
                    f"{req.assessment_summary or req.chief_complaint or 'Your consultation report is ready'}. "
                    "Tap to view medications, care plan & print PDF."
                ),
                is_read=False,
                created_at=now,
            )
            db.add(notif)
        else:
            report.status = "DRAFT"

        ev = append_event(
            db,
            actor="DOCTOR_CONSOLE",
            category="CLINICAL",
            event_type="report.published" if req.publish else "patient.updated",
            entity_type="VISIT_REPORT" if req.publish else "PATIENT",
            entity_id=report.id if req.publish else str(patient.id),
            op_id=req.op_id,
            payload={
                "patient_id": patient.id,
                "patient_name": patient.name,
                "report_id": report.id,
                "published": req.publish,
                "fasting_restriction": patient.fasting_restriction,
                "ordered_labs": req.ordered_labs,
            },
        )
        db.commit()

        snap = await publish_mutation(
            db,
            ev,
            op_id=req.op_id,
            spark={
                "from": doc.room_no if doc else "Consult 1",
                "via": "Backend",
                "to": f"Bed {patient.bed_id}" if patient.bed_id else "Reception",
                "severity": "OK" if req.publish else "INFO",
            },
        )
        return {
            "ok": True,
            "report": _serialize_report(report),
            "published": req.publish,
            "snapshot": snap.model_dump(mode="json"),
        }


@router.post("/api/doctor/{doctor_id}/call-next")
async def call_next_patient(
    doctor_id: str, req: Optional[CallNextRequest] = None
):
    if req is None:
        req = CallNextRequest()
    require_roles(("ADMIN", "DOCTOR"))
    return await action_call_next(
        None,
        doctor_id=doctor_id,
        slot_id=req.slot_id,
        op_id=req.op_id,
    )


class BookAppointmentRequest(BaseModel):
    op_id: Optional[str] = None
    slot_id: Optional[int] = None
    doctor_id: Optional[int] = None
    department: Optional[str] = None
    visit_type: Literal["NEW", "FOLLOWUP"] = "FOLLOWUP"
    notes: Optional[str] = None


# Static patient routes MUST be declared BEFORE /api/patient/{patient_id}/...
@router.get("/api/patient/booking-options")
def get_patient_booking_options(db: Session = Depends(get_db)):
    doctors = (
        db.query(Doctor)
        .filter(Doctor.department != "Diagnostics")
        .order_by(Doctor.id.asc())
        .all()
    )
    open_slots = (
        db.query(OpdSlot)
        .filter(OpdSlot.status == "OPEN")
        .order_by(OpdSlot.scheduled_at.asc(), OpdSlot.id.asc())
        .all()
    )
    d_map = {d.id: d for d in doctors}
    return {
        "ok": True,
        "doctors": [
            {
                "id": d.id,
                "name": d.name,
                "department": d.department,
                "room_no": d.room_no,
                "ewma_consult_mins": d.ewma_consult_mins,
                "status": d.status,
                "delay_mins": d.delay_mins,
            }
            for d in doctors
        ],
        "open_slots": [
            {
                "id": s.id,
                "doctor_id": s.doctor_id,
                "doctor_name": d_map[s.doctor_id].name if s.doctor_id in d_map else "OPD Specialist",
                "department": d_map[s.doctor_id].department if s.doctor_id in d_map else "Cardiology",
                "room_no": d_map[s.doctor_id].room_no if s.doctor_id in d_map else "Consult 1",
                "slot_time": s.slot_time,
                "scheduled_at": s.scheduled_at.isoformat(),
                "version": s.version,
            }
            for s in open_slots
            if s.doctor_id in d_map
        ],
    }


@router.post("/api/patient/notifications/{notif_id}/read")
async def mark_notification_read(notif_id: str):
    with write_transaction() as db:
        notif = (
            db.query(PatientNotification)
            .filter(PatientNotification.id == notif_id)
            .first()
        )
        if not notif:
            raise HTTPException(status_code=404, detail="Notification not found")
        notif.is_read = True
        ev = append_event(
            db,
            actor="PATIENT_PORTAL",
            category="CLINICAL",
            event_type="notification.created",
            entity_type="PATIENT_NOTIFICATION",
            entity_id=notif.id,
            payload={"notif_id": notif.id, "is_read": True},
        )
        db.commit()
        snap = await publish_mutation(db, ev)
        return {"ok": True, "id": notif.id, "is_read": True, "snapshot": snap.model_dump(mode="json")}


@router.get("/api/patient/{patient_id}/portal-state")
def get_patient_portal_state(patient_id: str, db: Session = Depends(get_db)):
    patient = resolve_patient(db, patient_id)
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    care_setting = "INPATIENT" if patient.bed_id else "OUTPATIENT"
    notifications = (
        db.query(PatientNotification)
        .filter(PatientNotification.patient_id == patient.id)
        .order_by(PatientNotification.created_at.desc())
        .limit(20)
        .all()
    )
    reports = (
        db.query(VisitReport)
        .filter(
            VisitReport.patient_id == patient.id,
            VisitReport.status == "PUBLISHED",
        )
        .order_by(VisitReport.published_at.desc())
        .all()
    )

    patient_out = {
        "id": patient.id,
        "uhid": patient.uhid,
        "name": patient.name,
        "phone": patient.phone,
        "shared_phone_flag": patient.shared_phone_flag,
        "caregiver_verified": patient.caregiver_verified,
        "abha_id": patient.abha_id,
        "preferred_lang": patient.preferred_lang,
        "mobility_needs": patient.mobility_needs,
        "fasting_restriction": patient.fasting_restriction,
        "bed_id": patient.bed_id,
        "care_setting": care_setting,
        "location_label": patient.location_label,
        "travel_time_mins": patient.travel_time_mins,
        "travel_distance_km": patient.travel_distance_km,
        "traffic_level": patient.traffic_level,
        "allergies": patient.allergies,
        "blood_group": patient.blood_group,
        "clinical_summary": patient.clinical_summary,
    }
    notif_outs = [
        {
            "id": n.id,
            "patient_id": n.patient_id,
            "appointment_id": n.appointment_id,
            "severity": n.severity,
            "category": n.category,
            "title": n.title,
            "message": n.message,
            "alt_doctor_id": getattr(n, "alt_doctor_id", None),
            "alt_doctor_name": getattr(n, "alt_doctor_name", None),
            "alt_wait_mins": getattr(n, "alt_wait_mins", None),
            "is_read": n.is_read,
            "created_at": n.created_at.isoformat(),
        }
        for n in notifications
    ]
    report_outs = [_serialize_report(r) for r in reports]

    if care_setting == "INPATIENT":
        cb_requests = (
            db.query(AssistanceRequest)
            .filter(
                (AssistanceRequest.patient_id == patient.id)
                | (AssistanceRequest.bed_id == patient.bed_id)
            )
            .order_by(AssistanceRequest.created_at.desc())
            .limit(10)
            .all()
        )
        ctrl = (
            db.query(DeviceBinding)
            .filter(
                (DeviceBinding.patient_id == patient.id)
                | (DeviceBinding.bed_id == patient.bed_id)
            )
            .order_by(DeviceBinding.id.asc())
            .first()
        )
        cb_outs = [
            {
                "id": r.id,
                "device_id": r.device_id,
                "device_seq": r.device_seq,
                "patient_id": r.patient_id,
                "bed_id": r.bed_id,
                "request_type": r.request_type,
                "source": r.source,
                "assigned_role": r.assigned_role,
                "routed_reason": r.routed_reason,
                "status": r.status,
                "retry_count": r.retry_count,
                "received_late": r.received_late,
                "ack_origin": r.ack_origin,
                "notes": r.notes,
                "clinical_warning": r.clinical_warning,
                "created_at": r.created_at.isoformat(),
                "acked_at": r.acked_at.isoformat() if r.acked_at else None,
                "resolved_at": r.resolved_at.isoformat() if r.resolved_at else None,
            }
            for r in cb_requests
        ]
        attending = db.query(Doctor).filter(Doctor.department == "Cardiology").first()
        return {
            "care_setting": "INPATIENT",
            "patient": patient_out,
            "bed_id": patient.bed_id,
            "ward": "Ward 2",
            "fasting_restriction": bool(patient.fasting_restriction),
            "doctor": {
                "id": attending.id,
                "name": attending.name,
                "department": attending.department,
                "room_no": attending.room_no,
            }
            if attending
            else None,
            "active_bedside_requests": cb_outs,
            "carebridge_requests": cb_outs,
            "hardware_controller_status": {
                "device_id": ctrl.device_id,
                "link_status": ctrl.link_status,
                "battery_pct": ctrl.battery_pct,
                "rssi_dbm": ctrl.rssi_dbm,
                "last_seq": ctrl.last_seq,
                "last_heartbeat": ctrl.last_heartbeat.isoformat(),
            }
            if ctrl
            else None,
            "notifications": notif_outs,
            "visit_reports": report_outs,
            "published_reports": report_outs,
            "arrival_map": None,
            "outpatient_queue": None,
            "appointment": None,
        }

    # OUTPATIENT branch
    slot = (
        db.query(OpdSlot)
        .filter(
            OpdSlot.patient_id == patient.id,
            OpdSlot.status.in_(["IN_CONSULTATION", "BOOKED"]),
        )
        .order_by(OpdSlot.scheduled_at.asc())
        .first()
    )
    doctor = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first() if slot else None
    prep_checklist = (
        json.loads(getattr(slot, "prep_checklist_json", "{}") or "{}")
        if slot
        else {"fasting_done": False, "reports_ready": False, "wheelchair_needed": False}
    )
    journey_status = (getattr(slot, "journey_status", "AT_HOME") or "AT_HOME") if slot else "AT_HOME"
    swap_option = None
    if slot and journey_status == "HOLD_EMERGENCY" and doctor:
        peer = (
            db.query(Doctor)
            .filter(
                Doctor.department == doctor.department,
                Doctor.id != doctor.id,
                Doctor.status != "EMERGENCY_HOLD",
            )
            .order_by(Doctor.ewma_consult_mins.asc())
            .first()
        )
        if peer:
            peer_waiting = (
                db.query(OpdSlot)
                .filter(
                    OpdSlot.doctor_id == peer.id,
                    OpdSlot.status == "BOOKED",
                    OpdSlot.patient_id.isnot(None),
                )
                .count()
            )
            swap_option = {
                "doctor_id": peer.id,
                "doctor_name": peer.name,
                "room_no": peer.room_no,
                "est_wait_mins": round((peer_waiting + 1) * peer.ewma_consult_mins + peer.delay_mins),
            }

    travel_profile = {
        "location_label": patient.location_label,
        "travel_time_mins": patient.travel_time_mins,
        "travel_distance_km": patient.travel_distance_km,
        "traffic": patient.traffic_level,
    }
    leave_by_iso = slot.leave_by_ts.isoformat() if (slot and slot.leave_by_ts) else None
    slot_out = (
        {
            "id": slot.id,
            "doctor_id": slot.doctor_id,
            "slot_time": slot.slot_time,
            "status": slot.status,
            "visit_type": slot.visit_type,
            "queue_position": slot.queue_position,
            "estimated_wait_mins": slot.estimated_wait_mins,
            "leave_by_ts": leave_by_iso,
            "leave_home_window": slot.leave_home_window,
            "journey_status": journey_status,
            "prep_checklist": prep_checklist,
        }
        if slot
        else None
    )

    return {
        "care_setting": "OUTPATIENT",
        "patient": patient_out,
        "appointment": slot_out,
        "doctor": {
            "id": doctor.id,
            "name": doctor.name,
            "department": doctor.department,
            "room_no": doctor.room_no,
            "ewma_consult_mins": doctor.ewma_consult_mins,
            "status": doctor.status,
        }
        if doctor
        else None,
        "queue_position": slot.queue_position if slot else None,
        "estimated_wait_mins": slot.estimated_wait_mins if slot else None,
        "leave_by_ts": leave_by_iso,
        "travel_profile": travel_profile,
        "journey_status": journey_status,
        "prep_checklist": prep_checklist,
        "emergency_swap_option": swap_option,
        "arrival_map": {
            **travel_profile,
            "leave_by_ts": leave_by_iso,
            "journey_status": journey_status,
        },
        "outpatient_queue": {
            "queue_position": slot.queue_position if slot else None,
            "estimated_wait_mins": slot.estimated_wait_mins if slot else None,
            "doctor_name": doctor.name if doctor else None,
            "room_no": doctor.room_no if doctor else None,
        },
        "notifications": notif_outs,
        "visit_reports": report_outs,
        "published_reports": report_outs,
        "active_bedside_requests": [],
        "carebridge_requests": [],
    }


@router.post("/api/patient/{patient_id}/book-appointment")
async def book_patient_appointment(
    patient_id: str, req: BookAppointmentRequest = BookAppointmentRequest()
):
    return await action_book_appointment(
        None,
        patient_id=patient_id,
        department=req.department,
        doctor_id=req.doctor_id,
        visit_reason=req.notes or "",
        slot_id=req.slot_id,
        visit_type=req.visit_type,
        notes=req.notes,
        op_id=req.op_id,
    )


@router.post("/api/patient/{patient_id}/travel-profile")
async def update_travel_profile(patient_id: str, req: TravelProfileRequest):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        patient = resolve_patient(db, patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")

        multiplier = (
            1.0
            if req.traffic_adjusted
            else 1.0
            if req.traffic_level == "LIGHT"
            else 1.25
            if req.traffic_level == "MODERATE"
            else 1.6
        )
        adjusted_mins = max(5, round(req.travel_time_mins * multiplier))

        patient.location_label = req.location_label
        patient.travel_time_mins = adjusted_mins
        patient.travel_distance_km = req.travel_distance_km
        patient.traffic_level = req.traffic_level

        slot = (
            db.query(OpdSlot)
            .filter(OpdSlot.patient_id == patient.id, OpdSlot.status == "BOOKED")
            .order_by(OpdSlot.scheduled_at.asc())
            .first()
        )
        now = datetime.now(timezone.utc)
        if slot:
            doc = db.query(Doctor).filter(Doctor.id == slot.doctor_id).first()
            ahead = slot.queue_position or 1
            est_wait = round(
                ahead * (doc.ewma_consult_mins if doc else 11.4)
                + (doc.delay_mins if doc else 0)
            )
            leave_by = now + timedelta(minutes=max(0, est_wait - adjusted_mins))
            leave_str = leave_by.strftime("%H:%M")
            slot.estimated_wait_mins = est_wait
            slot.leave_by_ts = leave_by
            slot.leave_home_window = (
                f"{leave_str}-{(leave_by + timedelta(minutes=10)).strftime('%H:%M')}"
            )
            slot.calc_breakdown = (
                f"pace {(doc.ewma_consult_mins if doc else 11.4):.1f}m, {ahead} ahead -> +{est_wait}m; "
                f"route {req.location_label} ({adjusted_mins}m {req.traffic_level}); leave by {leave_str}"
            )
            slot.updated_at = now

        ev = append_event(
            db,
            actor="PATIENT_PORTAL",
            category="ONEVISIT",
            event_type="patient.updated",
            entity_type="PATIENT",
            entity_id=str(patient.id),
            op_id=req.op_id,
            payload={
                "location": req.location_label,
                "travel_time_mins": adjusted_mins,
                "traffic_level": req.traffic_level,
            },
        )
        db.commit()
        snap = await publish_mutation(db, ev, op_id=req.op_id)
        return {
            "ok": True,
            "travel_time_mins": adjusted_mins,
            "location_label": req.location_label,
            "snapshot": snap.model_dump(mode="json"),
        }


class JourneyActionRequest(BaseModel):
    op_id: Optional[str] = None
    action: Literal["ON_MY_WAY", "EN_ROUTE", "ARRIVED", "RUNNING_LATE", "SWAP_DOCTOR"]
    delay_mins: int = Field(default=15, ge=5, le=120)
    target_doctor_id: Optional[int] = None


class ChecklistRequest(BaseModel):
    op_id: Optional[str] = None
    fasting_done: bool = False
    reports_ready: bool = False
    wheelchair_needed: bool = False


@router.post("/api/patient/{patient_id}/journey-action")
async def patient_journey_action(patient_id: str, req: JourneyActionRequest):
    return await action_patient_journey(
        None,
        patient_id=patient_id,
        action=req.action,
        delay_mins=req.delay_mins,
        target_doctor_id=req.target_doctor_id,
        op_id=req.op_id,
    )


@router.post("/api/patient/{patient_id}/checklist")
async def update_prep_checklist(patient_id: str, req: ChecklistRequest):
    with write_transaction() as db:
        if req.op_id:
            dup = db.query(EventLog).filter(EventLog.op_id == req.op_id).first()
            if dup:
                return {
                    "ok": True,
                    "idempotent_replay": True,
                    "snapshot": build_snapshot(db).model_dump(mode="json"),
                }

        patient = resolve_patient(db, patient_id)
        if not patient:
            raise HTTPException(status_code=404, detail="Patient not found")

        slot = (
            db.query(OpdSlot)
            .filter(
                OpdSlot.patient_id == patient.id,
                OpdSlot.status.in_(["BOOKED", "IN_CONSULTATION"]),
            )
            .order_by(OpdSlot.scheduled_at.asc())
            .first()
        )
        if not slot and patient.bed_id is None:
            raise HTTPException(
                status_code=400,
                detail="No active OPD appointment found — book an appointment first",
            )
        now = datetime.now(timezone.utc)
        checklist_dict = {
            "fasting_done": req.fasting_done,
            "reports_ready": req.reports_ready,
            "wheelchair_needed": req.wheelchair_needed,
        }
        prev_wheelchair = False
        if slot:
            try:
                prev_data = json.loads(slot.prep_checklist_json or "{}")
                prev_wheelchair = bool(prev_data.get("wheelchair_needed", False))
            except Exception:
                prev_wheelchair = False
            slot.prep_checklist_json = json.dumps(checklist_dict, separators=(",", ":"))
            slot.updated_at = now

        # Auto-create CareBridge pickup task when wheelchair requested
        created_cb_id = None
        if req.wheelchair_needed and not prev_wheelchair:
            existing_gate_req = (
                db.query(AssistanceRequest)
                .filter(
                    AssistanceRequest.patient_id == patient.id,
                    AssistanceRequest.status != "RESOLVED",
                    AssistanceRequest.notes.like("OPD Gate%Wheelchair%"),
                )
                .first()
            )
            if not existing_gate_req:
                created_cb_id = f"cb-gate-{uuid.uuid4().hex[:8]}"
                db.add(
                    AssistanceRequest(
                        id=created_cb_id,
                        device_id="Patient_Portal",
                        patient_id=patient.id,
                        bed_id=patient.bed_id or "GATE",
                        request_type="POSITION",
                        source="CONSOLE",
                        assigned_role="ATTENDANT",
                        routed_reason="ATTENDANT",
                        status="DELIVERED",
                        retry_count=0,
                        received_late=False,
                        notes=f"OPD Gate · Wheelchair on Arrival (ETA {patient.travel_time_mins}m)",
                        created_at=now,
                    )
                )

        ev = append_event(
            db,
            actor="PATIENT_PORTAL",
            category="ONEVISIT",
            event_type="checklist.updated",
            entity_type="PATIENT",
            entity_id=str(patient.id),
            op_id=req.op_id,
            payload={
                "patient_id": patient.id,
                "checklist": checklist_dict,
                "wheelchair_carebridge_id": created_cb_id,
            },
        )
        db.commit()
        snap = await publish_mutation(
            db,
            ev,
            op_id=req.op_id,
            spark={
                "from": "Reception",
                "via": "Gateway",
                "to": "Backend",
                "severity": "INFO",
            },
        )
        return {
            "ok": True,
            "checklist": checklist_dict,
            "wheelchair_carebridge_id": created_cb_id,
            "snapshot": snap.model_dump(mode="json"),
        }
