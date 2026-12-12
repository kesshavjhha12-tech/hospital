"use client";

import React, { useState } from "react";
import {
  BatteryCharging,
  BedDouble,
  Cpu,
  History,
  Link2,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Snapshot } from "@/types/saathi";

interface DeviceAuditViewProps {
  snapshot: Snapshot;
  busyAction: string | null;
  onRebindBed: (payload: {
    device_id: string;
    bed_id: string;
    new_patient_id: number | null;
  }) => Promise<void>;
}

export default function DeviceAuditView({
  snapshot,
  busyAction,
  onRebindBed,
}: DeviceAuditViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [targetDevice, setTargetDevice] = useState("Patient_Controller_01");
  const [targetBed, setTargetBed] = useState("102");
  const [targetPatientId, setTargetPatientId] = useState<string>(
    String(snapshot.patients[1]?.id ?? "")
  );

  const inpatients = snapshot.patients.filter((p) => p.bed_id !== null);

  const handleSubmitRebind = async (e: React.FormEvent) => {
    e.preventDefault();
    await onRebindBed({
      device_id: targetDevice,
      bed_id: targetBed,
      new_patient_id: targetPatientId ? Number(targetPatientId) : null,
    });
    setModalOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* Device Telemetry Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {snapshot.device_bindings.map((dev) => (
          <div
            key={dev.id}
            className="surgical-glass flex flex-col justify-between rounded-2xl p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
                  <Cpu className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-mono text-sm font-bold text-white">
                    {dev.device_id}
                  </h3>
                  <p className="font-mono text-[11px] text-slate-400">
                    {dev.device_type} · {dev.mode}
                  </p>
                </div>
              </div>

              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                  dev.link_status === "ONLINE"
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                    : "border-red-400/40 bg-red-500/15 text-red-300"
                }`}
              >
                {dev.link_status}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-xs">
              <div>
                <div className="text-[10px] text-slate-500">BOUND BED</div>
                <div className="mt-0.5 font-semibold text-cyan-300">
                  {dev.bed_id || "NONE"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">PATIENT</div>
                <div className="mt-0.5 truncate font-semibold text-slate-100">
                  {dev.patient_name || "Ward Aggregate"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">BATTERY</div>
                <div className="mt-0.5 flex items-center gap-1 font-semibold text-emerald-300">
                  <BatteryCharging className="h-3.5 w-3.5" />
                  {dev.battery_pct}%
                </div>
              </div>
            </div>

            {dev.device_type === "PATIENT_CONTROLLER" && (
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setTargetDevice(dev.device_id);
                    setTargetBed(dev.bed_id || "102");
                    setTargetPatientId(dev.patient_id ? String(dev.patient_id) : "");
                    setModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 font-mono text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Rebind Bed &amp; Patient Context</span>
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Inpatient Bed Matrix & Immutable Audit Log */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* Inpatient Bed Context */}
        <div className="surgical-glass rounded-2xl p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <BedDouble className="h-4 w-4 text-cyan-400" />
            <span>Inpatient Ward Context (Beds 101–104)</span>
          </h3>
          <div className="space-y-2.5">
            {inpatients.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 p-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs font-bold text-white">
                      BED {p.bed_id}
                    </span>
                    <span className="text-xs font-semibold text-slate-100">
                      {p.name}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {p.uhid}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-slate-400">
                    Lang: {p.preferred_lang.toUpperCase()} · ABHA:{" "}
                    {p.abha_id || "N/A"} · {p.mobility_needs || "Standard"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p.fasting_restriction && (
                    <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
                      NPO / FASTING
                    </span>
                  )}
                  {p.shared_phone_flag && (
                    <span className="rounded-full border border-cyan-400/35 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-200">
                      SHARED PHONE
                    </span>
                  )}
                  {p.caregiver_verified && (
                    <span className="flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      <ShieldCheck className="h-3 w-3" />
                      CAREGIVER OK
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Immutable Audit Trail */}
        <div className="surgical-glass rounded-2xl p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <History className="h-4 w-4 text-teal-400" />
              <span>Immutable State Transition Audit Trail</span>
            </h3>
            <span className="font-mono text-[10px] text-slate-400">
              LATEST {snapshot.audit_logs.length} EVENTS
            </span>
          </div>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {snapshot.audit_logs.map((log) => (
              <div
                key={log.id}
                className="rounded-xl border border-white/10 bg-black/35 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                      {log.category}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-white">
                      {log.action}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                {log.details && (
                  <p className="mt-1 text-[11px] text-slate-300">{log.details}</p>
                )}
                <div className="mt-1 font-mono text-[10px] text-slate-500">
                  Actor: {log.actor} · {log.entity_type}#{log.entity_id}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bed Rebinding Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="surgical-glass w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                Safe Bed &amp; Patient Rebinding
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-400">
              Clears previous patient context from the bedside controller and atomically binds the selected bed and patient.
            </p>
            <form onSubmit={handleSubmitRebind} className="space-y-3.5">
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                  Device ID
                </label>
                <input
                  type="text"
                  value={targetDevice}
                  readOnly
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2 font-mono text-xs text-cyan-300"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                  Target Bed
                </label>
                <select
                  value={targetBed}
                  onChange={(e) => setTargetBed(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="101">Bed 101</option>
                  <option value="102">Bed 102</option>
                  <option value="103">Bed 103</option>
                  <option value="104">Bed 104</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                  Bind Patient Context
                </label>
                <select
                  value={targetPatientId}
                  onChange={(e) => setTargetPatientId(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-2 text-xs text-white outline-none"
                >
                  <option value="">-- Clear Patient Context --</option>
                  {snapshot.patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.uhid})
                      {p.fasting_restriction ? " [FASTING]" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs text-slate-300 hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(busyAction)}
                  className="rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-4 py-2 font-mono text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30"
                >
                  Confirm Rebind
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
