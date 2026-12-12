"use client";

import React from "react";
import { Calendar, FileText, FlaskConical, Printer } from "lucide-react";
import AudioReportPlayer from "@/components/AudioReportPlayer";
import StatusBadge from "@/components/StatusBadge";
import type { VisitReport } from "@/types/saathi";

export default function PatientReportCard({
  reports,
  hasUnreadReport,
}: {
  reports: VisitReport[];
  hasUnreadReport?: boolean;
}) {
  const published = reports.filter((r) => r.status === "PUBLISHED");
  if (published.length === 0) return null;

  const latest = published[0];

  return (
    <section className="surface-card animate-row-enter p-5 print:border-0 print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--brand)]" />
            <h3 className="text-base font-semibold text-[var(--text-1)]">
              Final Consultation Report
            </h3>
            {hasUnreadReport && (
              <StatusBadge status="OK" label={`New Report from ${latest.doctor_name}`} />
            )}
          </div>
          <p className="mt-1 num text-[11px] text-[var(--text-2)]" suppressHydrationWarning>
            Attending: {latest.doctor_name} · Published{" "}
            {latest.published_at
              ? new Date(latest.published_at).toLocaleString()
              : new Date(latest.updated_at).toLocaleString()}
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--bg-2)] px-3 text-xs font-semibold text-[var(--text-1)] transition hover:bg-[var(--bg-3)] print:hidden"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>Print / Save PDF</span>
        </button>
      </div>

      <div className="mt-4 space-y-4 text-xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
            <div className="text-[11px] font-semibold text-[var(--text-3)]">
              Chief Complaint
            </div>
            <div className="mt-1 font-medium text-[var(--text-1)]">
              {latest.chief_complaint || "Cardiology Consultation"}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
            <div className="text-[11px] font-semibold text-[var(--text-3)]">
              Assessment Summary
            </div>
            <div className="mt-1 font-medium text-[var(--text-1)]">
              {latest.assessment_summary || "Stable"}
            </div>
          </div>
        </div>

        {latest.clinical_notes && (
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
            <div className="text-[11px] font-semibold text-[var(--text-3)]">
              Doctor Observations
            </div>
            <p className="mt-1 leading-relaxed text-[var(--text-2)]">
              {latest.clinical_notes}
            </p>
          </div>
        )}

        {/* Medication Schedule Table */}
        {latest.medications.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-[var(--line)]">
            <div className="border-b border-[var(--line)] bg-[var(--bg-2)] px-3.5 py-2 text-[11px] font-semibold text-[var(--text-1)]">
              Prescribed Medication Schedule
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--line)] bg-[var(--bg-0)] text-[10px] font-semibold uppercase text-[var(--text-3)]">
                  <th className="px-3.5 py-2">Medication</th>
                  <th className="px-3 py-2">Dosage</th>
                  <th className="px-3 py-2">Timing</th>
                  <th className="px-3.5 py-2">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {latest.medications.map((m, i) => (
                  <tr key={i} className="bg-[var(--bg-1)]">
                    <td className="px-3.5 py-2 font-semibold text-[var(--text-1)]">
                      {m.name}
                    </td>
                    <td className="px-3 py-2 num text-[var(--text-1)]">{m.dosage}</td>
                    <td className="px-3 py-2 text-[var(--text-2)]">{m.timing}</td>
                    <td className="px-3 py-2 num text-[var(--text-2)]">{m.duration}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Ordered Labs & Care Instructions */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-3)]">
              <FlaskConical className="h-3.5 w-3.5 text-[var(--info)]" />
              <span>Ordered Labs</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {latest.ordered_labs.length > 0 ? (
                latest.ordered_labs.map((lab) => (
                  <span
                    key={lab}
                    className="rounded-full border border-[var(--info-border)] bg-[var(--info-bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--info)]"
                  >
                    {lab}
                  </span>
                ))
              ) : (
                <span className="text-[var(--text-3)]">No additional labs ordered</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-0)] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-3)]">
              <Calendar className="h-3.5 w-3.5 text-[var(--brand)]" />
              <span>Follow-Up &amp; Care Plan</span>
            </div>
            <div className="mt-1 num font-semibold text-[var(--text-1)]">
              {latest.follow_up_date || "As advised"}
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-2)]">
              {latest.care_instructions}
            </p>
          </div>
        </div>

        <AudioReportPlayer report={latest} />
      </div>
    </section>
  );
}
