"use client";

import React, { useState } from "react";
import StatusBadge from "@/components/StatusBadge";
import DoctorLanes from "@/components/DoctorLanes";
import type {
  OneVisitException,
  OpdSlot,
  SemanticStatus,
  Snapshot,
} from "@/types/saathi";

interface OneVisitPanelProps {
  snapshot: Snapshot;
  nowMs: number;
  clockOffsetMs: number;
  compactDensity: boolean;
  selectedKey: string | null;
  filterQuery: string;
  filterInputRef: React.RefObject<HTMLInputElement>;
  onFilterChange: (val: string) => void;
  onSelectException: (exc: OneVisitException) => void;
  onSelectSlot: (slot: OpdSlot) => void;
  onAcceptException: (excId: string) => void;
  onBookAtomic: (slot: OpdSlot, patientId: number) => void;
  onCancelAndSnipe: (slotId: number) => void;
  onDoctorDelay: (
    doctorId: number,
    delayMins: number,
    status: "AVAILABLE" | "DELAYED"
  ) => void;
}

function formatAge(iso: string, serverNowMs: number): string {
  const diffSec = Math.max(
    0,
    Math.floor((serverNowMs - new Date(iso).getTime()) / 1000)
  );
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

function leftAccentBorder(sev: SemanticStatus): string {
  switch (sev) {
    case "CRIT":
      return "border-l-[3px] border-l-[var(--crit-dot)]";
    case "WARN":
      return "border-l-[3px] border-l-[var(--warn-dot)]";
    case "INFO":
      return "border-l-[3px] border-l-[var(--info-dot)]";
    case "OK":
    default:
      return "border-l-[3px] border-l-[var(--ok-dot)]";
  }
}

function friendlyExceptionTitle(exc: OneVisitException): string {
  if (exc.kind === "LAB_BOOMERANG" && exc.status === "OPEN") {
    return "Lab Report Delayed — Fast-Track Review Ready";
  }
  if (exc.kind === "URGENT_BYPASS") {
    return "Urgent Symptom Reported — Routed to Staff";
  }
  return exc.title;
}

export default function OneVisitPanel({
  snapshot,
  nowMs,
  clockOffsetMs,
  compactDensity,
  selectedKey,
  filterQuery,
  filterInputRef,
  onFilterChange,
  onSelectException,
  onSelectSlot,
  onAcceptException,
  onBookAtomic,
  onCancelAndSnipe,
  onDoctorDelay,
}: OneVisitPanelProps) {
  const [bookPatientId, setBookPatientId] = useState<number>(
    snapshot.patients[0]?.id || 1
  );
  const serverNowMs = nowMs + clockOffsetMs;
  const rowHeight = compactDensity ? "h-[32px]" : "h-[48px]";
  const q = filterQuery.trim().toLowerCase();

  const visibleExceptions = snapshot.exceptions.filter(
    (e) =>
      !q ||
      e.title.toLowerCase().includes(q) ||
      e.summary.toLowerCase().includes(q) ||
      e.kind.toLowerCase().includes(q)
  );

  const visibleSlots = snapshot.opd_slots.filter(
    (s) =>
      !q ||
      (s.patient_uhid || "").toLowerCase().includes(q) ||
      (s.patient_name || "").toLowerCase().includes(q) ||
      s.doctor_name.toLowerCase().includes(q) ||
      s.department.toLowerCase().includes(q)
  );

  return (
    <div className="grid h-full min-w-0 grid-cols-1 gap-4 overflow-hidden lg:grid-cols-12">
      {/* Left 5-col: Action Needed (Exceptions) */}
      <section className="surface-card flex min-h-0 min-w-0 flex-col overflow-hidden lg:col-span-5 xl:col-span-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-1)]">
                Action Needed
              </h2>
              <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2 py-0.5 num text-[10px] font-semibold text-[var(--text-2)]">
                {visibleExceptions.filter((e) => e.status === "OPEN").length} Open
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">
              Delayed clinics, ready lab fast-tracks, and urgent handoffs
            </p>
          </div>
          <input
            ref={filterInputRef}
            value={filterQuery}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="/ Filter patient, UHID..."
            className="h-8 w-40 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)] placeholder:text-[var(--text-3)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
          />
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto bg-[var(--bg-0)]/60 p-3">
          {visibleExceptions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--line)] bg-[var(--bg-1)] p-6 text-center text-xs text-[var(--text-3)]">
              No matching exceptions
            </div>
          ) : (
            visibleExceptions.map((exc) => {
              const isSelected = selectedKey === `exc:${exc.id}`;
              return (
                <div
                  key={`${exc.id}-${exc.status}`}
                  onClick={() => onSelectException(exc)}
                  className={`animate-row-enter cursor-pointer rounded-xl border border-[var(--line)] bg-[var(--bg-1)] p-3.5 transition ${leftAccentBorder(
                    exc.severity
                  )} ${
                    isSelected
                      ? "ring-2 ring-[var(--brand)]/25 bg-[var(--brand-soft)]"
                      : "hover:border-[var(--line-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge
                      status={exc.severity}
                      label={exc.kind.replace(/_/g, " ")}
                    />
                    <span
                      className="num text-[11px] text-[var(--text-3)]"
                      suppressHydrationWarning
                    >
                      {exc.status} · {formatAge(exc.created_at, serverNowMs)}
                    </span>
                  </div>

                  <div className="mt-2.5 text-sm font-semibold text-[var(--text-1)]">
                    {friendlyExceptionTitle(exc)}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-2)]">
                    {exc.summary}
                  </p>

                  <div className="mt-3 flex items-center gap-2">
                    {exc.kind === "LAB_BOOMERANG" && exc.status === "OPEN" ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAcceptException(exc.id);
                        }}
                        className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                      >
                        Accept Fast-Track
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectException(exc);
                        }}
                        className="rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-1)] transition hover:bg-[var(--bg-3)]"
                      >
                        Open Details
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right 7/8-col: Doctor EWMA Timeline Card + Appointments Table Card */}
      <div className="grid min-h-0 min-w-0 grid-rows-[auto_1fr] gap-4 overflow-hidden lg:col-span-7 xl:col-span-8">
        <DoctorLanes
          doctors={snapshot.doctors}
          slots={snapshot.opd_slots}
          nowMs={nowMs}
          clockOffsetMs={clockOffsetMs}
          selectedSlotId={
            selectedKey?.startsWith("slot:")
              ? Number(selectedKey.split(":")[1])
              : null
          }
          onSelectSlot={onSelectSlot}
          onDoctorDelay={onDoctorDelay}
        />

        <section className="surface-card flex min-h-0 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-1)]">
                Appointments &amp; Leave-Home Windows
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-2)]">
                Outpatient slots with travel-aware arrival windows and automatic backfills
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-[var(--text-2)]">Book open slot as:</span>
              <select
                value={bookPatientId}
                onChange={(e) => setBookPatientId(Number(e.target.value))}
                className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs font-medium text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
              >
                {snapshot.patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.preferred_lang.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[var(--bg-2)]">
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--text-2)]">
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-2.5 py-2.5">UHID</th>
                  <th className="px-2.5 py-2.5">Patient</th>
                  <th className="px-2.5 py-2.5">Doctor</th>
                  <th className="px-2.5 py-2.5">Slot</th>
                  <th className="px-2.5 py-2.5">Leave-Home Window</th>
                  <th className="px-2.5 py-2.5">Owner</th>
                  <th className="px-2.5 py-2.5">Updated</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {visibleSlots.map((slot) => {
                  const isSelected = selectedKey === `slot:${slot.id}`;
                  const badgeStatus: SemanticStatus =
                    slot.visit_type === "LAB_BOOMERANG"
                      ? "INFO"
                      : slot.status === "BOOKED"
                        ? "WARN"
                        : slot.status === "OPEN"
                          ? "OK"
                          : "INFO";

                  return (
                    <tr
                      key={`${slot.id}-v${slot.version}`}
                      onClick={() => onSelectSlot(slot)}
                      className={`animate-row-enter cursor-pointer border-l-[3px] border-l-transparent transition ${rowHeight} ${
                        isSelected ? "row-selected" : "hover:bg-[var(--bg-2)]/70"
                      }`}
                    >
                      <td className="px-4 py-1.5">
                        <StatusBadge
                          status={badgeStatus}
                          label={`${slot.status} v${slot.version}`}
                        />
                      </td>
                      <td className="px-2.5 py-1.5 num text-[11px] text-[var(--text-2)]">
                        {slot.patient_uhid || "—"}
                      </td>
                      <td className="px-2.5 py-1.5">
                        {slot.patient_name ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--text-1)]">
                            <span>{slot.patient_name}</span>
                            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 num text-[9px] font-semibold uppercase text-[var(--text-2)]">
                              {slot.patient_lang}
                            </span>
                            <span
                              className={`rounded-full border px-1.5 py-0.5 num text-[9px] font-semibold ${
                                slot.patient_bed_id
                                  ? "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]"
                                  : slot.journey_status === "EN_ROUTE" ||
                                      slot.journey_status === "ARRIVED"
                                    ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                                    : "border-[var(--line)] bg-[var(--bg-2)] text-[var(--text-2)]"
                              }`}
                            >
                              {slot.patient_bed_id
                                ? `Inpatient · Bed ${slot.patient_bed_id}`
                                : slot.journey_status === "EN_ROUTE"
                                  ? "Outpatient · En Route"
                                  : slot.journey_status === "ARRIVED"
                                    ? "Outpatient · Arrived"
                                    : slot.journey_status === "HOLD_EMERGENCY"
                                      ? "Outpatient · Held"
                                      : "Outpatient · At Home"}
                            </span>
                          </div>
                        ) : (
                          <span className="num text-[11px] font-medium text-[var(--ok)]">
                            Open Pool
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-xs text-[var(--text-2)]">
                        {slot.room_no} · {slot.doctor_name}
                      </td>
                      <td className="px-2.5 py-1.5 num text-xs font-medium text-[var(--text-1)]">
                        {slot.slot_time}
                      </td>
                      <td className="px-2.5 py-1.5 num text-xs font-semibold text-[var(--brand)]">
                        {slot.leave_home_window || "—"}
                      </td>
                      <td className="px-2.5 py-1.5 text-xs text-[var(--text-2)]">
                        {slot.owner}
                      </td>
                      <td
                        className="px-2.5 py-1.5 num text-[11px] text-[var(--text-3)]"
                        suppressHydrationWarning
                      >
                        {formatAge(slot.updated_at, serverNowMs)}
                      </td>
                      <td className="px-4 py-1.5 text-right">
                        {slot.status === "OPEN" && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onBookAtomic(slot, bookPatientId);
                            }}
                            className="rounded-lg bg-[var(--brand)] px-3 py-1 text-[11px] font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)]"
                          >
                            Book
                          </button>
                        )}
                        {slot.status === "BOOKED" && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onCancelAndSnipe(slot.id);
                            }}
                            className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--warn)] transition hover:opacity-90"
                          >
                            Cancel &amp; Snipe
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
