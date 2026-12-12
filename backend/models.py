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
)
from sqlalchemy.orm import relationship
from database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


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


class Doctor(Base):
    __tablename__ = "doctors"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    department = Column(String(64), nullable=False, index=True)
    room_no = Column(String(32), nullable=False)
    ewma_consult_mins = Column(Float, default=12.0, nullable=False)
    status = Column(String(24), default="AVAILABLE", nullable=False)  # AVAILABLE/DELAYED/EMERGENCY_HOLD
    delay_mins = Column(Integer, default=0, nullable=False)


class OpdSlot(Base):
    __tablename__ = "opd_slots"

    id = Column(Integer, primary_key=True, index=True)
    doctor_id = Column(Integer, ForeignKey("doctors.id"), nullable=False, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    slot_time = Column(String(32), nullable=False)  # e.g. "09:30" or ISO timestamp
    status = Column(String(24), default="OPEN", nullable=False, index=True)  # OPEN/BOOKED/CANCELLED/COMPLETED
    visit_type = Column(String(24), default="NEW", nullable=False)  # NEW/FOLLOWUP/LAB_BOOMERANG
    version = Column(Integer, default=1, nullable=False)
    leave_home_window = Column(String(64), nullable=True)
    notes = Column(String(256), nullable=True)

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
    status = Column(String(24), default="WAITING", nullable=False)  # WAITING/OFFERED/CONVERTED

    patient = relationship("Patient")


class LabOrder(Base):
    __tablename__ = "lab_orders"

    id = Column(Integer, primary_key=True, index=True)
    encounter_id = Column(String(48), nullable=False, index=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False, index=True)
    test_name = Column(String(120), nullable=False)
    status = Column(String(32), default="ORDERED", nullable=False)  # ORDERED/SPECIMEN_RECEIVED/REPORT_READY/REVIEWED
    estimated_ready_mins = Column(Integer, default=30, nullable=False)

    patient = relationship("Patient")


class AssistanceRequest(Base):
    __tablename__ = "assistance_requests"

    id = Column(String(64), primary_key=True, index=True)  # Persistent UUID
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True, index=True)
    bed_id = Column(String(16), nullable=False, index=True)
    request_type = Column(String(32), nullable=False)  # DIRECT_NURSE_CALL/WATER/BATHROOM/POSITION/DISCOMFORT
    source = Column(String(24), default="PHYSICAL_BUTTON", nullable=False)  # PHYSICAL_BUTTON/VOICE
    assigned_role = Column(String(24), default="ATTENDANT", nullable=False)  # NURSE/ATTENDANT
    status = Column(String(24), default="DELIVERED", nullable=False, index=True)  # DELIVERED/ACKNOWLEDGED/ESCALATED/RESOLVED
    retry_count = Column(Integer, default=0, nullable=False)
    notes = Column(String(512), nullable=True)
    clinical_warning = Column(String(128), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    acked_at = Column(DateTime(timezone=True), nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    patient = relationship("Patient")


class DeviceBinding(Base):
    __tablename__ = "device_bindings"

    id = Column(Integer, primary_key=True, index=True)
    device_id = Column(String(64), unique=True, nullable=False, index=True)
    device_type = Column(String(32), nullable=False)  # PATIENT_CONTROLLER/WARD_GATEWAY
    bed_id = Column(String(16), nullable=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=True)
    battery_pct = Column(Integer, default=100, nullable=False)
    link_status = Column(String(16), default="ONLINE", nullable=False)  # ONLINE/OFFLINE
    mode = Column(String(32), default="SIMULATED_HARDWARE_MODE", nullable=False)
    last_heartbeat = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    patient = relationship("Patient")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    timestamp = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    actor = Column(String(64), nullable=False)
    category = Column(String(32), nullable=False, index=True)
    action = Column(String(64), nullable=False)
    entity_type = Column(String(32), nullable=False)
    entity_id = Column(String(64), nullable=False)
    details = Column(Text, nullable=True)


class SystemState(Base):
    __tablename__ = "system_state"

    key = Column(String(64), primary_key=True)
    value = Column(String(512), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
