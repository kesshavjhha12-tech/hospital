"use client";

import React, { useEffect, useState } from "react";
import { Siren, Stethoscope, X } from "lucide-react";
import { saathiServerApi } from "@/lib/api";
import type { Doctor } from "@/types/saathi";

interface EmergencyDispatchModalProps {
  open: boolean;
  doctors: Doctor[];
  busy: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    department: string;
    er_bay: string;
    brief_note: string;
    preferred_doctor_id?: number | null;
  }) => Promise<void>;
}

export default function EmergencyDispatchModal({
  open,
  doctors,
  busy,
  onClose,
  onConfirm,
}: EmergencyDispatchModalProps) {
  const [department, setDepartment] = useState("Cardiology");
  const [erBay, setErBay] = useState("ER Bay 1");
  const [briefNote, setBriefNote] = useState(
    "Ambulance arrival · acute chest distress (operational triage)"
  );
  const [preferredDoctorId, setPreferredDoctorId] = useState<string>("AUTO");
  const [preview, setPreview] = useState<{
    doctor_id: number;
    doctor_name: string;
    department: string;
    room_no: string;
    assignment_reason: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    saathiServerApi
      .emergencyPreview(department)
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, department]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const selectedOverride =
    preferredDoctorId !== "AUTO"
      ? doctors.find((d) => String(d.id) === preferredDoctorId)
      : null;

  return (
    <div
      className="saathi-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="saathi-modal-shell animate-fade-up w-full max-w-lg border-[var(--crit-border)] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] pb-3.5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--crit-border)] bg-[var(--crit-bg)] text-[var(--crit)]">
              <Siren className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                Emergency Arrival Auto-Dispatch
              </h2>
              <p className="text-[11px] text-[var(--text-2)]">
                Operational assignment &amp; automatic at-home patient shock-absorber
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] p-1.5 text-[var(--text-2)] transition hover:text-[var(--text-1)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Target Specialty
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 font-medium text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
              >
                <option value="Cardiology">Cardiology</option>
                <option value="Orthopedics">Orthopedics</option>
                <option value="General Medicine">General Medicine</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Receiving Bay
              </label>
              <select
                value={erBay}
                onChange={(e) => setErBay(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 font-medium text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
              >
                <option value="ER Bay 1">ER Bay 1</option>
                <option value="ER Bay 2">ER Bay 2</option>
                <option value="Trauma Bay">Trauma Bay</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
              Operational Intake Note (No Diagnosis)
            </label>
            <input
              value={briefNote}
              onChange={(e) => setBriefNote(e.target.value)}
              placeholder="Ambulance arrival · bay prep required..."
              className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
            />
          </div>

          {/* Live Deterministic Candidate Preview */}
          <div className="rounded-xl border border-[var(--brand-border)] bg-[var(--brand-soft)] p-3.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--brand)]">
              <Stethoscope className="h-3.5 w-3.5" />
              <span>Live Candidate Preview</span>
            </div>
            <div className="mt-1.5 text-sm font-semibold text-[var(--text-1)]">
              {selectedOverride
                ? `Override: ${selectedOverride.name} (${selectedOverride.room_no})`
                : preview
                  ? `Auto-selected: ${preview.doctor_name} · ${preview.assignment_reason}`
                  : "Evaluating free & least-busy doctors..."}
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-2)]">
              Waiting at-home patients under the assigned doctor automatically pause their Leave-By timers and receive a 1-tap peer swap option.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
              Doctor Selection Policy
            </label>
            <select
              value={preferredDoctorId}
              onChange={(e) => setPreferredDoctorId(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)] outline-none"
            >
              <option value="AUTO">Auto-Match Free / Least-Busy Doctor (Recommended)</option>
              {doctors
                .filter((d) => d.status !== "EMERGENCY_HOLD" && d.department !== "Diagnostics")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    Assign {d.name} ({d.department} · {d.room_no})
                  </option>
                ))}
            </select>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-[var(--line)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 text-xs font-semibold text-[var(--text-2)] transition hover:text-[var(--text-1)]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onConfirm({
                  department,
                  er_bay: erBay,
                  brief_note: briefNote,
                  preferred_doctor_id:
                    preferredDoctorId === "AUTO" ? null : Number(preferredDoctorId),
                });
                onClose();
              }}
              className="saathi-btn-danger h-9 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
            >
              Confirm Emergency Dispatch
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
