import type { Snapshot } from "@/types/saathi";

export function getApiBase(): string {
  if (typeof window !== "undefined") {
    return process.env.NEXT_PUBLIC_API_URL || "";
  }
  return (
    process.env.BACKEND_URL ||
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
  const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";
  return backend.replace(/^http/, "ws");
}

export function buildApiUrl(path: string): string {
  const base = getApiBase();
  if (!base) return path;
  return new URL(path, base).toString();
}

export const API_BASE =
  typeof window !== "undefined"
    ? process.env.NEXT_PUBLIC_API_URL || ""
    : process.env.BACKEND_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://127.0.0.1:8000";

export const WS_BASE = getWsBase();

async function requestJson<T>(
  path: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(buildApiUrl(path), {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(detail?.detail || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const saathiApi = {
  getSnapshot: () => requestJson<Snapshot>("/api/state/snapshot"),

  bookAtomic: (payload: {
    slot_id: number;
    patient_id: number;
    visit_type?: "NEW" | "FOLLOWUP" | "LAB_BOOMERANG";
    patient_travel_mins?: number;
    expected_version?: number;
  }) =>
    requestJson<{ status: string; snapshot: Snapshot }>(
      "/api/onevisit/book-atomic",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  cancelAndSnipe: (payload: {
    slot_id: number;
    reason?: string;
    max_travel_window_mins?: number;
  }) =>
    requestJson<{
      status: string;
      assigned_patient: string | null;
      snapshot: Snapshot;
    }>("/api/onevisit/cancel-and-snipe", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  doctorDelay: (payload: {
    doctor_id: number;
    delay_mins: number;
    status: "AVAILABLE" | "DELAYED" | "EMERGENCY_HOLD";
    reason?: string;
  }) =>
    requestJson<{ status: string; snapshot: Snapshot }>(
      "/api/onevisit/doctor-delay",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  labUpdate: (payload: {
    lab_order_id: number;
    status: "ORDERED" | "SPECIMEN_RECEIVED" | "REPORT_READY" | "REVIEWED";
    estimated_ready_mins?: number;
    critical_finding?: boolean;
  }) =>
    requestJson<{
      status: string;
      boomerang_slot_id: number | null;
      snapshot: Snapshot;
    }>("/api/onevisit/lab-update", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  carebridgeRequest: (payload: {
    request_id?: string;
    bed_id: string;
    patient_id?: number;
    request_type:
      | "DIRECT_NURSE_CALL"
      | "WATER"
      | "BATHROOM"
      | "POSITION"
      | "DISCOMFORT";
    source?: "PHYSICAL_BUTTON" | "VOICE";
    notes?: string;
  }) =>
    requestJson<{
      id: string;
      deduplicated: boolean;
      retry_count: number;
      assigned_role: string;
      clinical_warning: string | null;
      snapshot: Snapshot;
    }>("/api/carebridge/request", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  acknowledgeRequest: (id: string, actor = "Duty_Nurse_Priya") =>
    requestJson<{ status: string; serial_tx: string; snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/acknowledge`,
      { method: "POST", body: JSON.stringify({ actor }) }
    ),

  resolveRequest: (id: string, actor = "Duty_Nurse_Priya") =>
    requestJson<{ status: string; snapshot: Snapshot }>(
      `/api/carebridge/${encodeURIComponent(id)}/resolve`,
      { method: "POST", body: JSON.stringify({ actor }) }
    ),

  rebindBed: (payload: {
    device_id: string;
    bed_id: string;
    new_patient_id?: number | null;
    uhid?: string;
  }) =>
    requestJson<{ device_id: string; bed_id: string; snapshot: Snapshot }>(
      "/api/devices/rebind-bed",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  safetyIntentCheck: (payload: {
    utterance: string;
    patient_id?: number;
    bed_id?: string;
    lang?: "en" | "hi" | "kn" | "te";
  }) =>
    requestJson<{
      classification: string;
      bypass_to_human: boolean;
      medical_advice_given: boolean;
      matched_triggers: string[];
      message: string;
      snapshot?: Snapshot;
    }>("/api/safety/intent-check", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleKillAi: (enabled: boolean) =>
    requestJson<{ kill_ai_mode: boolean; snapshot: Snapshot }>(
      "/api/system/kill-ai",
      { method: "POST", body: JSON.stringify({ enabled }) }
    ),

  resetDemo: () =>
    requestJson<{ reset: boolean; snapshot: Snapshot }>(
      "/api/system/reset-demo",
      { method: "POST" }
    ),
};
