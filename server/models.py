from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class EventLog(Base):
    __tablename__ = "events"

    seq = Column(Integer, primary_key=True, autoincrement=False)
    ts = Column(String(48), nullable=False, index=True)
    actor = Column(String(64), nullable=False)
    category = Column(String(32), nullable=False, index=True)
    event_type = Column(String(64), nullable=False, index=True)
    entity_type = Column(String(32), nullable=False)
    entity_id = Column(String(64), nullable=False)
    op_id = Column(String(64), nullable=True, unique=True, index=True)
    payload_json = Column(Text, nullable=False)
    prev_hash = Column(String(64), nullable=False)
    row_hash = Column(String(64), nullable=False)


class Patient(Base):
    __tablename__ = "patients"

    id = Column(Integer, primary_key=True, index=True)
    uhid = Column(String(32), unique=True, nullable=False, index=True)
    name = Column(String(120), nullable=False)
    phone = Column(String(24), nullable=False)
    shared_phone_flag = Column(Boolean, default=False, nullable=False)
    caregiver_verified = Column(Boolean, default=False, nullable=False)
    abha_id = Column(String(48), nullable=True)
    preferred_lang = Column(String(8), default="en", nullable=False)  # en/hi/kn/te
    mobility_needs = Column(String(120), nullable=True)
    fasting_restriction = Column(Boolean, default=False, nullable=False)
    bed_id = Column(String(16), nullable=True, index=True)
    care_setting = Column(String(16), default="OUTPATIENT", nullable=False)
    location_label = Column(String(64), default="Yelahanka", nullable=False)
    travel_time_mins = Column(Integer, default=24, nullable=False)
    travel_distance_km = Column(Float, default=6.2, nullable=False)
    traffic_level = Column(String(16), default="MODERATE", nullable=False)
    allergies = Column(String(256), nullable=True)
    blood_group = Column(String(12), nullable=True)
    clinical_summary = Column(Text, nullable=True)


class Doctor(Base):
    __tablename__ = "doctors"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    department = Column(String(64), nullable=False, index=True)
    room_no = Column(String(32), nullable=False)
    ewma_consult_mins = Column(Float, default=11.4, nullable=False)
    status = Column(String(24), default="AVAILABLE", nullable=False)
    delay_mins = Column(Integer, default=0, nullable=False)


class OpdSlot(Base):
    __tablename__ = "opd_slots"

    id = Column(Integer, primary_key=True, index=True)
    doctor_id = Column(Integer, ForeignKey("doctors.id"), nullable=False, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    scheduled_at = Column(DateTime(timezone=True), nullable=False)
    slot_time = Column(String(16), nullable=False)
    status = Column(String(24), default="OPEN", nullable=False, index=True)
    visit_type = Column(String(24), default="NEW", nullable=False)
    version = Column(Integer, default=1, nullable=False)
    leave_home_window = Column(String(64), nullable=True)
    calc_breakdown = Column(String(256), nullable=True)
    owner = Column(String(64), default="OneVisit Auto", nullable=False)
    notes = Column(String(256), nullable=True)
    called_at = Column(DateTime(timezone=True), nullable=True)
    queue_position = Column(Integer, nullable=True)
    estimated_wait_mins = Column(Integer, nullable=True)
    leave_by_ts = Column(DateTime(timezone=True), nullable=True)
    journey_status = Column(String(24), default="AT_HOME", nullable=False)
    prep_checklist_json = Column(
        Text,
        default='{"fasting_done":false,"reports_ready":false,"wheelchair_needed":false}',
        nullable=False,
    )
    eta_updated_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    doctor = relationship("Doctor")
    patient = relationship("Patient")


class WaitlistEntry(Base):
    __tablename__ = "waitlist"

    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    department = Column(String(64), nullable=False, index=True)
    travel_time_mins = Column(Integer, nullable=False)
    opted_in = Column(Boolean, default=True, nullable=False)
    priority_score = Column(Integer, default=50, nullable=False)
    status = Column(String(24), default="WAITING", nullable=False)

    patient = relationship("Patient")


class LabOrder(Base):
    __tablename__ = "lab_orders"

    id = Column(Integer, primary_key=True, index=True)
    encounter_id = Column(String(48), nullable=False, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    test_name = Column(String(120), nullable=False)
    status = Column(String(32), default="ORDERED", nullable=False)
    estimated_ready_mins = Column(Integer, default=30, nullable=False)
    ready_at = Column(DateTime(timezone=True), nullable=True)

    patient = relationship("Patient")


class OneVisitException(Base):
    __tablename__ = "onevisit_exceptions"

    id = Column(String(64), primary_key=True)
    kind = Column(String(32), nullable=False)  # URGENT_BYPASS/LAB_BOOMERANG/WINDOW_DRIFT/WAITLIST_FILL
    severity = Column(String(16), nullable=False)  # CRIT/WARN/INFO/OK
    title = Column(String(160), nullable=False)
    summary = Column(String(320), nullable=False)
    calc_breakdown = Column(String(320), nullable=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True)
    doctor_id = Column(Integer, ForeignKey("doctors.id"), nullable=True)
    slot_id = Column(Integer, ForeignKey("opd_slots.id"), nullable=True)
    lab_order_id = Column(Integer, ForeignKey("lab_orders.id"), nullable=True)
    status = Column(String(24), default="OPEN", nullable=False)  # OPEN/ACCEPTED/DISMISSED
    dismiss_reason = Column(String(160), nullable=True)
    owner = Column(String(64), default="OPD Desk", nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")
    doctor = relationship("Doctor")


class AssistanceRequest(Base):
    __tablename__ = "assistance_requests"
    __table_args__ = (
        UniqueConstraint("device_id", "device_seq", name="uq_device_seq"),
    )

    id = Column(String(64), primary_key=True, index=True)
    device_id = Column(String(64), nullable=True, index=True)
    device_seq = Column(Integer, nullable=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    bed_id = Column(String(16), nullable=False, index=True)
    request_type = Column(String(32), nullable=False)
    source = Column(String(24), default="PHYSICAL_BUTTON", nullable=False)
    assigned_role = Column(String(24), default="ATTENDANT", nullable=False)
    routed_reason = Column(String(64), default="ATTENDANT", nullable=False)
    status = Column(String(24), default="DELIVERED", nullable=False, index=True)
    retry_count = Column(Integer, default=0, nullable=False)
    received_late = Column(Boolean, default=False, nullable=False)
    ack_origin = Column(String(32), nullable=True)  # gateway button | console
    notes = Column(String(512), nullable=True)
    clinical_warning = Column(String(128), nullable=True)
    dismiss_reason = Column(String(160), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    acked_at = Column(DateTime(timezone=True), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    patient = relationship("Patient")


class DeviceBinding(Base):
    __tablename__ = "devices"

    id = Column(Integer, primary_key=True, index=True)
    device_id = Column(String(64), unique=True, nullable=False, index=True)
    device_type = Column(String(32), nullable=False)  # PATIENT_CONTROLLER/WARD_GATEWAY
    bed_id = Column(String(16), nullable=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True)
    battery_pct = Column(Integer, default=100, nullable=False)
    rssi_dbm = Column(Integer, default=-54, nullable=False)
    last_seq = Column(Integer, default=0, nullable=False)
    firmware_version = Column(String(24), default="v2.4.1-ward2", nullable=False)
    link_status = Column(String(16), default="UP", nullable=False)  # UP/DEGRADED/DOWN
    transport = Column(String(24), default="SIMULATED", nullable=False)
    buzzer_active = Column(Boolean, default=False, nullable=False)
    oled_line1 = Column(String(32), default="WARD 2 GATEWAY", nullable=False)
    oled_line2 = Column(String(32), default="LINK: UP  CH:06", nullable=False)
    oled_line3 = Column(String(32), default="BED102: WATER NPO", nullable=False)
    packets_rx = Column(Integer, default=142, nullable=False)
    packets_tx = Column(Integer, default=138, nullable=False)
    crc_errors = Column(Integer, default=0, nullable=False)
    last_heartbeat = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")


class SystemState(Base):
    __tablename__ = "system_state"

    key = Column(String(64), primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class VisitReport(Base):
    __tablename__ = "visit_reports"

    id = Column(String(64), primary_key=True)
    appointment_id = Column(Integer, ForeignKey("opd_slots.id"), nullable=True, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    doctor_id = Column(Integer, ForeignKey("doctors.id"), nullable=False, index=True)
    doctor_name = Column(String(120), nullable=False)
    chief_complaint = Column(String(256), default="", nullable=False)
    clinical_notes = Column(Text, default="", nullable=False)
    assessment_summary = Column(Text, default="", nullable=False)
    medications_json = Column(Text, default="[]", nullable=False)
    care_instructions = Column(Text, default="", nullable=False)
    follow_up_date = Column(String(32), nullable=True)
    ordered_labs_json = Column(Text, default="[]", nullable=False)
    status = Column(String(24), default="DRAFT", nullable=False, index=True)
    published_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")
    doctor = relationship("Doctor")


class PatientNotification(Base):
    __tablename__ = "patient_notifications"

    id = Column(String(64), primary_key=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    appointment_id = Column(Integer, ForeignKey("opd_slots.id"), nullable=True)
    severity = Column(String(16), default="INFO", nullable=False)
    category = Column(String(32), default="QUEUE_MOVED", nullable=False)
    title = Column(String(160), nullable=False)
    message = Column(String(400), nullable=False)
    alt_doctor_id = Column(Integer, nullable=True)
    alt_doctor_name = Column(String(120), nullable=True)
    alt_wait_mins = Column(Integer, nullable=True)
    is_read = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")


class EmergencyCase(Base):
    __tablename__ = "emergency_cases"

    id = Column(String(64), primary_key=True)
    case_code = Column(String(24), nullable=False)
    department = Column(String(64), nullable=False)
    severity = Column(String(16), default="CRIT", nullable=False)
    er_bay = Column(String(32), default="ER Bay 1", nullable=False)
    brief_note = Column(String(320), nullable=False)
    assigned_doctor_id = Column(Integer, ForeignKey("doctors.id"), nullable=False)
    assigned_doctor_name = Column(String(120), nullable=False)
    assignment_reason = Column(String(160), nullable=False)
    status = Column(String(24), default="DISPATCHED", nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    accepted_at = Column(DateTime(timezone=True), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    assigned_doctor = relationship("Doctor")


class StaffSalary(Base):
    __tablename__ = "staff_salaries"

    id = Column(Integer, primary_key=True, index=True)
    staff_name = Column(String(120), nullable=False)
    role = Column(String(32), nullable=False)
    department = Column(String(64), nullable=False)
    base_salary_inr = Column(Integer, nullable=False)
    bonus_inr = Column(Integer, default=0, nullable=False)
    pay_period = Column(String(32), default="Dec 2026", nullable=False)
    status = Column(String(24), default="PENDING", nullable=False)
    paid_at = Column(DateTime(timezone=True), nullable=True)


class PatientBill(Base):
    __tablename__ = "patient_bills"

    id = Column(String(64), primary_key=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    patient_name = Column(String(120), nullable=False)
    uhid = Column(String(32), nullable=False, index=True)
    visit_type = Column(String(24), default="OPD", nullable=False)
    items_json = Column(Text, default="[]", nullable=False)
    total_inr = Column(Integer, default=0, nullable=False)
    paid_inr = Column(Integer, default=0, nullable=False)
    payment_method = Column(String(24), default="UNPAID", nullable=False)
    status = Column(String(24), default="PENDING", nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")


class StockItem(Base):
    __tablename__ = "stock_items"

    id = Column(Integer, primary_key=True, index=True)
    sku = Column(String(48), unique=True, nullable=False, index=True)
    name = Column(String(140), nullable=False)
    category = Column(String(48), nullable=False)
    quantity_left = Column(Integer, default=0, nullable=False)
    unit = Column(String(24), default="packs", nullable=False)
    min_threshold = Column(Integer, default=10, nullable=False)
    location = Column(String(64), default="Central Pharmacy", nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class ReceptionistSession(Base):
    __tablename__ = "receptionist_sessions"

    id = Column(String(64), primary_key=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    patient_name = Column(String(120), default="Caller", nullable=False)
    masked_phone = Column(String(32), default="+91-•••••0000", nullable=False)
    lang = Column(String(16), default="EN", nullable=False)
    state = Column(String(32), default="COLLECTING", nullable=False)
    boundary = Column(String(32), default="DETERMINISTIC_GATE", nullable=False)
    extracted_json = Column(Text, default="{}", nullable=False)
    tool_trace_json = Column(Text, default="[]", nullable=False)
    handoff_required = Column(Boolean, default=False, nullable=False)
    handoff_accepted = Column(Boolean, default=False, nullable=False)
    accepted_by = Column(String(64), nullable=True)
    follow_up_interval = Column(String(16), nullable=True)
    summary = Column(String(320), default="", nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
