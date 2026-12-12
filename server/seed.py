import json
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session

from database import SCHEMA_VERSION
from events_store import append_event, set_flag
from models import (
    AssistanceRequest,
    DeviceBinding,
    Doctor,
    LabOrder,
    OneVisitException,
    OpdSlot,
    Patient,
    PatientBill,
    PatientNotification,
    ReceptionistSession,
    StaffSalary,
    StockItem,
    VisitReport,
    WaitlistEntry,
)


def _reconcile_demo_records(db: Session) -> None:
    """Guarantees dual demo patients & peer Cardiology specialist exist on pre-existing DBs."""
    now = datetime.now(timezone.utc)

    # Ensure primary Cardiology doctor matches DOC-01 (Dr. Kavitha Rao)
    doc1 = (
        db.query(Doctor)
        .filter(Doctor.department == "Cardiology", Doctor.room_no == "Consult 1")
        .first()
    )
    if doc1 and doc1.name == "Dr. Arvind Deshmukh":
        doc1.name = "Dr. Kavitha Rao"
        ortho = db.query(Doctor).filter(Doctor.department == "Orthopedics").first()
        if ortho and ortho.name == "Dr. Kavitha Nair":
            ortho.name = "Dr. Arvind Deshmukh"

    cardio_count = db.query(Doctor).filter(Doctor.department == "Cardiology").count()
    if cardio_count < 2:
        arjun = Doctor(
            name="Dr. Arjun Mehta",
            department="Cardiology",
            room_no="Consult 4",
            ewma_consult_mins=10.5,
            status="AVAILABLE",
            delay_mins=0,
        )
        db.add(arjun)
        db.flush()
        db.add(
            OpdSlot(
                doctor_id=arjun.id,
                patient_id=None,
                scheduled_at=now + timedelta(minutes=20),
                slot_time=(now + timedelta(minutes=20)).strftime("%H:%M"),
                status="OPEN",
                visit_type="NEW",
                version=1,
                owner="Open Pool",
                updated_at=now,
            )
        )

    # Ensure no inpatient Bed 104 row keeps the name Ananya Sharma from older seeds
    legacy_ananya = (
        db.query(Patient)
        .filter(Patient.name == "Ananya Sharma", Patient.uhid != "UH-2088")
        .first()
    )
    if legacy_ananya:
        legacy_ananya.name = "Lakshmi Narayanan"

    inpat = db.query(Patient).filter(Patient.uhid == "UH-2041").first()
    if not inpat:
        bed102 = db.query(Patient).filter(Patient.bed_id == "102").first()
        if bed102:
            bed102.uhid = "UH-2041"
            bed102.name = "Ramesh Kumar"
            bed102.fasting_restriction = True
            bed102.care_setting = "INPATIENT"
            inpat = bed102
        else:
            inpat = Patient(
                uhid="UH-2041",
                name="Ramesh Kumar",
                phone="+91-9845011202",
                shared_phone_flag=True,
                caregiver_verified=True,
                preferred_lang="hi",
                mobility_needs="Post-op NPO (Nil Per Oral)",
                fasting_restriction=True,
                bed_id="102",
                care_setting="INPATIENT",
                location_label="Ward 2 · Bed 102",
                travel_time_mins=0,
                travel_distance_km=0.0,
                traffic_level="LIGHT",
            )
            db.add(inpat)
            db.flush()
    else:
        inpat.bed_id = inpat.bed_id or "102"
        inpat.care_setting = "INPATIENT"
        inpat.fasting_restriction = True

    # Ensure Ramesh Kumar (Inpatient Bed 102) has no lingering at-home OPD slot
    inpat_slot = (
        db.query(OpdSlot)
        .filter(OpdSlot.patient_id == inpat.id, OpdSlot.status == "BOOKED")
        .first()
    )

    outpat = db.query(Patient).filter(Patient.uhid == "UH-2088").first()
    if not outpat:
        outpat = Patient(
            uhid="UH-2088",
            name="Ananya Sharma",
            phone="+91-9845099881",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-6192-4410-2088",
            preferred_lang="en",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Yelahanka New Town",
            travel_time_mins=24,
            travel_distance_km=6.2,
            traffic_level="MODERATE",
            allergies="None reported",
            blood_group="B+",
            clinical_summary="Outpatient cardiology follow-up; ECG & lipid panel review.",
        )
        db.add(outpat)
        db.flush()
    else:
        outpat.bed_id = None
        outpat.care_setting = "OUTPATIENT"

    active_outpat_slot = (
        db.query(OpdSlot)
        .filter(
            OpdSlot.patient_id == outpat.id,
            OpdSlot.status.in_(["BOOKED", "IN_CONSULTATION"]),
        )
        .first()
    )
    if not active_outpat_slot:
        target_doc = doc1 or db.query(Doctor).filter(Doctor.department == "Cardiology").first()
        if inpat_slot:
            inpat_slot.patient_id = outpat.id
            inpat_slot.journey_status = "AT_HOME"
            inpat_slot.notes = "Outpatient Yelahanka New Town · At Home"
        elif target_doc:
            sched = now + timedelta(minutes=26)
            db.add(
                OpdSlot(
                    doctor_id=target_doc.id,
                    patient_id=outpat.id,
                    scheduled_at=sched,
                    slot_time=sched.strftime("%H:%M"),
                    status="BOOKED",
                    visit_type="FOLLOWUP",
                    version=1,
                    leave_home_window=f"{(sched - timedelta(minutes=16)).strftime('%H:%M')}-{(sched - timedelta(minutes=6)).strftime('%H:%M')}",
                    calc_breakdown=f"pace {target_doc.ewma_consult_mins:.1f}m, 2 ahead -> +23m; route Yelahanka New Town (24m)",
                    owner="OneVisit Auto",
                    notes="Outpatient Yelahanka New Town · At Home",
                    queue_position=2,
                    estimated_wait_mins=23,
                    leave_by_ts=now + timedelta(minutes=4),
                    journey_status="AT_HOME",
                    updated_at=now,
                )
            )

    set_flag(db, "schema_version", SCHEMA_VERSION)
    db.commit()
    ensure_receptionist_sessions(db)


def ensure_receptionist_sessions(db: Session) -> None:
    """Seeds sample multilingual receptionist sessions & handoff cards idempotently."""
    if db.query(ReceptionistSession).count() > 0:
        return
    now = datetime.now(timezone.utc)
    ananya = db.query(Patient).filter(Patient.uhid == "UH-2088").first()
    ramesh = db.query(Patient).filter(Patient.uhid == "UH-2041").first()
    priya = db.query(Patient).filter(Patient.uhid == "UHID-BLR-1010").first()

    db.add_all(
        [
            ReceptionistSession(
                id="REC-101",
                patient_id=ananya.id if ananya else None,
                patient_name=ananya.name if ananya else "Ananya Sharma",
                masked_phone="+91-•••••9881",
                lang="HI+EN",
                state="NEEDS_HUMAN",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "RESCHEDULE_OR_HUMAN_DESK",
                        "department": "Cardiology",
                        "uhid": "UH-2088",
                        "traffic_delay_mins": 15,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "verify_patient(UH-2088)",
                        "human_handoff_requested",
                    ]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Outpatient asked to speak with reception coordinator about shifting Yelahanka arrival.",
                updated_at=now - timedelta(minutes=3),
            ),
            ReceptionistSession(
                id="REC-102",
                patient_id=priya.id if priya else None,
                patient_name=priya.name if priya else "Priya Menon",
                masked_phone="+91-•••••3406",
                lang="KN+EN",
                state="CONFIRMED",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "NEW_BOOKING",
                        "department": "Cardiology",
                        "doctor": "Dr. Kavitha Rao",
                        "fee_quoted_inr": 600,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "lookup_grounding_kb(Cardiology)",
                        "onevisit_book_atomic(confirmed)",
                    ]
                ),
                handoff_required=False,
                handoff_accepted=False,
                summary="Confirmed Cardiology OPD booking with grounded fee Rs 600 and ECG prep notes.",
                updated_at=now - timedelta(minutes=11),
            ),
            ReceptionistSession(
                id="REC-103",
                patient_id=ramesh.id if ramesh else None,
                patient_name=ramesh.name if ramesh else "Ramesh Kumar",
                masked_phone="+91-•••••1202",
                lang="HI",
                state="URGENT_HANDOFF",
                boundary="DETERMINISTIC_GATE",
                extracted_json=json.dumps(
                    {
                        "intent": "URGENT_HUMAN_BYPASS",
                        "categories": ["CHEST_PAIN"],
                        "llm_called": False,
                    }
                ),
                tool_trace_json=json.dumps(
                    ["layer2_safety_gate(TRIGGERED:CHEST_PAIN)", "bypass_llm", "alert_duty_nurse"]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Layer-2 safety gate bypassed LLM immediately for chest distress phrase; escalated to staff.",
                updated_at=now - timedelta(minutes=1),
            ),
        ]
    )
    db.commit()
    ensure_active_opd_queue(db)


def _ensure_patient(
    db: Session,
    *,
    uhid: str,
    name: str,
    phone: str,
    preferred_lang: str,
    location_label: str,
    travel_time_mins: int,
    travel_distance_km: float,
    traffic_level: str,
    clinical_summary: str,
) -> Patient:
    existing = db.query(Patient).filter(Patient.uhid == uhid).first()
    if existing:
        return existing
    pat = Patient(
        uhid=uhid,
        name=name,
        phone=phone,
        shared_phone_flag=False,
        caregiver_verified=True,
        preferred_lang=preferred_lang,
        mobility_needs="Independent",
        fasting_restriction=False,
        bed_id=None,
        care_setting="OUTPATIENT",
        location_label=location_label,
        travel_time_mins=travel_time_mins,
        travel_distance_km=travel_distance_km,
        traffic_level=traffic_level,
        allergies="None reported",
        blood_group="O+",
        clinical_summary=clinical_summary,
    )
    db.add(pat)
    db.flush()
    return pat


def ensure_active_opd_queue(db: Session) -> None:
    """Guarantees active BOOKED/ARRIVED/EN_ROUTE/AT_HOME queues for Dr. Kavitha Rao (4+) and Dr. Arjun Mehta (2)."""
    now = datetime.now(timezone.utc)
    waiting_statuses = ["BOOKED", "WAITING", "ARRIVED", "EN_ROUTE", "CONFIRMED"]

    kavitha = (
        db.query(Doctor).filter(Doctor.name == "Dr. Kavitha Rao").first()
        or db.query(Doctor).filter(Doctor.department == "Cardiology").order_by(Doctor.id.asc()).first()
    )
    arjun = db.query(Doctor).filter(Doctor.name == "Dr. Arjun Mehta").first()
    if not arjun:
        arjun = Doctor(
            name="Dr. Arjun Mehta",
            department="Cardiology",
            room_no="Consult 4",
            ewma_consult_mins=10.5,
            status="AVAILABLE",
            delay_mins=0,
        )
        db.add(arjun)
        db.flush()

    suresh = _ensure_patient(
        db,
        uhid="UHID-BLR-1009",
        name="Suresh Babu",
        phone="+91-9900123405",
        preferred_lang="kn",
        location_label="Hebbal",
        travel_time_mins=32,
        travel_distance_km=10.5,
        traffic_level="MODERATE",
        clinical_summary="Hypertension follow-up; Troponin-I panel ordered.",
    )
    farooq = _ensure_patient(
        db,
        uhid="UHID-BLR-1011",
        name="Mohammed Farooq",
        phone="+91-9900123407",
        preferred_lang="hi",
        location_label="Mahadevapura",
        travel_time_mins=38,
        travel_distance_km=14.8,
        traffic_level="MODERATE",
        clinical_summary="Cardiac clearance consult.",
    )
    ananya = _ensure_patient(
        db,
        uhid="UH-2088",
        name="Ananya Sharma",
        phone="+91-9845099881",
        preferred_lang="en",
        location_label="Yelahanka New Town",
        travel_time_mins=24,
        travel_distance_km=6.2,
        traffic_level="MODERATE",
        clinical_summary="Outpatient cardiology follow-up; ECG & lipid panel review.",
    )
    vikram = _ensure_patient(
        db,
        uhid="UHID-BLR-1015",
        name="Vikram Joshi",
        phone="+91-9845077315",
        preferred_lang="hi",
        location_label="Malleshwaram",
        travel_time_mins=22,
        travel_distance_km=7.4,
        traffic_level="LIGHT",
        clinical_summary="Lipid profile & BP medication review.",
    )
    meenakshi = _ensure_patient(
        db,
        uhid="UHID-BLR-1016",
        name="Meenakshi Sundaram",
        phone="+91-9845077316",
        preferred_lang="kn",
        location_label="RT Nagar",
        travel_time_mins=18,
        travel_distance_km=5.1,
        traffic_level="LIGHT",
        clinical_summary="Routine post-stress test follow-up.",
    )
    rohan = _ensure_patient(
        db,
        uhid="UHID-BLR-1017",
        name="Rohan Deshpande",
        phone="+91-9845077317",
        preferred_lang="en",
        location_label="Sahakarnagar",
        travel_time_mins=19,
        travel_distance_km=5.6,
        traffic_level="MODERATE",
        clinical_summary="Preventive cardiology screening.",
    )

    def _top_up(doc: Doctor, desired: list[tuple[Patient, str, int, str]]) -> None:
        existing_waiting = (
            db.query(OpdSlot)
            .filter(
                OpdSlot.doctor_id == doc.id,
                OpdSlot.status.in_(waiting_statuses),
                OpdSlot.patient_id.isnot(None),
            )
            .order_by(OpdSlot.scheduled_at.asc())
            .all()
        )
        existing_pat_ids = {s.patient_id for s in existing_waiting}
        next_pos = len(existing_waiting) + 1

        for pat, j_status, offset_mins, notes in desired:
            if len(existing_waiting) >= len(desired):
                break
            if pat.id in existing_pat_ids:
                continue
            sched = now + timedelta(minutes=offset_mins)
            est_wait = round(next_pos * doc.ewma_consult_mins)
            travel = pat.travel_time_mins or 24
            leave_by = now + timedelta(minutes=max(0, est_wait - travel))
            leave_str = leave_by.strftime("%H:%M")
            slot = OpdSlot(
                doctor_id=doc.id,
                patient_id=pat.id,
                scheduled_at=sched,
                slot_time=sched.strftime("%H:%M"),
                status="BOOKED",
                visit_type="FOLLOWUP",
                version=1,
                leave_home_window=f"{leave_str}-{(leave_by + timedelta(minutes=10)).strftime('%H:%M')}",
                calc_breakdown=(
                    f"pace {doc.ewma_consult_mins:.1f} min/patient, {next_pos} ahead -> +{est_wait} min; "
                    f"travel {travel} min ({pat.location_label}); leave by {leave_str}"
                ),
                owner="OneVisit Auto",
                notes=notes,
                queue_position=next_pos,
                estimated_wait_mins=est_wait,
                leave_by_ts=leave_by,
                journey_status=j_status,
                updated_at=now,
            )
            db.add(slot)
            existing_waiting.append(slot)
            existing_pat_ids.add(pat.id)
            next_pos += 1

    if kavitha:
        _top_up(
            kavitha,
            [
                (suresh, "ARRIVED", 10, "Checked in at Reception · Troponin review"),
                (farooq, "EN_ROUTE", 20, "En route from Mahadevapura · Cardiac clearance"),
                (ananya, "AT_HOME", 32, "Outpatient Yelahanka New Town · At Home"),
                (vikram, "AT_HOME", 44, "Outpatient Malleshwaram · At Home"),
            ],
        )

    if arjun:
        _top_up(
            arjun,
            [
                (meenakshi, "ARRIVED", 14, "Arrived at Consult 4 lounge"),
                (rohan, "AT_HOME", 28, "Outpatient Sahakarnagar · At Home"),
            ],
        )

    db.commit()
    ensure_receptionist_sessions(db)


def ensure_receptionist_sessions(db: Session) -> None:
    """Seeds sample multilingual receptionist sessions & handoff cards idempotently."""
    if db.query(ReceptionistSession).count() > 0:
        return
    now = datetime.now(timezone.utc)
    ananya = db.query(Patient).filter(Patient.uhid == "UH-2088").first()
    ramesh = db.query(Patient).filter(Patient.uhid == "UH-2041").first()
    priya = db.query(Patient).filter(Patient.uhid == "UHID-BLR-1010").first()

    db.add_all(
        [
            ReceptionistSession(
                id="REC-101",
                patient_id=ananya.id if ananya else None,
                patient_name=ananya.name if ananya else "Ananya Sharma",
                masked_phone="+91-•••••9881",
                lang="HI+EN",
                state="NEEDS_HUMAN",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "RESCHEDULE_OR_HUMAN_DESK",
                        "department": "Cardiology",
                        "uhid": "UH-2088",
                        "traffic_delay_mins": 15,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "verify_patient(UH-2088)",
                        "human_handoff_requested",
                    ]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Outpatient asked to speak with reception coordinator about shifting Yelahanka arrival.",
                updated_at=now - timedelta(minutes=3),
            ),
            ReceptionistSession(
                id="REC-102",
                patient_id=priya.id if priya else None,
                patient_name=priya.name if priya else "Priya Menon",
                masked_phone="+91-•••••3406",
                lang="KN+EN",
                state="CONFIRMED",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "NEW_BOOKING",
                        "department": "Cardiology",
                        "doctor": "Dr. Kavitha Rao",
                        "fee_quoted_inr": 600,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "lookup_grounding_kb(Cardiology)",
                        "onevisit_book_atomic(confirmed)",
                    ]
                ),
                handoff_required=False,
                handoff_accepted=False,
                summary="Confirmed Cardiology OPD booking with grounded fee Rs 600 and ECG prep notes.",
                updated_at=now - timedelta(minutes=11),
            ),
            ReceptionistSession(
                id="REC-103",
                patient_id=ramesh.id if ramesh else None,
                patient_name=ramesh.name if ramesh else "Ramesh Kumar",
                masked_phone="+91-•••••1202",
                lang="HI",
                state="URGENT_HANDOFF",
                boundary="DETERMINISTIC_GATE",
                extracted_json=json.dumps(
                    {
                        "intent": "URGENT_HUMAN_BYPASS",
                        "categories": ["CHEST_PAIN"],
                        "llm_called": False,
                    }
                ),
                tool_trace_json=json.dumps(
                    ["layer2_safety_gate(TRIGGERED:CHEST_PAIN)", "bypass_llm", "alert_duty_nurse"]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Layer-2 safety gate bypassed LLM immediately for chest distress phrase; escalated to staff.",
                updated_at=now - timedelta(minutes=1),
            ),
        ]
    )
    db.commit()
    ensure_finance_and_inventory(db)


def ensure_finance_and_inventory(db: Session) -> None:
    """Idempotently seeds hospital payroll, patient bills, and in-house stock SKUs."""
    now = datetime.now(timezone.utc)

    if db.query(StaffSalary).count() == 0:
        db.add_all(
            [
                StaffSalary(
                    staff_name="Dr. Kavitha Rao",
                    role="Doctor",
                    department="Cardiology",
                    base_salary_inr=240000,
                    bonus_inr=18000,
                    pay_period="Dec 2026",
                    status="PAID",
                    paid_at=now - timedelta(days=2),
                ),
                StaffSalary(
                    staff_name="Dr. Arjun Mehta",
                    role="Doctor",
                    department="Cardiology",
                    base_salary_inr=210000,
                    bonus_inr=12000,
                    pay_period="Dec 2026",
                    status="PENDING",
                ),
                StaffSalary(
                    staff_name="Nurse Priya Nair",
                    role="Nurse",
                    department="Operations",
                    base_salary_inr=58000,
                    bonus_inr=4500,
                    pay_period="Dec 2026",
                    status="PAID",
                    paid_at=now - timedelta(days=1),
                ),
                StaffSalary(
                    staff_name="Nurse Kavya S",
                    role="Nurse",
                    department="Ward 2",
                    base_salary_inr=52000,
                    bonus_inr=3000,
                    pay_period="Dec 2026",
                    status="PENDING",
                ),
                StaffSalary(
                    staff_name="Lab Tech Rohan D",
                    role="Technician",
                    department="Diagnostics",
                    base_salary_inr=44000,
                    bonus_inr=2500,
                    pay_period="Dec 2026",
                    status="PENDING",
                ),
                StaffSalary(
                    staff_name="ER Coordinator Meera K",
                    role="Admin",
                    department="Ward 2 & ER",
                    base_salary_inr=65000,
                    bonus_inr=5000,
                    pay_period="Dec 2026",
                    status="PROCESSING",
                ),
            ]
        )

    if db.query(PatientBill).count() == 0:
        def _pat(uhid: str, fallback_name: str) -> tuple[int, str, str]:
            p = db.query(Patient).filter(Patient.uhid == uhid).first()
            if p:
                return p.id, p.name, p.uhid
            any_p = db.query(Patient).order_by(Patient.id.asc()).first()
            return (any_p.id, fallback_name, uhid) if any_p else (1, fallback_name, uhid)

        ananya_id, ananya_name, ananya_uhid = _pat("UH-2088", "Ananya Sharma")
        ramesh_k_id, ramesh_k_name, ramesh_k_uhid = _pat("UH-2041", "Ramesh Kumar")
        ramesh_g_id, ramesh_g_name, ramesh_g_uhid = _pat("UHID-BLR-1001", "Ramesh Gowda")
        suresh_id, suresh_name, suresh_uhid = _pat("UHID-BLR-1009", "Suresh Babu")
        priya_id, priya_name, priya_uhid = _pat("UHID-BLR-1010", "Priya Menon")

        db.add_all(
            [
                PatientBill(
                    id="bill-uh2088",
                    patient_id=ananya_id,
                    patient_name=ananya_name,
                    uhid=ananya_uhid,
                    visit_type="OPD",
                    items_json=json.dumps(
                        [
                            {"label": "Cardiology OPD Consultation", "amount_inr": 600},
                            {"label": "12-Lead Digital ECG", "amount_inr": 450},
                        ]
                    ),
                    total_inr=1050,
                    paid_inr=0,
                    payment_method="UNPAID",
                    status="PENDING",
                    updated_at=now - timedelta(minutes=25),
                ),
                PatientBill(
                    id="bill-uh2041",
                    patient_id=ramesh_k_id,
                    patient_name=ramesh_k_name,
                    uhid=ramesh_k_uhid,
                    visit_type="INPATIENT",
                    items_json=json.dumps(
                        [
                            {"label": "Ward 2 Bed 102 Charges (2 Days)", "amount_inr": 4500},
                            {"label": "Telemetry & Nursing Supervision", "amount_inr": 3200},
                            {"label": "Troponin-I & Lipid Panel", "amount_inr": 1900},
                            {"label": "IV Fluids & Post-PCI Pharmacy", "amount_inr": 1600},
                        ]
                    ),
                    total_inr=11200,
                    paid_inr=6500,
                    payment_method="UPI",
                    status="PARTIAL",
                    updated_at=now - timedelta(hours=2),
                ),
                PatientBill(
                    id="bill-blr1001",
                    patient_id=ramesh_g_id,
                    patient_name=ramesh_g_name,
                    uhid=ramesh_g_uhid,
                    visit_type="INPATIENT",
                    items_json=json.dumps(
                        [
                            {"label": "Orthopedic Consult & Review", "amount_inr": 500},
                            {"label": "Ward Mobility & Dressing Kit", "amount_inr": 350},
                        ]
                    ),
                    total_inr=850,
                    paid_inr=850,
                    payment_method="UPI",
                    status="PAID",
                    updated_at=now - timedelta(hours=5),
                ),
                PatientBill(
                    id="bill-blr1009",
                    patient_id=suresh_id,
                    patient_name=suresh_name,
                    uhid=suresh_uhid,
                    visit_type="OPD",
                    items_json=json.dumps(
                        [
                            {"label": "Cardiology Follow-up", "amount_inr": 600},
                            {"label": "Troponin-I Fast-Track Panel", "amount_inr": 650},
                        ]
                    ),
                    total_inr=1250,
                    paid_inr=0,
                    payment_method="UNPAID",
                    status="PENDING",
                    updated_at=now - timedelta(minutes=40),
                ),
                PatientBill(
                    id="bill-blr1010",
                    patient_id=priya_id,
                    patient_name=priya_name,
                    uhid=priya_uhid,
                    visit_type="OPD",
                    items_json=json.dumps(
                        [{"label": "Cardiology Consultation", "amount_inr": 600}]
                    ),
                    total_inr=600,
                    paid_inr=600,
                    payment_method="CARD",
                    status="PAID",
                    updated_at=now - timedelta(hours=1),
                ),
            ]
        )

    if db.query(StockItem).count() == 0:
        db.add_all(
            [
                StockItem(
                    sku="SKU-PHM-101",
                    name="IV Normal Saline 500ml",
                    category="Pharmacy",
                    quantity_left=42,
                    unit="bottles",
                    min_threshold=15,
                    location="Central Pharmacy",
                    updated_at=now - timedelta(minutes=18),
                ),
                StockItem(
                    sku="SKU-PHM-102",
                    name="Paracetamol 500mg Strips",
                    category="Pharmacy",
                    quantity_left=85,
                    unit="strips",
                    min_threshold=25,
                    location="Central Pharmacy",
                    updated_at=now - timedelta(minutes=30),
                ),
                StockItem(
                    sku="SKU-ER-201",
                    name="Oxygen Cylinders B-Type",
                    category="ER & ICU",
                    quantity_left=3,
                    unit="cylinders",
                    min_threshold=8,
                    location="ER Bay 1",
                    updated_at=now - timedelta(minutes=9),
                ),
                StockItem(
                    sku="SKU-ER-202",
                    name="Cardiac ECG Electrodes",
                    category="ER & ICU",
                    quantity_left=0,
                    unit="packs",
                    min_threshold=10,
                    location="ER Bay 1",
                    updated_at=now - timedelta(minutes=4),
                ),
                StockItem(
                    sku="SKU-CON-301",
                    name="N95 Surgical Masks",
                    category="Consumables",
                    quantity_left=14,
                    unit="boxes",
                    min_threshold=20,
                    location="Ward 2 Store",
                    updated_at=now - timedelta(minutes=22),
                ),
                StockItem(
                    sku="SKU-CON-302",
                    name="Sterile Syringes 5ml",
                    category="Consumables",
                    quantity_left=120,
                    unit="packs",
                    min_threshold=30,
                    location="Central Pharmacy",
                    updated_at=now - timedelta(hours=1),
                ),
                StockItem(
                    sku="SKU-PHM-103",
                    name="Insulin Glargine Vials",
                    category="Pharmacy",
                    quantity_left=6,
                    unit="vials",
                    min_threshold=10,
                    location="Central Pharmacy",
                    updated_at=now - timedelta(minutes=14),
                ),
                StockItem(
                    sku="SKU-CON-303",
                    name="Surgical Gloves Box",
                    category="Consumables",
                    quantity_left=38,
                    unit="boxes",
                    min_threshold=15,
                    location="OPD Wing",
                    updated_at=now - timedelta(hours=2),
                ),
                StockItem(
                    sku="SKU-ER-203",
                    name="IV Cannula 20G",
                    category="ER & ICU",
                    quantity_left=55,
                    unit="packs",
                    min_threshold=20,
                    location="Ward 2 Store",
                    updated_at=now - timedelta(minutes=50),
                ),
                StockItem(
                    sku="SKU-WRD-401",
                    name="Ward Linen & Gown Kits",
                    category="Ward Supplies",
                    quantity_left=24,
                    unit="sets",
                    min_threshold=12,
                    location="Ward 2 Store",
                    updated_at=now - timedelta(hours=3),
                ),
            ]
        )

    db.commit()
    ensure_receptionist_sessions(db)


def ensure_receptionist_sessions(db: Session) -> None:
    """Seeds sample multilingual receptionist sessions & handoff cards idempotently."""
    if db.query(ReceptionistSession).count() > 0:
        return
    now = datetime.now(timezone.utc)
    ananya = db.query(Patient).filter(Patient.uhid == "UH-2088").first()
    ramesh = db.query(Patient).filter(Patient.uhid == "UH-2041").first()
    priya = db.query(Patient).filter(Patient.uhid == "UHID-BLR-1010").first()

    db.add_all(
        [
            ReceptionistSession(
                id="REC-101",
                patient_id=ananya.id if ananya else None,
                patient_name=ananya.name if ananya else "Ananya Sharma",
                masked_phone="+91-•••••9881",
                lang="HI+EN",
                state="NEEDS_HUMAN",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "RESCHEDULE_OR_HUMAN_DESK",
                        "department": "Cardiology",
                        "uhid": "UH-2088",
                        "traffic_delay_mins": 15,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "verify_patient(UH-2088)",
                        "human_handoff_requested",
                    ]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Outpatient asked to speak with reception coordinator about shifting Yelahanka arrival.",
                updated_at=now - timedelta(minutes=3),
            ),
            ReceptionistSession(
                id="REC-102",
                patient_id=priya.id if priya else None,
                patient_name=priya.name if priya else "Priya Menon",
                masked_phone="+91-•••••3406",
                lang="KN+EN",
                state="CONFIRMED",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "NEW_BOOKING",
                        "department": "Cardiology",
                        "doctor": "Dr. Kavitha Rao",
                        "fee_quoted_inr": 600,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "lookup_grounding_kb(Cardiology)",
                        "onevisit_book_atomic(confirmed)",
                    ]
                ),
                handoff_required=False,
                handoff_accepted=False,
                summary="Confirmed Cardiology OPD booking with grounded fee Rs 600 and ECG prep notes.",
                updated_at=now - timedelta(minutes=11),
            ),
            ReceptionistSession(
                id="REC-103",
                patient_id=ramesh.id if ramesh else None,
                patient_name=ramesh.name if ramesh else "Ramesh Kumar",
                masked_phone="+91-•••••1202",
                lang="HI",
                state="URGENT_HANDOFF",
                boundary="DETERMINISTIC_GATE",
                extracted_json=json.dumps(
                    {
                        "intent": "URGENT_HUMAN_BYPASS",
                        "categories": ["CHEST_PAIN"],
                        "llm_called": False,
                    }
                ),
                tool_trace_json=json.dumps(
                    ["layer2_safety_gate(TRIGGERED:CHEST_PAIN)", "bypass_llm", "alert_duty_nurse"]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Layer-2 safety gate bypassed LLM immediately for chest distress phrase; escalated to staff.",
                updated_at=now - timedelta(minutes=1),
            ),
        ]
    )
    db.commit()


def seed_database(db: Session) -> None:
    if db.query(Doctor).count() > 0:
        _reconcile_demo_records(db)
        return

    now = datetime.now(timezone.utc)

    doctors = [
        Doctor(
            name="Dr. Kavitha Rao",
            department="Cardiology",
            room_no="Consult 1",
            ewma_consult_mins=11.4,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Arvind Deshmukh",
            department="Orthopedics",
            room_no="Consult 2",
            ewma_consult_mins=12.6,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Rajesh Kulkarni",
            department="General Medicine",
            room_no="Consult 3",
            ewma_consult_mins=9.8,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Meenakshi Iyer",
            department="Diagnostics",
            room_no="Lab",
            ewma_consult_mins=8.0,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Arjun Mehta",
            department="Cardiology",
            room_no="Consult 4",
            ewma_consult_mins=10.5,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Sneha Rao",
            department="General Medicine",
            room_no="Consult 5",
            ewma_consult_mins=9.5,
            status="AVAILABLE",
            delay_mins=0,
        ),
    ]
    db.add_all(doctors)
    db.flush()

    # 8 Ward 2 Inpatients (Beds 101-108) + 6 OPD/Waitlist patients
    patients = [
        Patient(
            uhid="UHID-BLR-1001",
            name="Ramesh Gowda",
            phone="+91-9845011201",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-4821-1092-3310",
            preferred_lang="kn",
            mobility_needs="Wheelchair transfer",
            fasting_restriction=False,
            bed_id="101",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UH-2041",
            name="Ramesh Kumar",
            phone="+91-9845011202",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-4821-7741-9021",
            preferred_lang="hi",
            mobility_needs="Post-op NPO (Nil Per Oral)",
            fasting_restriction=True,
            bed_id="102",
            care_setting="INPATIENT",
            location_label="Ward 2 · Bed 102",
            travel_time_mins=0,
            travel_distance_km=0.0,
            traffic_level="LIGHT",
            allergies="Penicillin (mild rash)",
            blood_group="O+",
            clinical_summary="Post-angioplasty day 1 inpatient observation; strict NPO pre-echo.",
        ),
        Patient(
            uhid="UHID-BLR-1003",
            name="Venkatesh Rao",
            phone="+91-9845011203",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-5520-3319-8842",
            preferred_lang="te",
            mobility_needs="Walker assisted",
            fasting_restriction=False,
            bed_id="103",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1004",
            name="Lakshmi Narayanan",
            phone="+91-9845011204",
            shared_phone_flag=False,
            caregiver_verified=False,
            abha_id="91-6192-4410-1209",
            preferred_lang="en",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id="104",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1005",
            name="Basavaraj Patil",
            phone="+91-9845011205",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-7102-8832-1190",
            preferred_lang="kn",
            mobility_needs="Post-ortho elevation",
            fasting_restriction=False,
            bed_id="105",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1006",
            name="Meera Krishnan",
            phone="+91-9845011206",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-3309-1124-4421",
            preferred_lang="en",
            mobility_needs="Cardiac telemetry",
            fasting_restriction=False,
            bed_id="106",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1007",
            name="Abdul Rehman",
            phone="+91-9845011207",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-8812-5409-3312",
            preferred_lang="hi",
            mobility_needs="Diabetic monitoring",
            fasting_restriction=True,
            bed_id="107",
            care_setting="INPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1008",
            name="Padma Reddy",
            phone="+91-9845011208",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-2910-8871-9910",
            preferred_lang="te",
            mobility_needs="Fall-risk guardrail",
            fasting_restriction=False,
            bed_id="108",
            care_setting="INPATIENT",
        ),
        # OPD & Waitlist patients
        Patient(
            uhid="UHID-BLR-1009",
            name="Suresh Babu",
            phone="+91-9900123405",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-7102-8832-4410",
            preferred_lang="kn",
            mobility_needs="Senior citizen escort",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Hebbal",
            travel_time_mins=32,
            travel_distance_km=10.5,
            traffic_level="MODERATE",
            allergies="Sulfa drugs",
            blood_group="B+",
            clinical_summary="Hypertension follow-up; Troponin-I panel ordered.",
        ),
        Patient(
            uhid="UHID-BLR-1010",
            name="Priya Menon",
            phone="+91-9900123406",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-3309-1124-9981",
            preferred_lang="en",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Indiranagar",
            travel_time_mins=42,
            travel_distance_km=16.4,
            traffic_level="HEAVY",
            allergies="None reported",
            blood_group="A+",
            clinical_summary="Intermittent palpitations; Holter review.",
        ),
        Patient(
            uhid="UHID-BLR-1011",
            name="Mohammed Farooq",
            phone="+91-9900123407",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-8812-5409-3318",
            preferred_lang="hi",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Mahadevapura",
            travel_time_mins=38,
            travel_distance_km=14.8,
            traffic_level="MODERATE",
            allergies="None reported",
            blood_group="AB+",
            clinical_summary="Knee & cardiology clearance consult.",
        ),
        Patient(
            uhid="UHID-BLR-1012",
            name="Deepa Hegde",
            phone="+91-9740112208",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-2910-8871-4102",
            preferred_lang="kn",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1013",
            name="Karthik Reddy",
            phone="+91-9740112209",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-4401-6512-7721",
            preferred_lang="te",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
        ),
        Patient(
            uhid="UHID-BLR-1014",
            name="Sunita Verma",
            phone="+91-9740112210",
            shared_phone_flag=False,
            caregiver_verified=False,
            abha_id=None,
            preferred_lang="hi",
            mobility_needs="Low-vision voice preference",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
        ),
        Patient(
            uhid="UH-2088",
            name="Ananya Sharma",
            phone="+91-9845099881",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-6192-4410-2088",
            preferred_lang="en",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Yelahanka New Town",
            travel_time_mins=24,
            travel_distance_km=6.2,
            traffic_level="MODERATE",
            allergies="None reported",
            blood_group="B+",
            clinical_summary="Outpatient cardiology follow-up; ECG & lipid panel review.",
        ),
        Patient(
            uhid="UHID-BLR-1015",
            name="Vikram Joshi",
            phone="+91-9845077315",
            shared_phone_flag=False,
            caregiver_verified=True,
            preferred_lang="hi",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Malleshwaram",
            travel_time_mins=22,
            travel_distance_km=7.4,
            traffic_level="LIGHT",
            allergies="None reported",
            blood_group="O+",
            clinical_summary="Lipid profile & BP medication review.",
        ),
        Patient(
            uhid="UHID-BLR-1016",
            name="Meenakshi Sundaram",
            phone="+91-9845077316",
            shared_phone_flag=False,
            caregiver_verified=True,
            preferred_lang="kn",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="RT Nagar",
            travel_time_mins=18,
            travel_distance_km=5.1,
            traffic_level="LIGHT",
            allergies="None reported",
            blood_group="A+",
            clinical_summary="Routine post-stress test follow-up.",
        ),
        Patient(
            uhid="UHID-BLR-1017",
            name="Rohan Deshpande",
            phone="+91-9845077317",
            shared_phone_flag=False,
            caregiver_verified=True,
            preferred_lang="en",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id=None,
            care_setting="OUTPATIENT",
            location_label="Sahakarnagar",
            travel_time_mins=19,
            travel_distance_km=5.6,
            traffic_level="MODERATE",
            allergies="None reported",
            blood_group="B+",
            clinical_summary="Preventive cardiology screening.",
        ),
    ]
    db.add_all(patients)
    db.flush()

    def make_slot(
        doc_idx: int,
        pat_idx: int | None,
        offset_mins: int,
        status: str,
        visit_type: str,
        ahead: int,
        owner: str,
        notes: str | None = None,
        journey_status: str | None = None,
    ) -> OpdSlot:
        sched = now + timedelta(minutes=offset_mins)
        doc = doctors[doc_idx]
        est_wait = round(doc.ewma_consult_mins * ahead)
        expected_call = sched + timedelta(minutes=est_wait)
        win_start = (expected_call - timedelta(minutes=40)).strftime("%H:%M")
        win_end = (expected_call - timedelta(minutes=25)).strftime("%H:%M")
        resolved_journey = journey_status or (
            "IN_CONSULTATION"
            if status == "IN_CONSULTATION"
            else "COMPLETED"
            if status == "COMPLETED"
            else "AT_HOME"
        )
        return OpdSlot(
            doctor_id=doc.id,
            patient_id=patients[pat_idx].id if pat_idx is not None else None,
            scheduled_at=sched,
            slot_time=sched.strftime("%H:%M"),
            status=status,
            visit_type=visit_type,
            version=1,
            leave_home_window=f"{win_start}-{win_end}" if pat_idx is not None else None,
            calc_breakdown=(
                f"pace {doc.ewma_consult_mins:.1f} min/patient, {ahead} ahead -> +{est_wait} min; "
                f"travel 25-40 min; window {win_start}-{win_end}"
                if pat_idx is not None
                else f"pace {doc.ewma_consult_mins:.1f} min/patient, {ahead} ahead -> +{est_wait} min; open"
            ),
            owner=owner,
            notes=notes,
            called_at=(now - timedelta(minutes=6)) if status == "IN_CONSULTATION" else None,
            queue_position=ahead if status == "BOOKED" else (0 if status == "IN_CONSULTATION" else None),
            estimated_wait_mins=est_wait if status == "BOOKED" else 0,
            leave_by_ts=(now + timedelta(minutes=max(0, est_wait - patients[pat_idx].travel_time_mins))) if (pat_idx is not None and status == "BOOKED") else None,
            journey_status=resolved_journey,
            updated_at=now - timedelta(minutes=5),
        )

    slots = [
        # Consult 1 (Cardiology - Dr. Kavitha Rao): 1 IN_CONSULTATION + 4 active waiting (ARRIVED, EN_ROUTE, AT_HOME x2) + OPEN
        make_slot(0, 8, -18, "COMPLETED", "FOLLOWUP", 0, "Dr. Kavitha Rao", "Echo review complete", "COMPLETED"),
        make_slot(0, 9, -4, "IN_CONSULTATION", "NEW", 0, "OneVisit Auto", "Palpitation consult", "IN_CONSULTATION"),
        make_slot(0, 8, 10, "BOOKED", "FOLLOWUP", 1, "OneVisit Auto", "Checked in at Reception · Troponin review", "ARRIVED"),
        make_slot(0, 10, 20, "BOOKED", "NEW", 2, "OneVisit Auto", "En route from Mahadevapura · Cardiac clearance", "EN_ROUTE"),
        make_slot(0, 14, 32, "BOOKED", "FOLLOWUP", 3, "OneVisit Auto", "Outpatient Yelahanka New Town · At Home", "AT_HOME"),
        make_slot(0, 15, 44, "BOOKED", "FOLLOWUP", 4, "OneVisit Auto", "Outpatient Malleshwaram · At Home", "AT_HOME"),
        make_slot(0, None, 56, "OPEN", "FOLLOWUP", 5, "Open Pool"),
        # Consult 2 (Orthopedics)
        make_slot(1, 10, 12, "BOOKED", "FOLLOWUP", 1, "OneVisit Auto", "Knee X-ray review", "ARRIVED"),
        make_slot(1, 8, 30, "BOOKED", "NEW", 2, "OneVisit Auto", "Post-cast check", "AT_HOME"),
        make_slot(1, None, 48, "OPEN", "NEW", 3, "Open Pool"),
        # Consult 3 (General Medicine)
        make_slot(2, 9, 18, "BOOKED", "FOLLOWUP", 1, "OneVisit Auto", "HbA1c + Lipid review", "AT_HOME"),
        make_slot(2, None, 36, "OPEN", "NEW", 2, "Open Pool"),
        make_slot(2, None, 54, "OPEN", "FOLLOWUP", 2, "Open Pool"),
        # Lab Diagnostics
        make_slot(3, 8, -4, "BOOKED", "FOLLOWUP", 1, "Lab Desk", "Troponin-I blood draw", "ARRIVED"),
        # Consult 4 (Cardiology - Dr. Arjun Mehta): 2 active waiting (ARRIVED + AT_HOME) + OPEN
        make_slot(4, 16, 14, "BOOKED", "FOLLOWUP", 1, "OneVisit Auto", "Arrived at Consult 4 lounge", "ARRIVED"),
        make_slot(4, 17, 28, "BOOKED", "NEW", 2, "OneVisit Auto", "Outpatient Sahakarnagar · At Home", "AT_HOME"),
        make_slot(4, None, 42, "OPEN", "NEW", 3, "Open Pool"),
        # Consult 5 (General Medicine)
        make_slot(5, None, 24, "OPEN", "NEW", 0, "Open Pool"),
    ]
    db.add_all(slots)
    db.flush()

    waitlist_entries = [
        WaitlistEntry(
            patient_id=patients[11].id,  # Deepa Hegde
            department="Cardiology",
            travel_time_mins=14,
            opted_in=True,
            priority_score=94,
            status="WAITING",
        ),
        WaitlistEntry(
            patient_id=patients[12].id,  # Karthik Reddy
            department="Orthopedics",
            travel_time_mins=18,
            opted_in=True,
            priority_score=86,
            status="WAITING",
        ),
        WaitlistEntry(
            patient_id=patients[13].id,  # Sunita Verma
            department="General Medicine",
            travel_time_mins=26,
            opted_in=True,
            priority_score=78,
            status="WAITING",
        ),
    ]
    db.add_all(waitlist_entries)

    lab_orders = [
        LabOrder(
            encounter_id="ENC-2026-881",
            patient_id=patients[8].id,  # Suresh Babu
            test_name="Troponin-I & Lipid Panel",
            status="SPECIMEN_RECEIVED",
            estimated_ready_mins=12,
        ),
        LabOrder(
            encounter_id="ENC-2026-882",
            patient_id=patients[10].id,  # Mohammed Farooq
            test_name="Digital Knee X-Ray + CRP",
            status="ORDERED",
            estimated_ready_mins=22,
        ),
    ]
    db.add_all(lab_orders)
    db.flush()

    # Active OneVisit Exceptions relative to now()
    exceptions = [
        OneVisitException(
            id="exc-lab-boomerang-881",
            kind="LAB_BOOMERANG",
            severity="WARN",
            title="Lab Boomerang: Troponin-I near ready",
            summary="Suresh Babu (UHID-BLR-1009) specimen processing; fast-track Consult 1 review queued.",
            calc_breakdown="pace 11.4 min/patient, 2 ahead -> +23 min; specimen ETA 12 min; fast-track delta -11 min",
            patient_id=patients[8].id,
            doctor_id=doctors[0].id,
            slot_id=slots[2].id,
            lab_order_id=lab_orders[0].id,
            status="OPEN",
            owner="OneVisit Engine",
            created_at=now - timedelta(minutes=3),
        ),
        OneVisitException(
            id="exc-window-drift-1010",
            kind="WINDOW_DRIFT",
            severity="INFO",
            title="Window drift watch: Priya Menon",
            summary="Consult 1 EWMA shifted 11.0 -> 11.4 min/patient; Leave-Home window within 4 min tolerance.",
            calc_breakdown="pace 11.4 min/patient, 1 ahead -> +11 min; travel 25-40 min; drift +2 min",
            patient_id=patients[9].id,
            doctor_id=doctors[0].id,
            slot_id=slots[1].id,
            status="OPEN",
            owner="OPD Desk",
            created_at=now - timedelta(minutes=6),
        ),
    ]
    db.add_all(exceptions)

    # CareBridge requests relative to now() so SLA timers & Bed 102 NURSE NPO are active immediately
    cb_requests = [
        AssistanceRequest(
            id="cb-bed102-npo-water",
            device_id="Patient_Controller_01",
            device_seq=41,
            patient_id=patients[1].id,  # Bed 102 Ramesh Kumar (fasting_restriction=True)
            bed_id="102",
            request_type="WATER",
            source="PHYSICAL_BUTTON",
            assigned_role="NURSE",
            routed_reason="NURSE NPO",
            status="DELIVERED",
            retry_count=1,
            received_late=False,
            notes="Post-op NPO inpatient pressed Water button; overridden to NURSE",
            clinical_warning="FASTING_RESTRICTION_ACTIVE",
            created_at=now - timedelta(seconds=95),
        ),
        AssistanceRequest(
            id="cb-bed101-pos-ack",
            device_id="Patient_Controller_02",
            device_seq=18,
            patient_id=patients[0].id,
            bed_id="101",
            request_type="POSITION",
            source="VOICE",
            assigned_role="ATTENDANT",
            routed_reason="ATTENDANT",
            status="ACKNOWLEDGED",
            retry_count=0,
            received_late=False,
            ack_origin="gateway button",
            notes="Voice (kn): Elevate backrest 20 deg",
            created_at=now - timedelta(minutes=4, seconds=12),
            acked_at=now - timedelta(minutes=2, seconds=40),
        ),
        AssistanceRequest(
            id="cb-bed105-resolved",
            device_id="Patient_Controller_03",
            device_seq=9,
            patient_id=patients[4].id,
            bed_id="105",
            request_type="BATHROOM",
            source="PHYSICAL_BUTTON",
            assigned_role="ATTENDANT",
            routed_reason="ATTENDANT",
            status="RESOLVED",
            retry_count=0,
            received_late=False,
            ack_origin="console",
            notes="Assisted ambulation complete",
            created_at=now - timedelta(minutes=14),
            acked_at=now - timedelta(minutes=12, seconds=30),
            resolved_at=now - timedelta(minutes=8),
        ),
    ]
    db.add_all(cb_requests)

    # Devices
    devices = [
        DeviceBinding(
            device_id="Ward_Gateway_01",
            device_type="WARD_GATEWAY",
            bed_id="NURSE_STATION",
            patient_id=None,
            battery_pct=100,
            rssi_dbm=-42,
            last_seq=104,
            firmware_version="v2.4.1-gw",
            link_status="UP",
            transport="SIMULATED",
            buzzer_active=True,
            oled_line1="WARD 2 GATEWAY",
            oled_line2="USB:SIM ESP:UP",
            oled_line3="B102 WATER NPO!",
            packets_rx=248,
            packets_tx=241,
            crc_errors=0,
            last_heartbeat=now - timedelta(seconds=2),
        ),
        DeviceBinding(
            device_id="Patient_Controller_01",
            device_type="PATIENT_CONTROLLER",
            bed_id="102",
            patient_id=patients[1].id,
            battery_pct=92,
            rssi_dbm=-56,
            last_seq=41,
            firmware_version="v2.4.1-node",
            link_status="UP",
            transport="ESP-NOW",
            buzzer_active=False,
            oled_line1="BED 102 NPO",
            oled_line2="RAMESH KUMAR",
            oled_line3="WAIT NURSE ACK",
            packets_rx=82,
            packets_tx=84,
            crc_errors=0,
            last_heartbeat=now - timedelta(seconds=4),
        ),
        DeviceBinding(
            device_id="Patient_Controller_02",
            device_type="PATIENT_CONTROLLER",
            bed_id="101",
            patient_id=patients[0].id,
            battery_pct=87,
            rssi_dbm=-61,
            last_seq=18,
            firmware_version="v2.4.1-node",
            link_status="UP",
            transport="ESP-NOW",
            buzzer_active=False,
            oled_line1="BED 101",
            oled_line2="RAMESH G.",
            oled_line3="ACKED GW BTN",
            packets_rx=54,
            packets_tx=55,
            crc_errors=0,
            last_heartbeat=now - timedelta(seconds=6),
        ),
        DeviceBinding(
            device_id="Patient_Controller_03",
            device_type="PATIENT_CONTROLLER",
            bed_id="105",
            patient_id=patients[4].id,
            battery_pct=78,
            rssi_dbm=-67,
            last_seq=9,
            firmware_version="v2.4.0-node",
            link_status="UP",
            transport="ESP-NOW",
            buzzer_active=False,
            oled_line1="BED 105",
            oled_line2="BASAVARAJ P.",
            oled_line3="IDLE",
            packets_rx=31,
            packets_tx=31,
            crc_errors=1,
            last_heartbeat=now - timedelta(seconds=11),
        ),
    ]
    db.add_all(devices)

    # System flags
    set_flag(db, "cloud_ai_enabled", "true")
    set_flag(db, "agent_mode", "CAREBRIDGE_ALERT")
    set_flag(db, "serial_status", "UP")
    set_flag(db, "esp_now_status", "UP")
    set_flag(db, "voice_status", "UP")
    set_flag(db, "serial_port", "")
    set_flag(db, "build_hash", "saathi-cr26-9f4a2c")
    set_flag(db, "schema_version", SCHEMA_VERSION)
    set_flag(db, "cloud_failures_window", "[]")

    # Seed initial published rounds/OPD context & patient notifications
    sample_report = VisitReport(
        id="rep-seed-1002",
        appointment_id=None,
        patient_id=patients[1].id,  # Bed 102 Ramesh Kumar (Inpatient)
        doctor_id=doctors[0].id,
        doctor_name=doctors[0].name,
        chief_complaint="Post-angioplasty day-1 cardiac monitoring",
        clinical_notes="Vitals stable on ward telemetry. Maintain strict NPO until morning echocardiogram.",
        assessment_summary="Stable post-PCI recovery; repeat Troponin-I ordered prior to oral intake.",
        medications_json='[{"name":"Clopidogrel","dosage":"75mg","timing":"Once daily (morning)","duration":"30 days"},{"name":"Atorvastatin","dosage":"40mg","timing":"Once nightly","duration":"30 days"}]',
        care_instructions="Keep bed elevated 30 deg. Press bedside Water or Direct Nurse button for nurse-supervised hydration checks.",
        follow_up_date=(now + timedelta(days=7)).strftime("%Y-%m-%d"),
        ordered_labs_json='["Troponin-I & Lipid Panel"]',
        status="PUBLISHED",
        published_at=now - timedelta(minutes=25),
        updated_at=now - timedelta(minutes=25),
    )
    db.add(sample_report)

    outpatient_report = VisitReport(
        id="rep-seed-2088",
        appointment_id=slots[3].id,
        patient_id=patients[14].id,  # Ananya Sharma (Outpatient)
        doctor_id=doctors[0].id,
        doctor_name=doctors[0].name,
        chief_complaint="Routine cardiology follow-up & palpitations check",
        clinical_notes="Baseline ECG normal sinus rhythm. Lipid & fasting glucose review scheduled today.",
        assessment_summary="Stable outpatient cardiology review; bring prior diagnostic printouts.",
        medications_json='[{"name":"Rosuvastatin","dosage":"10mg","timing":"Once nightly","duration":"60 days"}]',
        care_instructions="Leave home during your recommended OneVisit window so waiting time stays under 10 minutes.",
        follow_up_date=(now + timedelta(days=30)).strftime("%Y-%m-%d"),
        ordered_labs_json='["Lipid Profile"]',
        status="PUBLISHED",
        published_at=now - timedelta(days=2),
        updated_at=now - timedelta(days=2),
    )
    db.add(outpatient_report)

    inpatient_notif = PatientNotification(
        id="notif-seed-1002",
        patient_id=patients[1].id,
        appointment_id=None,
        severity="WARN",
        category="CARE_UPDATE",
        title="Strict NPO Fasting Active · Ward 2 Bed 102",
        message="Morning rounds note: Please avoid drinking water without Nurse Meera K.'s check until echo clears.",
        is_read=False,
        created_at=now - timedelta(minutes=4),
    )
    db.add(inpatient_notif)

    outpatient_notif = PatientNotification(
        id="notif-seed-2088",
        patient_id=patients[14].id,
        appointment_id=slots[3].id,
        severity="INFO",
        category="QUEUE_MOVED",
        title="Cardiology OPD queued (#2 in line)",
        message=f"{doctors[0].name} (~{doctors[0].ewma_consult_mins:.0f}m pace). Route: Yelahanka (~24m drive).",
        is_read=False,
        created_at=now - timedelta(minutes=4),
    )
    db.add(outpatient_notif)

    # Hash-chained initial events
    append_event(
        db,
        actor="SAATHI_KERNEL",
        category="SYSTEM",
        event_type="system.seeded",
        entity_type="HOSPITAL",
        entity_id="WARD_2",
        payload={"doctors": 4, "beds": 8, "slots": len(slots), "waitlist": 3},
        ts_override=(now - timedelta(minutes=15)).isoformat(),
    )
    append_event(
        db,
        actor="Patient_Controller_01",
        category="CAREBRIDGE",
        event_type="carebridge.request.created",
        entity_type="ASSISTANCE_REQUEST",
        entity_id="cb-bed102-npo-water",
        payload={
            "bed_id": "102",
            "request_type": "WATER",
            "routed_reason": "NURSE NPO",
            "fasting_restriction": True,
        },
        ts_override=(now - timedelta(seconds=95)).isoformat(),
    )
    db.commit()
    ensure_receptionist_sessions(db)


def ensure_receptionist_sessions(db: Session) -> None:
    """Seeds sample multilingual receptionist sessions & handoff cards idempotently."""
    if db.query(ReceptionistSession).count() > 0:
        return
    now = datetime.now(timezone.utc)
    ananya = db.query(Patient).filter(Patient.uhid == "UH-2088").first()
    ramesh = db.query(Patient).filter(Patient.uhid == "UH-2041").first()
    priya = db.query(Patient).filter(Patient.uhid == "UHID-BLR-1010").first()

    db.add_all(
        [
            ReceptionistSession(
                id="REC-101",
                patient_id=ananya.id if ananya else None,
                patient_name=ananya.name if ananya else "Ananya Sharma",
                masked_phone="+91-•••••9881",
                lang="HI+EN",
                state="NEEDS_HUMAN",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "RESCHEDULE_OR_HUMAN_DESK",
                        "department": "Cardiology",
                        "uhid": "UH-2088",
                        "traffic_delay_mins": 15,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "verify_patient(UH-2088)",
                        "human_handoff_requested",
                    ]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Outpatient asked to speak with reception coordinator about shifting Yelahanka arrival.",
                updated_at=now - timedelta(minutes=3),
            ),
            ReceptionistSession(
                id="REC-102",
                patient_id=priya.id if priya else None,
                patient_name=priya.name if priya else "Priya Menon",
                masked_phone="+91-•••••3406",
                lang="KN+EN",
                state="CONFIRMED",
                boundary="CLOUD_AI",
                extracted_json=json.dumps(
                    {
                        "intent": "NEW_BOOKING",
                        "department": "Cardiology",
                        "doctor": "Dr. Kavitha Rao",
                        "fee_quoted_inr": 600,
                    }
                ),
                tool_trace_json=json.dumps(
                    [
                        "layer2_safety_gate(pass)",
                        "lookup_grounding_kb(Cardiology)",
                        "onevisit_book_atomic(confirmed)",
                    ]
                ),
                handoff_required=False,
                handoff_accepted=False,
                summary="Confirmed Cardiology OPD booking with grounded fee Rs 600 and ECG prep notes.",
                updated_at=now - timedelta(minutes=11),
            ),
            ReceptionistSession(
                id="REC-103",
                patient_id=ramesh.id if ramesh else None,
                patient_name=ramesh.name if ramesh else "Ramesh Kumar",
                masked_phone="+91-•••••1202",
                lang="HI",
                state="URGENT_HANDOFF",
                boundary="DETERMINISTIC_GATE",
                extracted_json=json.dumps(
                    {
                        "intent": "URGENT_HUMAN_BYPASS",
                        "categories": ["CHEST_PAIN"],
                        "llm_called": False,
                    }
                ),
                tool_trace_json=json.dumps(
                    ["layer2_safety_gate(TRIGGERED:CHEST_PAIN)", "bypass_llm", "alert_duty_nurse"]
                ),
                handoff_required=True,
                handoff_accepted=False,
                summary="Layer-2 safety gate bypassed LLM immediately for chest distress phrase; escalated to staff.",
                updated_at=now - timedelta(minutes=1),
            ),
        ]
    )
    db.commit()
    ensure_finance_and_inventory(db)
