"use client";

import React from "react";
import { AlertCircle, AlertTriangle, Check, Info } from "lucide-react";
import type { Doctor, OpdSlot, SemanticStatus } from "@/types/saathi";

interface DoctorLanesProps {
  doctors: Doctor[];
  slots: OpdSlot[];
  nowMs: number;
  clockOffsetMs: number;
  selectedSlotId?: number | null;
  onSelectSlot: (slot: OpdSlot) => void;
  onDoctorDelay: (
    doctorId: number,
    delayMins: number,
    status: "AVAILABLE" | "DELAYED"
  ) => void;
}

function getSlotStatus(slot: OpdSlot): {
  status: SemanticStatus;
  tag: string | null;
} {
  if (slot.visit_type === "LAB_BOOMERANG") {
    return { status: "INFO", tag: "BOOMERANG" };
  }
  if (slot.owner === "Waitlist Sniper") {
    return { status: "OK", tag: "SNIPED" };
  }
  if (slot.status === "BOOKED") {
    return { status: "WARN", tag: null };
  }
  if (slot.status === "OPEN") {
    return { status: "OK", tag: "OPEN" };
  }
  return { status: "INFO", tag: "DONE" };
}

function Glyph({ status }: { status: SemanticStatus }) {
  if (status === "CRIT")
    return <AlertCircle className="h-3 w-3 shrink-0 text-[var(--crit)]" />;
  if (status === "WARN")
    return <AlertTriangle className="h-3 w-3 shrink-0 text-[var(--warn)]" />;
  if (status === "OK")
    return <Check className="h-3 w-3 shrink-0 text-[var(--ok)]" />;
  return <Info className="h-3 w-3 shrink-0 text-[var(--info)]" />;
}

export default function DoctorLanes({
  doctors,
  slots,
  nowMs,
  clockOffsetMs,
  selectedSlotId,
  onSelectSlot,
  onDoctorDelay,
}: DoctorLanesProps) {
  const serverNowMs = nowMs + clockOffsetMs;
  const laneStartMs = serverNowMs - 20 * 60_000;
  const spanMins = 95;
  const laneSpanMs = spanMins * 60_000;
  const nowPct = Math.max(
    0,
    Math.min(100, ((serverNowMs - laneStartMs) / laneSpanMs) * 100)
  );

  const ticks = [-15, 0, 15, 30, 45, 60, 75].map((offsetMin) => {
    const tMs = serverNowMs + offsetMin * 60_000;
    const pct = ((tMs - laneStartMs) / laneSpanMs) * 100;
    const label = new Date(tMs).toTimeString().slice(0, 5);
    return { offsetMin, pct, label };
  });

  return (
    <section className="surface-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-1)]">
            Doctor Schedule &amp; Live Pace
          </h2>
          <p className="text-xs text-[var(--text-2)]">
            Real-time consultation pace with hatched delay projections
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium">
          <span className="inline-flex items-center gap-1.5 text-[var(--info)]">
            <span className="h-2 w-2 rounded-full bg-[var(--info-dot)]" />
            Lab Boomerang
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--ok)]">
            <span className="h-2 w-2 rounded-full bg-[var(--ok-dot)]" />
            Waitlist Fill / Open
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--warn)]">
            <span className="h-2 w-2 rounded-full bg-[var(--warn-dot)]" />
            Active / Delayed
          </span>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3">
        <div className="mb-2 flex items-center gap-3">
          <div className="w-[164px] shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
            Clinic / Pace
          </div>
          <div className="relative h-4 flex-1">
            {ticks.map((tk) => (
              <div
                key={tk.offsetMin}
                style={{ left: `${tk.pct}%` }}
                className="absolute top-0 -translate-x-1/2 num text-[10px] text-[var(--text-3)]"
                suppressHydrationWarning
              >
                {tk.label}
              </div>
            ))}
          </div>
        </div>

        <div className="relative space-y-2.5">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 right-0 top-0 z-10 h-full"
            style={{ left: "176px", width: "calc(100% - 176px)" }}
          >
            <line
              x1={`${nowPct}%`}
              y1="0"
              x2={`${nowPct}%`}
              y2="100%"
              stroke="var(--brand)"
              strokeWidth="1.5"
            />
          </svg>

          {doctors.map((doc) => {
            const docSlots = slots.filter((s) => s.doctor_id === doc.id);
            return (
              <div
                key={doc.id}
                className="flex items-center gap-3 border-b border-[var(--line)]/80 pb-2.5 last:border-b-0 last:pb-0"
              >
                <div className="w-[164px] shrink-0">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-xs font-semibold text-[var(--text-1)]">
                      {doc.department}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onDoctorDelay(
                          doc.id,
                          doc.status === "DELAYED" ? 0 : 20,
                          doc.status === "DELAYED" ? "AVAILABLE" : "DELAYED"
                        )
                      }
                      className={`rounded-md border px-1.5 py-0.5 num text-[10px] font-semibold transition ${
                        doc.status === "DELAYED"
                          ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
                          : "border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] hover:border-[var(--line-strong)] hover:text-[var(--text-1)]"
                      }`}
                    >
                      {doc.status === "DELAYED" ? `+${doc.delay_mins}m` : "+20m"}
                    </button>
                  </div>
                  <div className="truncate num text-[10px] text-[var(--text-3)]">
                    {doc.room_no} · {doc.ewma_consult_mins.toFixed(1)}m avg
                  </div>
                </div>

                <div className="relative h-9 flex-1 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--bg-1)]">
                  {docSlots.map((slot) => {
                    const tMs = new Date(slot.scheduled_at).getTime();
                    const leftPct = ((tMs - laneStartMs) / laneSpanMs) * 100;
                    const baseWidthPct = Math.max(
                      10,
                      (doc.ewma_consult_mins / spanMins) * 100
                    );
                    if (leftPct < -12 || leftPct > 100) return null;

                    const { status, tag } = getSlotStatus(slot);
                    const isSelected = selectedSlotId === slot.id;
                    const borderCls = isSelected
                      ? "border-[var(--brand)] bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]/25"
                      : status === "INFO"
                        ? "border-[var(--info-border)] bg-[var(--info-bg)]"
                        : status === "OK"
                          ? "border-[var(--ok-border)] bg-[var(--ok-bg)]"
                          : "border-[var(--warn-border)] bg-[var(--warn-bg)]";

                    const showProjectedExtension =
                      slot.status === "BOOKED" &&
                      (doc.delay_mins > 0 || tMs <= serverNowMs + 15 * 60_000);
                    const extWidthPct = Math.max(
                      4,
                      ((doc.ewma_consult_mins * 0.45 + doc.delay_mins * 0.35) /
                        spanMins) *
                        100
                    );

                    return (
                      <React.Fragment key={slot.id}>
                        {showProjectedExtension && (
                          <div
                            style={{
                              left: `${Math.max(0, leftPct) + Math.min(24, baseWidthPct)}%`,
                              width: `${Math.min(14, extWidthPct)}%`,
                              backgroundImage:
                                "repeating-linear-gradient(45deg, rgba(217,119,6,0.18), rgba(217,119,6,0.18) 3px, transparent 3px, transparent 6px)",
                            }}
                            className="pointer-events-none absolute top-1.5 h-6 rounded-r-md border border-dashed border-[var(--warn-dot)]/70"
                            title={`Projected EWMA extension (${doc.ewma_consult_mins.toFixed(1)}m EWMA)`}
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectSlot(slot)}
                          style={{
                            left: `${Math.max(0, leftPct)}%`,
                            width: `${Math.min(24, baseWidthPct)}%`,
                          }}
                          className={`absolute top-1.5 flex h-6 items-center gap-1 overflow-hidden rounded-md border px-1.5 text-left num text-[10px] text-[var(--text-1)] transition ${borderCls}`}
                          title={`${slot.slot_time} · ${slot.patient_uhid || "OPEN"} (${doc.ewma_consult_mins.toFixed(1)}m EWMA)`}
                        >
                          <Glyph status={status} />
                          <span className="truncate font-semibold">
                            {slot.patient_uhid
                              ? slot.patient_uhid.replace("UHID-BLR-", "#")
                              : "OPEN"}
                          </span>
                          {slot.patient_lang && (
                            <span className="hidden rounded bg-[var(--bg-1)]/80 px-1 text-[8px] font-semibold uppercase text-[var(--text-2)] xl:inline">
                              {slot.patient_lang}
                            </span>
                          )}
                          {tag && (
                            <span className="hidden text-[8px] font-semibold text-[var(--text-2)] 2xl:inline">
                              {tag}
                            </span>
                          )}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
