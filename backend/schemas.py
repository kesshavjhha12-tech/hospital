from datetime import datetime
from typing import Literal, Optional, List, Any
from pydantic import BaseModel, Field


class BookAtomicRequest(BaseModel):
    slot_id: int
    patient_id: int
    visit_type: Literal["NEW", "FOLLOWUP", "LAB_BOOMERANG"] = "NEW"
    patient_travel_mins: int = Field(default=20, ge=0, le=240)
    expected_version: Optional[int] = None


class CancelAndSnipeRequest(BaseModel):
    slot_id: int
    reason: Optional[str] = "Patient requested cancellation"
    max_travel_window_mins: int = Field(default=35, ge=5, le=180)


class DoctorDelayRequest(BaseModel):
    doctor_id: int
    delay_mins: int = Field(default=20, ge=0, le=240)
    status: Literal["AVAILABLE", "DELAYED", "EMERGENCY_HOLD"] = "DELAYED"
    reason: Optional[str] = "Emergency consultation overrun"


class LabUpdateRequest(BaseModel):
    lab_order_id: int
    status: Literal["ORDERED", "SPECIMEN_RECEIVED", "REPORT_READY", "REVIEWED"]
    estimated_ready_mins: Optional[int] = None
    critical_finding: bool = False


class CareBridgeCreateRequest(BaseModel):
    request_id: Optional[str] = None
    bed_id: str
    patient_id: Optional[int] = None
    request_type: Literal[
        "DIRECT_NURSE_CALL", "WATER", "BATHROOM", "POSITION", "DISCOMFORT"
    ]
    source: Literal["PHYSICAL_BUTTON", "VOICE"] = "PHYSICAL_BUTTON"
    notes: Optional[str] = None


class CareBridgeActionRequest(BaseModel):
    actor: str = "Station_Nurse_Priya"
    notes: Optional[str] = None


class RebindBedRequest(BaseModel):
    device_id: str = "Patient_Controller_01"
    bed_id: str
    new_patient_id: Optional[int] = None
    uhid: Optional[str] = None
    actor: str = "Ward_Coordinator"


class SafetyIntentRequest(BaseModel):
    utterance: str
    patient_id: Optional[int] = None
    bed_id: Optional[str] = None
    lang: Literal["en", "hi", "kn", "te"] = "en"


class KillAiToggleRequest(BaseModel):
    enabled: bool
    actor: str = "Command_Operator"


class PatientOut(BaseModel):
    id: int
    uhid: str
    name: str
    phone: str
    shared_phone_flag: bool
    caregiver_verified: bool
    abha_id: Optional[str] = None
    preferred_lang: str
    mobility_needs: Optional[str] = None
    fasting_restriction: bool
    bed_id: Optional[str] = None

    model_config = {"from_attributes": True}


class DoctorOut(BaseModel):
    id: int
    name: str
    department: str
    room_no: str
    ewma_consult_mins: float
    status: str
    delay_mins: int

    model_config = {"from_attributes": True}


class OpdSlotOut(BaseModel):
    id: int
    doctor_id: int
    doctor_name: Optional[str] = None
    department: Optional[str] = None
    room_no: Optional[str] = None
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    patient_uhid: Optional[str] = None
    slot_time: str
    status: str
    visit_type: str
    version: int
    leave_home_window: Optional[str] = None
    notes: Optional[str] = None


class WaitlistOut(BaseModel):
    id: int
    patient_id: int
    patient_name: str
    patient_uhid: str
    preferred_lang: str
    department: str
    travel_time_mins: int
    opted_in: bool
    priority_score: int
    status: str


class LabOrderOut(BaseModel):
    id: int
    encounter_id: str
    patient_id: int
    patient_name: str
    patient_uhid: str
    test_name: str
    status: str
    estimated_ready_mins: int


class AssistanceRequestOut(BaseModel):
    id: str
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    patient_uhid: Optional[str] = None
    fasting_restriction: bool = False
    bed_id: str
    request_type: str
    source: str
    assigned_role: str
    status: str
    retry_count: int
    notes: Optional[str] = None
    clinical_warning: Optional[str] = None
    created_at: datetime
    acked_at: Optional[datetime] = None
    resolved_at: Optional[datetime] = None


class DeviceBindingOut(BaseModel):
    id: int
    device_id: str
    device_type: str
    bed_id: Optional[str] = None
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    battery_pct: int
    link_status: str
    mode: str
    last_heartbeat: datetime


class AuditLogOut(BaseModel):
    id: int
    timestamp: datetime
    actor: str
    category: str
    action: str
    entity_type: str
    entity_id: str
    details: Optional[str] = None


class SnapshotResponse(BaseModel):
    system_mode: str  # LISTENING / REPLANNING / CAREBRIDGE_ALERT / URGENT_OR_KILL_AI
    kill_ai_mode: bool
    serial_mode: str  # HARDWARE / SIMULATED_HARDWARE_MODE
    serial_port: Optional[str] = None
    patients: List[PatientOut]
    doctors: List[DoctorOut]
    opd_slots: List[OpdSlotOut]
    waitlist: List[WaitlistOut]
    lab_orders: List[LabOrderOut]
    assistance_requests: List[AssistanceRequestOut]
    device_bindings: List[DeviceBindingOut]
    audit_logs: List[AuditLogOut]
    last_event: Optional[dict[str, Any]] = None
