"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Bell,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Droplets,
  Home,
  IndianRupee,
  Lock,
  Mic,
  MoveVertical,
  Package,
  Receipt,
  ShieldCheck,
  Siren,
  Stethoscope,
  Unlock,
} from "lucide-react";
import BookAppointmentModal from "@/components/BookAppointmentModal";
import DoctorPatientDialog from "@/components/DoctorPatientDialog";
import FinanceDashboard from "@/components/FinanceDashboard";
import PatientArrivalMap from "@/components/PatientArrivalMap";
import PatientReceptionistDesk from "@/components/PatientReceptionistDesk";
import PatientReportCard from "@/components/PatientReportCard";
import StatusBadge from "@/components/StatusBadge";
import StockManagerPanel from "@/components/StockManagerPanel";
import { makeOpId, saathiServerApi } from "@/lib/api";
import { playCritChime } from "@/lib/sound";
import type { ThemeMode } from "@/lib/theme-context";
import type {
  AssistanceRequest,
  AuthUser,
  MedicationItem,
  OpdSlot,
  Patient,
  PatientBill,
  PatientPortalState,
  SemanticStatus,
  Snapshot,
  SparkEvent,
} from "@/types/saathi";

const SaathiAgentStage = dynamic(
  () => import("@/components/SaathiAgentStage"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--bg-0)] num text-xs text-[var(--text-3)]">
        Initializing 3D Spatial Twin...
      </div>
    ),
  }
);

function formatSla(createdIso: string, serverNowMs: number): string {
  const sec = Math.max(0, Math.floor((serverNowMs - new Date(createdIso).getTime()) / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function MiniGatewayOled({
  line1,
  line2,
  line3,
  buzzer,
}: {
  line1: string;
  line2: string;
  line3: string;
  buzzer: boolean;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#0F172A";
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, 252, 124);
    ctx.fillStyle = "#F8FAFC";
    ctx.font = "bold 15px monospace";
    ctx.fillText(line1, 12, 34);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "13px monospace";
    ctx.fillText(line2, 12, 66);
    ctx.fillStyle = buzzer ? "#F87171" : "#34D399";
    ctx.font = "bold 13px monospace";
    ctx.fillText(line3, 12, 98);
  }, [line1, line2, line3, buzzer]);

  return (
    <div className="rounded-2xl border-2 border-[#2C372F] bg-[#161D18] p-4 shadow-inner">
      <div className="mb-2 flex items-center justify-between num text-[10px] tracking-wide text-[#8FE3A8]">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <span
            className={`h-2 w-2 rounded-full ${
              buzzer ? "animate-pulse bg-[#F2555A]" : "bg-[#8FE3A8]"
            }`}
          />
          <span>GATEWAY OLED MIRROR · HARDWARE</span>
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
            buzzer
              ? "bg-[#F2555A]/20 text-[#F2555A]"
              : "bg-[#8FE3A8]/15 text-[#8FE3A8]"
          }`}
        >
          {buzzer ? "BUZZING" : "SILENT"}
        </span>
      </div>
      <canvas
        ref={ref}
        width={256}
        height={128}
        className="w-full rounded-xl border border-[#2C372F] bg-[#0B110D]"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               DOCTOR WORKSPACE                             */
/* -------------------------------------------------------------------------- */

export function DoctorWorkspace({
  user,
  snapshot,
  nowMs,
  clockOffsetMs,
  busy,
  soundEnabled = false,
  themeMode,
  activeSpark,
  analyser,
  micActive,
  detectedLang,
  replanStats,
  onDoctorDelay,
  onCompleteConsult,
  onCallNext,
  onSaveAndReport,
  onAcceptException,
  onAcceptEmergency,
  onResolveEmergency,
}: {
  user: AuthUser;
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  busy: boolean;
  soundEnabled?: boolean;
  themeMode: ThemeMode;
  activeSpark: SparkEvent | null;
  analyser: AnalyserNode | null;
  micActive: boolean;
  detectedLang: string;
  replanStats: { moved: number; total: number } | null;
  onDoctorDelay: (doctorId: number, delayMins: number, status: "AVAILABLE" | "DELAYED") => void;
  onCompleteConsult: (slotId: number) => void;
  onCallNext: (
    doctorId: number,
    slotId?: number
  ) => Promise<{
    called_patient: string | null;
    room_no: string;
    notified_count: number;
  }>;
  onSaveAndReport: (
    patientId: number,
    payload: {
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
  ) => Promise<void>;
  onAcceptException: (excId: string) => void;
  onAcceptEmergency?: (caseId: string) => void;
  onResolveEmergency?: (caseId: string) => void;
  onSelectSlot?: (slot: OpdSlot) => void;
}) {
  const [chartTarget, setChartTarget] = useState<{
    patient: Patient;
    slot: OpdSlot | null;
  } | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [callBanner, setCallBanner] = useState<string | null>(null);
  const lastSeenEmergencyRef = useRef<string | null>(null);

  const serverNowMs = nowMs + clockOffsetMs;
  const doctor = useMemo(
    () =>
      snapshot.doctors.find((d) => d.id === (user.doctor_id || 1)) ||
      snapshot.doctors[0],
    [snapshot.doctors, user.doctor_id]
  );

  const mySlots = useMemo(
    () => (doctor ? snapshot.opd_slots.filter((s) => s.doctor_id === doctor.id) : []),
    [snapshot.opd_slots, doctor]
  );
  const myExceptions = useMemo(
    () =>
      doctor
        ? snapshot.exceptions.filter(
            (e) =>
              e.doctor_id === doctor.id ||
              e.kind === "LAB_BOOMERANG" ||
              e.kind === "WAITLIST_FILL" ||
              e.kind === "URGENT_BYPASS"
          )
        : [],
    [snapshot.exceptions, doctor]
  );

  if (!doctor) return null;

  const inRoomSlot = mySlots.find((s) => s.status === "IN_CONSULTATION") || null;
  const inRoomPatient = inRoomSlot?.patient_id
    ? snapshot.patients.find((p) => p.id === inRoomSlot.patient_id) || null
    : null;

  const WAITING_STATUSES = new Set([
    "BOOKED",
    "WAITING",
    "ARRIVED",
    "EN_ROUTE",
    "CONFIRMED",
  ]);
  const waitingSlots = mySlots
    .filter(
      (s) =>
        WAITING_STATUSES.has(s.status) &&
        s.patient_id !== null &&
        s.journey_status !== "COMPLETED"
    )
    .sort((a, b) => {
      const rank = (s: OpdSlot) =>
        s.journey_status === "ARRIVED"
          ? 0
          : s.journey_status === "EN_ROUTE"
            ? 1
            : 2;
      const dr = rank(a) - rank(b);
      if (dr !== 0) return dr;
      const qp = (a.queue_position ?? 999) - (b.queue_position ?? 999);
      if (qp !== 0) return qp;
      return a.slot_time.localeCompare(b.slot_time);
    });
  const selectedWaitingSlot =
    waitingSlots.find((s) => s.id === selectedSlotId) || null;
  const upNextSlot = selectedWaitingSlot || waitingSlots[0] || null;
  const openLabEx = myExceptions.filter(
    (e) => e.kind === "LAB_BOOMERANG" && e.status === "OPEN"
  );
  const snipeNotices = myExceptions.filter((e) => e.kind === "WAITLIST_FILL");

  const activeEmergency = useMemo(
    () =>
      (snapshot.emergency_cases || []).find(
        (c) =>
          c.status !== "RESOLVED" &&
          (c.assigned_doctor_id === doctor.id || c.department === doctor.department)
      ) || null,
    [snapshot.emergency_cases, doctor.id, doctor.department]
  );

  useEffect(() => {
    if (!activeEmergency) {
      lastSeenEmergencyRef.current = null;
      return;
    }
    if (
      activeEmergency.status === "DISPATCHED" &&
      activeEmergency.id !== lastSeenEmergencyRef.current
    ) {
      lastSeenEmergencyRef.current = activeEmergency.id;
      if (soundEnabled) playCritChime();
    }
  }, [activeEmergency, soundEnabled]);

  const openChartForSlot = (slot: OpdSlot | null) => {
    if (!slot?.patient_id) return;
    const pat = snapshot.patients.find((p) => p.id === slot.patient_id);
    if (pat) setChartTarget({ patient: pat, slot });
  };

  const handleCallNextClick = async (specificSlotId?: number) => {
    const res = await onCallNext(doctor.id, specificSlotId);
    setSelectedSlotId(null);
    if (res.called_patient) {
      setCallBanner(
        `Called ${res.called_patient} to ${res.room_no} · Notified ${res.notified_count} waiting/at-home patients`
      );
    } else {
      setCallBanner(`Consultation closed in ${res.room_no} · No waiting patients left`);
    }
  };

  return (
    <div className="animate-fade-up flex w-full flex-col space-y-8">
      {/* Role Banner Strip */}
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <Stethoscope className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
                {doctor.department} Consultation Studio
              </h1>
              <StatusBadge
                status={
                  doctor.status === "EMERGENCY_HOLD"
                    ? "CRIT"
                    : doctor.status === "DELAYED"
                      ? "WARN"
                      : "OK"
                }
                label={doctor.status}
              />
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              {doctor.name} · {doctor.room_no} · Live pace{" "}
              <strong className="num text-[var(--text-1)]">
                {doctor.ewma_consult_mins.toFixed(1)}m EWMA
              </strong>{" "}
              · {waitingSlots.length} patient{waitingSlots.length === 1 ? "" : "s"} waiting
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleCallNextClick()}
            className="saathi-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
          >
            <span>Complete &amp; Call Next Patient</span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onDoctorDelay(
                doctor.id,
                doctor.status === "DELAYED" ? 0 : 15,
                doctor.status === "DELAYED" ? "AVAILABLE" : "DELAYED"
              )
            }
            className={`h-10 rounded-full border px-4 text-xs font-semibold transition ${
              doctor.status === "DELAYED"
                ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                : "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
            }`}
          >
            {doctor.status === "DELAYED" ? "Clear Delay" : "Delay +15m"}
          </button>
        </div>
      </section>

      {/* Immediate Doctor Emergency Takeover Alert Banner */}
      {activeEmergency && (
        <div className="animate-row-enter flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/25 bg-gradient-to-br from-[#CC614B] to-[#A74238] px-5 py-3.5 text-white shadow-lg">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Siren className="h-4 w-4 animate-pulse" />
              <span className="text-xs font-bold">
                EMERGENCY DISPATCHED TO YOU · {activeEmergency.er_bay} ({activeEmergency.case_code})
              </span>
              <span className="rounded-full bg-white/20 px-2.5 py-0.5 num text-[10px] font-semibold" suppressHydrationWarning>
                {formatSla(activeEmergency.created_at, serverNowMs)} elapsed
              </span>
            </div>
            <p className="mt-1 text-xs text-white/90">
              {activeEmergency.brief_note} · Reason: {activeEmergency.assignment_reason}. At-home OPD patients paused safely.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {activeEmergency.status === "DISPATCHED" && onAcceptEmergency && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAcceptEmergency(activeEmergency.id)}
                className="h-9 rounded-full bg-white px-4 text-xs font-semibold text-[#A74238] shadow-sm transition hover:bg-white/90 disabled:opacity-50"
              >
                Accept &amp; Head to ER
              </button>
            )}
            {onResolveEmergency && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolveEmergency(activeEmergency.id)}
                className="h-9 rounded-full border border-white/35 bg-white/15 px-4 text-xs font-semibold text-white transition hover:bg-white/25 disabled:opacity-50"
              >
                Resolve Emergency &amp; Resume OPD
              </button>
            )}
          </div>
        </div>
      )}

      {/* Hero "Now Consulting" Spotlight + Up Next Bento */}
      <div className="grid shrink-0 grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="saathi-bento flex items-center justify-between gap-4 border-l-4 border-l-[#4F6B52] p-5 lg:col-span-7">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--ok-dot)]" />
              <span className="num text-[10px] font-semibold uppercase tracking-wider text-[var(--brand)]">
                Now Consulting · {doctor.room_no}
              </span>
              {inRoomSlot?.called_at && (
                <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--brand)]" suppressHydrationWarning>
                  {formatSla(inRoomSlot.called_at, serverNowMs)} elapsed
                </span>
              )}
            </div>
            {inRoomSlot && inRoomPatient ? (
              <div className="mt-1.5 flex flex-wrap items-baseline gap-2.5">
                <span className="font-editorial text-2xl font-semibold text-[var(--text-1)]">
                  {inRoomPatient.name}
                </span>
                <span className="num text-xs font-semibold text-[var(--text-2)]">
                  {inRoomPatient.uhid}
                </span>
                <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[10px] font-semibold uppercase text-[var(--text-2)]">
                  {inRoomPatient.preferred_lang} · {inRoomSlot.visit_type}
                </span>
              </div>
            ) : (
              <div className="mt-1.5 text-sm text-[var(--text-2)]">
                Room ready — click Complete &amp; Call Next Patient to begin consult
              </div>
            )}
          </div>
          {inRoomSlot && inRoomPatient && (
            <button
              type="button"
              onClick={() => openChartForSlot(inRoomSlot)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 py-2 text-xs font-semibold text-[var(--text-1)] transition hover:border-[var(--brand)] hover:bg-[var(--brand-soft)]"
            >
              <ClipboardList className="h-3.5 w-3.5 text-[var(--brand)]" />
              <span>Chart &amp; Report</span>
            </button>
          )}
        </div>

        <div className="saathi-bento flex items-center justify-between gap-3 p-5 lg:col-span-5">
          <div className="min-w-0">
            <div className="num text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
              {selectedWaitingSlot ? "Selected Patient" : "Up Next"} · {waitingSlots.length} waiting
            </div>
            {upNextSlot ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <span className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                  {upNextSlot.patient_name}
                </span>
                <span className="num text-xs text-[var(--text-2)]">
                  {upNextSlot.patient_uhid}
                </span>
                <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 num text-[11px] font-semibold text-[var(--brand)]">
                  {upNextSlot.slot_time}
                </span>
              </div>
            ) : (
              <div className="mt-1.5 text-xs text-[var(--text-3)]">
                No further booked patients waiting
              </div>
            )}
          </div>
          {upNextSlot && (
            <div className="flex shrink-0 items-center gap-1.5">
              {selectedWaitingSlot && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCallNextClick(selectedWaitingSlot.id)}
                  className="saathi-btn-primary rounded-full px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                >
                  Call This Patient
                </button>
              )}
              <button
                type="button"
                onClick={() => openChartForSlot(upNextSlot)}
                className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
              >
                Preview Chart
              </button>
            </div>
          )}
        </div>
      </div>

      {callBanner && (
        <div className="animate-row-enter flex shrink-0 items-center justify-between rounded-xl border border-[var(--ok-border)] bg-[var(--ok-bg)] px-4 py-2 text-xs font-medium text-[var(--ok)]">
          <span>{callBanner}</span>
          <button
            type="button"
            onClick={() => setCallBanner(null)}
            className="num text-[11px] underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Band 2: Full-Width Waiting Queue Cards + Band 3: 2-Col 3D Stage & Lab Feed */}
      <section className="saathi-bento flex w-full flex-col overflow-hidden p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3.5">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
              {doctor.department} Waiting Queue · {doctor.room_no}
            </h2>
            <p className="text-xs text-[var(--text-2)]">
              Click any patient card to select, call into room, or open Consultation Notes
            </p>
          </div>
          {openLabEx[0] && (
            <button
              type="button"
              onClick={() => onAcceptException(openLabEx[0].id)}
              className="saathi-btn-primary h-9 rounded-full px-4 text-xs font-semibold"
            >
              Accept Lab Boomerang
            </button>
          )}
        </div>

        <div className="space-y-3">
          {mySlots.map((slot, idx) => {
            const slotPatient = slot.patient_id
              ? snapshot.patients.find((p) => p.id === slot.patient_id) || null
              : null;
            const journey = slot.journey_status || "AT_HOME";
            const journeyDotColor =
              journey === "ARRIVED" || journey === "IN_CONSULTATION"
                ? "bg-[#3DBE8B]"
                : journey === "EN_ROUTE"
                  ? "bg-[#2A8C82]"
                  : journey === "HOLD_EMERGENCY"
                    ? "bg-[#A9443A]"
                    : "bg-[#E7A544]";
            const journeyLabel =
              journey === "EN_ROUTE"
                ? `En Route · ${slotPatient?.travel_time_mins ?? 25}m`
                : journey === "ARRIVED"
                  ? "Arrived at Clinic"
                  : journey === "HOLD_EMERGENCY"
                    ? "Held (Emergency)"
                    : journey === "IN_CONSULTATION"
                      ? "In Room"
                      : journey === "COMPLETED"
                        ? "Done"
                        : `At Home (${slot.leave_home_window || "Scheduled"})`;
            const sev: SemanticStatus =
              slot.status === "IN_CONSULTATION"
                ? "OK"
                : slot.visit_type === "LAB_BOOMERANG"
                  ? "INFO"
                  : slot.status === "BOOKED"
                    ? "WARN"
                    : "INFO";
            const selected =
              slot.status === "IN_CONSULTATION" || slot.id === selectedSlotId;

            return (
              <div
                key={`${slot.id}-v${slot.version}-${slot.status}-${journey}`}
                onClick={() => {
                  if (WAITING_STATUSES.has(slot.status) && slot.patient_id) {
                    setSelectedSlotId(slot.id);
                  } else {
                    openChartForSlot(slot);
                  }
                }}
                className={`animate-row-enter flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 transition ${
                  slot.patient_id
                    ? "cursor-pointer hover:border-[#B6C5B4] hover:bg-[var(--bg-2)]/70"
                    : "opacity-65"
                } ${
                  selected
                    ? "border-[var(--brand)] bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]/25"
                    : "border-[var(--line)] bg-[var(--bg-0)]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full num text-xs font-bold ${
                      selected
                        ? "bg-[var(--brand)] text-white"
                        : "border border-[var(--line-strong)] bg-[var(--bg-1)] text-[var(--text-1)]"
                    }`}
                  >
                    #{slot.queue_position ?? idx + 1}
                  </span>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className={`h-2 w-2 rounded-full ${journeyDotColor}`} />
                      <span className="text-sm font-semibold text-[var(--text-1)]">
                        {slot.patient_name || "Open Pool"}
                      </span>
                      <span className="num text-xs font-semibold text-[var(--text-2)]">
                        {slot.slot_time}
                      </span>
                      <StatusBadge status={sev} label={slot.status} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-2)]">
                      <span className="num text-[var(--text-3)]">
                        {slot.patient_uhid || "Available for Waitlist"}
                      </span>
                      <span>· {journeyLabel}</span>
                      {slot.prep_checklist?.wheelchair_needed && (
                        <span className="rounded-full border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warn)]">
                          Wheelchair
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {slot.patient_id && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openChartForSlot(slot);
                      }}
                      className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-1)] hover:border-[var(--brand)]"
                    >
                      Chart &amp; Report
                    </button>
                    {WAITING_STATUSES.has(slot.status) && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCallNextClick(slot.id);
                          }}
                          className="saathi-btn-primary rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                        >
                          Call This Patient Now
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCompleteConsult(slot.id);
                          }}
                          className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-2)] hover:text-[var(--text-1)]"
                        >
                          Complete
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Band 3: Spacious 2-Col 3D Stage + Real-time Waitlist Sniper & Lab Feed */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="saathi-bento min-h-[400px] overflow-hidden p-5 xl:col-span-7">
          <div className="h-[360px] w-full overflow-hidden rounded-2xl border border-[var(--line)]">
            <SaathiAgentStage
              snapshot={snapshot}
              layout="twin"
              selectedEntityKey={doctor.room_no}
              activeSpark={activeSpark}
              analyser={analyser}
              micActive={micActive}
              detectedLang={detectedLang}
              replanStats={replanStats}
              themeMode={themeMode}
            />
          </div>
        </section>

        <section className="saathi-bento flex flex-col p-6 xl:col-span-5">
          <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2.5">
            <span className="font-editorial text-base font-semibold text-[var(--text-1)]">
              Live Waitlist &amp; Lab Feed
            </span>
            <span className="num text-[11px] text-[var(--text-3)]">
              {snipeNotices.length} fills · {myExceptions.length} updates
            </span>
          </div>
          <div className="space-y-3">
            {myExceptions.map((exc) => (
              <div
                key={`${exc.id}-${exc.status}`}
                className="animate-row-enter flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5"
              >
                <div>
                  <StatusBadge status={exc.severity} label={exc.kind.replace(/_/g, " ")} />
                  <div className="mt-1.5 text-xs font-semibold text-[var(--text-1)]">
                    {exc.title}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-2)]">{exc.summary}</p>
                </div>
                {exc.kind === "LAB_BOOMERANG" && exc.status === "OPEN" && (
                  <button
                    type="button"
                    onClick={() => onAcceptException(exc.id)}
                    className="saathi-btn-primary shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold"
                  >
                    Accept
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Consultation Notes & Final Report Dialog */}
      <DoctorPatientDialog
        open={Boolean(chartTarget)}
        patient={chartTarget?.patient || null}
        slot={chartTarget?.slot || null}
        doctorId={doctor.id}
        labOrders={snapshot.lab_orders}
        existingReports={snapshot.visit_reports || []}
        onClose={() => setChartTarget(null)}
        onSaveAndReport={onSaveAndReport}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                NURSE WORKSPACE                             */
/* -------------------------------------------------------------------------- */

export function NurseWorkspace({
  snapshot,
  nowMs,
  clockOffsetMs,
  themeMode,
  selectedRequest,
  selectedNodeKey,
  activeSpark,
  analyser,
  micActive,
  detectedLang,
  replanStats,
  onSelectRequest,
  onSelectNode,
  onAck,
  onResolve,
  onEscalate,
  onRebindBed,
}: {
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  themeMode: ThemeMode;
  selectedRequest: AssistanceRequest | null;
  selectedNodeKey: string | null;
  activeSpark: SparkEvent | null;
  analyser: AnalyserNode | null;
  micActive: boolean;
  detectedLang: string;
  replanStats: { moved: number; total: number } | null;
  onSelectRequest: (req: AssistanceRequest) => void;
  onSelectNode: (nodeId: string) => void;
  onAck: (id: string) => void;
  onResolve: (id: string) => void;
  onEscalate: (id: string) => void;
  onRebindBed?: (payload: {
    device_id: string;
    bed_id: string;
    new_patient_id: number | null;
  }) => void;
}) {
  const serverNowMs = nowMs + clockOffsetMs;
  const gateway = snapshot.devices.find((d) => d.device_type === "WARD_GATEWAY");
  const controllers = snapshot.devices.filter(
    (d) => d.device_type === "PATIENT_CONTROLLER"
  );
  const [rebindDeviceId, setRebindDeviceId] = useState(
    controllers[0]?.device_id || "Patient_Controller_01"
  );
  const [rebindBedId, setRebindBedId] = useState(controllers[0]?.bed_id || "102");
  const [rebindPatientId, setRebindPatientId] = useState<string>(
    controllers[0]?.patient_id ? String(controllers[0].patient_id) : ""
  );

  const sortedRequests = useMemo(() => {
    return [...snapshot.assistance_requests].sort((a, b) => {
      const aResolved = a.status === "RESOLVED" ? 1 : 0;
      const bResolved = b.status === "RESOLVED" ? 1 : 0;
      if (aResolved !== bResolved) return aResolved - bResolved;
      const aNpo = a.routed_reason === "NURSE NPO" ? 0 : 1;
      const bNpo = b.routed_reason === "NURSE NPO" ? 0 : 1;
      if (aNpo !== bNpo) return aNpo - bNpo;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [snapshot.assistance_requests]);

  const openCalls = sortedRequests.filter(
    (r) => r.status === "DELIVERED" || r.status === "ESCALATED"
  ).length;
  const npoAlerts = sortedRequests.filter(
    (r) => r.status !== "RESOLVED" && r.routed_reason === "NURSE NPO"
  ).length;
  const ackedCount = sortedRequests.filter((r) => r.status === "ACKNOWLEDGED").length;

  return (
    <div className="animate-fade-up flex w-full flex-col space-y-8">
      {/* Role Banner Strip */}
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <BedDouble className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
              Ward 2 &amp; CareBridge Telemetry Board
            </h1>
            <p className="text-xs text-[var(--text-2)]">
              Nurse Priya Nair · Ward 2 · NPO fasting alerts pinned at top
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={npoAlerts > 0 ? "CRIT" : "OK"} label={npoAlerts > 0 ? `${npoAlerts} NPO HOLD` : "ALL SAFE"} />
          <StatusBadge status={openCalls > 0 ? "WARN" : "OK"} label={`${openCalls} ACTIVE CALLS`} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-4">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--accent-amber)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Pending Bedside Calls
          </div>
          <div className="saathi-kpi-num mt-1.5 text-3xl text-[var(--warn)]">{openCalls}</div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
            Ward 2 active alerts
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-4">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--danger)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Fasting NPO Alerts
          </div>
          <div className="saathi-kpi-num mt-1.5 text-3xl text-[var(--crit)]">{npoAlerts}</div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
            Pinned strictly to Nurse
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-4">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--brand)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            In Progress (Acked)
          </div>
          <div className="saathi-kpi-num mt-1.5 text-3xl text-[var(--info)]">{ackedCount}</div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
            Ready to mark resolved
          </div>
        </div>

        <div className="saathi-bento saathi-bento-hover relative overflow-hidden p-4">
          <span className="absolute inset-x-0 top-0 h-1 bg-[var(--ok)]" />
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-2)]">
            Gateway Hardware
          </div>
          <div className="saathi-kpi-num mt-1.5 text-2xl text-[var(--ok)]">
            {gateway?.buzzer_active ? "BUZZING" : "READY"}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)]">
            USB {snapshot.links.USB} · Mesh {snapshot.links["ESP-NOW"]}
          </div>
        </div>
      </div>

      {/* Band 2: Full-Width 2-Col Spacious CareBridge Request Cards */}
      <section className="saathi-bento flex w-full flex-col p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--line)] pb-3.5">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
              Priority CareBridge Request Cards
            </h2>
            <p className="text-xs text-[var(--text-2)]">
              1-click Acknowledge → Mark Resolved → Escalate bedside calls
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {sortedRequests.map((req) => {
              const sev: SemanticStatus =
                req.status === "ESCALATED" || req.clinical_warning
                  ? "CRIT"
                  : req.status === "DELIVERED"
                    ? "WARN"
                    : req.status === "ACKNOWLEDGED"
                      ? "INFO"
                      : "OK";
              const isSelected = selectedRequest?.id === req.id;
              const stripeCls =
                sev === "CRIT"
                  ? "border-l-4 border-l-[#A9443A]"
                  : sev === "WARN"
                    ? "border-l-4 border-l-[#E7A544]"
                    : "border-l-4 border-l-[#516B53]";

              return (
                <div
                  key={`${req.id}-${req.status}-${req.retry_count}`}
                  onClick={() => onSelectRequest(req)}
                  className={`animate-row-enter cursor-pointer rounded-2xl border p-4 transition ${stripeCls} ${
                    isSelected
                      ? "border-[var(--brand)] bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]/25"
                      : "border-[var(--line)] bg-[var(--bg-0)] hover:border-[#B6C5B4] hover:bg-[var(--bg-2)]/70"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 py-0.5 num text-[11px] font-bold text-[var(--text-1)]">
                        BED {req.bed_id}
                      </span>
                      <span className="text-sm font-semibold text-[var(--text-1)]">
                        {req.request_type}
                      </span>
                      {req.routed_reason === "NURSE NPO" && (
                        <span className="rounded-full border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--crit)]">
                          NURSE NPO · Fasting
                        </span>
                      )}
                      <StatusBadge status={sev} label={req.status} />
                    </div>
                    <span className="num text-xs font-semibold text-[var(--text-1)]" suppressHydrationWarning>
                      {req.status === "RESOLVED"
                        ? "Done"
                        : formatSla(req.created_at, serverNowMs)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-[var(--text-2)]">
                      {req.patient_name || "Unbound"} · {req.source} · Ack:{" "}
                      <span className="num font-medium">{req.ack_origin || "pending"}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {(req.status === "DELIVERED" || req.status === "ESCALATED") && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAck(req.id);
                          }}
                          className="saathi-btn-primary rounded-full px-3 py-1 text-[11px] font-semibold"
                        >
                          1. Acknowledge
                        </button>
                      )}
                      {req.status === "ACKNOWLEDGED" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onResolve(req.id);
                          }}
                          className="rounded-full border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-1 text-[11px] font-semibold text-[var(--ok)] transition hover:opacity-90"
                        >
                          2. Mark Resolved
                        </button>
                      )}
                      {req.status !== "RESOLVED" && req.status !== "ESCALATED" && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEscalate(req.id);
                          }}
                          className="rounded-full border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 py-1 text-[11px] font-semibold text-[var(--crit)] transition hover:opacity-90"
                        >
                          Escalate
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </section>

      {/* Band 3: Spacious Hardware OLED Mirror + 3D Twin Side-by-Side */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="saathi-bento min-h-[400px] overflow-hidden p-5 xl:col-span-7">
          <div className="h-[360px] w-full overflow-hidden rounded-2xl border border-[var(--line)]">
            <SaathiAgentStage
              snapshot={snapshot}
              layout="twin"
              selectedEntityKey={selectedNodeKey}
              activeSpark={activeSpark}
              analyser={analyser}
              micActive={micActive}
              detectedLang={detectedLang}
              replanStats={replanStats}
              themeMode={themeMode}
              onSelectNode={onSelectNode}
            />
          </div>
        </section>

        <section className="saathi-bento flex flex-col justify-between gap-4 p-6 xl:col-span-5">
            <MiniGatewayOled
              line1={gateway?.oled_line1 || "WARD 2 GATEWAY"}
              line2={gateway?.oled_line2 || "LINK: UP"}
              line3={gateway?.oled_line3 || "IDLE"}
              buzzer={Boolean(gateway?.buzzer_active)}
            />
            {selectedRequest && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3 num text-[11px]">
                <div className="font-semibold text-[var(--text-1)]">
                  Bed {selectedRequest.bed_id} · {selectedRequest.status}
                </div>
                <div className="mt-1 text-[var(--text-2)]">
                  Ack origin: {selectedRequest.ack_origin || "pending"} · Retries:{" "}
                  {selectedRequest.retry_count}
                </div>
              </div>
            )}

            {onRebindBed && controllers.length > 0 && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-1)]">
                  <Cpu className="h-3.5 w-3.5 text-[var(--brand)]" />
                  <span>Quick Device-to-Bed Rebind</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    value={rebindDeviceId}
                    onChange={(e) => setRebindDeviceId(e.target.value)}
                    className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 num text-[11px] text-[var(--text-1)]"
                  >
                    {controllers.map((c) => (
                      <option key={c.device_id} value={c.device_id}>
                        {c.device_id}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={rebindBedId}
                    onChange={(e) => setRebindBedId(e.target.value)}
                    placeholder="Bed"
                    className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 num text-[11px] text-[var(--text-1)]"
                  />
                  <select
                    value={rebindPatientId}
                    onChange={(e) => setRebindPatientId(e.target.value)}
                    className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2 text-[11px] text-[var(--text-1)]"
                  >
                    <option value="">Unbound</option>
                    {snapshot.patients.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onRebindBed({
                      device_id: rebindDeviceId,
                      bed_id: rebindBedId.trim() || "102",
                      new_patient_id: rebindPatientId ? Number(rebindPatientId) : null,
                    })
                  }
                  className="mt-2 h-7 w-full rounded-lg bg-[var(--brand)] text-[11px] font-semibold text-white transition hover:bg-[var(--brand-hover)]"
                >
                  Apply Bed Rebind
                </button>
              </div>
            )}
          </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                  PATIENT WORKSPACE — STRICT TWO-VIEW SPLIT                 */
/* -------------------------------------------------------------------------- */

function PatientBillCard({
  patient,
  latestSeq,
}: {
  patient: Patient;
  latestSeq: number;
}) {
  const [bill, setBill] = useState<PatientBill | null>(null);
  const [paying, setPaying] = useState(false);
  const [paidMsg, setPaidMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    saathiServerApi
      .getFinanceSummary()
      .then((res) => {
        if (cancelled) return;
        const matched =
          res.bills.find(
            (b) => b.patient_id === patient.id || b.uhid === patient.uhid
          ) || null;
        setBill(matched);
      })
      .catch(() => {
        // non-blocking when offline
      });
    return () => {
      cancelled = true;
    };
  }, [patient.id, patient.uhid, latestSeq]);

  if (!bill) return null;

  const fmt = (n: number) => `₹${new Intl.NumberFormat("en-IN").format(n)}`;
  const tone =
    bill.status === "PAID"
      ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
      : bill.status === "PARTIAL"
        ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
        : "border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--danger)]";

  const handlePayUpi = async () => {
    if (bill.balance_inr <= 0) return;
    setPaying(true);
    setPaidMsg(null);
    try {
      const res = await saathiServerApi.payBill(bill.id, {
        amount_inr: bill.balance_inr,
        payment_method: "UPI",
        op_id: makeOpId("patupi"),
      });
      const updated =
        res.bills.find((b) => b.id === bill.id) || null;
      if (updated) setBill(updated);
      setPaidMsg(`Paid ${fmt(bill.balance_inr)} via UPI`);
    } catch {
      setPaidMsg("Unable to process payment right now");
    } finally {
      setPaying(false);
    }
  };

  return (
    <section className="saathi-bento p-5 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <Receipt className="h-4 w-4" />
          </span>
          <div>
            <h3 className="font-editorial text-base font-semibold text-[var(--text-1)]">
              My Visit Bill
            </h3>
            <p className="num text-[11px] text-[var(--text-3)]">
              {bill.uhid} · {bill.visit_type}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-3 py-0.5 num text-[11px] font-semibold ${tone}`}
        >
          {bill.status}
        </span>
      </div>

      <div className="mt-3 space-y-1.5">
        {bill.items.map((item, idx) => (
          <div
            key={`${bill.id}-line-${idx}`}
            className="flex items-center justify-between text-xs"
          >
            <span className="text-[var(--text-2)]">{item.label}</span>
            <span className="num font-semibold text-[var(--text-1)]">
              {fmt(item.amount_inr)}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-2)] px-4 py-3">
        <div>
          <div className="text-[11px] text-[var(--text-2)]">
            Total {fmt(bill.total_inr)} · Paid {fmt(bill.paid_inr)}
          </div>
          <div className="font-editorial text-lg font-bold text-[var(--text-1)]">
            {bill.balance_inr > 0
              ? `Balance Due: ${fmt(bill.balance_inr)}`
              : "Settled in Full"}
          </div>
          {paidMsg && (
            <div className="mt-0.5 text-[11px] font-medium text-[var(--ok)]">
              {paidMsg}
            </div>
          )}
        </div>

        {bill.balance_inr > 0 ? (
          <button
            type="button"
            disabled={paying}
            onClick={handlePayUpi}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
          >
            <IndianRupee className="h-3.5 w-3.5" />
            <span>{paying ? "Processing..." : `Pay ${fmt(bill.balance_inr)} via UPI`}</span>
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ok-border)] bg-[var(--bg-1)] px-3 py-1 text-xs font-semibold text-[var(--ok)]">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Paid ({bill.payment_method})</span>
          </span>
        )}
      </div>
    </section>
  );
}

interface PatientWorkspaceProps {
  user: AuthUser;
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  soundEnabled: boolean;
  busy: boolean;
  onRequestHelp: (
    requestType: "WATER" | "BATHROOM" | "POSITION" | "DIRECT_NURSE_CALL" | "DISCOMFORT"
  ) => void;
  onVerifyCaregiver: (patientId: number, verified: boolean) => void;
  onUpdateTravel: (
    patientId: number,
    payload: {
      location_label: string;
      travel_time_mins: number;
      travel_distance_km: number;
      traffic_level: "LIGHT" | "MODERATE" | "HEAVY";
      traffic_adjusted?: boolean;
    }
  ) => void;
  onJourneyAction?: (
    patientId: number,
    payload: {
      action: "ON_MY_WAY" | "RUNNING_LATE" | "SWAP_DOCTOR";
      delay_mins?: number;
      target_doctor_id?: number;
    }
  ) => void;
  onUpdateChecklist?: (
    patientId: number,
    payload: {
      fasting_done: boolean;
      reports_ready: boolean;
      wheelchair_needed: boolean;
    }
  ) => void;
  onBookAppointment?: (
    patientId: number,
    payload?: {
      slot_id?: number;
      doctor_id?: number;
      department?: string;
    }
  ) => void;
  onMarkNotificationRead: (notifId: string) => void;
  onOpenVoice: () => void;
  onApplySnapshot?: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}

function NotificationTray({
  notifications,
  onMarkNotificationRead,
  onReportClick,
}: {
  notifications: Snapshot["patient_notifications"];
  onMarkNotificationRead: (id: string) => void;
  onReportClick: () => void;
}) {
  if (!notifications || notifications.length === 0) return null;

  return (
    <section className="space-y-2 print:hidden">
      {notifications.slice(0, 3).map((notif) => {
        const isTurn = notif.category === "YOUR_TURN";
        const isLeave = notif.category === "LEAVE_NOW";
        const isReport = notif.category === "REPORT_READY";
        const tone = isTurn
          ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
          : isLeave || notif.category === "EMERGENCY_HOLD"
            ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
            : isReport
              ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]"
              : "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]";

        return (
          <div
            key={notif.id}
            onClick={() => {
              if (isReport) onReportClick();
            }}
            className={`animate-row-enter flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${tone} ${
              isReport ? "cursor-pointer" : ""
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-bold">
                <span className={isTurn ? "animate-pulse" : ""}>●</span>
                <span>{notif.title}</span>
                {!notif.is_read && (
                  <span className="rounded-full bg-[var(--bg-1)] px-2 py-0.5 num text-[9px] font-semibold uppercase text-[var(--text-1)]">
                    NEW
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-1)]">{notif.message}</p>
            </div>
            {!notif.is_read && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkNotificationRead(notif.id);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-1)]"
              >
                <Check className="h-3 w-3" />
                <span>Mark read</span>
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function AtHomeOutpatientView({
  user,
  patient,
  portalState,
  snapshot,
  nowMs,
  clockOffsetMs,
  busy,
  onUpdateTravel,
  onJourneyAction,
  onUpdateChecklist,
  onBookAppointment,
  onMarkNotificationRead,
  onOpenVoice,
  onApplySnapshot,
  onNotice,
}: {
  user: AuthUser;
  patient: Patient;
  portalState: PatientPortalState | null;
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  busy: boolean;
  onUpdateTravel: PatientWorkspaceProps["onUpdateTravel"];
  onJourneyAction?: PatientWorkspaceProps["onJourneyAction"];
  onUpdateChecklist?: PatientWorkspaceProps["onUpdateChecklist"];
  onBookAppointment?: PatientWorkspaceProps["onBookAppointment"];
  onMarkNotificationRead: (notifId: string) => void;
  onOpenVoice: () => void;
  onApplySnapshot?: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  const reportSectionRef = useRef<HTMLDivElement>(null);
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [bookingDoctorId, setBookingDoctorId] = useState<number | undefined>(undefined);
  const [bookingDoctors, setBookingDoctors] = useState<
    { id: number; name: string; department: string; room_no: string; ewma_consult_mins: number }[]
  >([]);

  const mySlots = snapshot.opd_slots.filter(
    (s) =>
      s.patient_id === patient.id &&
      (s.status === "BOOKED" || s.status === "IN_CONSULTATION")
  );
  const activeSlot =
    mySlots.find((s) => s.id === selectedSlotId) ||
    mySlots[0] ||
    (portalState?.appointment as OpdSlot | null) ||
    null;

  useEffect(() => {
    if (activeSlot) return;
    let cancelled = false;
    saathiServerApi
      .getBookingOptions()
      .then((res) => {
        if (!cancelled && Array.isArray(res.doctors) && res.doctors.length > 0) {
          setBookingDoctors(res.doctors);
          setBookingDoctorId((prev) => prev ?? res.doctors[0].id);
        }
      })
      .catch(() => {
        // fallback to snapshot.doctors when offline
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlot]);
  const activeDoctor = activeSlot
    ? snapshot.doctors.find((d) => d.id === activeSlot.doctor_id) ||
      (portalState?.doctor as Snapshot["doctors"][number] | null) ||
      null
    : snapshot.doctors[0] || null;

  const queueAhead = useMemo(() => {
    if (!activeSlot || !activeDoctor) return 1;
    if (activeSlot.status === "IN_CONSULTATION") return 0;
    if (typeof activeSlot.queue_position === "number") return activeSlot.queue_position;
    return snapshot.opd_slots.filter(
      (s) =>
        s.doctor_id === activeDoctor.id &&
        s.status === "BOOKED" &&
        new Date(s.scheduled_at).getTime() <= new Date(activeSlot.scheduled_at).getTime()
    ).length;
  }, [activeSlot, activeDoctor, snapshot.opd_slots]);

  const myNotifications = useMemo(
    () =>
      (snapshot.patient_notifications || []).filter(
        (n) => n.patient_id === patient.id
      ),
    [snapshot.patient_notifications, patient.id]
  );
  const unreadNotifs = myNotifications.filter((n) => !n.is_read);

  const myReports = useMemo(
    () =>
      (snapshot.visit_reports || []).filter(
        (r) => r.patient_id === patient.id && r.status === "PUBLISHED"
      ),
    [snapshot.visit_reports, patient.id]
  );

  const holdNotif = myNotifications.find((n) => n.category === "EMERGENCY_HOLD") || null;
  const journey =
    activeSlot?.journey_status || portalState?.journey_status || "AT_HOME";
  const isEmergencyHeld = journey === "HOLD_EMERGENCY";
  const isCheckedIn =
    activeSlot?.status === "IN_CONSULTATION" || journey === "ARRIVED";

  const peerDoctor =
    (holdNotif?.alt_doctor_id &&
      snapshot.doctors.find((d) => d.id === holdNotif.alt_doctor_id)) ||
    (portalState?.emergency_swap_option?.doctor_id &&
      snapshot.doctors.find(
        (d) => d.id === portalState.emergency_swap_option?.doctor_id
      )) ||
    snapshot.doctors.find(
      (d) =>
        activeDoctor &&
        d.id !== activeDoctor.id &&
        d.department === activeDoctor.department &&
        d.status === "AVAILABLE"
    ) ||
    null;

  const currentChecklist = activeSlot?.prep_checklist ||
    portalState?.prep_checklist || {
      fasting_done: false,
      reports_ready: false,
      wheelchair_needed: false,
    };

  const statusBadgeText =
    activeSlot?.status === "IN_CONSULTATION"
      ? `Outpatient · In Room (${activeDoctor?.room_no || "Consult 1"})`
      : journey === "ARRIVED"
        ? "Outpatient · Arrived"
        : journey === "EN_ROUTE"
          ? "Outpatient · En Route"
          : journey === "HOLD_EMERGENCY"
            ? "Outpatient · Emergency Hold"
            : "Outpatient · At Home";

  return (
    <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-8">
      {/* Header Badge */}
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-4 p-5 print:hidden">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-0.5 num text-[11px] font-semibold text-[var(--ok)]">
              <Home className="h-3.5 w-3.5" />
              <span>{statusBadgeText}</span>
            </span>
            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[11px] font-semibold text-[var(--text-2)]">
              {patient.uhid || user.uhid}
            </span>
          </div>
          <h2 className="font-editorial mt-2.5 text-2xl font-semibold text-[var(--text-1)]">
            Namaste, {patient.name || user.name}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            Attending Doctor: <strong>{activeDoctor?.name || "Dr. Kavitha Rao"}</strong> ·{" "}
            {activeDoctor?.department || "Cardiology"} ({activeDoctor?.room_no || "Consult 1"})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setBookModalOpen(true)}
            className="saathi-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-semibold"
          >
            <CalendarPlus className="h-4 w-4" />
            <span>Book Appointment</span>
          </button>
          <button
            type="button"
            onClick={onOpenVoice}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 text-xs font-semibold text-[var(--brand)] transition hover:opacity-90"
          >
            <Mic className="h-4 w-4" />
            <span>Speak with SAATHI Voice (EN / HI / KN / TE)</span>
          </button>
        </div>
      </section>

      {/* Boarding-Pass Appointment Selector Strip */}
      {mySlots.length > 0 && (
        <section className="saathi-bento flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 print:hidden">
          <div className="font-editorial text-sm font-semibold text-[var(--text-1)]">
            My Appointments ({mySlots.length})
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {mySlots.map((slot) => {
              const selected = activeSlot?.id === slot.id;
              return (
                <button
                  key={slot.id}
                  type="button"
                  onClick={() => setSelectedSlotId(slot.id)}
                  className={`rounded-full border px-3.5 py-1 num text-[11px] font-semibold transition ${
                    selected
                      ? "border-[var(--brand)] bg-[var(--brand)] text-white shadow-sm"
                      : "border-[var(--line)] bg-[var(--bg-2)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                  }`}
                >
                  {slot.slot_time} · {slot.doctor_name} ({slot.department})
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Live OPD Notifications */}
      <NotificationTray
        notifications={myNotifications}
        onMarkNotificationRead={onMarkNotificationRead}
        onReportClick={() =>
          reportSectionRef.current?.scrollIntoView({ behavior: "smooth" })
        }
      />

      {/* Quick Re-Book Card when no active OPD slot exists */}
      {!activeSlot && onBookAppointment && (
        <section className="surface-card flex flex-wrap items-center justify-between gap-3 border-[var(--brand-border)] bg-[var(--brand-soft)] p-4 print:hidden">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[var(--text-1)]">
              No active OPD appointment scheduled
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              Book the next open OPD slot to activate live Leave-By tracking and Bengaluru arrival routing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(bookingDoctors.length > 0 ? bookingDoctors : snapshot.doctors).length > 0 && (
              <select
                value={
                  bookingDoctorId ??
                  (bookingDoctors[0]?.id || snapshot.doctors[0]?.id || "")
                }
                onChange={(e) => setBookingDoctorId(Number(e.target.value))}
                className="h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 text-xs font-medium text-[var(--text-1)]"
              >
                {(bookingDoctors.length > 0 ? bookingDoctors : snapshot.doctors).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.department}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const chosenList =
                  bookingDoctors.length > 0 ? bookingDoctors : snapshot.doctors;
                const chosenDoc =
                  chosenList.find((d) => d.id === bookingDoctorId) || chosenList[0];
                onBookAppointment(patient.id, {
                  doctor_id: chosenDoc?.id,
                  department: chosenDoc?.department || "Cardiology",
                });
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <span>Book OPD Slot</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      )}

      {/* Emergency Hold & 1-Tap Switch Doctor */}
      {isEmergencyHeld && (
        <section className="animate-row-enter rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] p-4 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--warn)]">
                <Siren className="h-4 w-4" />
                <span>
                  {activeDoctor?.name || "Your Doctor"} was called to an urgent emergency — Leave-By timer paused
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--text-1)]">
                {holdNotif?.message ||
                  "Wait comfortably at home until consultations resume, or switch to an available peer specialist now."}
              </p>
            </div>
            {peerDoctor && onJourneyAction && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onJourneyAction(patient.id, {
                    action: "SWAP_DOCTOR",
                    target_doctor_id: peerDoctor.id,
                  })
                }
                className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[var(--brand)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
              >
                <Stethoscope className="h-3.5 w-3.5" />
                <span>
                  Switch to {peerDoctor.name} (~
                  {holdNotif?.alt_wait_mins ??
                    portalState?.emergency_swap_option?.est_wait_mins ??
                    Math.round(peerDoctor.ewma_consult_mins)}
                  m wait)
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Band 1/2: Wide Hero Bengaluru Arrival Map + Leave-By/Checklist Panel (xl:grid-cols-12 gap-6) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 print:hidden">
        <div className="xl:col-span-8">
          {isCheckedIn ? (
            <section className="saathi-bento flex min-h-[420px] flex-wrap items-center justify-between gap-4 border-[var(--ok-border)] bg-[var(--ok-bg)] p-6">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--ok)]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {activeSlot?.status === "IN_CONSULTATION"
                      ? `Consultation Active · ${activeDoctor?.room_no || "Consult 1"}`
                      : `Checked In at Clinic — Waiting for ${activeDoctor?.room_no || "Consult 1"}`}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium text-[var(--text-1)]">
                  {activeSlot?.status === "IN_CONSULTATION"
                    ? `${activeDoctor?.name || "Doctor"} is ready for you now.`
                    : `You are checked in with ${activeDoctor?.name || "your doctor"}. Please relax in the reception lounge.`}
                </p>
              </div>
              {activeSlot?.slot_time && (
                <span className="rounded-full border border-[var(--ok-border)] bg-[var(--bg-1)] px-3.5 py-1.5 num text-xs font-semibold text-[var(--ok)]">
                  Slot {activeSlot.slot_time}
                </span>
              )}
            </section>
          ) : (
            <div className="relative min-h-[420px] overflow-hidden rounded-3xl border border-[#CFD8CE] bg-[var(--bg-1)] shadow-lg">
              <div className="pointer-events-none relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--bg-1)]/90 px-5 py-3 backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-3 py-1 num text-[11px] font-semibold text-[var(--brand)]">
                    {patient.location_label || "Yelahanka"} ·{" "}
                    {patient.travel_distance_km ?? 6.2} km
                  </span>
                  <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-3 py-1 num text-[11px] font-semibold text-[var(--text-1)]">
                    ~{patient.travel_time_mins ?? 24}m ETA ({patient.traffic_level || "MODERATE"})
                  </span>
                </div>
                <div className="rounded-2xl border border-[#E7A544]/60 bg-[#FAF6EC]/95 px-3.5 py-1.5 ring-2 ring-[#E7A544]/20">
                  <span className="block text-[9px] font-semibold uppercase tracking-wider text-[#9A6414]">
                    Recommended Leave-By
                  </span>
                  <span className="saathi-kpi-num text-base text-[#1F2720]">
                    {activeSlot?.leave_home_window || "Next 15m Window"}
                  </span>
                </div>
              </div>

              <PatientArrivalMap
                patient={patient}
                slot={activeSlot}
                doctor={activeDoctor}
                queueAhead={queueAhead}
                nowMs={nowMs}
                clockOffsetMs={clockOffsetMs}
                busy={busy}
                onUpdateTravel={(payload) => onUpdateTravel(patient.id, payload)}
                onJourneyAction={
                  onJourneyAction
                    ? (action) =>
                        onJourneyAction(patient.id, {
                          action,
                          delay_mins: action === "RUNNING_LATE" ? 15 : undefined,
                        })
                    : undefined
                }
              />
            </div>
          )}
        </div>

        {/* Right 4-Col: Leave-By / Pre-Visit Checklist */}
        <div className="flex flex-col gap-6 xl:col-span-4">
          {onUpdateChecklist && (
            <section className="saathi-bento flex-1 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-editorial text-base font-semibold text-[var(--text-1)]">
                    Before You Leave Home
                  </h3>
                  <p className="text-xs text-[var(--text-2)]">
                    Syncs directly with {activeDoctor?.name || "Dr. Kavitha Rao"} and OPD Gate.
                  </p>
                </div>
                <span className="rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 num text-[11px] font-semibold text-[var(--brand)]">
                  {[
                    currentChecklist.fasting_done,
                    currentChecklist.reports_ready,
                    currentChecklist.wheelchair_needed,
                  ].filter(Boolean).length}
                  /3 Ready
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {[
                  {
                    key: "fasting_done" as const,
                    title: "Prep / Fasting Done",
                    sub: "Confirms pre-visit instructions",
                  },
                  {
                    key: "reports_ready" as const,
                    title: "Reports Ready",
                    sub: "Prior scans & prescriptions packed",
                  },
                  {
                    key: "wheelchair_needed" as const,
                    title: "Request Wheelchair at Gate",
                    sub: "Dispatches OPD gate attendant",
                  },
                ].map((item) => {
                  const checked = Boolean(currentChecklist[item.key]);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onUpdateChecklist(patient.id, {
                          fasting_done: Boolean(currentChecklist.fasting_done),
                          reports_ready: Boolean(currentChecklist.reports_ready),
                          wheelchair_needed: Boolean(currentChecklist.wheelchair_needed),
                          [item.key]: !checked,
                        })
                      }
                      className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                        checked
                          ? "border-[var(--brand-border)] bg-[var(--brand-soft)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] hover:border-[var(--line-strong)]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? "border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-ink)]"
                            : "border-[var(--line-strong)] bg-[var(--bg-1)]"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-1)]">{item.title}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--text-2)]">{item.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Doctor's Final Visit Report */}
      <div ref={reportSectionRef}>
        <PatientReportCard
          reports={myReports}
          hasUnreadReport={unreadNotifs.some((n) => n.category === "REPORT_READY")}
        />
      </div>

      {/* Patient Visit Bill & 1-Tap UPI Pay */}
      <PatientBillCard patient={patient} latestSeq={snapshot.latest_seq} />

      {/* 24x7 Multilingual Voice & Text Receptionist Desk */}
      <PatientReceptionistDesk
        patientId={patient.id}
        patientName={patient.name || user.name}
        onApplySnapshot={(nextSnap) => onApplySnapshot?.(nextSnap)}
        onNotice={onNotice}
      />

      <BookAppointmentModal
        open={bookModalOpen}
        patientId={patient.id}
        patientName={patient.name || user.name}
        onClose={() => setBookModalOpen(false)}
        onBooked={(nextSnap) => onApplySnapshot?.(nextSnap)}
        onNotice={onNotice}
      />
    </div>
  );
}

export function InHospitalBedView({
  user,
  patient,
  portalState,
  snapshot,
  nowMs,
  clockOffsetMs,
  busy,
  onRequestHelp,
  onVerifyCaregiver,
  onMarkNotificationRead,
  onOpenVoice,
  onApplySnapshot,
  onNotice,
}: {
  user: AuthUser;
  patient: Patient;
  portalState: PatientPortalState | null;
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  busy: boolean;
  onRequestHelp: PatientWorkspaceProps["onRequestHelp"];
  onVerifyCaregiver: PatientWorkspaceProps["onVerifyCaregiver"];
  onMarkNotificationRead: (notifId: string) => void;
  onOpenVoice: () => void;
  onApplySnapshot?: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  const reportSectionRef = useRef<HTMLDivElement>(null);
  const [followUpModalOpen, setFollowUpModalOpen] = useState(false);
  const bedId = patient.bed_id || user.bed_id || "102";

  const attending =
    (portalState?.doctor as Snapshot["doctors"][number] | null) ||
    snapshot.doctors.find((d) => d.department === "Cardiology") ||
    snapshot.doctors[0] ||
    null;

  const myNotifications = useMemo(
    () =>
      (snapshot.patient_notifications || []).filter(
        (n) => n.patient_id === patient.id
      ),
    [snapshot.patient_notifications, patient.id]
  );
  const unreadNotifs = myNotifications.filter((n) => !n.is_read);

  const myReports = useMemo(
    () =>
      (snapshot.visit_reports || []).filter(
        (r) => r.patient_id === patient.id && r.status === "PUBLISHED"
      ),
    [snapshot.visit_reports, patient.id]
  );

  const myRequests = snapshot.assistance_requests.filter(
    (r) => r.bed_id === bedId || r.patient_id === patient.id
  );
  const latestReq = myRequests[0] || null;
  const hwCtrl =
    portalState?.hardware_controller_status ||
    snapshot.devices.find(
      (d) =>
        d.device_type === "PATIENT_CONTROLLER" &&
        (d.bed_id === bedId || d.patient_id === patient.id)
    ) ||
    null;

  const activeStep = !latestReq
    ? 0
    : latestReq.status === "RESOLVED"
      ? 3
      : latestReq.status === "ACKNOWLEDGED"
        ? 2
        : 1;

  return (
    <div className="animate-fade-up mx-auto w-full max-w-6xl space-y-8">
      {/* Inpatient Header Banner */}
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-4 p-5 print:hidden">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--info-border)] bg-[var(--info-bg)] px-3 py-0.5 num text-[11px] font-semibold text-[var(--info)]">
              <BedDouble className="h-3.5 w-3.5" />
              <span>Inpatient · Ward 2 · Bed {bedId}</span>
            </span>
            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[11px] font-semibold text-[var(--text-2)]">
              {patient.uhid || user.uhid}
            </span>
            {patient.fasting_restriction && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7A544] bg-[#FAF6EC] px-3 py-0.5 text-[11px] font-semibold text-[#9A6414]">
                <AlertTriangle className="h-3.5 w-3.5 text-[#E7A544]" />
                <span>Fasting / NPO Active</span>
              </span>
            )}
          </div>
          <h2 className="font-editorial mt-2.5 text-2xl font-semibold text-[var(--text-1)]">
            Namaste, {patient.name || user.name}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-2)]">
            Attending Doctor: <strong>{attending?.name || "Dr. Kavitha Rao"}</strong> ·{" "}
            Ward 2 Inpatient Care
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFollowUpModalOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 text-xs font-semibold text-[var(--text-1)] transition hover:bg-[var(--bg-3)]"
          >
            <CalendarPlus className="h-4 w-4 text-[var(--brand)]" />
            <span>Book Follow-Up Visit</span>
          </button>
          <button
            type="button"
            onClick={onOpenVoice}
            className="saathi-btn-primary inline-flex h-10 items-center gap-2 rounded-full px-4 text-xs font-semibold"
          >
            <Mic className="h-4 w-4" />
            <span>Speak with SAATHI Voice (EN / HI / KN / TE)</span>
          </button>
        </div>
      </section>

      {/* Inpatient Notifications */}
      <NotificationTray
        notifications={myNotifications}
        onMarkNotificationRead={onMarkNotificationRead}
        onReportClick={() =>
          reportSectionRef.current?.scrollIntoView({ behavior: "smooth" })
        }
      />

      {/* CareBridge Bedside Touch Console + Glowing 3-Step Live Care Tracker */}
      <div className="space-y-5 print:hidden">
        <section className="saathi-bento p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                Bedside CareBridge Touch Console · Bed {bedId}
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-2)]">
                Large tactile requests route straight to Nurse Priya Nair or Ward 2 Attendants.
              </p>
            </div>
            {hwCtrl && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ok-border)] bg-[var(--ok-bg)] px-3 py-1 num text-[10px] font-semibold text-[var(--ok)]">
                <Activity className="h-3 w-3" />
                <span>
                  {hwCtrl.device_id} · {hwCtrl.link_status} ({hwCtrl.battery_pct}%)
                </span>
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestHelp("DIRECT_NURSE_CALL")}
              className="flex flex-col justify-between rounded-2xl border border-[var(--crit-border)] bg-[var(--crit-bg)] p-4 text-left shadow-sm transition hover:-translate-y-0.5 disabled:opacity-50"
            >
              <div className="flex items-center justify-between">
                <Bell className="h-5 w-5 text-[var(--crit)]" />
                <span className="rounded-full bg-[var(--crit)] px-2 py-0.5 num text-[9px] font-semibold text-white">
                  NURSE
                </span>
              </div>
              <div className="mt-3">
                <div className="text-sm font-semibold text-[var(--crit)]">
                  Direct Nurse Call
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--text-2)]">
                  Immediate priority alert
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestHelp("WATER")}
              className="flex flex-col justify-between rounded-2xl border border-[#E7A544]/60 bg-[#FAF6EC] p-4 text-left shadow-sm transition hover:-translate-y-0.5 disabled:opacity-50"
            >
              <Droplets className="h-5 w-5 text-[#9A6414]" />
              <div className="mt-3">
                <div className="text-sm font-semibold text-[#1F2720]">Water</div>
                <div className="mt-0.5 text-[11px] font-medium text-[var(--crit)]">
                  {patient.fasting_restriction
                    ? "NPO Active · Nurse Only"
                    : "Hydration check"}
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestHelp("BATHROOM")}
              className="flex flex-col justify-between rounded-2xl border border-[#CFD8CE] bg-[var(--bg-1)] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#4F6B52] hover:bg-[#F4F8F4] disabled:opacity-50"
            >
              <AlertTriangle className="h-5 w-5 text-[var(--info)]" />
              <div className="mt-3">
                <div className="text-sm font-semibold text-[var(--text-1)]">Bathroom</div>
                <div className="mt-0.5 text-[11px] text-[var(--text-2)]">Escort support</div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestHelp("POSITION")}
              className="flex flex-col justify-between rounded-2xl border border-[#CFD8CE] bg-[var(--bg-1)] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#4F6B52] hover:bg-[#F4F8F4] disabled:opacity-50"
            >
              <MoveVertical className="h-5 w-5 text-[var(--brand)]" />
              <div className="mt-3">
                <div className="text-sm font-semibold text-[var(--text-1)]">Position</div>
                <div className="mt-0.5 text-[11px] text-[var(--text-2)]">Bed elevation</div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onRequestHelp("DISCOMFORT")}
              className="flex flex-col justify-between rounded-2xl border border-[var(--crit-border)] bg-[var(--bg-1)] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[var(--crit)] disabled:opacity-50"
            >
              <Siren className="h-5 w-5 text-[var(--crit)]" />
              <div className="mt-3">
                <div className="text-sm font-semibold text-[var(--text-1)]">Discomfort</div>
                <div className="mt-0.5 text-[11px] text-[var(--text-2)]">Nurse check</div>
              </div>
            </button>
          </div>

          {/* Shared-Phone Caregiver Privacy Gate */}
          <div className="mt-5 rounded-2xl border border-[var(--line)] bg-[var(--bg-2)] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-1)]">
                {patient.caregiver_verified ? (
                  <Unlock className="h-4 w-4 text-[var(--ok)]" />
                ) : (
                  <Lock className="h-4 w-4 text-[var(--warn)]" />
                )}
                <span>Shared-Phone Caregiver Privacy</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  onVerifyCaregiver(patient.id, !patient.caregiver_verified)
                }
                className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-1)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-1)]"
              >
                {patient.caregiver_verified ? "Verified ✓" : "Verify Caregiver"}
              </button>
            </div>
            {patient.caregiver_verified ? (
              <p className="mt-2 text-[11px] text-[var(--text-2)]">
                Rounds summary: {patient.clinical_summary || patient.mobility_needs || "Post-op observation"}.
                Allergies: {patient.allergies || "None recorded"}.
              </p>
            ) : (
              <p className="mt-2 text-[11px] text-[var(--warn)]">
                Clinical notes hidden until caregiver verification is confirmed on shared phone.
              </p>
            )}
          </div>
        </section>

        {/* Glowing 3-Step Live Care Tracker + ESP32 Controller Status */}
        <section className="saathi-bento flex flex-col justify-between p-5 sm:p-6">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                  Live 3-Step Nurse Assistance Tracker
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">
                  Delivered ── Nurse Acknowledged ── Resolved
                </p>
              </div>
              {latestReq ? (
                <StatusBadge
                  status={
                    latestReq.status === "RESOLVED"
                      ? "OK"
                      : latestReq.status === "ACKNOWLEDGED"
                        ? "INFO"
                        : "WARN"
                  }
                  label={latestReq.request_type}
                />
              ) : (
                <span className="text-[11px] text-[var(--text-3)]">No active call</span>
              )}
            </div>

            {/* Horizontal Timeline Rail with animated sage fill bar */}
            <div className="mt-5">
              <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--bg-3)]">
                <div
                  className="h-full rounded-full bg-[var(--brand)] transition-all duration-500"
                  style={{
                    width:
                      activeStep === 0
                        ? "0%"
                        : activeStep === 1
                          ? "34%"
                          : activeStep === 2
                            ? "68%"
                            : "100%",
                  }}
                />
              </div>

              <div className="mt-3 grid grid-cols-3 gap-3">
                {[
                  { step: 1, title: "1. Delivered" },
                  { step: 2, title: "2. Nurse Acknowledged" },
                  { step: 3, title: "3. Resolved" },
                ].map((s) => {
                  const reached = activeStep >= s.step;
                  const current = activeStep === s.step;
                  return (
                    <div
                      key={s.step}
                      className={`rounded-2xl border px-3 py-3 text-center text-[11px] font-semibold transition ${
                        reached
                          ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-3)]"
                      }`}
                    >
                      <CheckCircle2
                        className={`mx-auto mb-1 h-4 w-4 ${current ? "animate-pulse" : ""}`}
                      />
                      <span>{s.title}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {latestReq && (
              <div className="mt-4 space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-2)]">Elapsed SLA Timer</span>
                  <span className="num font-semibold text-[var(--text-1)]" suppressHydrationWarning>
                    {latestReq.status === "RESOLVED"
                      ? "Resolved"
                      : formatSla(latestReq.created_at, nowMs + clockOffsetMs)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-2)]">Ack Origin</span>
                  <span className="num font-semibold text-[var(--text-1)]">
                    {latestReq.ack_origin === "gateway button"
                      ? "Gateway Button"
                      : latestReq.ack_origin === "console"
                        ? "Nurse Console"
                        : "Awaiting Nurse"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-2)]">Assigned Role</span>
                  <span className="num font-semibold text-[var(--brand)]">
                    {latestReq.routed_reason || latestReq.assigned_role}
                  </span>
                </div>
              </div>
            )}

            {latestReq?.routed_reason === "NURSE NPO" && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--crit-border)] bg-[var(--crit-bg)] px-3 py-2 text-[11px] font-medium text-[var(--crit)]">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  Fasting safety rule active: Water request routed strictly to Nurse Meera K.
                </span>
              </div>
            )}
          </div>

          {hwCtrl && (
            <div className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--bg-2)] p-3 num text-[11px] text-[var(--text-2)]">
              Synced ESP32 Controller:{" "}
              <strong className="text-[var(--text-1)]">{hwCtrl.device_id}</strong> · Bed{" "}
              {bedId} · RSSI {hwCtrl.rssi_dbm} dBm · Seq #{hwCtrl.last_seq}
            </div>
          )}
        </section>
      </div>

      {/* Band 3: Doctor Rounds Report & My Visit Bill (2-Col Bento Grid) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div ref={reportSectionRef}>
          <PatientReportCard
            reports={myReports}
            hasUnreadReport={unreadNotifs.some((n) => n.category === "REPORT_READY")}
          />
        </div>

        <PatientBillCard patient={patient} latestSeq={snapshot.latest_seq} />
      </div>

      <BookAppointmentModal
        open={followUpModalOpen}
        patientId={patient.id}
        patientName={patient.name || user.name}
        onClose={() => setFollowUpModalOpen(false)}
        onBooked={(nextSnap) => onApplySnapshot?.(nextSnap)}
        onNotice={onNotice}
      />
    </div>
  );
}

export function PatientWorkspace(props: PatientWorkspaceProps) {
  const { user, snapshot, soundEnabled } = props;
  const lastSeenNotifIdRef = useRef<string | null>(null);
  const [portalState, setPortalState] = useState<PatientPortalState | null>(null);

  const expectsInpatient =
    user.id === "UH-2041" ||
    user.care_setting === "INPATIENT" ||
    Boolean(user.bed_id);

  const patient: Patient = useMemo(() => {
    const byUhid = user.uhid
      ? snapshot.patients.find((p) => p.uhid === user.uhid)
      : undefined;
    if (byUhid) return byUhid;

    if (expectsInpatient) {
      return (
        snapshot.patients.find(
          (p) =>
            (user.bed_id && p.bed_id === user.bed_id) ||
            (user.patient_id && p.id === user.patient_id && p.bed_id !== null)
        ) ||
        snapshot.patients.find((p) => p.bed_id === "102") || {
          id: user.patient_id || 2,
          uhid: user.uhid || "UH-2041",
          name: user.name || "Ramesh Kumar",
          phone: "+91-9845011202",
          shared_phone_flag: true,
          caregiver_verified: true,
          abha_id: null,
          preferred_lang: "hi",
          mobility_needs: "Post-op NPO",
          fasting_restriction: true,
          bed_id: user.bed_id || "102",
          care_setting: "INPATIENT",
        }
      );
    }

    return (
      snapshot.patients.find(
        (p) =>
          (user.patient_id && p.id === user.patient_id && p.bed_id === null) ||
          (p.name === "Ananya Sharma" && p.bed_id === null)
      ) ||
      snapshot.patients.find((p) => p.bed_id === null) || {
        id: user.patient_id || 15,
        uhid: user.uhid || "UH-2088",
        name: user.name || "Ananya Sharma",
        phone: "+91-9845099881",
        shared_phone_flag: false,
        caregiver_verified: true,
        abha_id: null,
        preferred_lang: "en",
        mobility_needs: "Independent",
        fasting_restriction: false,
        bed_id: null,
        care_setting: "OUTPATIENT",
        location_label: "Yelahanka New Town",
        travel_time_mins: 24,
        travel_distance_km: 6.2,
        traffic_level: "MODERATE",
      }
    );
  }, [snapshot.patients, user, expectsInpatient]);

  useEffect(() => {
    setPortalState(null);
    if (!patient.id) return;
    let cancelled = false;
    saathiServerApi
      .getPatientPortalState(patient.id)
      .then((res) => {
        if (!cancelled) setPortalState(res);
      })
      .catch(() => {
        // seamlessly operate off snapshot fallback
      });
    return () => {
      cancelled = true;
    };
  }, [patient.id, snapshot.latest_seq]);

  const topNotif = useMemo(
    () =>
      (snapshot.patient_notifications || []).find(
        (n) => n.patient_id === patient.id
      ) || null,
    [snapshot.patient_notifications, patient.id]
  );

  useEffect(() => {
    if (!topNotif) return;
    if (lastSeenNotifIdRef.current === null) {
      lastSeenNotifIdRef.current = topNotif.id;
      return;
    }
    if (topNotif.id !== lastSeenNotifIdRef.current) {
      lastSeenNotifIdRef.current = topNotif.id;
      if (soundEnabled) playCritChime();
    }
  }, [topNotif, soundEnabled]);

  const isInpatient =
    patient.bed_id != null || patient.care_setting === "INPATIENT";

  if (isInpatient) {
    return (
      <InHospitalBedView
        key={`inpatient-${patient.uhid}`}
        user={user}
        patient={patient}
        portalState={portalState}
        snapshot={snapshot}
        nowMs={props.nowMs}
        clockOffsetMs={props.clockOffsetMs}
        busy={props.busy}
        onRequestHelp={props.onRequestHelp}
        onVerifyCaregiver={props.onVerifyCaregiver}
        onMarkNotificationRead={props.onMarkNotificationRead}
        onOpenVoice={props.onOpenVoice}
        onApplySnapshot={props.onApplySnapshot}
        onNotice={props.onNotice}
      />
    );
  }

  return (
    <AtHomeOutpatientView
      key={`outpatient-${patient.uhid}`}
      user={user}
      patient={patient}
      portalState={portalState}
      snapshot={snapshot}
      nowMs={props.nowMs}
      clockOffsetMs={props.clockOffsetMs}
      busy={props.busy}
      onUpdateTravel={props.onUpdateTravel}
      onJourneyAction={props.onJourneyAction}
      onUpdateChecklist={props.onUpdateChecklist}
      onBookAppointment={props.onBookAppointment}
      onMarkNotificationRead={props.onMarkNotificationRead}
      onOpenVoice={props.onOpenVoice}
      onApplySnapshot={props.onApplySnapshot}
      onNotice={props.onNotice}
    />
  );
}

/* -------------------------------------------------------------------------- */
/*                     FINANCE & STOCK DEDICATED WORKSPACES                   */
/* -------------------------------------------------------------------------- */

export function FinanceManagerWorkspace({
  snapshot,
  financeRevision,
  busy,
  onApplySnapshot,
  onNotice,
}: {
  snapshot: Snapshot;
  financeRevision: number;
  busy: boolean;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  return (
    <div className="animate-fade-up mx-auto flex w-full max-w-6xl flex-col space-y-8">
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-3 p-6">
        <div className="flex items-center gap-3.5">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <IndianRupee className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
              Finance &amp; Hospital Billing Head · Accounts Wing
            </h1>
            <p className="text-xs text-[var(--text-2)]">
              Live salary payroll disbursement, OPD/Inpatient itemized invoices, and UPI/Card settlement.
            </p>
          </div>
        </div>
        <StatusBadge status="OK" label="FIN-01 · Vikram Deshmukh" />
      </section>

      <FinanceDashboard
        snapshot={snapshot}
        financeRevision={financeRevision}
        busy={busy}
        onApplySnapshot={onApplySnapshot}
        onNotice={onNotice}
      />
    </div>
  );
}

export function StockManagerWorkspace({
  inventoryRevision,
  onApplySnapshot,
  onNotice,
}: {
  inventoryRevision: number;
  onApplySnapshot: (next: Snapshot) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  return (
    <div className="animate-fade-up mx-auto flex w-full max-w-6xl flex-col space-y-8">
      <section className="saathi-bento flex flex-wrap items-center justify-between gap-3 p-6">
        <div className="flex items-center gap-3.5">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
            <Package className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-editorial text-xl font-semibold text-[var(--text-1)]">
              In-House Stock &amp; Pharmacy Manager · Central Pharmacy
            </h1>
            <p className="text-xs text-[var(--text-2)]">
              Real-time SKU stock ledger, low-threshold reorder alerts, ward dispatch &amp; restock.
            </p>
          </div>
        </div>
        <StatusBadge status="OK" label="STK-01 · Suresh Nair" />
      </section>

      <StockManagerPanel
        inventoryRevision={inventoryRevision}
        allowAdd
        onApplySnapshot={onApplySnapshot}
        onNotice={onNotice}
      />
    </div>
  );
}
