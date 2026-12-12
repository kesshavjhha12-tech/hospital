export type UserRole =
  | "ADMIN"
  | "DOCTOR"
  | "NURSE"
  | "OUTPATIENT"
  | "INPATIENT"
  | "PATIENT"
  | "FINANCE"
  | "STOCK";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  inpatient?: boolean;
  name: string;
  title: string;
  department?: string | null;
  doctor_id?: number | null;
  patient_id?: number | null;
  uhid?: string | null;
  bed_id?: string | null;
  care_setting?: "INPATIENT" | "OUTPATIENT" | null;
  ward?: string | null;
}

export interface CrossRoleToast {
  id: string;
  title: string;
  detail: string;
  severity: SemanticStatus;
  ts: string;
}

export type AgentMode =
  | "IDLE"
  | "LISTENING_MULTILINGUAL"
  | "REPLANNING_QUEUE"
  | "CAREBRIDGE_ALERT"
  | "KILL_AI_OFFLINE";

export type LinkHealth = "UP" | "DEGRADED" | "DOWN";

export type SemanticStatus = "CRIT" | "WARN" | "OK" | "INFO";

export interface EventRow {
  seq: number;
  ts: string;
  actor: string;
  category: string;
  event_type: string;
  entity_type: string;
  entity_id: string;
  op_id: string | null;
  payload_json: string;
  prev_hash: string;
  row_hash: string;
}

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
  care_setting?: "INPATIENT" | "OUTPATIENT";
  location_label?: string;
  travel_time_mins?: number;
  travel_distance_km?: number;
  traffic_level?: "LIGHT" | "MODERATE" | "HEAVY";
  allergies?: string | null;
  blood_group?: string | null;
  clinical_summary?: string | null;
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
  doctor_name: string;
  department: string;
  room_no: string;
  patient_id: number | null;
  patient_name: string | null;
  patient_uhid: string | null;
  patient_lang: string | null;
  patient_care_setting?: "INPATIENT" | "OUTPATIENT" | null;
  patient_bed_id?: string | null;
  scheduled_at: string;
  slot_time: string;
  status: "OPEN" | "BOOKED" | "IN_CONSULTATION" | "CANCELLED" | "COMPLETED";
  visit_type: "NEW" | "FOLLOWUP" | "LAB_BOOMERANG";
  version: number;
  leave_home_window: string | null;
  calc_breakdown: string | null;
  owner: string;
  notes: string | null;
  called_at?: string | null;
  queue_position?: number | null;
  estimated_wait_mins?: number | null;
  leave_by_ts?: string | null;
  journey_status?:
    | "AT_HOME"
    | "EN_ROUTE"
    | "ARRIVED"
    | "IN_CONSULTATION"
    | "COMPLETED"
    | "HOLD_EMERGENCY";
  prep_checklist?: {
    fasting_done: boolean;
    reports_ready: boolean;
    wheelchair_needed: boolean;
  };
  eta_updated_at?: string | null;
  updated_at: string;
}

export interface MedicationItem {
  name: string;
  dosage: string;
  timing: string;
  duration: string;
}

export interface VisitReport {
  id: string;
  appointment_id: number | null;
  patient_id: number;
  doctor_id: number;
  doctor_name: string;
  chief_complaint: string;
  clinical_notes: string;
  assessment_summary: string;
  medications: MedicationItem[];
  care_instructions: string;
  follow_up_date: string | null;
  ordered_labs: string[];
  status: "DRAFT" | "PUBLISHED";
  published_at: string | null;
  updated_at: string;
}

export interface PatientNotification {
  id: string;
  patient_id: number;
  appointment_id: number | null;
  severity: SemanticStatus;
  category:
    | "YOUR_TURN"
    | "LEAVE_NOW"
    | "QUEUE_MOVED"
    | "REPORT_READY"
    | "CARE_UPDATE"
    | "EMERGENCY_HOLD";
  title: string;
  message: string;
  alt_doctor_id?: number | null;
  alt_doctor_name?: string | null;
  alt_wait_mins?: number | null;
  is_read: boolean;
  created_at: string;
}

export interface EmergencyCase {
  id: string;
  case_code: string;
  department: string;
  severity: SemanticStatus;
  er_bay: string;
  brief_note: string;
  assigned_doctor_id: number;
  assigned_doctor_name: string;
  assignment_reason: string;
  status: "DISPATCHED" | "DOCTOR_ACCEPTED" | "RESOLVED";
  created_at: string;
  accepted_at: string | null;
  resolved_at: string | null;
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
  ready_at: string | null;
}

export interface OneVisitException {
  id: string;
  kind: "URGENT_BYPASS" | "LAB_BOOMERANG" | "WINDOW_DRIFT" | "WAITLIST_FILL";
  severity: SemanticStatus;
  title: string;
  summary: string;
  calc_breakdown: string | null;
  patient_id: number | null;
  patient_name: string | null;
  patient_uhid: string | null;
  doctor_id: number | null;
  slot_id: number | null;
  lab_order_id: number | null;
  status: "OPEN" | "ACCEPTED" | "DISMISSED";
  dismiss_reason: string | null;
  owner: string;
  created_at: string;
}

export interface AssistanceRequest {
  id: string;
  device_id: string | null;
  device_seq: number | null;
  patient_id: number | null;
  patient_name: string | null;
  patient_uhid: string | null;
  patient_lang: string | null;
  fasting_restriction: boolean;
  bed_id: string;
  request_type:
    | "DIRECT_NURSE_CALL"
    | "WATER"
    | "BATHROOM"
    | "POSITION"
    | "DISCOMFORT";
  source: "PHYSICAL_BUTTON" | "VOICE" | "CONSOLE";
  assigned_role: "NURSE" | "ATTENDANT";
  routed_reason: string;
  status: "DELIVERED" | "ACKNOWLEDGED" | "ESCALATED" | "RESOLVED";
  retry_count: number;
  received_late: boolean;
  ack_origin: "gateway button" | "console" | null;
  notes: string | null;
  clinical_warning: string | null;
  dismiss_reason: string | null;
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
  rssi_dbm: number;
  last_seq: number;
  firmware_version: string;
  link_status: LinkHealth;
  transport: string;
  buzzer_active: boolean;
  oled_line1: string;
  oled_line2: string;
  oled_line3: string;
  packets_rx: number;
  packets_tx: number;
  crc_errors: number;
  last_heartbeat: string;
}

export interface SparkEvent {
  from: string;
  via: string;
  to: string;
  severity: SemanticStatus;
}

export interface Snapshot {
  server_now: string;
  latest_seq: number;
  last_event_ts: string | null;
  chain_intact: boolean;
  build_hash: string;
  cloud_ai_enabled: boolean;
  agent_mode: AgentMode;
  links: {
    USB: LinkHealth;
    "ESP-NOW": LinkHealth;
    VOICE: LinkHealth;
  };
  serial_port: string | null;
  patients: Patient[];
  doctors: Doctor[];
  opd_slots: OpdSlot[];
  waitlist: WaitlistEntry[];
  lab_orders: LabOrder[];
  exceptions: OneVisitException[];
  assistance_requests: AssistanceRequest[];
  devices: DeviceBinding[];
  events: EventRow[];
  visit_reports?: VisitReport[];
  patient_notifications?: PatientNotification[];
  emergency_cases?: EmergencyCase[];
}

export interface PatientPortalState {
  care_setting: "INPATIENT" | "OUTPATIENT";
  patient: Patient;
  bed_id?: string | null;
  ward?: string | null;
  fasting_restriction?: boolean;
  doctor?: Partial<Doctor> | null;
  appointment?: Partial<OpdSlot> | null;
  queue_position?: number | null;
  estimated_wait_mins?: number | null;
  leave_by_ts?: string | null;
  travel_profile?: {
    location_label: string;
    travel_time_mins: number;
    travel_distance_km: number;
    traffic: "LIGHT" | "MODERATE" | "HEAVY";
  } | null;
  journey_status?: OpdSlot["journey_status"];
  prep_checklist?: OpdSlot["prep_checklist"];
  emergency_swap_option?: {
    doctor_id: number;
    doctor_name: string;
    room_no: string;
    est_wait_mins: number;
  } | null;
  arrival_map?: {
    location_label: string;
    travel_time_mins: number;
    travel_distance_km: number;
    traffic: "LIGHT" | "MODERATE" | "HEAVY";
    leave_by_ts?: string | null;
    journey_status?: OpdSlot["journey_status"];
  } | null;
  outpatient_queue?: {
    queue_position?: number | null;
    estimated_wait_mins?: number | null;
    doctor_name?: string | null;
    room_no?: string | null;
  } | null;
  active_bedside_requests?: AssistanceRequest[];
  hardware_controller_status?: {
    device_id: string;
    link_status: LinkHealth;
    battery_pct: number;
    rssi_dbm: number;
    last_seq: number;
    last_heartbeat: string;
  } | null;
  notifications: PatientNotification[];
  visit_reports: VisitReport[];
}

export interface EvalCategoryReport {
  name: string;
  passed: number;
  total: number;
  scenarios: { id: string; ok: boolean; detail: string }[];
}

export interface EvalBenchmarkRow {
  strategy: string;
  avoidable_visits: number;
  median_wait_mins: number;
  p95_wait_mins: number;
  doctor_idle_mins: number;
  doctor_idle_pct: number;
  fairness_score: number;
}

export interface EvalReport {
  status: "COMPLETED" | "NOT_RUN_YET";
  message?: string;
  generated_at?: string;
  total?: number;
  passed?: number;
  failed?: number;
  critical_gate_passed?: boolean;
  categories?: EvalCategoryReport[];
  benchmarks?: EvalBenchmarkRow[];
  limitations?: string;
}

export interface StaffSalary {
  id: number;
  staff_name: string;
  role: string;
  department: string;
  base_salary_inr: number;
  bonus_inr: number;
  pay_period: string;
  status: "PAID" | "PENDING" | "PROCESSING";
  paid_at: string | null;
}

export interface PatientBillItem {
  label: string;
  amount_inr: number;
}

export interface PatientBill {
  id: string;
  patient_id: number;
  patient_name: string;
  uhid: string;
  visit_type: "OPD" | "INPATIENT";
  items: PatientBillItem[];
  total_inr: number;
  paid_inr: number;
  balance_inr: number;
  payment_method: "UPI" | "CARD" | "CASH" | "INSURANCE" | "UNPAID";
  status: "PAID" | "PARTIAL" | "PENDING";
  updated_at: string;
}

export interface FinanceSummary {
  ok: boolean;
  total_collected_inr: number;
  pending_bills_inr: number;
  total_payroll_inr: number;
  pending_payroll_inr: number;
  net_balance_inr: number;
  salaries: StaffSalary[];
  bills: PatientBill[];
}

export interface StockItem {
  id: number;
  sku: string;
  name: string;
  category: string;
  quantity_left: number;
  unit: string;
  min_threshold: number;
  location: string;
  stock_status: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
  updated_at: string;
}

export interface InventorySummary {
  ok: boolean;
  total_skus: number;
  in_stock_count: number;
  low_stock_count: number;
  out_of_stock_count: number;
  items: StockItem[];
}

export interface ReceptionistSession {
  id: string;
  patient_id: number | null;
  patient_name: string;
  masked_phone: string;
  lang: string;
  state: string;
  boundary: "DETERMINISTIC_GATE" | "AI_NL_ENGINE" | string;
  extracted: Record<string, unknown>;
  tool_trace: string[];
  handoff_required: boolean;
  handoff_accepted: boolean;
  accepted_by: string | null;
  follow_up_interval: string | null;
  summary: string;
  updated_at: string;
}

export type InspectorSelection =
  | { kind: "exception"; item: OneVisitException }
  | { kind: "slot"; item: OpdSlot }
  | { kind: "request"; item: AssistanceRequest }
  | { kind: "device"; item: DeviceBinding }
  | { kind: "audit"; item: EventRow };
