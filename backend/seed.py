from datetime import datetime, timezone
from sqlalchemy.orm import Session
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


def seed_database(db: Session) -> None:
    if db.query(Doctor).count() > 0:
        return

    now = datetime.now(timezone.utc)

    # 4 Doctors across Cardiology, Orthopedics, General Medicine, Diagnostics
    doctors = [
        Doctor(
            name="Dr. Arvind Deshmukh",
            department="Cardiology",
            room_no="OPD 1",
            ewma_consult_mins=14.0,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Kavitha Nair",
            department="Orthopedics",
            room_no="OPD 2",
            ewma_consult_mins=12.0,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Rajesh Kulkarni",
            department="General Medicine",
            room_no="OPD 3",
            ewma_consult_mins=10.0,
            status="AVAILABLE",
            delay_mins=0,
        ),
        Doctor(
            name="Dr. Meenakshi Iyer",
            department="Diagnostics",
            room_no="Diagnostics Lab",
            ewma_consult_mins=8.0,
            status="AVAILABLE",
            delay_mins=0,
        ),
    ]
    db.add_all(doctors)
    db.flush()

    # 10 Patients: 4 Inpatients (Beds 101-104, Bed 102 fasting_restriction=True),
    # 3 OPD booked/active patients, 3 Waitlisted patients
    patients = [
        # Inpatient Beds 101-104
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
        ),
        Patient(
            uhid="UHID-BLR-1002",
            name="Lakshmi Narayanan",
            phone="+91-9845011202",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-4821-7741-9021",
            preferred_lang="hi",
            mobility_needs="Post-op NPO (Nil Per Oral)",
            fasting_restriction=True,
            bed_id="102",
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
        ),
        Patient(
            uhid="UHID-BLR-1004",
            name="Ananya Sharma",
            phone="+91-9845011204",
            shared_phone_flag=False,
            caregiver_verified=False,
            abha_id="91-6192-4410-1209",
            preferred_lang="en",
            mobility_needs="Independent",
            fasting_restriction=False,
            bed_id="104",
        ),
        # OPD & Lab active patients
        Patient(
            uhid="UHID-BLR-1005",
            name="Suresh Babu",
            phone="+91-9900123405",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-7102-8832-4410",
            preferred_lang="kn",
            mobility_needs="Senior citizen escort",
            fasting_restriction=False,
            bed_id=None,
        ),
        Patient(
            uhid="UHID-BLR-1006",
            name="Priya Menon",
            phone="+91-9900123406",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-3309-1124-9981",
            preferred_lang="en",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
        ),
        Patient(
            uhid="UHID-BLR-1007",
            name="Mohammed Farooq",
            phone="+91-9900123407",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-8812-5409-3312",
            preferred_lang="hi",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
        ),
        # Waitlisted patients (3)
        Patient(
            uhid="UHID-BLR-1008",
            name="Deepa Hegde",
            phone="+91-9740112208",
            shared_phone_flag=False,
            caregiver_verified=True,
            abha_id="91-2910-8871-4102",
            preferred_lang="kn",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
        ),
        Patient(
            uhid="UHID-BLR-1009",
            name="Karthik Reddy",
            phone="+91-9740112209",
            shared_phone_flag=True,
            caregiver_verified=True,
            abha_id="91-4401-6512-7721",
            preferred_lang="te",
            mobility_needs=None,
            fasting_restriction=False,
            bed_id=None,
        ),
        Patient(
            uhid="UHID-BLR-1010",
            name="Sunita Verma",
            phone="+91-9740112210",
            shared_phone_flag=False,
            caregiver_verified=False,
            abha_id=None,
            preferred_lang="hi",
            mobility_needs="Low-vision voice preference",
            fasting_restriction=False,
            bed_id=None,
        ),
    ]
    db.add_all(patients)
    db.flush()

    # 12 OPD slots across the 4 doctors
    slots = [
        # Cardiology (OPD 1)
        OpdSlot(
            doctor_id=doctors[0].id,
            patient_id=patients[4].id,
            slot_time="10:00",
            status="BOOKED",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="09:28 - 09:42",
            notes="Post-ECG follow-up",
        ),
        OpdSlot(
            doctor_id=doctors[0].id,
            patient_id=patients[5].id,
            slot_time="10:20",
            status="BOOKED",
            visit_type="NEW",
            version=1,
            leave_home_window="09:45 - 10:00",
            notes="Palpitation consult",
        ),
        OpdSlot(
            doctor_id=doctors[0].id,
            patient_id=None,
            slot_time="10:40",
            status="OPEN",
            visit_type="NEW",
            version=1,
            leave_home_window="10:05 - 10:20",
        ),
        OpdSlot(
            doctor_id=doctors[0].id,
            patient_id=None,
            slot_time="11:00",
            status="OPEN",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="10:25 - 10:40",
        ),
        # Orthopedics (OPD 2)
        OpdSlot(
            doctor_id=doctors[1].id,
            patient_id=patients[6].id,
            slot_time="10:15",
            status="BOOKED",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="09:45 - 09:58",
            notes="X-Ray review pending",
        ),
        OpdSlot(
            doctor_id=doctors[1].id,
            patient_id=None,
            slot_time="10:35",
            status="OPEN",
            visit_type="NEW",
            version=1,
            leave_home_window="10:05 - 10:18",
        ),
        OpdSlot(
            doctor_id=doctors[1].id,
            patient_id=None,
            slot_time="10:55",
            status="OPEN",
            visit_type="NEW",
            version=1,
            leave_home_window="10:25 - 10:38",
        ),
        # General Medicine (OPD 3)
        OpdSlot(
            doctor_id=doctors[2].id,
            patient_id=patients[4].id,
            slot_time="11:15",
            status="BOOKED",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="10:45 - 11:00",
            notes="Lipid & HbA1c review",
        ),
        OpdSlot(
            doctor_id=doctors[2].id,
            patient_id=None,
            slot_time="11:30",
            status="OPEN",
            visit_type="NEW",
            version=1,
            leave_home_window="11:00 - 11:15",
        ),
        OpdSlot(
            doctor_id=doctors[2].id,
            patient_id=None,
            slot_time="11:45",
            status="OPEN",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="11:15 - 11:30",
        ),
        # Diagnostics Lab
        OpdSlot(
            doctor_id=doctors[3].id,
            patient_id=patients[5].id,
            slot_time="09:45",
            status="COMPLETED",
            visit_type="FOLLOWUP",
            version=1,
            leave_home_window="09:15 - 09:30",
            notes="Fasting Lipid + Troponin panel",
        ),
        OpdSlot(
            doctor_id=doctors[3].id,
            patient_id=None,
            slot_time="11:20",
            status="OPEN",
            visit_type="NEW",
            version=1,
            leave_home_window="10:55 - 11:08",
        ),
    ]
    db.add_all(slots)
    db.flush()

    # 3 Waitlisted patients
    waitlist_entries = [
        WaitlistEntry(
            patient_id=patients[7].id,  # Deepa Hegde
            department="Cardiology",
            travel_time_mins=14,
            opted_in=True,
            priority_score=92,
            status="WAITING",
        ),
        WaitlistEntry(
            patient_id=patients[8].id,  # Karthik Reddy
            department="Orthopedics",
            travel_time_mins=18,
            opted_in=True,
            priority_score=85,
            status="WAITING",
        ),
        WaitlistEntry(
            patient_id=patients[9].id,  # Sunita Verma
            department="General Medicine",
            travel_time_mins=26,
            opted_in=True,
            priority_score=78,
            status="WAITING",
        ),
    ]
    db.add_all(waitlist_entries)

    # 2 Active lab orders
    lab_orders = [
        LabOrder(
            encounter_id="ENC-2026-881",
            patient_id=patients[4].id,  # Suresh Babu
            test_name="Troponin-I & Lipid Panel",
            status="SPECIMEN_RECEIVED",
            estimated_ready_mins=15,
        ),
        LabOrder(
            encounter_id="ENC-2026-882",
            patient_id=patients[6].id,  # Mohammed Farooq
            test_name="Digital Knee X-Ray + CRP",
            status="ORDERED",
            estimated_ready_mins=25,
        ),
    ]
    db.add_all(lab_orders)

    # Initial CareBridge request for realistic live board
    initial_req = AssistanceRequest(
        id="cb-seed-101-pos",
        patient_id=patients[0].id,
        bed_id="101",
        request_type="POSITION",
        source="VOICE",
        assigned_role="ATTENDANT",
        status="ACKNOWLEDGED",
        retry_count=0,
        notes="Voice request (kn): Elevate head of bed by 20 degrees",
        created_at=now,
        acked_at=now,
    )
    db.add(initial_req)

    # Device bindings: Patient_Controller_01 (Bed 102) and Ward_Gateway_01
    devices = [
        DeviceBinding(
            device_id="Patient_Controller_01",
            device_type="PATIENT_CONTROLLER",
            bed_id="102",
            patient_id=patients[1].id,
            battery_pct=94,
            link_status="ONLINE",
            mode="SIMULATED_HARDWARE_MODE",
            last_heartbeat=now,
        ),
        DeviceBinding(
            device_id="Ward_Gateway_01",
            device_type="WARD_GATEWAY",
            bed_id="WARD_STATION",
            patient_id=None,
            battery_pct=100,
            link_status="ONLINE",
            mode="SIMULATED_HARDWARE_MODE",
            last_heartbeat=now,
        ),
    ]
    db.add_all(devices)

    # System flags
    db.add_all(
        [
            SystemState(key="kill_ai_mode", value="false", updated_at=now),
            SystemState(key="system_mode", value="LISTENING", updated_at=now),
            SystemState(key="serial_mode", value="SIMULATED_HARDWARE_MODE", updated_at=now),
            SystemState(key="serial_port", value="", updated_at=now),
        ]
    )

    # Initial Audit Log
    db.add(
        AuditLog(
            timestamp=now,
            actor="SAATHI_KERNEL",
            category="SYSTEM",
            action="DATABASE_SEEDED",
            entity_type="HOSPITAL",
            entity_id="BLR-NORTH-01",
            details="Initialized 4 doctors, 12 OPD slots, 4 inpatient beds (Bed 102 NPO/Fasting), 3 waitlist, 2 lab orders.",
        )
    )
    db.commit()
