export type SystemMode =
  | "LISTENING"
  | "REPLANNING"
  | "CAREBRIDGE_ALERT"
  | "URGENT_OR_KILL_AI";

export interface Patient {
  id: number;
  uhid: string;
  name: string;
  phone: string;
  shared_phone_flag: boolean;
  caregiver_verified: boolean;
  abha_id: string | null;
  preferred_lang: "en" | "hi" | "kn" | "te";
  mobility_needs: string | null;
  fasting_restriction: boolean;
  bed_id: string | null;
}

export interface Doctor {
  id: number;
  name: string;
  department: string;
  room_no: string;
  ewma_consult_mins: number;
  status: "AVAILABLE" | "DELAYED" | "EMERGENCY_HOLD";
  delay_mins: number;
}

export interface OpdSlot {
  id: number;
  doctor_id: number;
  doctor_name: string | null;
  department: string | null;
  room_no: string | null;
  patient_id: number | null;
  patient_name: string | null;
  patient_uhid: string | null;
  slot_time: string;
  status: "OPEN" | "BOOKED" | "CANCELLED" | "COMPLETED";
  visit_type: "NEW" | "FOLLOWUP" | "LAB_BOOMERANG";
  version: number;
  leave_home_window: string | null;
  notes: string | null;
}

export interface WaitlistEntry {
  id: number;
  patient_id: number;
  patient_name: string;
  patient_uhid: string;
  preferred_lang: string;
  department: string;
  travel_time_mins: number;
  opted_in: boolean;
  priority_score: number;
  status: "WAITING" | "OFFERED" | "CONVERTED";
}

export interface LabOrder {
  id: number;
  encounter_id: string;
  patient_id: number;
  patient_name: string;
  patient_uhid: string;
  test_name: string;
  status: "ORDERED" | "SPECIMEN_RECEIVED" | "REPORT_READY" | "REVIEWED";
  estimated_ready_mins: number;
}

export interface AssistanceRequest {
  id: string;
  patient_id: number | null;
  patient_name: string | null;
  patient_uhid: string | null;
  fasting_restriction: boolean;
  bed_id: string;
  request_type:
    | "DIRECT_NURSE_CALL"
    | "WATER"
    | "BATHROOM"
    | "POSITION"
    | "DISCOMFORT";
  source: "PHYSICAL_BUTTON" | "VOICE";
  assigned_role: "NURSE" | "ATTENDANT";
  status: "DELIVERED" | "ACKNOWLEDGED" | "ESCALATED" | "RESOLVED";
  retry_count: number;
  notes: string | null;
  clinical_warning: string | null;
  created_at: string;
  acked_at: string | null;
  resolved_at: string | null;
}

export interface DeviceBinding {
  id: number;
  device_id: string;
  device_type: "PATIENT_CONTROLLER" | "WARD_GATEWAY";
  bed_id: string | null;
  patient_id: number | null;
  patient_name: string | null;
  battery_pct: number;
  link_status: "ONLINE" | "OFFLINE";
  mode: "HARDWARE" | "SIMULATED_HARDWARE_MODE";
  last_heartbeat: string;
}

export interface AuditLog {
  id: number;
  timestamp: string;
  actor: string;
  category: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: string | null;
}

export interface LiveEvent {
  event_type: string;
  source_node: string;
  target_node: string;
  message: string;
  severity: "INFO" | "REPLAN" | "ALERT" | "URGENT" | "WARNING";
  timestamp: string;
}

export interface Snapshot {
  system_mode: SystemMode;
  kill_ai_mode: boolean;
  serial_mode: "HARDWARE" | "SIMULATED_HARDWARE_MODE";
  serial_port: string | null;
  patients: Patient[];
  doctors: Doctor[];
  opd_slots: OpdSlot[];
  waitlist: WaitlistEntry[];
  lab_orders: LabOrder[];
  assistance_requests: AssistanceRequest[];
  device_bindings: DeviceBinding[];
  audit_logs: AuditLog[];
  last_event: LiveEvent | null;
}
