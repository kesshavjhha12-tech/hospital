from datetime import datetime
from typing import Any, Literal, Optional, List, Union
from pydantic import BaseModel, Field


class CareBridgeCreateRequest(BaseModel):
    op_id: Optional[str] = None
    request_id: Optional[str] = None
    device_id: Optional[str] = None
    device_seq: Optional[int] = None
    bed_id: str
    patient_id: Optional[int] = None
    request_type: Literal[
        "DIRECT_NURSE_CALL", "WATER", "BATHROOM", "POSITION", "DISCOMFORT"
    ]
    source: Literal["PHYSICAL_BUTTON", "VOICE", "CONSOLE"] = "PHYSICAL_BUTTON"
    received_late: bool = False
    notes: Optional[str] = None


class CareBridgeActionRequest(BaseModel):
    op_id: Optional[str] = None
    actor: str = "Nurse_Priya_W2"
    ack_origin: Literal["gateway button", "console"] = "console"
    reason: Optional[str] = None
    notes: Optional[str] = None


class CareBridgeRouteRequest(BaseModel):
    op_id: Optional[str] = None
    assigned_role: Literal["NURSE", "ATTENDANT"] = "NURSE"
    actor: str = "Nurse_Priya_W2"
    reason: str = "Manual nurse triage route"


class BookAtomicRequest(BaseModel):
    op_id: Optional[str] = None
    slot_id: int
    patient_id: int
    visit_type: Literal["NEW", "FOLLOWUP", "LAB_BOOMERANG"] = "NEW"
    patient_travel_min: int = Field(default=25, ge=5, le=180)
    patient_travel_max: int = Field(default=40, ge=5, le=240)
    expected_version: Optional[int] = None


class CancelAndSnipeRequest(BaseModel):
    op_id: Optional[str] = None
    slot_id: int
    reason: str = "Patient requested cancellation"
    max_travel_window_mins: int = Field(default=35, ge=5, le=180)


class DoctorDelayRequest(BaseModel):
    op_id: Optional[str] = None
    doctor_id: int
    delay_mins: int = Field(default=20, ge=0, le=240)
    status: Literal["AVAILABLE", "DELAYED", "EMERGENCY_HOLD"] = "DELAYED"
    reason: str = "Emergency consultation overrun"


class LabUpdateRequest(BaseModel):
    op_id: Optional[str] = None
    lab_order_id: int
    status: Literal["ORDERED", "SPECIMEN_RECEIVED", "REPORT_READY", "REVIEWED"]
    estimated_ready_mins: Optional[int] = None


class ExceptionActionRequest(BaseModel):
    op_id: Optional[str] = None
    actor: str = "OPD_Coordinator"
    reason: Optional[str] = None


class VoiceIntentRequest(BaseModel):
    op_id: Optional[str] = None
    session_id: Optional[str] = None
    utterance: str = ""
    patient_id: Optional[int] = None
    bed_id: Optional[str] = None
    lang: Literal["auto", "en", "hi", "kn", "te"] = "en"
    simulate_cloud_error: bool = False
    patient_name: Optional[str] = None
    uhid: Optional[str] = None
    phone: Optional[str] = None
    abha_id: Optional[str] = None
    caregiver_verified: bool = False
    mobility_needs: Optional[str] = None
    prep_acknowledged: bool = True
    target_department: Optional[str] = None
    asr_failed: bool = False
    senior_calm: bool = False


class VoiceTtsRequest(BaseModel):
    text: str
    lang: str = "en"
    senior_calm: bool = False


class VoiceStateRequest(BaseModel):
    listening: bool
    lang: str = "AUTO"


class VoiceExecuteRequest(BaseModel):
    transcript: str = ""
    actor_role: str = "ADMIN"
    actor_id: Optional[str] = None
    patient_id: Optional[Union[int, str]] = None
    doctor_id: Optional[Union[int, str]] = None
    lang_hint: str = "auto"
    speak_reply: bool = True
    op_id: Optional[str] = None


class SystemModeRequest(BaseModel):
    op_id: Optional[str] = None
    cloud_ai_enabled: bool
    actor: str = "Ward_Coordinator"


class RebindBedRequest(BaseModel):
    op_id: Optional[str] = None
    device_id: str = "Patient_Controller_01"
    bed_id: str
    new_patient_id: Optional[int] = None
    actor: str = "Ward_Coordinator"


class SimulateBacklogRequest(BaseModel):
    op_id: Optional[str] = None
    bed_id: str = "103"
    device_id: str = "Patient_Controller_03"
    request_type: Literal[
        "DIRECT_NURSE_CALL", "WATER", "BATHROOM", "POSITION", "DISCOMFORT"
    ] = "BATHROOM"


class EventOut(BaseModel):
    seq: int
    ts: str
    actor: str
    category: str
    event_type: str
    entity_type: str
    entity_id: str
    op_id: Optional[str] = None
    payload_json: str
    prev_hash: str
    row_hash: str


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
    care_setting: str = "OUTPATIENT"
    location_label: str = "Yelahanka"
    travel_time_mins: int = 24
    travel_distance_km: float = 6.2
    traffic_level: str = "MODERATE"
    allergies: Optional[str] = None
    blood_group: Optional[str] = None
    clinical_summary: Optional[str] = None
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
    doctor_name: str
    department: str
    room_no: str
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    patient_uhid: Optional[str] = None
    patient_lang: Optional[str] = None
    patient_care_setting: Optional[str] = None
    patient_bed_id: Optional[str] = None
    scheduled_at: str
    slot_time: str
    status: str
    visit_type: str
    version: int
    leave_home_window: Optional[str] = None
    calc_breakdown: Optional[str] = None
    owner: str
    notes: Optional[str] = None
    called_at: Optional[str] = None
    queue_position: Optional[int] = None
    estimated_wait_mins: Optional[int] = None
    leave_by_ts: Optional[str] = None
    journey_status: str = "AT_HOME"
    prep_checklist: dict[str, bool] = Field(
        default_factory=lambda: {
            "fasting_done": False,
            "reports_ready": False,
            "wheelchair_needed": False,
        }
    )
    eta_updated_at: Optional[str] = None
    updated_at: str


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
    ready_at: Optional[str] = None


class ExceptionOut(BaseModel):
    id: str
    kind: str
    severity: str
    title: str
    summary: str
    calc_breakdown: Optional[str] = None
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    patient_uhid: Optional[str] = None
    doctor_id: Optional[int] = None
    slot_id: Optional[int] = None
    lab_order_id: Optional[int] = None
    status: str
    dismiss_reason: Optional[str] = None
    owner: str
    created_at: str


class AssistanceRequestOut(BaseModel):
    id: str
    device_id: Optional[str] = None
    device_seq: Optional[int] = None
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    patient_uhid: Optional[str] = None
    patient_lang: Optional[str] = None
    fasting_restriction: bool = False
    bed_id: str
    request_type: str
    source: str
    assigned_role: str
    routed_reason: str
    status: str
    retry_count: int
    received_late: bool
    ack_origin: Optional[str] = None
    notes: Optional[str] = None
    clinical_warning: Optional[str] = None
    dismiss_reason: Optional[str] = None
    created_at: str
    acked_at: Optional[str] = None
    resolved_at: Optional[str] = None


class DeviceOut(BaseModel):
    id: int
    device_id: str
    device_type: str
    bed_id: Optional[str] = None
    patient_id: Optional[int] = None
    patient_name: Optional[str] = None
    battery_pct: int
    rssi_dbm: int
    last_seq: int
    firmware_version: str
    link_status: str
    transport: str
    buzzer_active: bool
    oled_line1: str
    oled_line2: str
    oled_line3: str
    packets_rx: int
    packets_tx: int
    crc_errors: int
    last_heartbeat: str


class VisitReportOut(BaseModel):
    id: str
    appointment_id: Optional[int] = None
    patient_id: int
    doctor_id: int
    doctor_name: str
    chief_complaint: str
    clinical_notes: str
    assessment_summary: str
    medications: List[dict[str, Any]] = Field(default_factory=list)
    care_instructions: str
    follow_up_date: Optional[str] = None
    ordered_labs: List[str] = Field(default_factory=list)
    status: str
    published_at: Optional[str] = None
    updated_at: str


class PatientNotificationOut(BaseModel):
    id: str
    patient_id: int
    appointment_id: Optional[int] = None
    severity: str
    category: str
    title: str
    message: str
    alt_doctor_id: Optional[int] = None
    alt_doctor_name: Optional[str] = None
    alt_wait_mins: Optional[int] = None
    is_read: bool
    created_at: str


class EmergencyCaseOut(BaseModel):
    id: str
    case_code: str
    department: str
    severity: str
    er_bay: str
    brief_note: str
    assigned_doctor_id: int
    assigned_doctor_name: str
    assignment_reason: str
    status: str
    created_at: str
    accepted_at: Optional[str] = None
    resolved_at: Optional[str] = None


class SnapshotOut(BaseModel):
    server_now: str
    latest_seq: int
    last_event_ts: Optional[str] = None
    chain_intact: bool
    build_hash: str
    cloud_ai_enabled: bool
    agent_mode: str
    links: dict[str, str]
    serial_port: Optional[str] = None
    patients: List[PatientOut]
    doctors: List[DoctorOut]
    opd_slots: List[OpdSlotOut]
    waitlist: List[WaitlistOut]
    lab_orders: List[LabOrderOut]
    exceptions: List[ExceptionOut]
    assistance_requests: List[AssistanceRequestOut]
    devices: List[DeviceOut]
    events: List[EventOut]
    visit_reports: List[VisitReportOut] = Field(default_factory=list)
    patient_notifications: List[PatientNotificationOut] = Field(default_factory=list)
    emergency_cases: List[EmergencyCaseOut] = Field(default_factory=list)
