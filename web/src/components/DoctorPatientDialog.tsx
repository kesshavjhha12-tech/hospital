"use client";

import React, { useEffect, useState } from "react";
import { Plus, ShieldAlert, Trash2, X } from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { saathiServerApi } from "@/lib/api";
import type {
  LabOrder,
  MedicationItem,
  OpdSlot,
  Patient,
  VisitReport,
} from "@/types/saathi";

interface DoctorPatientDialogProps {
  open: boolean;
  patient: Patient | null;
  slot?: OpdSlot | null;
  doctorId: number;
  labOrders: LabOrder[];
  existingReports: VisitReport[];
  onClose: () => void;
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
}

const LAB_TEST_OPTIONS = [
  "Troponin-I & Lipid Panel",
  "Complete Blood Count (CBC)",
  "Echocardiogram (2D Echo)",
  "HbA1c + Fasting Glucose",
  "Digital Chest X-Ray",
];

export default function DoctorPatientDialog({
  open,
  patient,
  slot,
  doctorId,
  labOrders,
  existingReports,
  onClose,
  onSaveAndReport,
}: DoctorPatientDialogProps) {
  const [fasting, setFasting] = useState(false);
  const [allergies, setAllergies] = useState("");
  const [bloodGroup, setBloodGroup] = useState("O+");
  const [mobilityNeeds, setMobilityNeeds] = useState("");
  const [clinicalSummary, setClinicalSummary] = useState("");

  const [chiefComplaint, setChiefComplaint] = useState("");
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [assessmentSummary, setAssessmentSummary] = useState("");
  const [careInstructions, setCareInstructions] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const [medications, setMedications] = useState<MedicationItem[]>([]);
  const [orderedLabs, setOrderedLabs] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !patient) return;

    setFasting(Boolean(patient.fasting_restriction));
    setAllergies(patient.allergies || "");
    setBloodGroup(patient.blood_group || "O+");
    setMobilityNeeds(patient.mobility_needs || "");
    setClinicalSummary(patient.clinical_summary || "");

    const patReport = existingReports.find((r) => r.patient_id === patient.id);
    if (patReport) {
      setChiefComplaint(patReport.chief_complaint || "");
      setClinicalNotes(patReport.clinical_notes || "");
      setAssessmentSummary(patReport.assessment_summary || "");
      setCareInstructions(patReport.care_instructions || "");
      setFollowUpDate(patReport.follow_up_date || "");
      setMedications(patReport.medications || []);
      setOrderedLabs(patReport.ordered_labs || []);
    } else {
      setChiefComplaint(slot?.notes || "Cardiology follow-up consultation");
      setClinicalNotes("");
      setAssessmentSummary("");
      setCareInstructions(
        patient.fasting_restriction
          ? "Continue strict NPO fasting until diagnostics clear."
          : "Hydrate normally and monitor vitals."
      );
      setFollowUpDate("");
      setMedications([
        { name: "Aspirin", dosage: "75mg", timing: "Once daily after meal", duration: "30 days" },
      ]);
      setOrderedLabs([]);
    }

    // Hydrate freshest dossier from SQLite
    saathiServerApi
      .getPatientDossier(patient.id)
      .then((dossier) => {
        setFasting(Boolean(dossier.patient.fasting_restriction));
        setAllergies(dossier.patient.allergies || "");
        setBloodGroup(dossier.patient.blood_group || "O+");
        setMobilityNeeds(dossier.patient.mobility_needs || "");
        setClinicalSummary(dossier.patient.clinical_summary || "");
        const latest = dossier.visit_reports[0];
        if (latest) {
          setChiefComplaint(latest.chief_complaint || "");
          setClinicalNotes(latest.clinical_notes || "");
          setAssessmentSummary(latest.assessment_summary || "");
          setCareInstructions(latest.care_instructions || "");
          setFollowUpDate(latest.follow_up_date || "");
          setMedications(latest.medications || []);
          setOrderedLabs(latest.ordered_labs || []);
        }
      })
      .catch(() => {
        // fallback cleanly to snapshot state
      });
  }, [open, patient, slot, existingReports]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !patient) return null;

  const patLabs = labOrders.filter((l) => l.patient_id === patient.id);

  const handleSubmit = async (publish: boolean) => {
    setSubmitting(true);
    try {
      await onSaveAndReport(patient.id, {
        doctor_id: doctorId,
        appointment_id: slot?.id ?? null,
        fasting_restriction: fasting,
        allergies,
        blood_group: bloodGroup,
        mobility_needs: mobilityNeeds,
        clinical_summary: clinicalSummary,
        chief_complaint: chiefComplaint,
        clinical_notes: clinicalNotes,
        assessment_summary: assessmentSummary,
        medications: medications.filter((m) => m.name.trim()),
        care_instructions: careInstructions,
        follow_up_date: followUpDate || null,
        ordered_labs: orderedLabs,
        publish,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const toggleLab = (test: string) => {
    setOrderedLabs((prev) =>
      prev.includes(test) ? prev.filter((t) => t !== test) : [...prev, test]
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-1)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-[var(--text-1)]">
              Consultation &amp; Final Report · {patient.name}
            </h2>
            <span className="rounded-full border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-0.5 num text-[11px] font-semibold text-[var(--text-2)]">
              {patient.uhid}
            </span>
            {patient.bed_id ? (
              <StatusBadge status="INFO" label={`Inpatient · Bed ${patient.bed_id}`} />
            ) : (
              <StatusBadge
                status={
                  slot?.journey_status === "EN_ROUTE" || slot?.journey_status === "ARRIVED"
                    ? "OK"
                    : slot?.journey_status === "HOLD_EMERGENCY"
                      ? "WARN"
                      : "INFO"
                }
                label={`Outpatient · ${
                  slot?.journey_status === "EN_ROUTE"
                    ? "En Route"
                    : slot?.journey_status === "ARRIVED"
                      ? "Arrived"
                      : slot?.journey_status === "HOLD_EMERGENCY"
                        ? "Held"
                        : "At Home"
                }`}
              />
            )}
            {fasting && <StatusBadge status="CRIT" label="NPO Fasting" />}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] px-2.5 num text-xs text-[var(--text-2)] hover:text-[var(--text-1)]"
          >
            <span>Esc</span>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Two-Column Body */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto bg-[var(--bg-0)] p-6 lg:grid-cols-12">
          {/* Left Column: Patient Profile & Live Flags */}
          <div className="space-y-4 lg:col-span-5">
            <div className="surface-card space-y-3 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-3)]">
                  Patient Profile &amp; Care Flags
                </span>
                <span className="num text-[11px] text-[var(--text-2)]">
                  Lang: {patient.preferred_lang.toUpperCase()}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                    Blood Group
                  </label>
                  <input
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 num text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                    {patient.bed_id ? "Ward / Bed" : "Origin / ETA"}
                  </label>
                  <div className="flex h-8 items-center rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 num text-[11px] text-[var(--text-2)]">
                    {patient.bed_id
                      ? `Ward 2 · Bed ${patient.bed_id}`
                      : `${patient.location_label || "Yelahanka"} (${patient.travel_time_mins || 24}m)`}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Known Allergies
                </label>
                <input
                  value={allergies}
                  onChange={(e) => setAllergies(e.target.value)}
                  placeholder="e.g., Penicillin, Sulfa drugs"
                  className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Mobility / Support Needs
                </label>
                <input
                  value={mobilityNeeds}
                  onChange={(e) => setMobilityNeeds(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Clinical Summary
                </label>
                <textarea
                  rows={2}
                  value={clinicalSummary}
                  onChange={(e) => setClinicalSummary(e.target.value)}
                  className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] p-2.5 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>

              {/* Editable Fasting / NPO Restriction Toggle */}
              <div
                className={`rounded-xl border p-3 ${
                  fasting
                    ? "border-[var(--crit-border)] bg-[var(--crit-bg)]"
                    : "border-[var(--line)] bg-[var(--bg-2)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-1)]">
                    <ShieldAlert
                      className={`h-4 w-4 ${fasting ? "text-[var(--crit)]" : "text-[var(--text-3)]"}`}
                    />
                    <span>Fasting / NPO Restriction</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFasting((v) => !v)}
                    className={`rounded-full px-3 py-1 num text-[11px] font-semibold transition ${
                      fasting
                        ? "bg-[var(--crit)] text-white"
                        : "border border-[var(--line-strong)] bg-[var(--bg-1)] text-[var(--text-2)]"
                    }`}
                  >
                    {fasting ? "NPO ACTIVE" : "OFF"}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[var(--text-2)]">
                  When enabled, any CareBridge bedside Water press automatically routes strictly to Ward 2 Nurses (NURSE NPO).
                </p>
              </div>
            </div>

            {/* Pre-Visit Readiness Synced From Patient Portal */}
            {(() => {
              const chk = slot?.prep_checklist || {
                fasting_done: false,
                reports_ready: false,
                wheelchair_needed: false,
              };
              const readyCount =
                (chk.fasting_done ? 1 : 0) +
                (chk.reports_ready ? 1 : 0) +
                (chk.wheelchair_needed ? 1 : 0);
              return (
                <div className="surface-card p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-1)]">
                      Pre-Visit Readiness
                    </span>
                    <StatusBadge
                      status={chk.wheelchair_needed ? "WARN" : readyCount >= 2 ? "OK" : "INFO"}
                      label={
                        chk.wheelchair_needed
                          ? "Wheelchair Requested"
                          : `${readyCount}/3 Ready`
                      }
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    <span
                      className={`rounded-md border px-2 py-1 text-center font-medium ${
                        chk.fasting_done
                          ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-3)]"
                      }`}
                    >
                      Prep: {chk.fasting_done ? "Done" : "Pending"}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-1 text-center font-medium ${
                        chk.reports_ready
                          ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-3)]"
                      }`}
                    >
                      Reports: {chk.reports_ready ? "Packed" : "Pending"}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-1 text-center font-medium ${
                        chk.wheelchair_needed
                          ? "border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-3)]"
                      }`}
                    >
                      Wheelchair: {chk.wheelchair_needed ? "Yes" : "No"}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Active Lab Orders */}
            <div className="surface-card p-4">
              <div className="mb-2 text-xs font-semibold text-[var(--text-1)]">
                Active Lab Orders ({patLabs.length})
              </div>
              {patLabs.length === 0 ? (
                <div className="text-[11px] text-[var(--text-3)]">
                  No active diagnostic orders yet.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {patLabs.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between rounded-lg border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium text-[var(--text-1)]">{l.test_name}</span>
                      <StatusBadge
                        status={l.status === "REPORT_READY" ? "OK" : "INFO"}
                        label={l.status}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Consultation Notes & Final Report Builder */}
          <div className="surface-card space-y-4 p-5 lg:col-span-7">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-3)]">
              Consultation Notes &amp; Final Report Builder
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Chief Complaint
              </label>
              <input
                value={chiefComplaint}
                onChange={(e) => setChiefComplaint(e.target.value)}
                placeholder="Primary reason for visit..."
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Clinical Observations &amp; Notes
              </label>
              <textarea
                rows={3}
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                placeholder="Examination findings, vitals, response to therapy..."
                className="w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] p-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                Assessment / Diagnosis Summary
              </label>
              <input
                value={assessmentSummary}
                onChange={(e) => setAssessmentSummary(e.target.value)}
                placeholder="Clear plain-language summary for patient report..."
                className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
              />
            </div>

            {/* Dynamic Medications */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[11px] font-medium text-[var(--text-2)]">
                  Medications Schedule
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setMedications((m) => [
                      ...m,
                      { name: "", dosage: "", timing: "Once daily", duration: "7 days" },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand)]"
                >
                  <Plus className="h-3 w-3" />
                  <span>Add Medication</span>
                </button>
              </div>
              <div className="space-y-2">
                {medications.map((med, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_76px_1fr_78px_28px] gap-1.5">
                    <input
                      value={med.name}
                      onChange={(e) =>
                        setMedications((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, name: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Medication"
                      className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                    />
                    <input
                      value={med.dosage}
                      onChange={(e) =>
                        setMedications((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, dosage: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Dose"
                      className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                    />
                    <input
                      value={med.timing}
                      onChange={(e) =>
                        setMedications((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, timing: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Timing"
                      className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                    />
                    <input
                      value={med.duration}
                      onChange={(e) =>
                        setMedications((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, duration: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Days"
                      className="h-8 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2 text-[11px] text-[var(--text-1)] outline-none focus:border-[var(--brand)]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setMedications((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="flex h-8 items-center justify-center rounded-lg border border-[var(--line)] text-[var(--text-3)] hover:text-[var(--crit)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Lab Tests to Order (Triggers Lab Boomerang Tracking) */}
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[var(--text-2)]">
                Lab Tests to Order (Tracked by Lab Boomerang)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {LAB_TEST_OPTIONS.map((test) => {
                  const active = orderedLabs.includes(test);
                  return (
                    <button
                      key={test}
                      type="button"
                      onClick={() => toggleLab(test)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]"
                          : "border-[var(--line)] bg-[var(--bg-0)] text-[var(--text-2)] hover:border-[var(--line-strong)]"
                      }`}
                    >
                      {active ? "✓ " : "+ "}
                      {test}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_170px]">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Care Instructions
                </label>
                <input
                  value={careInstructions}
                  onChange={(e) => setCareInstructions(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-2)]">
                  Follow-up Date
                </label>
                <input
                  type="date"
                  value={followUpDate}
                  onChange={(e) => setFollowUpDate(e.target.value)}
                  className="h-9 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-2.5 num text-xs text-[var(--text-1)] outline-none focus:border-[var(--brand)] focus:bg-[var(--bg-1)]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] bg-[var(--bg-1)] px-6 py-3.5">
          <span className="text-[11px] text-[var(--text-3)]">
            Changes sync live over WebSocket &amp; record an immutable audit hash.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit(false)}
              className="h-9 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-4 text-xs font-semibold text-[var(--text-1)] hover:bg-[var(--bg-3)] disabled:opacity-50"
            >
              Save Draft
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit(true)}
              className="h-9 rounded-lg bg-[var(--brand)] px-5 text-xs font-semibold text-[var(--brand-ink)] transition hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              {submitting ? "Publishing..." : "Save & Send Final Report to Patient"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
