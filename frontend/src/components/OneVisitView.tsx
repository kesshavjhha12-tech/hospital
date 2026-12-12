"use client";

import React, { useState } from "react";
import {
  CalendarCheck,
  Clock,
  FlaskConical,
  RefreshCw,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import type { OpdSlot, Snapshot } from "@/types/saathi";

interface OneVisitViewProps {
  snapshot: Snapshot;
  busyAction: string | null;
  onBookAtomic: (slot: OpdSlot, patientId: number, travelMins: number) => void;
  onCancelAndSnipe: (slotId: number) => void;
  onDoctorDelay: (doctorId: number, delayMins: number, status: "AVAILABLE" | "DELAYED") => void;
  onLabReportReady: (labOrderId: number) => void;
}

export default function OneVisitView({
  snapshot,
  busyAction,
  onBookAtomic,
  onCancelAndSnipe,
  onDoctorDelay,
  onLabReportReady,
}: OneVisitViewProps) {
  const [selectedPatientId, setSelectedPatientId] = useState<number>(
    snapshot.patients[4]?.id ?? snapshot.patients[0]?.id ?? 1
  );
  const [travelMins, setTravelMins] = useState<number>(20);

  const sniperLogs = snapshot.audit_logs.filter(
    (l) =>
      l.action === "WAITLIST_SNIPER_CONVERTED" ||
      l.action === "LAB_BOOMERANG_INJECTED" ||
      l.action === "ATOMIC_SLOT_BOOKED"
  );

  return (
    <div className="space-y-5">
      {/* Doctor EWMA Velocity Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {snapshot.doctors.map((doc) => (
          <div
            key={doc.id}
            className="surgical-glass flex flex-col justify-between rounded-xl p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-mono text-[10px] uppercase tracking-widest text-cyan-400">
                  {doc.room_no} · {doc.department}
                </span>
                <h3 className="mt-0.5 text-sm font-semibold text-white">
                  {doc.name}
                </h3>
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  doc.status === "AVAILABLE"
                    ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                    : "border-amber-400/45 bg-amber-500/15 text-amber-200"
                }`}
              >
                {doc.status === "DELAYED" ? `+${doc.delay_mins}m DELAY` : doc.status}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3">
              <div className="font-mono text-xs text-slate-300">
                EWMA:{" "}
                <span className="font-semibold text-cyan-300">
                  {doc.ewma_consult_mins.toFixed(1)}m
                </span>
                /consult
              </div>
              <div className="flex gap-1.5">
                {doc.status === "AVAILABLE" ? (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => onDoctorDelay(doc.id, 20, "DELAYED")}
                    className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1 font-mono text-[10px] text-amber-200 hover:bg-amber-500/20"
                  >
                    +20m Delay
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => onDoctorDelay(doc.id, 0, "AVAILABLE")}
                    className="rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                  >
                    Clear Delay
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Main OneVisit Grid: OPD Schedule + Right Rail (Waitlist & Lab Boomerang) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* OPD Schedule Table (2 cols) */}
        <div className="surgical-glass rounded-2xl p-5 xl:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <CalendarCheck className="h-4 w-4 text-cyan-400" />
                <span>OneVisit Live OPD Schedule & Smart Leave-Home Windows</span>
              </h2>
              <p className="text-xs text-slate-400">
                Optimistic version-locked booking · Atomic Cancel -&gt; Waitlist Sniper
              </p>
            </div>

            {/* Patient & Travel Time Selector for Atomic Booking */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-3 py-1.5">
              <UserPlus className="h-3.5 w-3.5 text-cyan-400" />
              <select
                value={selectedPatientId}
                onChange={(e) => setSelectedPatientId(Number(e.target.value))}
                className="bg-transparent text-xs text-slate-200 outline-none"
              >
                {snapshot.patients.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#0B1120]">
                    {p.name} ({p.preferred_lang.toUpperCase()})
                  </option>
                ))}
              </select>
              <span className="text-white/20">|</span>
              <label className="font-mono text-[10px] text-slate-400">
                Travel:
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={travelMins}
                  onChange={(e) => setTravelMins(Number(e.target.value) || 20)}
                  className="ml-1 w-11 rounded border border-white/10 bg-black/40 px-1 py-0.5 text-center font-mono text-xs text-cyan-300 outline-none"
                />
                m
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="pb-2.5 pr-3">Time</th>
                  <th className="pb-2.5 pr-3">Room / Doctor</th>
                  <th className="pb-2.5 pr-3">Type</th>
                  <th className="pb-2.5 pr-3">Patient</th>
                  <th className="pb-2.5 pr-3">Smart Leave-Home</th>
                  <th className="pb-2.5 pr-3">State</th>
                  <th className="pb-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {snapshot.opd_slots.map((slot) => (
                  <tr key={slot.id} className="hover:bg-white/[0.025]">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-white">
                      {slot.slot_time}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-200">{slot.room_no}</div>
                      <div className="text-[11px] text-slate-400">
                        {slot.doctor_name}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          slot.visit_type === "LAB_BOOMERANG"
                            ? "border border-teal-400/40 bg-teal-500/20 text-teal-200"
                            : "bg-white/5 text-slate-300"
                        }`}
                      >
                        {slot.visit_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {slot.patient_name ? (
                        <div>
                          <div className="font-medium text-slate-100">
                            {slot.patient_name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {slot.patient_uhid}
                          </div>
                        </div>
                      ) : (
                        <span className="font-mono text-[11px] text-slate-500">
                          — OPEN SLOT —
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-cyan-300">
                      {slot.leave_home_window || "TBD on book"}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            slot.status === "OPEN"
                              ? "border-cyan-400/40 bg-cyan-500/15 text-cyan-300"
                              : slot.status === "BOOKED"
                                ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                                : "border-emerald-400/30 bg-emerald-500/15 text-emerald-300"
                          }`}
                        >
                          {slot.status}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          v{slot.version}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      {slot.status === "OPEN" && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() =>
                            onBookAtomic(slot, selectedPatientId, travelMins)
                          }
                          className="rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          Book Atomic
                        </button>
                      )}
                      {slot.status === "BOOKED" && (
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => onCancelAndSnipe(slot.id)}
                          className="rounded-md border border-teal-400/40 bg-teal-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-teal-200 transition hover:bg-teal-500/25 disabled:opacity-50"
                        >
                          Cancel &amp; Snipe
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Rail: Waitlist Sniper + Lab Boomerang */}
        <div className="space-y-5">
          {/* Waitlist Queue */}
          <div className="surgical-glass rounded-2xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Users className="h-4 w-4 text-teal-400" />
                <span>Waitlist Sniper Queue</span>
              </h3>
              <span className="font-mono text-[10px] text-slate-400">
                {snapshot.waitlist.filter((w) => w.status === "WAITING").length} READY
              </span>
            </div>
            <div className="space-y-2.5">
              {snapshot.waitlist.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 p-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-100">
                        {w.patient_name}
                      </span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                        {w.preferred_lang.toUpperCase()}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      {w.department} · {w.travel_time_mins}m away · Score {w.priority_score}
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      w.status === "CONVERTED"
                        ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                        : "border-cyan-400/30 bg-cyan-500/10 text-cyan-300"
                    }`}
                  >
                    {w.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Lab Boomerang Orders */}
          <div className="surgical-glass rounded-2xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <FlaskConical className="h-4 w-4 text-cyan-400" />
                <span>Lab Orders &amp; Boomerang Alerts</span>
              </h3>
            </div>
            <div className="space-y-2.5">
              {snapshot.lab_orders.map((lab) => (
                <div
                  key={lab.id}
                  className="rounded-xl border border-white/10 bg-black/30 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        {lab.test_name}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                        {lab.patient_name} · {lab.encounter_id}
                      </div>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        lab.status === "REPORT_READY"
                          ? "border-teal-400/50 bg-teal-500/20 text-teal-200"
                          : "border-amber-400/30 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {lab.status}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between">
                    <span className="flex items-center gap-1 font-mono text-[10px] text-slate-400">
                      <Clock className="h-3 w-3" />
                      {lab.status === "REPORT_READY"
                        ? "Fast-track slot injected"
                        : `ETA ~${lab.estimated_ready_mins}m`}
                    </span>
                    {lab.status !== "REPORT_READY" && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => onLabReportReady(lab.id)}
                        className="flex items-center gap-1 rounded-md border border-teal-400/40 bg-teal-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-teal-200 hover:bg-teal-500/25"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Mark Report Ready</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Sniper & Boomerang Activity Log */}
          <div className="surgical-glass rounded-2xl p-4">
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              <span>OneVisit Engine Match Log</span>
            </h3>
            <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
              {sniperLogs.length === 0 ? (
                <p className="font-mono text-[11px] text-slate-500">
                  Trigger Cancel &amp; Snipe or Lab Report Ready to watch live matches.
                </p>
              ) : (
                sniperLogs.slice(0, 6).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg border border-white/5 bg-black/30 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="font-mono text-[10px] font-semibold text-teal-300">
                      {log.action}
                    </div>
                    <div className="text-slate-300">{log.details}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
