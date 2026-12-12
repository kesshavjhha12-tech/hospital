import type {
  AuthUser,
  EvalReport,
  FinanceSummary,
  InventorySummary,
  MedicationItem,
  Patient,
  PatientBillItem,
  PatientPortalState,
  ReceptionistSession,
  Snapshot,
  UserRole,
  VisitReport,
} from "@/types/saathi";

export function getApiBase(): string {
  if (typeof window !== "undefined") {
    return process.env.NEXT_PUBLIC_API_URL || "";
  }
  return (
    process.env.SERVER_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:8000"
  );
}

export function getWsBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/^http/, "ws");
  }
  if (typeof window !== "undefined") {
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    if (window.location.port === "3000") {
      return `${wsProto}//${window.location.hostname}:8000`;
    }
    return `${wsProto}//${window.location.host}`;
  }
  const srv = process.env.SERVER_URL || "http://127.0.0.1:8000";
  return srv.replace(/^http/, "ws");
}

export function buildApiUrl(path: string): string {
  const base = getApiBase();
  if (!base) return path;
  return new URL(path, base).toString();
}

export const API_BASE =
  typeof window !== "undefined"
    ? process.env.NEXT_PUBLIC_API_URL || ""
    : process.env.SERVER_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://127.0.0.1:8000";

export const WS_BASE = getWsBase();
export const WS_URL = `${WS_BASE}/ws`;

export function makeOpId(prefix = "op"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getAuthHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw =
      window.sessionStorage.getItem("saathi_tab_session") ||
      window.localStorage.getItem("saathi_last_session");
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { token?: string; user?: AuthUser };
    const headers: Record<string, string> = {};
    if (parsed.token) headers.Authorization = `Bearer ${parsed.token}`;
    if (parsed.user?.role) headers["X-SAATHI-Role"] = parsed.user.role;
    if (parsed.user?.name) headers["X-SAATHI-Actor"] = parsed.user.name;
    return headers;
  } catch {
    return {};
  }
}

async function callApi<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const res = await fetch(buildApiUrl(path), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders(),
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    const detail = err?.detail || res.statusText || `HTTP ${res.status}`;
    throw new Error(`${res.status} ${method} ${path} — ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const saathiServerApi = {
  ping: () => callApi<{ server_now: string; status: string }>("/api/ping"),

  getSnapshot: () => callApi<Snapshot>("/api/state/snapshot"),

  setSystemMode: (cloud_ai_enabled: boolean, op_id?: string) =>
    callApi<{ cloud_ai_enabled: boolean; snapshot: Snapshot }>(
      "/api/system/mode",
      {
        method: "POST",
        body: JSON.stringify({ cloud_ai_enabled, op_id }),
      }
    ),

  createCarebridgeRequest: (payload: {
    op_id?: string;
    request_id?: string;
    device_id?: string;
    device_seq?: number;
    bed_id: string;
    request_type:
      | "DIRECT_NURSE_CALL"
      | "WATER"
      | "BATHROOM"
      | "POSITION"
      | "DISCOMFORT";
    source?: "PHYSICAL_BUTTON" | "VOICE" | "CONSOLE";
    received_late?: boolean;
    notes?: string;
  }) =>
    callApi<{
      id: string;
      deduplicated?: boolean;
      retry_count?: number;
      routed_reason?: string;
      snapshot: Snapshot;
    }>("/api/carebridge/request", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  acknowledgeRequest: (
    id: string,
    payload: { op_id?: string; ack_origin?: "gateway button" | "console" } = {}
  ) =>
    callApi<{ status: string; snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/acknowledge`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  resolveRequest: (id: string, op_id?: string) =>
    callApi<{ status: string; snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify({ op_id }) }
    ),

  routeRequest: (
    id: string,
    assigned_role: "NURSE" | "ATTENDANT",
    reason: string,
    op_id?: string
  ) =>
    callApi<{ snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/route`,
      {
        method: "POST",
        body: JSON.stringify({ assigned_role, reason, op_id }),
      }
    ),

  escalateRequest: (id: string, reason?: string, op_id?: string) =>
    callApi<{ snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/escalate`,
      { method: "POST", body: JSON.stringify({ reason, op_id }) }
    ),

  dismissRequest: (id: string, reason: string, op_id?: string) =>
    callApi<{ snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/dismiss`,
      { method: "POST", body: JSON.stringify({ reason, op_id }) }
    ),

  bookAtomic: (payload: {
    op_id?: string;
    slot_id: number;
    patient_id: number;
    expected_version?: number;
  }) =>
    callApi<{ status: string; snapshot: Snapshot }>(
      "/api/onevisit/book-atomic",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  cancelAndSnipe: (payload: {
    op_id?: string;
    slot_id: number;
    max_travel_window_mins?: number;
  }) =>
    callApi<{
      status: string;
      assigned_patient: string | null;
      snapshot: Snapshot;
    }>("/api/onevisit/cancel-and-snipe", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  doctorDelay: (payload: {
    op_id?: string;
    doctor_id: number;
    delay_mins: number;
    status: "AVAILABLE" | "DELAYED" | "EMERGENCY_HOLD";
  }) =>
    callApi<{ snapshot: Snapshot }>("/api/onevisit/doctor-delay", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  labUpdate: (payload: {
    op_id?: string;
    lab_order_id: number;
    status: "ORDERED" | "SPECIMEN_RECEIVED" | "REPORT_READY" | "REVIEWED";
  }) =>
    callApi<{ boomerang_slot_id: number | null; snapshot: Snapshot }>(
      "/api/onevisit/lab-update",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  acceptException: (id: string, op_id?: string) =>
    callApi<{ snapshot: Snapshot }>(
      `/api/onevisit/exceptions/${encodeURIComponent(id)}/accept`,
      { method: "POST", body: JSON.stringify({ op_id }) }
    ),

  dismissException: (id: string, reason: string, op_id?: string) =>
    callApi<{ snapshot: Snapshot }>(
      `/api/onevisit/exceptions/${encodeURIComponent(id)}/dismiss`,
      { method: "POST", body: JSON.stringify({ reason, op_id }) }
    ),

  voiceExecute: (payload: {
    transcript: string;
    actor_role: string;
    actor_id?: string;
    patient_id?: number | string | null;
    doctor_id?: number | string | null;
    lang_hint?: string;
    speak_reply?: boolean;
    op_id?: string;
  }) =>
    callApi<{
      ok: boolean;
      urgent_bypass?: boolean;
      tier: string;
      action: string;
      detected_lang?: string;
      summary: string;
      reply: string;
      data?: Record<string, unknown>;
      audio_base64?: string | null;
      snapshot?: Snapshot;
    }>("/api/voice/execute", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  voiceIntent: (payload: {
    op_id?: string;
    session_id?: string;
    utterance: string;
    bed_id?: string;
    lang?: "auto" | "en" | "hi" | "kn" | "te";
    patient_name?: string;
    caregiver_verified?: boolean;
    simulate_cloud_error?: boolean;
    senior_calm?: boolean;
  }) =>
    callApi<{
      action?: string;
      classification: string;
      reply?: string;
      message: string;
      detected_lang?: string;
      session_id?: string;
      audio_base64?: string | null;
      circuit_tripped?: boolean;
      snapshot: Snapshot;
    }>("/api/voice/intent", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  voiceState: (listening: boolean, lang = "AUTO") =>
    callApi<{ agent_mode: string; snapshot: Snapshot }>("/api/voice/state", {
      method: "POST",
      body: JSON.stringify({ listening, lang }),
    }),

  voiceTts: (text: string, lang = "en", senior_calm = false) =>
    callApi<{
      ok: boolean;
      provider: string;
      text: string;
      audio_base64: string | null;
    }>("/api/voice/tts", {
      method: "POST",
      body: JSON.stringify({ text, lang, senior_calm }),
    }),

  voiceStt: async (audioBlob: Blob, lang = "auto") => {
    const formData = new FormData();
    formData.append("file", audioBlob, "mic.webm");
    formData.append("lang", lang);
    const res = await fetch(buildApiUrl("/api/voice/stt"), {
      method: "POST",
      headers: getAuthHeaders(),
      body: formData,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return res.json() as Promise<{
      ok: boolean;
      provider: string;
      transcript: string;
      language_code: string;
      fallback: boolean;
    }>;
  },

  getCapabilities: () =>
    callApi<{
      telephony: boolean;
      whatsapp: boolean;
      remote_review: boolean;
      browser_voice: boolean;
      sarvam_enabled?: boolean;
      gemini_enabled?: boolean;
      cloud_provider: string;
      cloud_credentials_present: boolean;
    }>("/api/system/capabilities"),

  rebindBed: (payload: {
    op_id?: string;
    device_id: string;
    bed_id: string;
    new_patient_id: number | null;
  }) =>
    callApi<{ snapshot: Snapshot }>("/api/devices/rebind-bed", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  simUsbPull: (pulled: boolean) =>
    callApi<{ snapshot: Snapshot }>(`/api/sim/usb-pull?pulled=${pulled}`, {
      method: "POST",
    }),

  simBacklogFlush: () =>
    callApi<{ snapshot: Snapshot }>("/api/sim/backlog-flush", {
      method: "POST",
      body: JSON.stringify({
        bed_id: "103",
        device_id: "Patient_Controller_03",
        request_type: "BATHROOM",
      }),
    }),

  simGatewayAck: () =>
    callApi<{ snapshot: Snapshot }>("/api/sim/gateway-ack", {
      method: "POST",
    }),

  simReset: () =>
    callApi<{ snapshot: Snapshot }>("/api/sim/reset", { method: "POST" }),

  auditVerify: () =>
    callApi<{
      chain_intact: boolean;
      verified_count: number;
      min_seq: number;
      max_seq: number;
      latest_hash: string;
    }>("/api/audit/verify"),

  demoResetStage: () =>
    callApi<{ reset: boolean; server_now: string; snapshot: Snapshot }>(
      "/api/demo/reset-stage",
      { method: "POST" }
    ),

  demoStep2Bed102Water: () =>
    callApi<{ id: string; routed_reason?: string; snapshot: Snapshot }>(
      "/api/demo/step2-bed102-water",
      { method: "POST" }
    ),

  demoStep3GatewayAck: () =>
    callApi<{ id: string; ack_origin: string; snapshot: Snapshot }>(
      "/api/demo/step3-gateway-ack",
      { method: "POST" }
    ),

  demoStep4OneVisit: (kind: "delay" | "lab" | "snipe") =>
    callApi<{
      replan?: { moved: number; total: number };
      snapshot: Snapshot;
    }>("/api/demo/step4-onevisit", {
      method: "POST",
      body: JSON.stringify({ kind }),
    }),

  demoStep7UsbFault: (action: "disconnect" | "reconnect") =>
    callApi<{ usb: string; snapshot: Snapshot }>("/api/demo/step7-usb-fault", {
      method: "POST",
      body: JSON.stringify({ action }),
    }),

  overrideSlot: (
    slotId: number | string,
    payload: { op_id?: string; leave_home_window?: string; reason: string }
  ) =>
    callApi<{ status: string; snapshot: Snapshot }>(
      `/api/onevisit/slots/${encodeURIComponent(String(slotId))}/override`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  completeConsult: (payload: {
    op_id?: string;
    slot_id: number | string;
    actual_mins?: number;
  }) =>
    callApi<{ status: string; slot_id: number; snapshot: Snapshot }>(
      "/api/onevisit/complete-consult",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  verifyCaregiver: (payload: {
    op_id?: string;
    patient_id: number;
    verified: boolean;
  }) =>
    callApi<{ verified: boolean; snapshot: Snapshot }>(
      "/api/onevisit/caregiver-verify",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  authRoles: () => callApi<{ roles: AuthUser[] }>("/api/auth/roles"),

  authDemoAccounts: () =>
    callApi<{ ok: boolean; accounts: AuthUser[]; roles: AuthUser[] }>(
      "/api/auth/demo-accounts"
    ),

  authDemoUsers: () =>
    callApi<{ ok: boolean; accounts: AuthUser[]; roles: AuthUser[] }>(
      "/api/auth/demo-users"
    ),

  authLogin: (payload: {
    identifier?: string;
    password?: string;
    quick_role?: UserRole;
    account_id?: string;
  }) =>
    callApi<{ token: string; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  authMe: () => callApi<{ user: AuthUser }>("/api/auth/me"),

  getPatientDossier: (patientId: number | string) =>
    callApi<{
      patient: Patient;
      active_appointment: {
        id: number;
        status: string;
        slot_time: string;
        visit_type: string;
      } | null;
      lab_orders: {
        id: number;
        test_name: string;
        status: string;
        estimated_ready_mins: number;
      }[];
      visit_reports: VisitReport[];
    }>(`/api/doctor/patient/${patientId}/dossier`),

  updateAndReport: (
    patientId: number | string,
    payload: {
      op_id?: string;
      doctor_id?: number;
      appointment_id?: number | null;
      fasting_restriction?: boolean;
      allergies?: string;
      blood_group?: string;
      mobility_needs?: string;
      clinical_summary?: string;
      chief_complaint: string;
      clinical_notes: string;
      assessment_summary: string;
      medications: MedicationItem[];
      care_instructions: string;
      follow_up_date?: string | null;
      ordered_labs: string[];
      publish: boolean;
    }
  ) =>
    callApi<{ report: VisitReport; published: boolean; snapshot: Snapshot }>(
      `/api/doctor/patient/${patientId}/update-and-report`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  callNextPatient: (
    doctorId: number | string,
    op_id?: string,
    slot_id?: number
  ) =>
    callApi<{
      called_patient: string | null;
      room_no: string;
      notified_count: number;
      snapshot: Snapshot;
      replan?: { moved: number; total: number };
    }>(`/api/doctor/${doctorId}/call-next`, {
      method: "POST",
      body: JSON.stringify({ op_id, slot_id }),
    }),

  getBookingOptions: () =>
    callApi<{
      ok: boolean;
      doctors: {
        id: number;
        name: string;
        department: string;
        room_no: string;
        ewma_consult_mins: number;
        status: string;
        delay_mins: number;
      }[];
      open_slots: {
        id: number;
        doctor_id: number;
        doctor_name: string;
        department: string;
        room_no: string;
        slot_time: string;
        scheduled_at: string;
        version: number;
      }[];
    }>("/api/patient/booking-options"),

  bookPatientAppointment: (
    patientId: number | string,
    payload: {
      op_id?: string;
      slot_id?: number;
      doctor_id?: number;
      department?: string;
      visit_type?: "NEW" | "FOLLOWUP";
      notes?: string;
    } = {}
  ) =>
    callApi<{
      ok: boolean;
      slot_id: number;
      queue_position: number;
      leave_home_window: string;
      snapshot: Snapshot;
    }>(`/api/patient/${encodeURIComponent(String(patientId))}/book-appointment`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPatientPortalState: (patientId: number | string) =>
    callApi<PatientPortalState>(
      `/api/patient/${encodeURIComponent(String(patientId))}/portal-state`
    ),

  updateTravelProfile: (
    patientId: number | string,
    payload: {
      op_id?: string;
      location_label: string;
      travel_time_mins: number;
      travel_distance_km: number;
      traffic_level: "LIGHT" | "MODERATE" | "HEAVY";
      traffic_adjusted?: boolean;
    }
  ) =>
    callApi<{ travel_time_mins: number; location_label: string; snapshot: Snapshot }>(
      `/api/patient/${encodeURIComponent(String(patientId))}/travel-profile`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  markNotificationRead: (notifId: string) =>
    callApi<{ id: string; is_read: boolean; snapshot: Snapshot }>(
      `/api/patient/notifications/${encodeURIComponent(notifId)}/read`,
      { method: "POST" }
    ),

  emergencyPreview: (department: string) =>
    callApi<{
      doctor_id: number;
      doctor_name: string;
      department: string;
      room_no: string;
      assignment_reason: string;
    }>(`/api/emergency/preview?department=${encodeURIComponent(department)}`),

  triggerEmergency: (payload: {
    op_id?: string;
    department: string;
    er_bay: string;
    brief_note: string;
    preferred_doctor_id?: number | null;
  }) =>
    callApi<{
      id: string;
      case_code: string;
      assigned_doctor_id: number;
      assigned_doctor_name: string;
      assignment_reason: string;
      held_patients: number;
      snapshot: Snapshot;
    }>("/api/emergency/trigger", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  acceptEmergency: (caseId: string, op_id?: string) =>
    callApi<{ id: string; status: string; snapshot: Snapshot }>(
      `/api/emergency/${encodeURIComponent(caseId)}/accept`,
      { method: "POST", body: JSON.stringify({ op_id }) }
    ),

  resolveEmergency: (caseId: string, op_id?: string) =>
    callApi<{ id: string; status: string; snapshot: Snapshot }>(
      `/api/emergency/${encodeURIComponent(caseId)}/resolve`,
      { method: "POST", body: JSON.stringify({ op_id }) }
    ),

  patientJourneyAction: (
    patientId: number | string,
    payload: {
      op_id?: string;
      action: "ON_MY_WAY" | "RUNNING_LATE" | "SWAP_DOCTOR";
      delay_mins?: number;
      target_doctor_id?: number;
    }
  ) =>
    callApi<{
      journey_status?: string;
      queue_position?: number;
      swapped_to?: string;
      snapshot: Snapshot;
    }>(`/api/patient/${encodeURIComponent(String(patientId))}/journey-action`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updatePrepChecklist: (
    patientId: number | string,
    payload: {
      op_id?: string;
      fasting_done: boolean;
      reports_ready: boolean;
      wheelchair_needed: boolean;
    }
  ) =>
    callApi<{
      checklist: {
        fasting_done: boolean;
        reports_ready: boolean;
        wheelchair_needed: boolean;
      };
      wheelchair_carebridge_id: string | null;
      snapshot: Snapshot;
    }>(`/api/patient/${encodeURIComponent(String(patientId))}/checklist`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getLatestEvals: () => callApi<EvalReport>("/api/evals/latest"),

  getFinanceSummary: () => callApi<FinanceSummary>("/api/finance/summary"),

  paySalary: (
    salaryId: number,
    payload: { bonus_inr?: number; op_id?: string } = {}
  ) =>
    callApi<FinanceSummary & { snapshot: Snapshot }>(
      `/api/finance/salaries/${salaryId}/pay`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  payAllPendingSalaries: (op_id?: string) =>
    callApi<FinanceSummary & { paid_count?: number; snapshot: Snapshot }>(
      "/api/finance/salaries/pay-all-pending",
      { method: "POST", body: JSON.stringify({ op_id }) }
    ),

  createBill: (payload: {
    patient_id: number | string;
    visit_type?: "OPD" | "INPATIENT";
    items: PatientBillItem[];
    op_id?: string;
  }) =>
    callApi<FinanceSummary & { snapshot: Snapshot }>("/api/finance/bills/create", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  payBill: (
    billId: string,
    payload: { amount_inr?: number; payment_method?: string; op_id?: string } = {}
  ) =>
    callApi<FinanceSummary & { snapshot: Snapshot }>(
      `/api/finance/bills/${encodeURIComponent(billId)}/pay`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  getInventoryItems: () => callApi<InventorySummary>("/api/inventory/items"),

  addInventoryItem: (payload: {
    sku?: string;
    name: string;
    category: string;
    quantity_left: number;
    unit: string;
    min_threshold: number;
    location: string;
    op_id?: string;
  }) =>
    callApi<InventorySummary & { snapshot: Snapshot }>("/api/inventory/items", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  adjustInventoryItem: (
    itemId: number,
    payload: { delta: number; reason?: string; op_id?: string }
  ) =>
    callApi<InventorySummary & { snapshot: Snapshot }>(
      `/api/inventory/items/${itemId}/adjust`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  getReceptionistSessions: () =>
    callApi<{ ok: boolean; sessions: ReceptionistSession[] }>(
      "/api/receptionist/sessions"
    ),

  acceptReceptionistHandoff: (
    sessionId: string,
    payload: { actor?: string; op_id?: string } = {}
  ) =>
    callApi<{ ok: boolean; session_id: string; snapshot: Snapshot }>(
      `/api/receptionist/sessions/${encodeURIComponent(sessionId)}/accept-handoff`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  triggerFollowUp: (payload: {
    patient_id: number | string;
    interval: "48h" | "7d";
    op_id?: string;
  }) =>
    callApi<{ ok: boolean; session_id: string; interval: string; snapshot: Snapshot }>(
      "/api/receptionist/follow-up",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  receptionistChat: (payload: {
    utterance?: string;
    patient_id?: number | string | null;
    lang?: string;
    escalate_human?: boolean;
    op_id?: string;
  }) =>
    callApi<{
      ok: boolean;
      session_id?: string;
      step: number;
      state: string;
      boundary: string;
      reply: string;
      kb_citations: string[];
      snapshot?: Snapshot;
    }>("/api/receptionist/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
