"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarPlus,
  Clock,
  ShieldAlert,
  Stethoscope,
  X,
  CheckCircle2,
} from "lucide-react";
import { makeOpId, saathiServerApi } from "@/lib/api";
import StatusBadge from "@/components/StatusBadge";
import type { SemanticStatus, Snapshot } from "@/types/saathi";

interface BookingDoctor {
  id: number;
  name: string;
  department: string;
  room_no: string;
  ewma_consult_mins: number;
  status: string;
  delay_mins: number;
}

interface BookingSlot {
  id: number;
  doctor_id: number;
  doctor_name: string;
  department: string;
  room_no: string;
  slot_time: string;
  scheduled_at: string;
  version: number;
}

const DEPARTMENTS = ["All", "Cardiology", "Orthopedics", "General Medicine"];

export default function BookAppointmentModal({
  open,
  patientId,
  patientName,
  onClose,
  onBooked,
  onNotice,
}: {
  open: boolean;
  patientId: number | string;
  patientName: string;
  onClose: () => void;
  onBooked: (snapshot: Snapshot, summaryText: string) => void;
  onNotice?: (status: SemanticStatus, text: string) => void;
}) {
  const [department, setDepartment] = useState<string>("All");
  const [doctors, setDoctors] = useState<BookingDoctor[]>([]);
  const [openSlots, setOpenSlots] = useState<BookingSlot[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<number | null>(null);
  const [visitType, setVisitType] = useState<"NEW" | "FOLLOWUP">("FOLLOWUP");
  const [visitReason, setVisitReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [urgentSafetyBanner, setUrgentSafetyBanner] = useState<string | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await saathiServerApi.getBookingOptions();
      setDoctors(res.doctors || []);
      setOpenSlots(res.open_slots || []);
      if (res.doctors?.length && selectedDoctorId === null) {
        setSelectedDoctorId(res.doctors[0].id);
      }
      if (res.open_slots?.length && selectedSlotId === null) {
        setSelectedSlotId(res.open_slots[0].id);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load booking slots"
      );
    } finally {
      setLoading(false);
    }
  }, [selectedDoctorId, selectedSlotId]);

  useEffect(() => {
    if (open) {
      setUrgentSafetyBanner(null);
      setErrorMsg(null);
      loadOptions();
    }
  }, [open, loadOptions]);

  const filteredDoctors = useMemo(() => {
    if (department === "All") return doctors;
    return doctors.filter(
      (d) => d.department.toLowerCase() === department.toLowerCase()
    );
  }, [department, doctors]);

  const filteredSlots = useMemo(() => {
    let list = openSlots;
    if (department !== "All") {
      list = list.filter(
        (s) => s.department.toLowerCase() === department.toLowerCase()
      );
    }
    if (selectedDoctorId !== null) {
      const docSlots = list.filter((s) => s.doctor_id === selectedDoctorId);
      if (docSlots.length > 0) return docSlots;
    }
    return list;
  }, [department, openSlots, selectedDoctorId]);

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setUrgentSafetyBanner(null);

    try {
      const res = await saathiServerApi.bookPatientAppointment(patientId, {
        op_id: makeOpId("book"),
        slot_id: selectedSlotId ?? undefined,
        doctor_id: selectedDoctorId ?? undefined,
        department: department === "All" ? undefined : department,
        visit_type: visitType,
        notes: visitReason.trim() || undefined,
      });

      const msg = `Booked slot #${res.slot_id} · Queue #${res.queue_position} · Leave-Home ${res.leave_home_window}`;
      onNotice?.("OK", msg);
      onBooked(res.snapshot, msg);
      onClose();
    } catch (err) {
      const text =
        err instanceof Error ? err.message : "Unable to book appointment";
      if (
        text.toLowerCase().includes("urgent") ||
        text.toLowerCase().includes("emergency") ||
        text.toLowerCase().includes("bypass")
      ) {
        setUrgentSafetyBanner(text);
      } else {
        setErrorMsg(text);
      }
      onNotice?.("CRIT", text);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="saathi-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="saathi-modal-shell animate-fade-up w-full max-w-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--bg-2)] px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand)]">
              <CalendarPlus className="h-4 w-4" />
            </span>
            <div>
              <h3 className="font-editorial text-lg font-semibold text-[var(--text-1)]">
                Book OPD Appointment · {patientName}
              </h3>
              <p className="text-[11px] text-[var(--text-2)]">
                Atomic Leave-Home slot reservation with Layer-2 safety check
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--bg-1)] text-[var(--text-2)] transition hover:text-[var(--text-1)]"
            aria-label="Close booking modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleConfirmBooking} className="space-y-4 p-5">
          {urgentSafetyBanner && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--crit-border)] bg-[var(--crit-soft)] p-3 text-xs text-[var(--crit-ink)]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">
                  Layer-2 Urgent Clinical Bypass Triggered
                </div>
                <p className="mt-0.5">{urgentSafetyBanner}</p>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-[var(--crit-border)] bg-[var(--crit-soft)] px-3 py-2 text-xs text-[var(--crit-ink)]">
              {errorMsg}
            </div>
          )}

          {/* Department filter */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
              1. Choose Department
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DEPARTMENTS.map((dept) => (
                <button
                  key={dept}
                  type="button"
                  onClick={() => {
                    setDepartment(dept);
                    setSelectedDoctorId(null);
                    setSelectedSlotId(null);
                  }}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    department === dept
                      ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                      : "border-[var(--line)] bg-[var(--bg-2)] text-[var(--text-2)] hover:text-[var(--text-1)]"
                  }`}
                >
                  {dept}
                </button>
              ))}
            </div>
          </div>

          {/* Doctor availability */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
              2. Live Doctor Availability
            </div>
            {loading ? (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] p-3 text-xs text-[var(--text-2)]">
                Loading doctor lanes & open slots...
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {filteredDoctors.map((doc) => {
                  const selected = selectedDoctorId === doc.id;
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => {
                        setSelectedDoctorId(doc.id);
                        const matchSlot = openSlots.find(
                          (s) => s.doctor_id === doc.id
                        );
                        if (matchSlot) setSelectedSlotId(matchSlot.id);
                      }}
                      className={`flex items-start justify-between rounded-xl border p-3 text-left transition ${
                        selected
                          ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] hover:bg-[var(--bg-2)]"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-1)]">
                          <Stethoscope className="h-3.5 w-3.5 text-[var(--brand)]" />
                          <span>{doc.name}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--text-2)]">
                          {doc.department} · {doc.room_no}
                        </div>
                        <div className="mt-1 num text-[11px] text-[var(--text-3)]">
                          Pace ~{doc.ewma_consult_mins.toFixed(0)}m/patient
                          {doc.delay_mins > 0
                            ? ` · +${doc.delay_mins}m delay`
                            : ""}
                        </div>
                      </div>
                      <StatusBadge
                        status={
                          doc.status === "EMERGENCY_HOLD"
                            ? "CRIT"
                            : doc.status === "DELAYED"
                              ? "WARN"
                              : "OK"
                        }
                        label={doc.status}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Open 15-min slot picker */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
              3. Pick Open 15-Min Slot
            </div>
            {filteredSlots.length === 0 ? (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-2)] p-3 text-xs text-[var(--text-2)]">
                No pre-split open slot in this filter; confirming will assign the
                next available atomic queue slot automatically.
              </div>
            ) : (
              <div className="grid max-h-36 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
                {filteredSlots.map((slot) => {
                  const selected = selectedSlotId === slot.id;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => {
                        setSelectedSlotId(slot.id);
                        setSelectedDoctorId(slot.doctor_id);
                      }}
                      className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                        selected
                          ? "border-[var(--brand)] bg-[var(--brand)] text-white"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-1)] hover:bg-[var(--bg-2)]"
                      }`}
                    >
                      <div className="flex items-center gap-1 num font-semibold">
                        <Clock className="h-3 w-3" />
                        <span>{slot.slot_time}</span>
                      </div>
                      <div
                        className={`mt-0.5 truncate text-[10px] ${
                          selected ? "text-white/85" : "text-[var(--text-3)]"
                        }`}
                      >
                        {slot.doctor_name}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Visit type & safety-gated reason */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--text-2)]">
                Visit Type
              </label>
              <div className="flex gap-1.5">
                {(["NEW", "FOLLOWUP"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setVisitType(t)}
                    className={`flex-1 rounded-full border py-1.5 text-xs font-semibold ${
                      visitType === t
                        ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                        : "border-[var(--line)] bg-[var(--bg-2)] text-[var(--text-2)]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-[var(--text-2)]">
                Visit Reason (Layer-2 Clinical Safety Gated)
              </label>
              <input
                type="text"
                value={visitReason}
                onChange={(e) => setVisitReason(e.target.value)}
                placeholder="e.g., BP review & ECG check (urgent symptoms bypass immediately)"
                className="w-full rounded-xl border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 py-2 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[var(--line)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-full border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 text-xs font-semibold text-[var(--text-2)] transition hover:text-[var(--text-1)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="saathi-btn-primary inline-flex h-9 items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {submitting ? "Reserving Slot..." : "Confirm Atomic Booking"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
