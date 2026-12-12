"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import type { InspectorSelection, Patient } from "@/types/saathi";

interface InspectorDrawerProps {
  selection: InspectorSelection | null;
  patients: Patient[];
  onClose: () => void;
  onAckRequest?: (id: string) => void;
  onResolveRequest?: (id: string) => void;
  onRouteNurse?: (id: string) => void;
  onEscalateRequest?: (id: string) => void;
  onAcceptException?: (id: string) => void;
  onOverrideSlot?: (
    slotId: number,
    payload: { leave_home_window?: string; reason: string }
  ) => void;
  onRebindBed?: (payload: {
    device_id: string;
    bed_id: string;
    new_patient_id: number | null;
  }) => void;
}

export default function InspectorDrawer({
  selection,
  patients,
  onClose,
  onAckRequest,
  onResolveRequest,
  onRouteNurse,
  onEscalateRequest,
  onAcceptException,
  onOverrideSlot,
  onRebindBed,
}: InspectorDrawerProps) {
  const [overrideWindow, setOverrideWindow] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [rebindBed, setRebindBed] = useState("102");
  const [rebindPatientId, setRebindPatientId] = useState<string>("");

  useEffect(() => {
    if (selection?.kind === "slot") {
      setOverrideWindow(selection.item.leave_home_window || "");
      setOverrideReason("");
    }
    if (selection?.kind === "device") {
      setRebindBed(selection.item.bed_id || "102");
      setRebindPatientId(
        selection.item.patient_id ? String(selection.item.patient_id) : ""
      );
    }
  }, [selection]);

  if (!selection) return null;

  const findPatient = (id: number | null | undefined) =>
    id ? patients.find((p) => p.id === id) : undefined;

  return (
    <>
      <div
        onClick={onClose}
        className="fixed bottom-[28px] inset-x-0 top-[56px] z-30 bg-slate-900/15 backdrop-blur-[1px]"
      />
      <aside
        aria-label="Detail Inspector"
        className="fixed bottom-[28px] right-0 top-[56px] z-40 flex w-[380px] max-w-full flex-col border-l border-[var(--line)] bg-[var(--bg-1)] shadow-[var(--shadow-pop)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <span className="text-xs font-semibold capitalize text-[var(--text-1)]">
            Inspector · {selection.kind}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2.5 num text-[11px] text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <span>Esc</span>
            <X className="h-3 w-3" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {selection.kind === "exception" && (() => {
            const ex = selection.item;
            const pat = findPatient(ex.patient_id);
            return (
              <>
                <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
                  <StatusBadge status={ex.severity} label={ex.kind} />
                  <h3 className="text-sm font-semibold text-[var(--text-1)]">{ex.title}</h3>
                  <p className="leading-relaxed text-[var(--text-2)]">{ex.summary}</p>
                </div>
                <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5">
                  <div className="text-[11px] font-semibold text-[var(--text-3)]">
                    Calculation Breakdown
                  </div>
                  <div className="num text-[11px] leading-relaxed text-[var(--text-1)]">
                    {ex.calc_breakdown || "Direct clinical rule evaluation"}
                  </div>
                </div>
                {pat && (
                  <div className="space-y-1 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 num text-[11px]">
                    <div className="font-sans text-[11px] font-semibold text-[var(--text-3)]">
                      Patient Context
                    </div>
                    <div className="font-semibold text-[var(--text-1)]">
                      {pat.name} · {pat.uhid}
                    </div>
                    <div className="text-[var(--text-2)]">
                      Lang: {pat.preferred_lang.toUpperCase()} · Shared phone:{" "}
                      {pat.shared_phone_flag ? "YES" : "NO"} · Caregiver:{" "}
                      {pat.caregiver_verified ? "VERIFIED" : "UNVERIFIED"}
                    </div>
                  </div>
                )}
                {ex.status === "OPEN" && ex.kind === "LAB_BOOMERANG" && (
                  <button
                    type="button"
                    onClick={() => onAcceptException?.(ex.id)}
                    className="w-full rounded-lg bg-[var(--brand)] py-2.5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                  >
                    Accept Fast-Track Review
                  </button>
                )}
              </>
            );
          })()}

          {selection.kind === "slot" && (() => {
            const s = selection.item;
            const pat = findPatient(s.patient_id);
            return (
              <>
                <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
                  <StatusBadge
                    status={
                      s.status === "BOOKED"
                        ? s.visit_type === "LAB_BOOMERANG"
                          ? "INFO"
                          : "WARN"
                        : s.status === "OPEN"
                          ? "OK"
                          : "INFO"
                    }
                    label={`${s.status} · v${s.version}`}
                  />
                  <div className="num text-sm font-semibold text-[var(--text-1)]">
                    {s.room_no} @ {s.slot_time}
                  </div>
                  <div className="text-[var(--text-2)]">
                    {s.doctor_name} ({s.department})
                  </div>
                </div>

                <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5">
                  <div className="text-[11px] font-semibold text-[var(--text-3)]">
                    Leave-Home Math Breakdown
                  </div>
                  <div className="num text-[11px] leading-relaxed text-[var(--text-1)]">
                    {s.calc_breakdown || "Slot open for atomic booking"}
                  </div>
                </div>

                {pat && (
                  <div className="space-y-1 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 num text-[11px]">
                    <div className="font-sans text-[11px] font-semibold text-[var(--text-3)]">
                      Patient
                    </div>
                    <div className="font-semibold text-[var(--text-1)]">
                      {pat.name} · {pat.uhid}
                    </div>
                    <div className="text-[var(--text-2)]">
                      Lang: {pat.preferred_lang.toUpperCase()} · ABHA: {pat.abha_id || "—"}
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!overrideReason.trim()) return;
                    onOverrideSlot?.(s.id, {
                      leave_home_window: overrideWindow.trim() || undefined,
                      reason: overrideReason.trim(),
                    });
                    setOverrideReason("");
                  }}
                  className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5"
                >
                  <div className="text-[11px] font-semibold text-[var(--text-2)]">
                    Staff Override (Audited)
                  </div>
                  <input
                    value={overrideWindow}
                    onChange={(e) => setOverrideWindow(e.target.value)}
                    placeholder="Leave-Home window (e.g. 10:20-10:40)"
                    className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-1.5 num text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                  />
                  <input
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason required (e.g. Escort arrival confirmed)"
                    className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-1.5 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                  />
                  <button
                    type="submit"
                    disabled={!overrideReason.trim()}
                    className="w-full rounded-lg bg-[var(--brand)] py-2 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-40"
                  >
                    Apply Staff Override
                  </button>
                </form>
              </>
            );
          })()}

          {selection.kind === "request" && (() => {
            const r = selection.item;
            return (
              <>
                <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
                  <StatusBadge
                    status={
                      r.status === "ESCALATED" || r.clinical_warning
                        ? "CRIT"
                        : r.status === "DELIVERED"
                          ? "WARN"
                          : r.status === "ACKNOWLEDGED"
                            ? "INFO"
                            : "OK"
                    }
                    label={`${r.status} · BED ${r.bed_id}`}
                  />
                  <div className="text-sm font-semibold text-[var(--text-1)]">
                    {r.request_type} -&gt;{" "}
                    {r.routed_reason === "NURSE NPO"
                      ? "Nurse Only · Fasting (NURSE NPO)"
                      : r.routed_reason}
                  </div>
                  <div className="text-[var(--text-2)]">
                    {r.patient_name || "Unbound"} · {r.patient_uhid || "—"} · Source: {r.source}
                  </div>
                  {r.clinical_warning && (
                    <div className="rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--crit)]">
                      {r.clinical_warning}: Fasting patient cannot receive water via attendant; forced NURSE NPO routing.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5 num text-[11px]">
                  <div className="font-sans text-[11px] font-semibold text-[var(--text-3)]">
                    Event Timeline &amp; Retries
                  </div>
                  <div suppressHydrationWarning>
                    1. DELIVERED: {new Date(r.created_at).toLocaleTimeString()}
                  </div>
                  <div suppressHydrationWarning>
                    2. ACKNOWLEDGED:{" "}
                    {r.acked_at
                      ? `${new Date(r.acked_at).toLocaleTimeString()} (${r.ack_origin})`
                      : "Pending"}
                  </div>
                  <div suppressHydrationWarning>
                    3. RESOLVED:{" "}
                    {r.resolved_at
                      ? new Date(r.resolved_at).toLocaleTimeString()
                      : "Pending"}
                  </div>
                  <div className="text-[var(--text-2)]">
                    Retries: {r.retry_count} · Late replay: {r.received_late ? "YES" : "NO"}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(r.status === "DELIVERED" || r.status === "ESCALATED") && (
                    <button
                      type="button"
                      onClick={() => onAckRequest?.(r.id)}
                      className="rounded-lg bg-[var(--brand)] py-2 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                    >
                      Acknowledge (A)
                    </button>
                  )}
                  {r.status === "ACKNOWLEDGED" && (
                    <button
                      type="button"
                      onClick={() => onResolveRequest?.(r.id)}
                      className="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-bg)] py-2 text-[11px] font-semibold text-[var(--ok)]"
                    >
                      Mark Resolved (R)
                    </button>
                  )}
                  {r.status !== "RESOLVED" && (
                    <>
                      <button
                        type="button"
                        onClick={() => onRouteNurse?.(r.id)}
                        className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] py-2 text-[11px] font-medium text-[var(--text-1)] hover:bg-[var(--bg-3)]"
                      >
                        Nurse Route (N)
                      </button>
                      <button
                        type="button"
                        onClick={() => onEscalateRequest?.(r.id)}
                        className="rounded-lg border border-[var(--crit-border)] bg-[var(--crit-bg)] py-2 text-[11px] font-semibold text-[var(--crit)]"
                      >
                        Escalate (E)
                      </button>
                    </>
                  )}
                </div>
              </>
            );
          })()}

          {selection.kind === "device" && (() => {
            const d = selection.item;
            return (
              <>
                <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 num text-[11px]">
                  <StatusBadge
                    status={
                      d.link_status === "UP"
                        ? "OK"
                        : d.link_status === "DEGRADED"
                          ? "WARN"
                          : "CRIT"
                    }
                    label={d.device_id}
                  />
                  <div className="pt-1">Type: {d.device_type}</div>
                  <div>Bed: {d.bed_id || "Nurse Station"}</div>
                  <div>Battery: {d.battery_pct}% · RSSI: {d.rssi_dbm} dBm</div>
                  <div>Seq: {d.last_seq} · Firmware: {d.firmware_version}</div>
                  <div>RX/TX/CRC: {d.packets_rx} / {d.packets_tx} / {d.crc_errors}</div>
                </div>

                {d.device_type === "PATIENT_CONTROLLER" && (
                  <div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5">
                    <div className="text-[11px] font-semibold text-[var(--text-2)]">
                      Rebind Bed &amp; Clear Old Context
                    </div>
                    <select
                      value={rebindBed}
                      onChange={(e) => setRebindBed(e.target.value)}
                      className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-2 num text-[11px] text-[var(--text-1)] outline-none"
                    >
                      {["101", "102", "103", "104", "105", "106", "107", "108"].map((b) => (
                        <option key={b} value={b}>Bed {b}</option>
                      ))}
                    </select>
                    <select
                      value={rebindPatientId}
                      onChange={(e) => setRebindPatientId(e.target.value)}
                      className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 py-2 text-[11px] text-[var(--text-1)] outline-none"
                    >
                      <option value="">-- Clear Patient Context --</option>
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.uhid}){p.fasting_restriction ? " [NPO]" : ""}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        onRebindBed?.({
                          device_id: d.device_id,
                          bed_id: rebindBed,
                          new_patient_id: rebindPatientId ? Number(rebindPatientId) : null,
                        })
                      }
                      className="w-full rounded-lg bg-[var(--brand)] py-2 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                    >
                      Rebind Bed (Emit Audit)
                    </button>
                  </div>
                )}
              </>
            );
          })()}

          {selection.kind === "audit" && (() => {
            const ev = selection.item;
            return (
              <div className="space-y-3">
                <div className="space-y-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 num text-[11px]">
                  <StatusBadge status="INFO" label={`SEQ #${ev.seq}`} />
                  <div className="pt-1 text-sm font-semibold text-[var(--text-1)]">
                    {ev.event_type}
                  </div>
                  <div className="text-[var(--text-2)]">
                    {ev.entity_type}#{ev.entity_id} · Actor: {ev.actor}
                  </div>
                  <div className="text-[var(--text-3)]" suppressHydrationWarning>
                    {ev.ts}
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5 num text-[10px]">
                  <div className="font-sans text-[11px] font-semibold text-[var(--text-3)]">
                    Cryptographic Continuity
                  </div>
                  <div>
                    <span className="text-[var(--text-3)]">seq: </span>
                    <span className="font-semibold text-[var(--text-1)]">{ev.seq}</span>
                  </div>
                  <div>
                    <span className="text-[var(--text-3)]">op_id: </span>
                    <span className="text-[var(--text-1)]">{ev.op_id || "—"}</span>
                  </div>
                  <div className="break-all">
                    <span className="text-[var(--text-3)]">prev_hash: </span>
                    <span className="text-[var(--text-2)]">{ev.prev_hash}</span>
                  </div>
                  <div className="break-all">
                    <span className="text-[var(--text-3)]">row_hash: </span>
                    <span className="font-semibold text-[var(--ok)]">{ev.row_hash}</span>
                  </div>
                </div>

                <div className="break-all rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5 num text-[10px] text-[var(--text-2)]">
                  {ev.payload_json}
                </div>
              </div>
            );
          })()}
        </div>
      </aside>
    </>
  );
}
